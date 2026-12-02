// Selling by syndic: rank a syndic's buildings by detour from the round, and price a combined
// proposal by recomputing the route with ALL the chosen buildings together (adding them one by
// one would count shared legs several times).
import { all, one } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { getSettings } from './settings.ts';
import { workerDays } from './round.ts';
import { ensureLegs, makeLoc, travelFn } from './geo/travel.ts';
import { assumptionsFrom } from './simulate.ts';
import { computePriceFloor } from '#lib/domain/pricing.ts';
import { evaluateInsertions, haversineKm, simulateDay, type DayInput, type Stop } from '#lib/domain/schedule.ts';
import { addDays, isoWeekday, todayParis, type ISODate } from '#lib/domain/dates.ts';

export interface BundleBuilding {
	rnicId: string;
	name: string;
	address: string;
	lat: number;
	lng: number;
	lots: number | null;
}

/** The syndic's buildings near the round on a weekday, ranked by estimated detour. */
export function syndicBuildings(b: number, siret: string, weekday: number, maxKm = 3) {
	const rows = all<{ rnic_id: string; name: string | null; address: string | null; city: string | null; lat: number | null; lng: number | null; lots_total: number | null }>(
		`SELECT rnic_id, name, address, city, lat, lng, lots_total FROM pub_copro WHERE syndic_siret = ? AND lat IS NOT NULL`,
		siret
	);
	let date = addDays(todayParis(), 1);
	while (isoWeekday(date) !== weekday) date = addDays(date, 1);
	const s = getSettings(b);
	const wd = workerDays(b, date, { settings: s })[0];
	const stops = wd?.ctx.input.stops.filter((x) => x.kind === 'visit' && x.loc) ?? [];
	const anchors = stops.length ? stops.map((x) => x.loc!) : [wd?.ctx.input.startLoc].filter(Boolean);
	return rows
		.map((r) => {
			const near = Math.min(...anchors.map((a) => haversineKm(a!, { lat: r.lat!, lng: r.lng! })));
			return { rnicId: r.rnic_id, name: r.name || r.address || r.rnic_id, address: [r.address, r.city].filter(Boolean).join(', '), lat: r.lat!, lng: r.lng!, lots: r.lots_total, nearestKm: Math.round(near * 10) / 10 };
		})
		.filter((r) => r.nearestKm <= maxKm)
		.sort((a, c) => a.nearestKm - c.nearestKm)
		.slice(0, 30);
}

export interface BundleResult {
	date: ISODate;
	buildings: { rnicId: string; name: string; start: number | null; feasible: boolean; floorCents: number | null; separateDetourMin: number }[];
	combined: { deltaTravelMin: number; deltaMeters: number; floorTotalCents: number; feasible: boolean; uncertain: boolean };
	separate: { deltaTravelMin: number; floorTotalCents: number };
	note: string;
}

/**
 * Insert all chosen buildings into the same day (cheapest feasible position each, in order of
 * proximity), then compare the combined route with the sum of separate insertions.
 */
export async function bundleQuote(b: number, siret: string, rnicIds: string[], opts: { weekday: number; durationMin: number; windowStart?: number; windowEnd?: number }): Promise<BundleResult> {
	if (!rnicIds.length || rnicIds.length > 8) throw new ValidationError('Choisissez de 1 à 8 immeubles.');
	if (!one(`SELECT 1 FROM pub_etab WHERE siret = ?`, siret)) throw new ValidationError('Syndic introuvable.');
	const rows = all<{ rnic_id: string; name: string | null; address: string | null; lat: number; lng: number }>(
		`SELECT rnic_id, name, address, lat, lng FROM pub_copro WHERE syndic_siret = ? AND rnic_id IN (${rnicIds.map(() => '?').join(',')}) AND lat IS NOT NULL`,
		siret, ...rnicIds
	);
	if (rows.length !== rnicIds.length) throw new ValidationError('Un immeuble n’est pas géré par ce syndic.');
	const s = getSettings(b);
	let date = addDays(todayParis(), 1);
	while (isoWeekday(date) !== opts.weekday) date = addDays(date, 1);
	const wd = workerDays(b, date, { settings: s })[0];
	if (!wd || !wd.ctx.input.working) throw new ValidationError('Ce jour n’est pas travaillé.');
	const travel = travelFn(b);
	const a = assumptionsFrom(s);
	const cand = (r: (typeof rows)[number]): Stop => ({
		id: `cand:${r.rnic_id}`,
		kind: 'visit',
		label: r.name || r.address || r.rnic_id,
		loc: makeLoc(r.lat, r.lng, r.name || r.rnic_id),
		duration: opts.durationMin,
		windowStart: opts.windowStart ?? s.dayStart,
		windowEnd: opts.windowEnd ?? s.dayEnd,
		status: 'proposed'
	});
	// fetch road legs between the chosen buildings and the round (bounded)
	const pts = [wd.ctx.input.startLoc, ...wd.ctx.input.stops.filter((x) => x.loc).map((x) => x.loc!), ...rows.map((r) => makeLoc(r.lat, r.lng))];
	const pairs = rows.flatMap((r) => pts.flatMap((p) => [{ from: p, to: makeLoc(r.lat, r.lng) }, { from: makeLoc(r.lat, r.lng), to: p }]));
	await ensureLegs(b, pairs, 24, 7000);
	const base: DayInput = wd.ctx.input;
	const baseSched = simulateDay(base, travel);
	const floor = (dt: number, dm: number) =>
		computePriceFloor(a, { deltaTravelMin: dt, deltaMeters: dm, onSiteMin: opts.durationMin, suppliesCents: s.defaultSuppliesCents }).floorCents;
	// separate: each building alone in the current round
	const separate = rows.map((r) => {
		const best = evaluateInsertions(base, cand(r), travel).options.filter((o) => o.feasible).sort((x, y) => x.deltaTravelMin - y.deltaTravelMin)[0];
		return { r, best };
	});
	// combined: insert them one after another into the growing day
	let day = base;
	const order = [...rows].sort((x, y) => (separate.find((q) => q.r === x)?.best?.deltaTravelMin ?? 999) - (separate.find((q) => q.r === y)?.best?.deltaTravelMin ?? 999));
	const placed = new Map<string, { start: number; feasible: boolean }>();
	for (const r of order) {
		const best = evaluateInsertions(day, cand(r), travel).options.filter((o) => o.feasible).sort((x, y) => x.deltaTravelMin - y.deltaTravelMin)[0];
		if (!best) {
			placed.set(r.rnic_id, { start: -1, feasible: false });
			continue;
		}
		day = { ...day, stops: best.schedule.items.map((i) => i.stop) };
		placed.set(r.rnic_id, { start: best.start, feasible: true });
	}
	const after = simulateDay(day, travel);
	const ok = rows.filter((r) => placed.get(r.rnic_id)?.feasible);
	const dT = after.travelMin - baseSched.travelMin;
	const dM = after.meters - baseSched.meters;
	// combined floor: shared detour split evenly across the buildings that fit
	const share = ok.length ? { t: dT / ok.length, m: dM / ok.length } : { t: 0, m: 0 };
	const perBuildingFloor = ok.length ? floor(share.t, share.m) : null;
	return {
		date,
		buildings: rows.map((r) => {
			const p = placed.get(r.rnic_id)!;
			const sep = separate.find((q) => q.r === r)!;
			return { rnicId: r.rnic_id, name: r.name || r.address || r.rnic_id, start: p.feasible ? p.start : null, feasible: p.feasible, floorCents: p.feasible ? perBuildingFloor : null, separateDetourMin: sep.best ? Math.round(sep.best.deltaTravelMin) : -1 };
		}),
		combined: { deltaTravelMin: dT, deltaMeters: dM, floorTotalCents: (perBuildingFloor ?? 0) * ok.length, feasible: ok.length === rows.length, uncertain: after.uncertainLegs > 0 },
		separate: {
			deltaTravelMin: separate.reduce((t, x) => t + (x.best?.deltaTravelMin ?? 0), 0),
			floorTotalCents: separate.reduce((t, x) => t + (x.best ? floor(x.best.deltaTravelMin, x.best.deltaMeters) : 0), 0)
		},
		note: 'Le trajet est recalculé avec tous les immeubles ensemble ; le détour commun est réparti à parts égales entre les immeubles retenus. Les détours séparés ne s’additionnent pas : ils comptent plusieurs fois les mêmes trajets.'
	};
}


/** True statement for messages: is there a confirmed visit near this point in the next two weeks? */
export function nearbyRound(b: number, lat: number, lng: number, maxKm = 1.5) {
	const from = todayParis();
	const vs = (await_free_plannedVisits(b, from, addDays(from, 13))).filter((v) => v.contract.site_lat !== null && v.contract.status === 'confirmed' && !v.isScenario);
	let best: { km: number; weekday: number; site: string } | null = null;
	for (const v of vs) {
		const km = haversineKm({ lat, lng }, { lat: v.contract.site_lat!, lng: v.contract.site_lng! });
		if (km <= maxKm && (!best || km < best.km)) best = { km, weekday: isoWeekday(v.date), site: v.contract.site_name };
	}
	return best;
}
import { plannedVisits as await_free_plannedVisits } from './round.ts';
