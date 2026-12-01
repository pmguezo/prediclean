// Public data import (run on the server, outside request paths).
//
//   node --env-file=.env scripts/import-public.ts rnic   [--dep 44] [--file path.csv]
//   node --env-file=.env scripts/import-public.ts sirene [--dep 44]
//   node --env-file=.env scripts/import-public.ts all    [--dep 44]
//
// Sources (checked 2026-12-01):
//  - RNIC, Registre national d'immatriculation des copropriétés (ANAH), data.gouv.fr, Licence Ouverte 2.0, daily file.
//  - Base Sirene des entreprises et de leurs établissements (INSEE), data.gouv.fr, Licence Ouverte 2.0, monthly stock (parquet).
// Only establishments with statutDiffusion = 'O' (fully public) are indexed.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import Papa from 'papaparse';
import { dataDir, openDb, setDb, type DB } from '../src/lib/server/db/index.ts';
import { lambert93ToWgs84 } from '../src/lib/domain/lambert.ts';
import { categorize, duckCandidatePredicate, MAPPING_VERSION } from '../src/lib/domain/categories.ts';

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name: string) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : undefined;
};
const dep = opt('dep') ?? '44';
if (!/^(\d{2}|2A|2B|97\d)$/.test(dep)) throw new Error('Département invalide');
const srcDir = path.join(dataDir(), 'sources');
fs.mkdirSync(srcDir, { recursive: true });
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

interface Resource {
	title: string;
	url: string;
	last_modified: string;
	format: string;
	filesize?: number;
}
async function datasetResources(slug: string): Promise<Resource[]> {
	const res = await fetch(`https://www.data.gouv.fr/api/1/datasets/${slug}/`, { headers: { 'user-agent': 'prediclean-pilot/1.0' } });
	if (!res.ok) throw new Error(`data.gouv ${slug}: HTTP ${res.status}`);
	return ((await res.json()) as { resources: Resource[] }).resources;
}

async function download(url: string, file: string) {
	if (fs.existsSync(file) && fs.statSync(file).size > 0) {
		log('déjà téléchargé', path.basename(file));
		return;
	}
	log('téléchargement', url);
	const res = await fetch(url);
	if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} pour ${url}`);
	const tmp = file + '.part';
	await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), fs.createWriteStream(tmp));
	fs.renameSync(tmp, file);
}

function setMeta(db: DB, m: { source: string; label: string; source_date: string; rows: number; url: string; licence: string; scope: string }) {
	db.prepare(
		`INSERT INTO source_meta (source, label, source_date, imported_at, rows, url, licence, scope, mapping_version)
		 VALUES (@source, @label, @source_date, datetime('now'), @rows, @url, @licence, @scope, @mapping_version)
		 ON CONFLICT(source) DO UPDATE SET label = excluded.label, source_date = excluded.source_date, imported_at = excluded.imported_at,
		   rows = excluded.rows, url = excluded.url, licence = excluded.licence, scope = excluded.scope, mapping_version = excluded.mapping_version`
	).run({ ...m, mapping_version: MAPPING_VERSION });
}

const int = (v: string | undefined) => (v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
const num = (v: string | undefined) => (v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

async function importRnic(db: DB) {
	let file = opt('file');
	let url = 'fichier local';
	let sourceDate = new Date().toISOString().slice(0, 10);
	if (!file) {
		const r = (await datasetResources('registre-national-dimmatriculation-des-coproprietes')).find((x) => x.title.startsWith('RNIC - Actualisation quotidienne'));
		if (!r) throw new Error('Ressource RNIC quotidienne introuvable');
		url = r.url;
		sourceDate = r.last_modified.slice(0, 10);
		file = path.join(srcDir, `rnic-${sourceDate}.csv`);
		await download(r.url, file);
	}
	const now = new Date().toISOString();
	const upsert = db.prepare(
		`INSERT INTO pub_copro (rnic_id, name, address, postcode, city, commune, lat, lng, syndic_type, syndic_name, syndic_siret, syndic_city, mandate, mandate_end,
		   lots_total, lots_main, lots_housing, lots_parking, construction, last_update, source_date, seen_at)
		 VALUES (@rnic_id, @name, @address, @postcode, @city, @commune, @lat, @lng, @syndic_type, @syndic_name, @syndic_siret, @syndic_city, @mandate, @mandate_end,
		   @lots_total, @lots_main, @lots_housing, @lots_parking, @construction, @last_update, @source_date, @seen_at)
		 ON CONFLICT(rnic_id) DO UPDATE SET name = excluded.name, address = excluded.address, postcode = excluded.postcode, city = excluded.city,
		   commune = excluded.commune, lat = excluded.lat, lng = excluded.lng, syndic_type = excluded.syndic_type, syndic_name = excluded.syndic_name,
		   syndic_siret = excluded.syndic_siret, syndic_city = excluded.syndic_city, mandate = excluded.mandate, mandate_end = excluded.mandate_end,
		   lots_total = excluded.lots_total, lots_main = excluded.lots_main, lots_housing = excluded.lots_housing, lots_parking = excluded.lots_parking,
		   construction = excluded.construction, last_update = excluded.last_update, source_date = excluded.source_date, seen_at = excluded.seen_at
		 RETURNING id`
	);
	const rt = db.prepare(`INSERT OR REPLACE INTO pub_copro_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)`);
	const rtDel = db.prepare(`DELETE FROM pub_copro_rtree WHERE id = ?`);
	let batch: Record<string, unknown>[] = [];
	let total = 0;
	const flush = db.transaction((rows: Record<string, unknown>[]) => {
		for (const r of rows) {
			const { id } = upsert.get(r) as { id: number };
			if (r.lat !== null && r.lng !== null) rt.run(id, r.lng, r.lng, r.lat, r.lat);
			else rtDel.run(id);
		}
	});
	await new Promise<void>((resolve, reject) => {
		Papa.parse<Record<string, string>>(fs.createReadStream(file!, 'utf8') as unknown as File, {
			header: true,
			skipEmptyLines: true,
			step: (res) => {
				const r = res.data;
				const dept = r.code_officiel_departement || (r.commune ?? '').slice(0, 2);
				if (dept !== dep) return;
				const pro = r.type_syndic === 'professionnel';
				batch.push({
					rnic_id: r.numero_immatriculation,
					name: r.nom_usage_copropriete || null,
					address: r.numero_voie_adresse || r.adresse_reference || null,
					postcode: r.code_postal_adresse || null,
					city: r.commune_adresse || r.nom_officiel_commune || null,
					commune: r.commune || null,
					lat: num(r.latitude),
					lng: num(r.longitude),
					syndic_type: r.type_syndic || null,
					// identities of volunteer syndics are not published; keep only professional ones
					syndic_name: pro ? r.raison_sociale_representant_legal || null : null,
					syndic_siret: pro && /^\d{14}$/.test(r.siret_representant_legal ?? '') ? r.siret_representant_legal : null,
					syndic_city: pro ? r.commune_representant_legal || null : null,
					mandate: r.mandat_en_cours || null,
					mandate_end: r.date_fin_dernier_mandat || null,
					lots_total: int(r.nombre_total_lots),
					lots_main: int(r.nombre_lots_habitation_bureaux_commerces),
					lots_housing: int(r.nombre_lots_habitation),
					lots_parking: int(r.nombre_lots_stationnement),
					construction: r.periode_construction || null,
					last_update: r.date_derniere_maj || null,
					source_date: sourceDate,
					seen_at: now
				});
				total++;
				if (batch.length >= 2000) {
					flush(batch);
					batch = [];
				}
			},
			complete: () => {
				if (batch.length) flush(batch);
				resolve();
			},
			error: reject
		});
	});
	// remove copropriétés no longer published (annotations live in `prospect` and survive)
	const stale = db.prepare(`SELECT id FROM pub_copro WHERE seen_at < ? AND commune LIKE ?`).all(now, `${dep}%`) as { id: number }[];
	db.transaction(() => {
		for (const s of stale) {
			rtDel.run(s.id);
			db.prepare(`DELETE FROM pub_copro WHERE id = ?`).run(s.id);
		}
	})();
	setMeta(db, {
		source: 'rnic',
		label: 'Registre national d’immatriculation des copropriétés (ANAH)',
		source_date: sourceDate,
		rows: total,
		url,
		licence: 'Licence Ouverte / Open Licence 2.0',
		scope: `département ${dep}`
	});
	log(`RNIC : ${total} copropriétés importées pour le ${dep}, ${stale.length} retirées`);
}

async function importSirene(db: DB) {
	const { DuckDBInstance } = await import('@duckdb/node-api');
	const res = await datasetResources('base-sirene-des-entreprises-et-de-leurs-etablissements-siren-siret');
	const etab = res.find((r) => r.format === 'parquet' && /StockEtablissement -/.test(r.title) && !/Historique|Liens/.test(r.title));
	const ul = res.find((r) => r.format === 'parquet' && /StockUniteLegale -/.test(r.title) && !/Historique/.test(r.title));
	if (!etab || !ul) throw new Error('Fichiers Sirene parquet introuvables');
	const sourceDate = etab.last_modified.slice(0, 10);
	const syndicSirets = (db.prepare(`SELECT DISTINCT syndic_siret s FROM pub_copro WHERE syndic_siret IS NOT NULL`).all() as { s: string }[]).map((r) => r.s);
	log(`Sirene ${sourceDate} : ${syndicSirets.length} syndics liés à des copropriétés`);
	const duck = await DuckDBInstance.create(':memory:');
	const c = await duck.connect();
	await c.run(`SET threads TO 4`);
	await c.run(`CREATE TEMP TABLE linked(siret VARCHAR)`);
	for (let i = 0; i < syndicSirets.length; i += 500) {
		const chunk = syndicSirets.slice(i, i + 500).map((s) => `('${s}')`).join(',');
		if (chunk) await c.run(`INSERT INTO linked VALUES ${chunk}`);
	}
	log('lecture des établissements (parquet distant)…');
	await c.run(`CREATE TEMP TABLE e AS
		SELECT siren, siret, statutDiffusionEtablissement AS diff, etatAdministratifEtablissement AS etat, trancheEffectifsEtablissement AS band,
		  anneeEffectifsEtablissement AS band_year, etablissementSiege AS hq, activitePrincipaleEtablissement AS naf,
		  denominationUsuelleEtablissement AS dname, enseigne1Etablissement AS brand,
		  concat_ws(' ', numeroVoieEtablissement, indiceRepetitionEtablissement, typeVoieEtablissement, libelleVoieEtablissement) AS street,
		  complementAdresseEtablissement AS compl, codePostalEtablissement AS postcode, libelleCommuneEtablissement AS city, codeCommuneEtablissement AS commune,
		  coordonneeLambertAbscisseEtablissement AS x, coordonneeLambertOrdonneeEtablissement AS y, CAST(dateCreationEtablissement AS VARCHAR) AS created,
		  (siret IN (SELECT siret FROM linked)) AS is_linked
		FROM read_parquet('${etab.url}')
		WHERE siret IN (SELECT siret FROM linked)
		   OR (starts_with(codeCommuneEtablissement, '${dep}') AND etatAdministratifEtablissement = 'A' AND ${duckCandidatePredicate()})`);
	log('lecture des unités légales…');
	await c.run(`CREATE TEMP TABLE u AS
		SELECT siren, denominationUniteLegale AS denom, sigleUniteLegale AS sigle, categorieJuridiqueUniteLegale AS cj, statutDiffusionUniteLegale AS udiff
		FROM read_parquet('${ul.url}') WHERE siren IN (SELECT DISTINCT siren FROM e)`);
	const rows = (await c.runAndReadAll(`SELECT e.*, u.denom, u.sigle, u.cj, u.udiff FROM e LEFT JOIN u USING (siren)`)).getRowObjectsJson() as Record<string, string | boolean | null>[];
	log(`${rows.length} établissements candidats`);
	const now = new Date().toISOString();
	const upsert = db.prepare(
		`INSERT INTO pub_etab (siret, siren, name, brand, naf, category, employees_band, employees_year, is_hq, address, postcode, city, commune, lat, lng, geo_precision, diffusion, legal_form, created_on, in_region, source_date, seen_at, etat)
		 VALUES (@siret, @siren, @name, @brand, @naf, @category, @band, @band_year, @hq, @address, @postcode, @city, @commune, @lat, @lng, 'sirene', @diff, @cj, @created, @in_region, @source_date, @seen_at, @etat)
		 ON CONFLICT(siret) DO UPDATE SET siren = excluded.siren, name = excluded.name, brand = excluded.brand, naf = excluded.naf, category = excluded.category,
		   employees_band = excluded.employees_band, employees_year = excluded.employees_year, is_hq = excluded.is_hq, address = excluded.address, postcode = excluded.postcode,
		   city = excluded.city, commune = excluded.commune, lat = excluded.lat, lng = excluded.lng, diffusion = excluded.diffusion, legal_form = excluded.legal_form,
		   created_on = excluded.created_on, in_region = excluded.in_region, source_date = excluded.source_date, seen_at = excluded.seen_at, etat = excluded.etat
		 RETURNING id`
	);
	const rt = db.prepare(`INSERT OR REPLACE INTO pub_etab_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)`);
	const rtDel = db.prepare(`DELETE FROM pub_etab_rtree WHERE id = ?`);
	let kept = 0;
	let hidden = 0;
	db.transaction(() => {
		for (const r of rows) {
			if (r.diff !== 'O' || (r.udiff && r.udiff !== 'O')) {
				hidden++;
				continue; // partially diffusible: not shown
			}
			const name = String(r.denom || r.dname || r.brand || r.sigle || '').trim() || 'Nom non diffusé';
			const naf = (r.naf as string) ?? null;
			const category = r.is_linked ? 'syndic' : categorize(naf, `${name} ${r.brand ?? ''} ${r.dname ?? ''}`, (r.band as string) ?? null);
			if (!category) continue;
			const p = r.x && r.y && r.x !== '[ND]' ? lambert93ToWgs84(Number(r.x), Number(r.y)) : null;
			const { id } = upsert.get({
				siret: r.siret,
				siren: r.siren,
				name,
				brand: r.brand && r.brand !== name ? r.brand : null,
				naf,
				category,
				band: r.band,
				band_year: r.band_year ? Number(r.band_year) : null,
				hq: r.hq ? 1 : 0,
				address: [r.street, r.compl].filter(Boolean).join(', ') || null,
				postcode: r.postcode,
				city: r.city,
				commune: r.commune,
				lat: p?.lat ?? null,
				lng: p?.lng ?? null,
				diff: r.diff,
				cj: r.cj,
				created: r.created,
				in_region: String(r.commune ?? '').startsWith(dep) ? 1 : 0,
				source_date: sourceDate,
				seen_at: now,
				etat: r.etat
			}) as { id: number };
			if (p) rt.run(id, p.lng, p.lng, p.lat, p.lat);
			else rtDel.run(id);
			kept++;
		}
		const stale = db.prepare(`SELECT id FROM pub_etab WHERE seen_at < ?`).all(now) as { id: number }[];
		for (const s of stale) {
			rtDel.run(s.id);
			db.prepare(`DELETE FROM pub_etab WHERE id = ?`).run(s.id);
		}
	})();
	setMeta(db, {
		source: 'sirene',
		label: 'Base Sirene des établissements (INSEE)',
		source_date: sourceDate,
		rows: kept,
		url: etab.url,
		licence: 'Licence Ouverte / Open Licence 2.0',
		scope: `département ${dep} + syndics liés hors département ; non-diffusibles exclus (${hidden})`
	});
	log(`Sirene : ${kept} établissements indexés, ${hidden} non diffusibles ignorés`);
}

async function main() {
	const db = openDb();
	setDb(db);
	if (cmd === 'rnic' || cmd === 'all') await importRnic(db);
	if (cmd === 'sirene' || cmd === 'all') await importSirene(db);
	if (!['rnic', 'sirene', 'all'].includes(cmd)) {
		console.error('Commande : rnic | sirene | all [--dep 44]');
		process.exit(1);
	}
	db.pragma('optimize');
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
