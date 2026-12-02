// CSV import of existing customers, sites and recurring visits (parsed in the browser,
// geocoded and checked for duplicates here, committed in one transaction).
import { all, tx } from './db/index.ts';
import { createContract, createCustomer, createSite } from './records.ts';
import { geocode } from './geo/ign.ts';
import { haversineKm } from '#lib/domain/schedule.ts';
import { ValidationError } from './settings.ts';
import { isValidDate, todayParis } from '#lib/domain/dates.ts';

export const norm = (s: string) =>
	s
		.toLowerCase()
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/\b(bis|ter)\b/g, '')
		.replace(/[^a-z0-9]+/g, ' ')
		.replace(/\b(rue|r|avenue|av|boulevard|bd|place|pl|allee|impasse|imp|chemin|quai|cours)\b/g, '')
		.replace(/\s+/g, ' ')
		.trim();

export async function geocodeRows(b: number, rows: { address: string }[]) {
	const existing = all<{ id: number; name: string; address: string; lat: number | null; lng: number | null }>(
		`SELECT id, name, address, lat, lng FROM site WHERE business_id = ? AND archived_at IS NULL`,
		b
	);
	const out = [];
	for (const r of rows.slice(0, 300)) {
		let g: { status: string; label: string | null; lat: number | null; lng: number | null; score: number | null; reason: string | null } = {
			status: 'failed', label: null, lat: null, lng: null, score: null, reason: null
		};
		if (r.address?.trim()) {
			try {
				const res = await geocode(r.address, { limit: 3 });
				const c = res.candidates[0];
				g = c ? { status: res.status, label: c.label, lat: c.lat, lng: c.lng, score: c.score, reason: res.reason ?? null } : { ...g, reason: res.reason ?? 'Adresse introuvable' };
			} catch (e) {
				g = { ...g, status: 'unavailable', reason: (e as Error).message };
			}
		} else g.reason = 'Adresse vide';
		const n = norm(g.label ?? r.address ?? '');
		const dup = existing.find(
			(s) => (n && norm(s.address) === n) || (g.lat !== null && s.lat !== null && haversineKm({ lat: g.lat, lng: g.lng! }, { lat: s.lat, lng: s.lng! }) < 0.025)
		);
		out.push({ ...g, duplicateOf: dup ? { id: dup.id, name: dup.name, address: dup.address } : null });
	}
	return out;
}

export interface ImportRow {
	customer: string;
	kind?: string;
	email?: string;
	phone?: string;
	site: string;
	address: string;
	lat: number | null;
	lng: number | null;
	geocodeStatus: string;
	weekdays?: number[];
	intervalWeeks?: number | null;
	startMin?: number | null;
	duration?: number | null;
	/** null/undefined: price to be defined (never zero) */
	priceCents?: number | null;
	free?: boolean;
	billing?: 'per_visit' | 'hourly' | 'monthly';
	proration?: 'full' | 'calendar_days' | 'scheduled_visits';
	startDate?: string | null;
	endDate?: string | null;
	/** import this row even though it looks like an existing site */
	allowDuplicate?: boolean;
	/** attach the contract to this existing site instead of creating one */
	useSiteId?: number | null;
}

function findDuplicate(sites: { id: number; name: string; address: string; lat: number | null; lng: number | null }[], r: ImportRow) {
	const n = norm(r.address ?? '');
	return (
		sites.find(
			(s) => (n && norm(s.address) === n) || (r.lat !== null && r.lng !== null && s.lat !== null && s.lng !== null && haversineKm({ lat: r.lat, lng: r.lng }, { lat: s.lat, lng: s.lng }) < 0.025)
		) ?? null
	);
}

/**
 * Commit an import in one transaction. Duplicates are re-checked here against the database
 * (and rows earlier in the same file): a duplicate is skipped unless the row says otherwise.
 */
export function commitImport(b: number, rows: ImportRow[]) {
	if (rows.length > 300) throw new ValidationError('300 lignes au plus par import.');
	return tx(() => {
		const customers = new Map(all<{ id: number; name: string }>(`SELECT id, name FROM customer WHERE business_id = ?`, b).map((c) => [norm(c.name), c.id]));
		const sites = all<{ id: number; name: string; address: string; lat: number | null; lng: number | null }>(
			`SELECT id, name, address, lat, lng FROM site WHERE business_id = ? AND archived_at IS NULL`,
			b
		);
		let nc = 0, ns = 0, nk = 0, missingPrice = 0;
		const skipped: { row: number; reason: string; duplicateOf: { id: number; name: string } | null }[] = [];
		rows.forEach((r, i) => {
			const line = i + 1;
			if (!r.site?.trim() && !r.address?.trim()) return;
			if (r.startDate && !isValidDate(r.startDate)) throw new ValidationError(`Ligne ${line} : date de début invalide (attendu AAAA-MM-JJ).`);
			if (r.endDate && (!isValidDate(r.endDate) || (r.startDate && r.endDate < r.startDate))) throw new ValidationError(`Ligne ${line} : date de fin invalide.`);
			let siteId: number | null = null;
			if (r.useSiteId) {
				if (!sites.some((s) => s.id === r.useSiteId)) throw new ValidationError(`Ligne ${line} : site existant introuvable.`);
				siteId = r.useSiteId;
			} else {
				const dup = findDuplicate(sites, r);
				if (dup && !r.allowDuplicate) {
					skipped.push({ row: line, reason: 'Ce site existe déjà', duplicateOf: { id: dup.id, name: dup.name } });
					return;
				}
				let cid: number | null = null;
				if (r.customer?.trim()) {
					cid = customers.get(norm(r.customer)) ?? null;
					if (!cid) {
						cid = createCustomer(b, { name: r.customer, kind: r.kind || 'syndic', email: r.email || null, phone: r.phone || null, source: 'import' });
						customers.set(norm(r.customer), cid);
						nc++;
					}
				}
				siteId = createSite(b, { customer_id: cid, name: r.site || r.address, address: r.address, lat: r.lat, lng: r.lng, geocode_status: r.lat === null ? 'failed' : r.geocodeStatus, source: 'import' });
				sites.push({ id: siteId, name: r.site || r.address, address: r.address, lat: r.lat, lng: r.lng });
				ns++;
			}
			if (r.weekdays?.length && r.duration) {
				const price = r.free ? 0 : (r.priceCents ?? null);
				if (price === null) missingPrice++;
				try {
					createContract(b, {
						site_id: siteId,
						recurrence: { kind: 'weekly', weekdays: r.weekdays, intervalWeeks: r.intervalWeeks ?? 1 },
						start_date: r.startDate || todayParis(),
						end_date: r.endDate || null,
						duration_min: r.duration,
						window_start: r.startMin ?? 360,
						window_end: r.startMin != null ? Math.min(1440, r.startMin + Math.max(r.duration, 60) + 60) : 1260,
						preferred_start: r.startMin ?? null,
						billing_mode: r.billing ?? 'per_visit',
						price_cents: price,
						price_status: r.free ? 'free' : price === null ? 'missing' : 'set',
						proration: r.proration ?? 'full',
						term_source: 'import',
						term_provenance: 'Import de tableau'
					});
				} catch (e) {
					if (e instanceof ValidationError) throw new ValidationError(`Ligne ${line} : ${e.message}`);
					throw e;
				}
				nk++;
			}
		});
		return { customers: nc, sites: ns, contracts: nk, missingPrice, skipped };
	});
}
