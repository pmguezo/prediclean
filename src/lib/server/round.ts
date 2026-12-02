// Builds the planned round (days, visits, legs) from contracts, exceptions,
// persisted visit state and settings. Used by the calendar, the simulator and forecasts.
import { all, one } from './db/index.ts';
import { getSettings, type Settings } from './settings.ts';
import { generateOccurrences, type ExceptionRule } from '#lib/domain/recurrence.ts';
import { addDays, isoWeekday, type ISODate } from '#lib/domain/dates.ts';
import { planVersion, termsByContract, type Term } from './terms.ts';
import { availabilityResolver } from './availability.ts';
import type { Loc } from '#lib/domain/schedule.ts';
import { orderDay, simulateDay, sortStops, type DayInput, type DaySchedule, type Stop, type TravelFn } from '#lib/domain/schedule.ts';
import { makeLoc, travelEpoch, travelFn } from './geo/travel.ts';

export interface ContractRow {
	id: number;
	business_id: number;
	site_id: number;
	worker_id: number | null;
	scenario_id: number | null;
	status: string;
	label: string | null;
	recurrence: string;
	start_date: string;
	end_date: string | null;
	duration_min: number;
	window_start: number;
	window_end: number;
	fixed_start: number | null;
	preferred_start: number | null;
	billing_mode: 'per_visit' | 'hourly' | 'monthly';
	price_cents: number;
	supplies_cents: number | null;
	parking_cents: number;
	other_cents: number;
	quote_id: number | null;
	quote_line?: string;
	promoted_from: number | null;
	archived_at: string | null;
	// joined
	site_name: string;
	site_address: string;
	site_lat: number | null;
	site_lng: number | null;
	site_archived_at: string | null;
	customer_id: number | null;
	customer_name: string | null;
}

export interface VisitRow {
	id: number;
	contract_id: number;
	date: string;
	planned_start: number | null;
	locked: number;
	status: string;
	est_minutes: number | null;
	est_travel_min: number | null;
	est_meters: number | null;
	est_supplies_cents: number | null;
	est_revenue_cents: number | null;
	actual_minutes: number | null;
	actual_travel_min: number | null;
	actual_meters: number | null;
	actual_supplies_cents: number | null;
	actual_other_cents: number | null;
	actual_revenue_cents: number | null;
	note: string | null;
	earliest_start?: number | null;
	worker_id?: number | null;
	crew_id?: number | null;
	issue?: string | null;
	rates?: string | null;
}

const CONTRACT_SELECT = `
SELECT c.*, s.name AS site_name, s.address AS site_address, s.lat AS site_lat, s.lng AS site_lng, s.archived_at AS site_archived_at,
       s.customer_id, cu.name AS customer_name
FROM contract c JOIN site s ON s.id = c.site_id LEFT JOIN customer cu ON cu.id = s.customer_id`;

/** Contracts in effect: confirmed baseline, plus a scenario's additions minus its removals. */
export function activeContracts(businessId: number, scenarioId: number | null = null): (ContractRow & { removedFrom?: string | null })[] {
	const base = all<ContractRow>(
		`${CONTRACT_SELECT} WHERE c.business_id = ? AND c.scenario_id IS NULL AND c.status = 'confirmed' AND c.archived_at IS NULL ORDER BY c.id`,
		businessId
	);
	if (scenarioId === null) return base;
	const removals = all<{ contract_id: number; from_date: string | null }>(
		`SELECT contract_id, from_date FROM scenario_removal WHERE scenario_id = ?`,
		scenarioId
	);
	const removed = new Map(removals.map((r) => [r.contract_id, r.from_date]));
	const added = all<ContractRow>(
		`${CONTRACT_SELECT} WHERE c.business_id = ? AND c.scenario_id = ? AND c.archived_at IS NULL ORDER BY c.id`,
		businessId,
		scenarioId
	);
	return [
		...base.map((c) => (removed.has(c.id) ? { ...c, removedFrom: removed.get(c.id) ?? '0000-00-00' } : c)),
		...added
	];
}

export function contractById(businessId: number, id: number): ContractRow | undefined {
	return one<ContractRow>(`${CONTRACT_SELECT} WHERE c.business_id = ? AND c.id = ?`, businessId, id);
}

export function exceptionsFor(contractIds: number[]): Map<number, ExceptionRule[]> {
	const m = new Map<number, ExceptionRule[]>();
	if (contractIds.length === 0) return m;
	const rows = all<{ contract_id: number; date: string; kind: 'skip' | 'move'; new_date: string | null; new_start: number | null; note: string | null }>(
		`SELECT contract_id, date, kind, new_date, new_start, note FROM contract_exception WHERE contract_id IN (${contractIds.map(() => '?').join(',')})`,
		...contractIds
	);
	for (const r of rows) {
		const list = m.get(r.contract_id) ?? [];
		list.push({ date: r.date, kind: r.kind, newDate: r.new_date, newStart: r.new_start, note: r.note });
		m.set(r.contract_id, list);
	}
	return m;
}

export interface PlannedVisit {
	key: string;
	contract: ContractRow & { removedFrom?: string | null };
	/** terms in effect on the visit's original date */
	term: Term;
	date: ISODate;
	originalDate: ISODate;
	moved: boolean;
	startOverride: number | null;
	visit: VisitRow | null;
	isScenario: boolean;
	/** who delivers this visit: the visit's own assignee, else the term's, else the contract's */
	workerId: number | null;
	/** a crew delivering it (people travelling together), if any */
	crewId: number | null;
}

/** Term segments of one contract: [from, to] per term, clipped to the contract dates. */
export function termSegments(c: { start_date: string; end_date: string | null; removedFrom?: string | null }, terms: Term[]): { term: Term; from: ISODate; to: ISODate | null }[] {
	let end = c.end_date;
	if (c.removedFrom !== undefined && c.removedFrom !== null) {
		const r = addDays(c.removedFrom, -1);
		if (!end || r < end) end = r;
	}
	const out: { term: Term; from: ISODate; to: ISODate | null }[] = [];
	for (let i = 0; i < terms.length; i++) {
		const t = terms[i];
		const from = i === 0 ? c.start_date : t.effective_from < c.start_date ? c.start_date : t.effective_from;
		const nextFrom = terms[i + 1]?.effective_from;
		let to = nextFrom ? addDays(nextFrom, -1) : end;
		if (end && to && end < to) to = end;
		if (to && to < from) continue;
		out.push({ term: t, from, to });
	}
	return out;
}

export function plannedVisits(businessId: number, from: ISODate, to: ISODate, scenarioId: number | null = null, opts: { includeCancelled?: boolean } = {}): PlannedVisit[] {
	const contracts = activeContracts(businessId, scenarioId);
	const ids = contracts.map((c) => c.id);
	const ex = exceptionsFor(ids);
	const terms = termsByContract(ids, scenarioId);
	const visits = all<VisitRow>(`SELECT * FROM visit WHERE business_id = ? AND date BETWEEN ? AND ?`, businessId, from, to);
	const vmap = new Map(visits.map((v) => [`${v.contract_id}|${v.date}`, v]));
	const out: PlannedVisit[] = [];
	for (const c of contracts) {
		const cTerms = terms.get(c.id);
		if (!cTerms?.length) continue;
		for (const seg of termSegments(c, cTerms)) {
			if (seg.to && seg.to < addDays(from, -31)) continue;
			if (seg.from > addDays(to, 31)) continue;
			const occ = generateOccurrences(seg.term.recurrence, { startDate: seg.from, endDate: seg.to, anchor: seg.term.anchor_date }, from, to, ex.get(c.id) ?? []);
			for (const o of occ) {
				const v = vmap.get(`${c.id}|${o.date}`) ?? null;
				if (v?.status === 'cancelled' && !opts.includeCancelled) continue;
				out.push({
					key: `${c.id}|${o.date}`,
					contract: c,
					term: seg.term,
					date: o.date,
					originalDate: o.originalDate,
					moved: o.moved,
					startOverride: o.startOverride,
					visit: v,
					isScenario: c.scenario_id !== null,
					workerId: v?.worker_id ?? seg.term.worker_id ?? c.worker_id ?? null,
					crewId: v?.crew_id ?? (v?.worker_id ? null : (seg.term.crew_id ?? null))
				});
			}
		}
	}
	return out.sort((a, b) => a.date.localeCompare(b.date) || a.contract.id - b.contract.id);
}

export interface DayContext {
	input: DayInput;
	visits: PlannedVisit[];
	unlocated: PlannedVisit[];
}

/** Availability for a date (owner by default): weekly pattern, overrides, absences. */
export function isWorkingDay(s: Settings, businessId: number, date: ISODate, workerId: number | null = null): { working: boolean; reason?: string } {
	const a = availabilityFor(businessId, s)(workerId, date);
	return { working: a.working, reason: a.reason };
}

// The availability resolver is reused while the plan version is unchanged (rules, overrides,
// absences and settings all bump it).
const availMemo = new Map<number, { pv: number; settingsAt: string; fn: ReturnType<typeof availabilityResolver> }>();
export function availabilityFor(b: number, s?: Settings) {
	const pv = planVersion(b);
	const settings = s ?? getSettings(b);
	const hit = availMemo.get(b);
	if (hit && hit.pv === pv && hit.settingsAt === settings.updatedAt) return hit.fn;
	const fn = availabilityResolver(b, settings);
	availMemo.set(b, { pv, settingsAt: settings.updatedAt, fn });
	return fn;
}

/** Unavailable periods between working intervals ("coupures"). Long ones send the worker back to base. */
export function gapBlocks(intervals: { start: number; end: number }[], home: Loc): Stop[] {
	const out: Stop[] = [];
	for (let i = 1; i < intervals.length; i++) {
		const a = intervals[i - 1].end;
		const b = intervals[i].start;
		if (b <= a) continue;
		const goesHome = b - a >= 90;
		out.push({
			id: `block:${i}`,
			kind: 'break',
			label: goesHome ? 'Coupure (retour au départ)' : 'Coupure',
			loc: goesHome ? home : undefined,
			duration: b - a,
			windowStart: a,
			windowEnd: b,
			fixedStart: a,
			plannedStart: a,
			meta: { block: true }
		});
	}
	return out;
}

export function visitStop(p: PlannedVisit): Stop | null {
	const c = p.contract;
	const t = p.term;
	if (c.site_lat === null || c.site_lng === null) return null;
	const locked = !!p.visit?.locked;
	let fixed: number | null = t.fixed_start;
	if (fixed === null && locked) fixed = p.visit?.planned_start ?? null;
	if (fixed === null) fixed = p.startOverride;
	return {
		id: `v:${p.key}`,
		kind: 'visit',
		label: c.label || c.site_name,
		loc: makeLoc(c.site_lat, c.site_lng, c.site_name),
		duration: t.duration_min,
		windowStart: t.window_start,
		windowEnd: t.window_end,
		fixedStart: fixed,
		earliestStart: fixed === null ? (p.visit?.earliest_start ?? null) : null,
		locked: locked || t.fixed_start !== null,
		status: p.isScenario || c.status === 'proposed' || t.scenario ? 'proposed' : 'confirmed',
		plannedStart: p.visit?.planned_start ?? fixed ?? t.preferred_start ?? null,
		meta: { contractId: c.id, siteId: c.site_id, date: p.date, visitId: p.visit?.id ?? null, customer: c.customer_name, explicitOrder: (p.visit?.planned_start ?? null) !== null || t.preferred_start !== null }
	};
}

export function breakStops(s: Settings): Stop[] {
	return s.breaks.map((b, i) => ({
		id: `break:${i}`,
		kind: 'break' as const,
		label: b.label,
		duration: b.duration,
		windowStart: b.start,
		windowEnd: b.end,
		plannedStart: b.start
	}));
}

// Day orders are memoised: the cheapest-insertion order is O(n²) day simulations and the
// calendar, forecasts and simulator rebuild the same days. The key covers every input of the
// order (stops and their constraints, locations, day bounds, buffer) plus the travel epoch.
const orderMemo = new Map<string, string[]>();
function memoOrder(b: number, input: DayInput, travel: TravelFn): Stop[] {
	// identify stops by contract (not by date) so that identical weekdays share one order
	const ident = (s: Stop) => (s.meta?.contractId !== undefined ? `c${s.meta.contractId}` : s.id);
	const idents = input.stops.map(ident);
	if (new Set(idents).size !== idents.length) return orderDay(input, travel);
	const sig = input.stops
		.map((s) => `${ident(s)}:${s.loc?.key ?? ''}:${s.duration}:${s.windowStart}-${s.windowEnd}:${s.fixedStart ?? ''}:${s.plannedStart ?? ''}:${s.meta?.explicitOrder ? 1 : 0}`)
		.sort()
		.join('|');
	const key = `${b}|${travelEpoch}|${input.startLoc.key}|${input.endLoc.key}|${input.dayStart}-${input.dayEnd}|${input.bufferMin}|${sig}`;
	const hit = orderMemo.get(key);
	if (hit) {
		const byId = new Map(input.stops.map((s) => [ident(s), s]));
		return hit.map((id) => byId.get(id)!);
	}
	const order = orderDay(input, travel);
	if (orderMemo.size > 20000) orderMemo.clear();
	orderMemo.set(key, order.map(ident));
	return order;
}

export function buildDay(
	businessId: number,
	date: ISODate,
	opts: { scenarioId?: number | null; settings?: Settings; visits?: PlannedVisit[]; travel?: TravelFn; workerId?: number | null } = {}
): DayContext {
	const s = opts.settings ?? getSettings(businessId);
	const visits = opts.visits ?? plannedVisits(businessId, date, date, opts.scenarioId ?? null).filter((v) => v.date === date);
	const stops: Stop[] = [];
	const unlocated: PlannedVisit[] = [];
	for (const v of visits) {
		const st = visitStop(v);
		if (st) stops.push(st);
		else unlocated.push(v);
	}
	const hasVisits = stops.length > 0;
	const w = availabilityFor(businessId, s)(opts.workerId ?? null, date);
	const startLoc = makeLoc(w.start.lat, w.start.lng, w.start.label || 'Départ');
	const endLoc = makeLoc(w.end.lat, w.end.lng, w.end.label || 'Retour');
	const breaks = w.working ? w.breaks : s.breaks;
	const input: DayInput = {
		date,
		startLoc,
		endLoc,
		dayStart: w.working ? w.intervals[0].start : s.dayStart,
		dayEnd: w.working ? w.intervals[w.intervals.length - 1].end : s.dayEnd,
		bufferMin: s.bufferMin,
		stops: [...stops, ...(hasVisits || w.working ? breaks.map((b, i) => ({ id: `break:${i}`, kind: 'break' as const, label: b.label, duration: b.duration, windowStart: b.start, windowEnd: b.end, plannedStart: b.start })) : []), ...(w.working ? gapBlocks(w.intervals, endLoc) : [])],
		working: w.working,
		offReason: w.reason
	};
	input.stops = stops.length > 1 ? memoOrder(businessId, input, opts.travel ?? travelFn(businessId)) : sortStops(input.stops);
	return { input, visits, unlocated };
}

export function scheduleDay(businessId: number, date: ISODate, opts: { scenarioId?: number | null; travel?: TravelFn; settings?: Settings; workerId?: number | null } = {}) {
	const ctx = buildDay(businessId, date, opts);
	const sched = simulateDay(ctx.input, opts.travel ?? travelFn(businessId));
	return { ...ctx, schedule: sched as DaySchedule };
}


/**
 * One day context per person who works individual rounds (subcontractors and crew routes are
 * not candidates for inserting a new visit). Solo businesses get exactly one context, as before.
 */
export function workerDays(b: number, date: ISODate, opts: { scenarioId?: number | null; settings?: Settings; travel?: TravelFn } = {}) {
	const workers = all<{ id: number; name: string; kind: string; is_owner: number }>(
		`SELECT id, name, kind, is_owner FROM worker WHERE business_id = ? AND active = 1 AND kind != 'subcontractor' ORDER BY is_owner DESC, id`,
		b
	);
	if (workers.length <= 1) {
		const ctx = buildDay(b, date, { scenarioId: opts.scenarioId ?? null, settings: opts.settings, travel: opts.travel });
		return [{ workerId: workers[0]?.id ?? null, name: workers[0]?.name ?? 'Vous', ctx }];
	}
	const owner = workers.find((w) => w.is_owner)?.id ?? null;
	const visits = plannedVisits(b, date, date, opts.scenarioId ?? null).filter((v) => v.date === date && !v.crewId);
	return workers.map((w) => ({
		workerId: w.id,
		name: w.name,
		ctx: buildDay(b, date, { scenarioId: opts.scenarioId ?? null, settings: opts.settings, travel: opts.travel, workerId: w.id, visits: visits.filter((v) => (v.workerId ?? owner) === w.id) })
	}));
}
