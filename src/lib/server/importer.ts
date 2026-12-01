// CSV import of existing customers, sites and recurring visits (parsed in the browser,
// geocoded and checked for duplicates here, committed in one transaction).
import { all, tx } from './db/index.ts';
import { createContract, createCustomer, createSite } from './records.ts';
import { geocode } from './geo/ign.ts';
import { haversineKm } from '#lib/domain/schedule.ts';
import { ValidationError } from './settings.ts';
import { todayParis } from '#lib/domain/dates.ts';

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
	startMin?: number | null;
	duration?: number | null;
	priceCents?: number | null;
	billing?: 'per_visit' | 'hourly' | 'monthly';
}

export function commitImport(b: number, rows: ImportRow[]) {
	if (rows.length > 300) throw new ValidationError('300 lignes au plus par import.');
	return tx(() => {
		const customers = new Map(all<{ id: number; name: string }>(`SELECT id, name FROM customer WHERE business_id = ?`, b).map((c) => [norm(c.name), c.id]));
		let nc = 0, ns = 0, nk = 0;
		for (const r of rows) {
			if (!r.site?.trim() && !r.address?.trim()) continue;
			let cid: number | null = null;
			if (r.customer?.trim()) {
				cid = customers.get(norm(r.customer)) ?? null;
				if (!cid) {
					cid = createCustomer(b, { name: r.customer, kind: r.kind || 'syndic', email: r.email || null, phone: r.phone || null, source: 'import' });
					customers.set(norm(r.customer), cid);
					nc++;
				}
			}
			const siteId = createSite(b, { customer_id: cid, name: r.site || r.address, address: r.address, lat: r.lat, lng: r.lng, geocode_status: r.lat === null ? 'failed' : r.geocodeStatus, source: 'import' });
			ns++;
			if (r.weekdays?.length && r.duration) {
				createContract(b, {
					site_id: siteId,
					recurrence: { kind: 'weekly', weekdays: r.weekdays, intervalWeeks: 1 },
					start_date: todayParis(),
					duration_min: r.duration,
					window_start: r.startMin ?? 360,
					window_end: r.startMin != null ? Math.min(1440, r.startMin + Math.max(r.duration, 60) + 60) : 1260,
					preferred_start: r.startMin ?? null,
					billing_mode: r.billing ?? 'per_visit',
					price_cents: r.priceCents ?? 0
				});
				nk++;
			}
		}
		return { customers: nc, sites: ns, contracts: nk };
	});
}
