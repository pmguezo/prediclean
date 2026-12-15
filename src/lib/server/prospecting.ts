import { isPublicBuyer } from '#lib/domain/categories.ts';
// Territory search over the bounded regional index (R*Tree prefilter + exact geometry).
import { all, getDb, one } from './db/index.ts';
import { areaBBox, areaContains, type SearchArea } from '#lib/domain/geometry.ts';
import { addDays, todayParis } from '#lib/domain/dates.ts';
import { contactSummaryBySirets, type ContactSummary } from './contacts.ts';
import { ValidationError } from './settings.ts';

export type SearchCategory = 'copro' | 'syndic' | 'centre_affaires' | 'bureaux' | 'petits_bureaux';
export type MandateFilter = 'all' | 'active' | 'expiring_12m';
export type SearchSort = 'default' | 'lots_desc' | 'lots_asc' | 'contacts_first' | 'syndic_portfolio';

export interface Territory {
	id: number;
	name: string;
	kind: 'polygon' | 'radius' | 'isochrone';
	geojson: GeoJSON.FeatureCollection;
	params: Record<string, unknown>;
	color: string;
	active: number;
	updated_at: string;
}

export function territories(b: number): Territory[] {
	return all<{ id: number; name: string; kind: Territory['kind']; geojson: string; params: string; color: string; active: number; updated_at: string }>(
		`SELECT id, name, kind, geojson, params, color, active, updated_at FROM territory WHERE business_id = ? ORDER BY id`,
		b
	).map((t) => ({ ...t, geojson: JSON.parse(t.geojson), params: JSON.parse(t.params) }));
}

/** Turn saved territories into search areas (one per polygon / circle / isochrone). */
export function areasFor(ts: Territory[]): SearchArea[] {
	const out: SearchArea[] = [];
	for (const t of ts) {
		if (t.kind === 'radius') {
			const centers = (t.params.centers as { lat: number; lng: number; label?: string }[]) ?? [];
			const km = Number(t.params.km);
			centers.forEach((c, i) => out.push({ id: `${t.id}:${i}`, name: `${t.name} (${km} km autour de ${c.label ?? 'point ' + (i + 1)})`, kind: 'radius', lat: c.lat, lng: c.lng, km }));
		} else {
			t.geojson.features.forEach((f, i) => {
				if (f.geometry?.type !== 'Polygon' && f.geometry?.type !== 'MultiPolygon') return;
				const p = (f.properties ?? {}) as Record<string, unknown>;
				out.push({
					id: `${t.id}:${i}`,
					name: t.kind === 'isochrone' ? `${t.name} (${p.minutes} min de route depuis ${p.label ?? 'origine'})` : t.name,
					kind: t.kind === 'isochrone' ? 'isochrone' : 'polygon',
					geometry: f.geometry,
					minutes: p.minutes as number | undefined
				});
			});
		}
	}
	return out;
}

export interface CoproHit {
	type: 'copro';
	id: string;
	rnicId: string;
	name: string;
	address: string;
	lat: number;
	lng: number;
	lots: number | null;
	lotsMain: number | null;
	construction: string | null;
	syndicType: string | null;
	syndicName: string | null;
	syndicSiret: string | null;
	syndic: { siret: string; name: string; address: string; lat: number | null; lng: number | null; inArea: boolean; inRegion: boolean; etat: string | null } | null;
	buyerStatus: 'resolved' | 'unresolved' | 'none';
	mandate: string | null;
	mandateEnd: string | null;
	lastUpdate: string | null;
	areas: string[];
	matchKinds: string[];
	contacts: ContactSummary | null;
	prospect: ProspectAnn | null;
}

export interface EtabHit {
	type: 'etab';
	id: string;
	siret: string;
	siren: string;
	name: string;
	brand: string | null;
	category: string;
	naf: string | null;
	/** public body: buys through public procurement */
	publicBuyer: boolean;
	employeesBand: string | null;
	employeesYear: number | null;
	isHq: boolean;
	address: string;
	lat: number;
	lng: number;
	inArea: boolean;
	inRegion: boolean;
	linkedCopros: number;
	linkedLots: number;
	areas: string[];
	matchKinds: string[];
	contacts: ContactSummary | null;
	prospect: ProspectAnn | null;
}

export interface ProspectAnn {
	id: number;
	status: string;
	note: string | null;
	do_not_contact: number;
	qualification: string | null;
	site_id: number | null;
	contact_phone?: string | null;
	contact_email?: string | null;
}

interface CoproRow {
	id: number;
	rnic_id: string;
	name: string | null;
	address: string | null;
	postcode: string | null;
	city: string | null;
	lat: number;
	lng: number;
	syndic_type: string | null;
	syndic_name: string | null;
	syndic_siret: string | null;
	mandate: string | null;
	mandate_end: string | null;
	lots_total: number | null;
	lots_main: number | null;
	construction: string | null;
	last_update: string | null;
}
interface EtabRow {
	legal_form?: string | null;
	id: number;
	siret: string;
	siren: string;
	name: string;
	brand: string | null;
	naf: string | null;
	category: string;
	employees_band: string | null;
	employees_year: number | null;
	is_hq: number;
	address: string | null;
	postcode: string | null;
	city: string | null;
	lat: number | null;
	lng: number | null;
	in_region: number;
	etat: string | null;
}

const fullAddr = (a: string | null, pc: string | null, city: string | null) => [a, [pc, city].filter(Boolean).join(' ')].filter(Boolean).join(', ');

export interface SearchResult {
	copros: CoproHit[];
	etabs: EtabHit[];
	truncated: boolean;
	counts: Record<string, number>;
	stats: {
		totalCoprosInArea: number;
		proSyndicCopros: number;
		hiddenWithoutSyndic: number;
		withContacts: number;
	};
	sources: { source: string; label: string; source_date: string | null; imported_at: string | null; licence: string | null; scope: string | null; mapping_version: string | null }[];
}

export interface SearchOptions {
	categories: SearchCategory[];
	minLots?: number;
	maxLots?: number;
	onlyProSyndic?: boolean;
	mandateFilter?: MandateFilter;
	excludePublic?: boolean;
	onlyWithContacts?: boolean;
	sortBy?: SearchSort;
	text?: string;
	limit?: number;
	statuses?: string[];
}

function mergeContacts(buyer: ContactSummary | undefined, prospect: ProspectAnn | null): ContactSummary | null {
	const phone = prospect?.contact_phone || buyer?.phone || null;
	const email = prospect?.contact_email || buyer?.email || null;
	const website = buyer?.website || null;
	const form = buyer?.form || null;
	if (!phone && !email && !website && !form) return null;
	return {
		phone,
		email,
		website,
		form,
		count: (buyer?.count ?? 0) + (prospect?.contact_phone && !buyer?.phone ? 1 : 0) + (prospect?.contact_email && !buyer?.email ? 1 : 0),
		verified: Boolean(buyer?.verified || prospect?.contact_phone || prospect?.contact_email)
	};
}

export function search(b: number, areas: SearchArea[], opts: SearchOptions): SearchResult {
	if (areas.length === 0) throw new ValidationError('Choisissez ou dessinez au moins une zone.');
	if (areas.length > 30) throw new ValidationError('Trop de zones à la fois (30 au plus).');
	const db = getDb();
	const limit = Math.min(opts.limit ?? 1500, 5000);
	const cats = new Set(opts.categories);
	const text = opts.text?.trim().toLowerCase() ?? '';
	const ann = new Map(
		all<ProspectAnn & { source: string; source_id: string }>(
			`SELECT id, status, note, do_not_contact, qualification, site_id, contact_phone, contact_email, source, source_id FROM prospect WHERE business_id = ?`,
			b
		).map((p) => [`${p.source}:${p.source_id}`, p])
	);
	const coproQ = db.prepare(
		`SELECT c.* FROM pub_copro_rtree r JOIN pub_copro c ON c.id = r.id WHERE r.min_lng <= ? AND r.max_lng >= ? AND r.min_lat <= ? AND r.max_lat >= ?`
	);
	const etabQ = db.prepare(
		`SELECT e.* FROM pub_etab_rtree r JOIN pub_etab e ON e.id = r.id WHERE r.min_lng <= ? AND r.max_lng >= ? AND r.min_lat <= ? AND r.max_lat >= ?`
	);
	const coproHits = new Map<number, { row: CoproRow; areas: Set<string>; kinds: Set<string> }>();
	const etabHits = new Map<number, { row: EtabRow; areas: Set<string>; kinds: Set<string> }>();
	let truncated = false;
	const kindLabel = (a: SearchArea) => (a.kind === 'radius' ? 'rayon direct' : a.kind === 'isochrone' ? 'temps de route' : 'zone dessinée');

	for (const a of areas) {
		const bb = areaBBox(a);
		if (cats.has('copro') || cats.has('syndic')) {
			for (const row of coproQ.iterate(bb.maxLng, bb.minLng, bb.maxLat, bb.minLat) as Iterable<CoproRow>) {
				if (!areaContains(a, row.lat, row.lng)) continue;
				const h = coproHits.get(row.id) ?? { row, areas: new Set<string>(), kinds: new Set<string>() };
				h.areas.add(a.name);
				h.kinds.add(kindLabel(a));
				coproHits.set(row.id, h);
			}
		}
		if (cats.has('syndic') || cats.has('centre_affaires') || cats.has('bureaux') || cats.has('petits_bureaux')) {
			for (const row of etabQ.iterate(bb.maxLng, bb.minLng, bb.maxLat, bb.minLat) as Iterable<EtabRow>) {
				if (!cats.has(row.category as SearchCategory)) continue;
				if (row.lat === null || row.lng === null || !areaContains(a, row.lat, row.lng)) continue;
				const h = etabHits.get(row.id) ?? { row, areas: new Set<string>(), kinds: new Set<string>() };
				h.areas.add(a.name);
				h.kinds.add(kindLabel(a));
				etabHits.set(row.id, h);
			}
		}
	}

	// Syndic offices: also those outside the area that manage a building inside it.
	const linkedStats = new Map<string, { copros: number; lots: number }>();
	let totalCoprosInArea = 0;
	let proSyndicCopros = 0;
	for (const h of coproHits.values()) {
		totalCoprosInArea++;
		if (h.row.syndic_type === 'professionnel') proSyndicCopros++;
		const s = h.row.syndic_siret;
		if (!s) continue;
		const st = linkedStats.get(s) ?? { copros: 0, lots: 0 };
		st.copros++;
		st.lots += h.row.lots_total ?? 0;
		linkedStats.set(s, st);
	}
	const etabBySiret = new Map<string, EtabRow>();
	const sirets = [...linkedStats.keys()];
	for (let i = 0; i < sirets.length; i += 400) {
		const chunk = sirets.slice(i, i + 400);
		for (const e of all<EtabRow>(`SELECT * FROM pub_etab WHERE siret IN (${chunk.map(() => '?').join(',')})`, ...chunk)) etabBySiret.set(e.siret, e);
	}
	if (cats.has('syndic')) {
		for (const [, e] of etabBySiret) {
			if (!etabHits.has(e.id)) etabHits.set(e.id, { row: e, areas: new Set(), kinds: new Set(['gère un immeuble de la zone']) });
		}
	}

	// Batch-load all known contacts for every buyer SIRET involved in this search
	const allSirets = [...sirets, ...[...etabHits.values()].map((h) => h.row.siret)];
	const contactMap = contactSummaryBySirets(b, allSirets);

	const matchesText = (s: string) => !text || s.toLowerCase().includes(text);
	const statuses = opts.statuses?.length ? new Set(opts.statuses) : null;
	const statusOk = (p: ProspectAnn | null | undefined) => !statuses || statuses.has(p?.status ?? 'nouveau');
	const today = todayParis();
	const in12m = addDays(today, 365);

	let hiddenWithoutSyndic = 0;
	let copros: CoproHit[] = [];
	if (cats.has('copro')) {
		for (const h of coproHits.values()) {
			const r = h.row;
			if (opts.onlyProSyndic && r.syndic_type !== 'professionnel') {
				hiddenWithoutSyndic++;
				continue;
			}
			if (opts.mandateFilter === 'active' && r.mandate !== 'Mandat en cours') continue;
			if (opts.mandateFilter === 'expiring_12m') {
				if (!r.mandate_end || r.mandate_end < today || r.mandate_end > in12m) continue;
			}
			if (opts.minLots && (r.lots_total ?? 0) < opts.minLots) continue;
			if (opts.maxLots && (r.lots_total ?? 0) > opts.maxLots) continue;
			const address = fullAddr(r.address, r.postcode, r.city);
			if (!matchesText(`${r.name ?? ''} ${address} ${r.syndic_name ?? ''}`)) continue;
			const p = ann.get(`rnic:${r.rnic_id}`) ?? null;
			if (!statusOk(p)) continue;
			const se = r.syndic_siret ? etabBySiret.get(r.syndic_siret) : undefined;
			const contacts = mergeContacts(r.syndic_siret ? contactMap.get(r.syndic_siret) : undefined, p);
			if (opts.onlyWithContacts && !contacts?.phone && !contacts?.email) continue;
			copros.push({
				type: 'copro',
				id: `c${r.id}`,
				rnicId: r.rnic_id,
				name: r.name || address,
				address,
				lat: r.lat,
				lng: r.lng,
				lots: r.lots_total,
				lotsMain: r.lots_main,
				construction: r.construction,
				syndicType: r.syndic_type,
				syndicName: r.syndic_name,
				syndicSiret: r.syndic_siret,
				syndic: se
					? {
							siret: se.siret,
							name: se.name,
							address: fullAddr(se.address, se.postcode, se.city),
							lat: se.lat,
							lng: se.lng,
							inArea: se.lat !== null && se.lng !== null && areas.some((a) => areaContains(a, se.lat!, se.lng!)),
							inRegion: !!se.in_region,
							etat: se.etat
						}
					: null,
				buyerStatus: se ? 'resolved' : r.syndic_type === 'professionnel' ? 'unresolved' : 'none',
				mandate: r.mandate,
				mandateEnd: r.mandate_end,
				lastUpdate: r.last_update,
				areas: [...h.areas],
				matchKinds: [...h.kinds],
				contacts,
				prospect: p
			});
		}
	}
	let etabs: EtabHit[] = [];
	for (const h of etabHits.values()) {
		const r = h.row;
		if (r.lat === null || r.lng === null) continue;
		const pub = isPublicBuyer(r.naf, r.legal_form);
		if (opts.excludePublic && pub) continue;
		const address = fullAddr(r.address, r.postcode, r.city);
		if (!matchesText(`${r.name} ${r.brand ?? ''} ${address}`)) continue;
		const p = ann.get(`sirene:${r.siret}`) ?? null;
		if (!statusOk(p)) continue;
		const contacts = mergeContacts(contactMap.get(r.siret), p);
		if (opts.onlyWithContacts && !contacts?.phone && !contacts?.email) continue;
		const st = linkedStats.get(r.siret);
		etabs.push({
			type: 'etab',
			id: `e${r.id}`,
			siret: r.siret,
			siren: r.siren,
			name: r.name,
			brand: r.brand,
			category: r.category,
			naf: r.naf,
			publicBuyer: pub,
			employeesBand: r.employees_band,
			employeesYear: r.employees_year,
			isHq: !!r.is_hq,
			address,
			lat: r.lat,
			lng: r.lng,
			inArea: h.areas.size > 0,
			inRegion: !!r.in_region,
			linkedCopros: st?.copros ?? 0,
			linkedLots: st?.lots ?? 0,
			areas: [...h.areas],
			matchKinds: [...h.kinds],
			contacts,
			prospect: p
		});
	}

	const counts = {
		copro: copros.length,
		syndic: etabs.filter((e) => e.category === 'syndic').length,
		centre_affaires: etabs.filter((e) => e.category === 'centre_affaires').length,
		bureaux: etabs.filter((e) => e.category === 'bureaux').length,
		petits_bureaux: etabs.filter((e) => e.category === 'petits_bureaux').length
	};

	const contactScore = (c: ContactSummary | null) => (c?.phone && c?.email ? 3 : c?.phone || c?.email ? 2 : c?.website ? 1 : 0);
	const sortBy = opts.sortBy ?? 'default';
	if (sortBy === 'lots_asc') {
		copros.sort((a, b2) => (a.lots ?? 999999) - (b2.lots ?? 999999));
	} else if (sortBy === 'contacts_first') {
		copros.sort((a, b2) => contactScore(b2.contacts) - contactScore(a.contacts) || (b2.lots ?? 0) - (a.lots ?? 0));
		etabs.sort((a, b2) => contactScore(b2.contacts) - contactScore(a.contacts) || b2.linkedCopros - a.linkedCopros || a.name.localeCompare(b2.name));
	} else if (sortBy === 'syndic_portfolio') {
		copros.sort((a, b2) => (b2.syndicSiret ? linkedStats.get(b2.syndicSiret)?.copros ?? 0 : 0) - (a.syndicSiret ? linkedStats.get(a.syndicSiret)?.copros ?? 0 : 0) || (b2.lots ?? 0) - (a.lots ?? 0));
		etabs.sort((a, b2) => b2.linkedCopros - a.linkedCopros || b2.linkedLots - a.linkedLots || a.name.localeCompare(b2.name));
	} else {
		copros.sort((a, b2) => (b2.lots ?? 0) - (a.lots ?? 0));
		etabs.sort((a, b2) => b2.linkedCopros - a.linkedCopros || a.name.localeCompare(b2.name));
	}

	const withContacts = [...copros, ...etabs].filter((h) => h.contacts?.phone || h.contacts?.email).length;

	if (copros.length + etabs.length > limit) {
		truncated = true;
		copros = copros.slice(0, Math.max(0, limit - Math.min(etabs.length, limit / 2)));
		etabs = etabs.slice(0, limit - copros.length);
	}
	return {
		copros,
		etabs,
		truncated,
		counts,
		stats: {
			totalCoprosInArea,
			proSyndicCopros,
			hiddenWithoutSyndic,
			withContacts
		},
		sources: all(`SELECT source, label, source_date, imported_at, licence, scope, mapping_version FROM source_meta ORDER BY source`)
	};
}

/** All copropriétés of a syndic in the index (for the detail card). */
export function syndicPortfolio(siret: string) {
	return one<{ n: number; lots: number }>(`SELECT count(*) n, coalesce(sum(lots_total),0) lots FROM pub_copro WHERE syndic_siret = ?`, siret);
}
