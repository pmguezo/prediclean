// "Prospects near my round": straight-line shortlist, then road-based detour for the best few.
import { all } from './db/index.ts';
import { buildDay } from './round.ts';
import { getSettings } from './settings.ts';
import { ensureLegs, makeLoc, travelFn } from './geo/travel.ts';
import { bboxOfCircle } from '#lib/domain/geometry.ts';
import { estimateLeg, evaluateInsertions, haversineKm, simulateDay, type Stop } from '#lib/domain/schedule.ts';
import { addDays, isoWeekday, todayParis } from '#lib/domain/dates.ts';
import { ValidationError } from './settings.ts';

export interface NearHit {
	kind: 'copro' | 'etab';
	sourceId: string;
	name: string;
	address: string;
	lat: number;
	lng: number;
	lots: number | null;
	category: string;
	nearestStop: string;
	straightKm: number;
	estDetourMin: number;
	roadDetourMin: number | null;
	roadDetourMeters: number | null;
	uncertain: boolean;
	slot: string | null;
}

export async function nearRound(b: number, opts: { weekday: number; categories: string[]; maxKm: number; durationMin: number; onlyProSyndic?: boolean; minLots?: number }) {
	if (!(opts.weekday >= 1 && opts.weekday <= 7)) throw new ValidationError('Jour invalide.');
	const s = getSettings(b);
	let date = addDays(todayParis(), 1);
	while (isoWeekday(date) !== opts.weekday) date = addDays(date, 1);
	const ctx = buildDay(b, date, { settings: s });
	const visitStops = ctx.input.stops.filter((x) => x.kind === 'visit' && x.loc);
	if (visitStops.length === 0) throw new ValidationError('Aucun passage ce jour-là : choisissez un jour où vous avez déjà une tournée.');
	const km = Math.min(Math.max(0.3, opts.maxKm), 10);
	const seen = new Map<string, NearHit>();
	const ownSites = new Set(all<{ k: string }>(`SELECT printf('%.5f,%.5f', lat, lng) k FROM site WHERE business_id = ? AND lat IS NOT NULL`, b).map((r) => r.k));
	for (const st of visitStops) {
		const bb = bboxOfCircle(st.loc!.lat, st.loc!.lng, km);
		if (opts.categories.includes('copro')) {
			for (const r of all<{ rnic_id: string; name: string | null; address: string | null; city: string | null; lat: number; lng: number; lots_total: number | null; syndic_type: string | null }>(
				`SELECT c.rnic_id, c.name, c.address, c.city, c.lat, c.lng, c.lots_total, c.syndic_type FROM pub_copro_rtree t JOIN pub_copro c ON c.id = t.id
				 WHERE t.min_lng <= ? AND t.max_lng >= ? AND t.min_lat <= ? AND t.max_lat >= ?`,
				bb.maxLng, bb.minLng, bb.maxLat, bb.minLat
			)) {
				if (opts.onlyProSyndic && r.syndic_type !== 'professionnel') continue;
				if (opts.minLots && (r.lots_total ?? 0) < opts.minLots) continue;
				const d = haversineKm(st.loc!, r);
				if (d > km || ownSites.has(`${r.lat.toFixed(5)},${r.lng.toFixed(5)}`)) continue;
				const prev = seen.get(`rnic:${r.rnic_id}`);
				if (!prev || prev.straightKm > d)
					seen.set(`rnic:${r.rnic_id}`, { kind: 'copro', sourceId: r.rnic_id, name: r.name || r.address || r.rnic_id, address: [r.address, r.city].filter(Boolean).join(', '), lat: r.lat, lng: r.lng, lots: r.lots_total, category: 'copro', nearestStop: st.label, straightKm: d, estDetourMin: 0, roadDetourMin: null, roadDetourMeters: null, uncertain: true, slot: null });
			}
		}
		const etabCats = opts.categories.filter((c) => c !== 'copro');
		if (etabCats.length) {
			for (const r of all<{ siret: string; name: string; address: string | null; city: string | null; lat: number; lng: number; category: string }>(
				`SELECT e.siret, e.name, e.address, e.city, e.lat, e.lng, e.category FROM pub_etab_rtree t JOIN pub_etab e ON e.id = t.id
				 WHERE t.min_lng <= ? AND t.max_lng >= ? AND t.min_lat <= ? AND t.max_lat >= ? AND e.category IN (${etabCats.map(() => '?').join(',')})`,
				bb.maxLng, bb.minLng, bb.maxLat, bb.minLat, ...etabCats
			)) {
				const d = haversineKm(st.loc!, r);
				if (d > km) continue;
				const prev = seen.get(`sirene:${r.siret}`);
				if (!prev || prev.straightKm > d)
					seen.set(`sirene:${r.siret}`, { kind: 'etab', sourceId: r.siret, name: r.name, address: [r.address, r.city].filter(Boolean).join(', '), lat: r.lat, lng: r.lng, lots: null, category: r.category, nearestStop: st.label, straightKm: d, estDetourMin: 0, roadDetourMin: null, roadDetourMeters: null, uncertain: true, slot: null });
			}
		}
	}
	// straight-line cheapest insertion for every candidate (cheap, no network)
	const est = (from: { lat: number; lng: number; key: string }, to: { lat: number; lng: number; key: string }) => estimateLeg(from, to);
	const candidates = [...seen.values()];
	const base = simulateDay(ctx.input, est);
	const cand = (h: NearHit): Stop => ({ id: 'cand', kind: 'visit', label: h.name, loc: makeLoc(h.lat, h.lng, h.name), duration: opts.durationMin, windowStart: s.dayStart, windowEnd: s.dayEnd, status: 'proposed' });
	for (const h of candidates) {
		const r = evaluateInsertions(ctx.input, cand(h), est);
		const best = r.options.filter((o) => o.feasible).sort((a, b2) => a.deltaTravelMin - b2.deltaTravelMin)[0];
		h.estDetourMin = best ? best.deltaTravelMin : Infinity;
	}
	void base;
	const shortlist = candidates.filter((h) => Number.isFinite(h.estDetourMin)).sort((a, b2) => a.estDetourMin - b2.estDetourMin).slice(0, 8);
	// road-based detour for the shortlist only (bounded requests)
	const travel = travelFn(b);
	const pairs = shortlist.flatMap((h) => evaluateInsertions(ctx.input, cand(h), travel).options.flatMap((o) => o.newLegs.concat(o.displacedLeg ? [o.displacedLeg] : []).map((l) => ({ from: l.from, to: l.to }))));
	const fetched = await ensureLegs(b, pairs, 24, 7000);
	for (const h of shortlist) {
		const r = evaluateInsertions(ctx.input, cand(h), travel);
		const best = r.options.filter((o) => o.feasible).sort((a, b2) => a.deltaTravelMin - b2.deltaTravelMin)[0];
		if (best) {
			h.roadDetourMin = best.deltaTravelMin;
			h.roadDetourMeters = best.deltaMeters;
			h.uncertain = best.uncertain;
			h.slot = `entre ${best.prevLabel} et ${best.nextLabel}`;
		}
	}
	shortlist.sort((a, b2) => (a.roadDetourMin ?? a.estDetourMin) - (b2.roadDetourMin ?? b2.estDetourMin));
	return { date, candidates: candidates.length, shortlist, failedLegs: fetched.failed.length, round: visitStops.map((v) => ({ label: v.label, lat: v.loc!.lat, lng: v.loc!.lng })) };
}
