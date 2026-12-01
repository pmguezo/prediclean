// Builds the planned round (days, visits, legs) from contracts, exceptions,
// persisted visit state and settings. Used by the calendar, the simulator and forecasts.
import { all, one } from './db/index.ts';
import { getSettings, type Settings } from './settings.ts';
import { generateOccurrences, type ExceptionRule, type Recurrence } from '#lib/domain/recurrence.ts';
import { isoWeekday, type ISODate } from '#lib/domain/dates.ts';
import { orderDay, simulateDay, sortStops, type DayInput, type DaySchedule, type Stop, type TravelFn } from '#lib/domain/schedule.ts';
import { makeLoc, travelFn } from './geo/travel.ts';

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
	date: ISODate;
	originalDate: ISODate;
	moved: boolean;
	startOverride: number | null;
	visit: VisitRow | null;
	isScenario: boolean;
}

export function plannedVisits(businessId: number, from: ISODate, to: ISODate, scenarioId: number | null = null): PlannedVisit[] {
	const contracts = activeContracts(businessId, scenarioId);
	const ex = exceptionsFor(contracts.map((c) => c.id));
	const visits = all<VisitRow>(`SELECT * FROM visit WHERE business_id = ? AND date BETWEEN ? AND ?`, businessId, from, to);
	const vmap = new Map(visits.map((v) => [`${v.contract_id}|${v.date}`, v]));
	const out: PlannedVisit[] = [];
	for (const c of contracts) {
		const rec = JSON.parse(c.recurrence) as Recurrence;
		const occ = generateOccurrences(rec, { startDate: c.start_date, endDate: c.end_date }, from, to, ex.get(c.id) ?? []);
		for (const o of occ) {
			if (c.removedFrom !== undefined && c.removedFrom !== null && o.date >= c.removedFrom) continue;
			const v = vmap.get(`${c.id}|${o.date}`) ?? null;
			if (v?.status === 'cancelled') continue;
			out.push({
				key: `${c.id}|${o.date}`,
				contract: c,
				date: o.date,
				originalDate: o.originalDate,
				moved: o.moved,
				startOverride: o.startOverride,
				visit: v,
				isScenario: c.scenario_id !== null
			});
		}
	}
	// completed visits whose contract was archived later still count as actuals
	return out.sort((a, b) => a.date.localeCompare(b.date));
}

export interface DayContext {
	input: DayInput;
	visits: PlannedVisit[];
	unlocated: PlannedVisit[];
}

export function isWorkingDay(s: Settings, businessId: number, date: ISODate): { working: boolean; reason?: string } {
	if (!s.workingDays.includes(isoWeekday(date))) return { working: false, reason: 'Jour non travaillé dans vos réglages' };
	const off = one<{ label: string }>(
		`SELECT label FROM unavailability WHERE business_id = ? AND start_date <= ? AND end_date >= ? LIMIT 1`,
		businessId,
		date,
		date
	);
	if (off) return { working: false, reason: `Indisponible : ${off.label}` };
	return { working: true };
}

export function visitStop(p: PlannedVisit): Stop | null {
	const c = p.contract;
	if (c.site_lat === null || c.site_lng === null) return null;
	const locked = !!p.visit?.locked;
	let fixed: number | null = c.fixed_start;
	if (fixed === null && locked) fixed = p.visit?.planned_start ?? null;
	if (fixed === null) fixed = p.startOverride;
	return {
		id: `v:${p.key}`,
		kind: 'visit',
		label: c.label || c.site_name,
		loc: makeLoc(c.site_lat, c.site_lng, c.site_name),
		duration: c.duration_min,
		windowStart: c.window_start,
		windowEnd: c.window_end,
		fixedStart: fixed,
		locked: locked || c.fixed_start !== null,
		status: p.isScenario || c.status === 'proposed' ? 'proposed' : 'confirmed',
		plannedStart: p.visit?.planned_start ?? fixed ?? c.preferred_start ?? null,
		meta: { contractId: c.id, siteId: c.site_id, date: p.date, visitId: p.visit?.id ?? null, customer: c.customer_name, explicitOrder: (p.visit?.planned_start ?? null) !== null || c.preferred_start !== null }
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

export function buildDay(businessId: number, date: ISODate, opts: { scenarioId?: number | null; settings?: Settings; visits?: PlannedVisit[]; travel?: TravelFn } = {}): DayContext {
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
	const base = s.base ?? { label: 'Départ', lat: s.regionLat, lng: s.regionLng };
	const end = s.end ?? base;
	const w = isWorkingDay(s, businessId, date);
	const input: DayInput = {
		date,
		startLoc: makeLoc(base.lat, base.lng, base.label || 'Départ'),
		endLoc: makeLoc(end.lat, end.lng, end.label || 'Retour'),
		dayStart: s.dayStart,
		dayEnd: s.dayEnd,
		bufferMin: s.bufferMin,
		stops: [...stops, ...(hasVisits || w.working ? breakStops(s) : [])],
		working: w.working,
		offReason: w.reason
	};
	input.stops = stops.length > 1 ? orderDay(input, opts.travel ?? travelFn(businessId)) : sortStops(input.stops);
	return { input, visits, unlocated };
}

export function scheduleDay(businessId: number, date: ISODate, opts: { scenarioId?: number | null; travel?: TravelFn; settings?: Settings } = {}) {
	const ctx = buildDay(businessId, date, opts);
	const sched = simulateDay(ctx.input, opts.travel ?? travelFn(businessId));
	return { ...ctx, schedule: sched as DaySchedule };
}
