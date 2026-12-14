// Official enterprise search API (recherche-entreprises.api.gouv.fr), Licence Ouverte,
// no key, rate limit 7 req/s (we stay ≤ 2 req/s). Cached 30 days.
import { getDb } from './db/index.ts';

const BASE = 'https://recherche-entreprises.api.gouv.fr';
let next = 0;
async function throttle() {
	const now = Date.now();
	const at = Math.max(now, next);
	next = at + 500;
	if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

async function get(url: string, timeoutMs = 6000): Promise<unknown> {
	if (process.env.PROVIDERS_OFFLINE === '1') throw new Error('Fournisseur désactivé (mode hors ligne)');
	await throttle();
	const ctrl = new AbortController();
	const t = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json', 'user-agent': 'prediclean-pilot/1.0' } });
		if (res.status === 429) throw new Error('quota momentanément dépassé');
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		return await res.json();
	} catch (e) {
		if ((e as Error).name === 'AbortError') throw new Error('délai dépassé');
		throw e;
	} finally {
		clearTimeout(t);
	}
}

export interface CompanyInfo {
	siren: string;
	name: string;
	legalForm: string | null;
	employeesBand: string | null;
	employeesYear: string | null;
	created: string | null;
	openEstablishments: number | null;
	hq: { siret: string; address: string; lat: number | null; lng: number | null } | null;
	dirigeants?: { name: string; role: string | null }[];
	finances: { year: string; revenue: number | null; netIncome: number | null }[];
	financesScope: string;
	fetchedAt: string;
	source: string;
}

interface ApiCompany {
	siren: string;
	nom_complet: string;
	nature_juridique?: string;
	tranche_effectif_salarie?: string;
	annee_tranche_effectif_salarie?: string;
	date_creation?: string;
	nombre_etablissements_ouverts?: number;
	siege?: { siret: string; adresse?: string; latitude?: string; longitude?: string };
	dirigeants?: { nom?: string; prenoms?: string; denomination?: string; qualite?: string; type_dirigeant?: string }[];
	finances?: Record<string, { ca?: number | null; resultat_net?: number | null }> | null;
	matching_etablissements?: { siret: string; adresse?: string; latitude?: string; longitude?: string; activite_principale?: string; est_siege?: boolean; etat_administratif?: string; nom_commercial?: string | null; liste_enseignes?: string[] | null }[];
	activite_principale?: string;
}

function toInfo(c: ApiCompany): CompanyInfo {
	const fin = Object.entries(c.finances ?? {})
		.map(([year, v]) => ({ year, revenue: v.ca ?? null, netIncome: v.resultat_net ?? null }))
		.sort((a, b) => b.year.localeCompare(a.year));
	const dirigeants = (c.dirigeants ?? [])
		.map((d) => {
			const name = d.denomination || [d.prenoms, d.nom].filter(Boolean).join(' ').trim();
			return name ? { name, role: d.qualite ?? null } : null;
		})
		.filter((x): x is { name: string; role: string | null } => x !== null)
		.slice(0, 4);
	return {
		siren: c.siren,
		name: c.nom_complet,
		legalForm: c.nature_juridique ?? null,
		employeesBand: c.tranche_effectif_salarie ?? null,
		employeesYear: c.annee_tranche_effectif_salarie ?? null,
		created: c.date_creation ?? null,
		openEstablishments: c.nombre_etablissements_ouverts ?? null,
		hq: c.siege ? { siret: c.siege.siret, address: c.siege.adresse ?? '', lat: c.siege.latitude ? Number(c.siege.latitude) : null, lng: c.siege.longitude ? Number(c.siege.longitude) : null } : null,
		dirigeants,
		finances: fin,
		financesScope: 'Comptes annuels publiés de l’entreprise (toutes activités et tous établissements confondus), exercice indiqué',
		fetchedAt: new Date().toISOString(),
		source: 'API Recherche d’entreprises (DINUM), données INSEE / INPI'
	};
}

export async function companyInfo(siren: string): Promise<{ info: CompanyInfo | null; error: string | null; cached: boolean }> {
	if (!/^\d{9}$/.test(siren)) return { info: null, error: 'SIREN invalide', cached: false };
	const db = getDb();
	const hit = db.prepare(`SELECT data, fetched_at FROM pub_company WHERE siren = ?`).get(siren) as { data: string; fetched_at: string } | undefined;
	const fresh = hit && Date.parse(hit.fetched_at + 'Z') > Date.now() - 30 * 86400_000;
	if (hit && fresh) return { info: JSON.parse(hit.data), error: null, cached: true };
	try {
		const json = (await get(`${BASE}/search?q=${siren}&page=1&per_page=1`)) as { results: ApiCompany[] };
		const c = json.results?.find((r) => r.siren === siren);
		if (!c) return { info: hit ? JSON.parse(hit.data) : null, error: 'Entreprise non trouvée', cached: !!hit };
		const info = toInfo(c);
		db.prepare(`INSERT OR REPLACE INTO pub_company (siren, data, fetched_at) VALUES (?, ?, datetime('now'))`).run(siren, JSON.stringify(info));
		return { info, error: null, cached: false };
	} catch (e) {
		// provider down: serve stale cache if any
		return { info: hit ? JSON.parse(hit.data) : null, error: `Service indisponible (${(e as Error).message})`, cached: !!hit };
	}
}

export interface LookupHit {
	siren: string;
	siret: string;
	name: string;
	address: string;
	lat: number | null;
	lng: number | null;
	naf: string | null;
	isHq: boolean;
}

/** Name / address lookup (interactive). Capped API page: not exhaustive, said so in the UI. */
export async function lookup(q: string, dep: string): Promise<{ hits: LookupHit[]; total: number; error: string | null }> {
	const query = q.trim().slice(0, 120);
	if (query.length < 3) return { hits: [], total: 0, error: 'Saisissez au moins 3 caractères' };
	try {
		const json = (await get(`${BASE}/search?q=${encodeURIComponent(query)}&departement=${encodeURIComponent(dep)}&etat_administratif=A&page=1&per_page=20`)) as {
			results: ApiCompany[];
			total_results: number;
		};
		const hits: LookupHit[] = [];
		for (const c of json.results ?? []) {
			for (const e of c.matching_etablissements ?? []) {
				if (e.etat_administratif && e.etat_administratif !== 'A') continue;
				hits.push({
					siren: c.siren,
					siret: e.siret,
					name: e.nom_commercial || e.liste_enseignes?.[0] || c.nom_complet,
					address: e.adresse ?? '',
					lat: e.latitude ? Number(e.latitude) : null,
					lng: e.longitude ? Number(e.longitude) : null,
					naf: e.activite_principale ?? c.activite_principale ?? null,
					isHq: !!e.est_siege
				});
			}
		}
		return { hits: hits.slice(0, 40), total: json.total_results ?? hits.length, error: null };
	} catch (e) {
		return { hits: [], total: 0, error: `Recherche indisponible (${(e as Error).message}). La recherche dans la zone reste possible.` };
	}
}
