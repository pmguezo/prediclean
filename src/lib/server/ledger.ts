// The ledger: one economic record per visit over a period, for the plan (or a scenario) and the
// actuals, built from the real routed days of each person. Shared by Pilotage, the portfolio,
// scenarios and exports, so every view agrees on the same figures.
//
// Allocation rule for shared route costs (inspectable, exact): each person's day — travel minutes
// and kilometres, journey home included — is split across that day's visits in proportion to each
// visit's standalone round trip (base → site → base), with largest remainders so the parts add up
// exactly to the day. Fixed costs are allocated per owner hour and per visit (profile rule).
import { all } from './db/index.ts';
import { getSettings } from './settings.ts';
import { buildDay, type PlannedVisit } from './round.ts';
import { travelFn } from './geo/travel.ts';
import { recogniseRevenue, visitsForRevenue } from './revenue.ts';
import { simulateDay, type TravelFn } from '#lib/domain/schedule.ts';
import { splitByWeights } from './dayclose.ts';
import { econProfileAt, profileDataAt } from './econ.ts';
import { jobEconomics, type EconProfile } from '#lib/domain/economics.ts';
import { makeLoc, travelEpoch } from './geo/travel.ts';
import { planVersion } from './terms.ts';
import { availabilityFor } from './round.ts';
import { minutesToHHMM, todayParis, type ISODate } from '#lib/domain/dates.ts';
import type { PriceStatus } from './terms.ts';

export interface WorkerInfo {
	id: number;
	name: string;
	kind: 'owner' | 'employee' | 'subcontractor';
	hourly_cost_cents: number | null;
	visit_rate_cents: number | null;
	coordination_min: number;
	paid_hours_week: number | null;
}

export function workersOf(b: number): Map<number, WorkerInfo> {
	return new Map(
		all<WorkerInfo>(`SELECT id, name, kind, hourly_cost_cents, visit_rate_cents, coordination_min, paid_hours_week FROM worker WHERE business_id = ?`, b).map((w) => [w.id, w])
	);
}

export interface LedgerRecord {
	key: string;
	date: ISODate;
	contractId: number;
	siteId: number;
	site: string;
	customerId: number | null;
	customer: string | null;
	workerId: number | null;
	crewId: number | null;
	workerKind: WorkerInfo['kind'];
	state: 'done' | 'partial' | 'missed' | 'planned' | 'past_unrecorded';
	revenueCents: number | null;
	/** revenue the plan expected for this visit (kept for past visits never recorded) */
	plannedRevenueCents: number | null;
	billingMode: 'per_visit' | 'hourly' | 'monthly';
	priceStatus: PriceStatus;
	siteMin: number;
	travelMin: number;
	meters: number;
	ownerMinutes: number;
	employeeMinutes: number;
	employeeCostCents: number;
	subcontractCents: number;
	suppliesCents: number;
	otherCents: number;
	vehicleCents: number;
	turnoverChargesCents: number;
	fixedShareCents: number;
	ownerTargetCents: number;
	/** what each figure rests on */
	basis: { revenue: 'actual' | 'estimated' | 'allocated'; time: 'actual' | 'estimated'; rates: 'frozen' | 'dated' };
	scenario: boolean;
}

export interface DayRoute {
	date: ISODate;
	/** the person (or crew driver) whose availability and base frame the day */
	workerId: number | null;
	crewId: number | null;
	/** people mobilised for the whole route (one for a person, all members for a crew) */
	members: number[];
	visits: PlannedVisit[];
	travelMin: number;
	meters: number;
	siteMin: number;
	returnMin: number;
	depart: number;
	returnAt: number;
	feasible: boolean;
	conflicts: string[];
}

export interface CrewInfo {
	id: number;
	name: string;
	driver: number | null;
	vehicleId: number | null;
	members: number[];
	meeting: { label: string; lat: number; lng: number } | null;
}

export function crewsOf(b: number): Map<number, CrewInfo> {
	const rows = all<{ id: number; name: string; driver_worker_id: number | null; vehicle_id: number | null; meeting_label: string | null; meeting_lat: number | null; meeting_lng: number | null }>(
		`SELECT id, name, driver_worker_id, vehicle_id, meeting_label, meeting_lat, meeting_lng FROM crew WHERE business_id = ? AND active = 1`,
		b
	);
	const members = all<{ crew_id: number; worker_id: number }>(`SELECT m.crew_id, m.worker_id FROM crew_member m JOIN crew c ON c.id = m.crew_id WHERE c.business_id = ?`, b);
	return new Map(
		rows.map((r) => [
			r.id,
			{
				id: r.id,
				name: r.name,
				driver: r.driver_worker_id,
				vehicleId: r.vehicle_id,
				members: members.filter((m) => m.crew_id === r.id).map((m) => m.worker_id),
				meeting: r.meeting_lat !== null && r.meeting_lng !== null ? { label: r.meeting_label ?? 'Point de rendez-vous', lat: r.meeting_lat, lng: r.meeting_lng } : null
			}
		])
	);
}

/**
 * Group a period's visits by resource (a person or a crew) and day, and route each group.
 * Subcontracted visits are not routed. A crew travels once in one vehicle; every member must be
 * available for the whole route, and nobody can be on two routes at the same time.
 */
export function routeDays(b: number, visits: PlannedVisit[], scenarioId: number | null, travel?: TravelFn): DayRoute[] {
	const s = getSettings(b);
	const t = travel ?? travelFn(b);
	const workers = workersOf(b);
	const crews = crewsOf(b);
	const avail = availabilityFor(b, s);
	const owner = [...workers.values()].find((w) => w.kind === 'owner')?.id ?? null;
	const groups = new Map<string, PlannedVisit[]>();
	for (const v of visits) {
		const k = v.crewId && crews.has(v.crewId) ? `${v.date}|c${v.crewId}` : `${v.date}|w${v.workerId ?? owner ?? ''}`;
		groups.set(k, [...(groups.get(k) ?? []), v]);
	}
	const out: DayRoute[] = [];
	for (const [k, vs] of [...groups.entries()].sort(([a], [c]) => a.localeCompare(c))) {
		const [date, r] = k.split('|');
		if (r.startsWith('c')) {
			const crew = crews.get(Number(r.slice(1)))!;
			const driver = crew.driver ?? crew.members[0] ?? owner;
			const ctx = buildDay(b, date, { settings: s, visits: vs, scenarioId, workerId: driver });
			if (crew.meeting) {
				ctx.input.startLoc = makeLoc(crew.meeting.lat, crew.meeting.lng, crew.meeting.label);
				ctx.input.endLoc = ctx.input.startLoc;
			}
			const sched = simulateDay(ctx.input, t);
			const conflicts = sched.conflicts.map((c) => c.message);
			if (!crew.driver || !workers.has(crew.driver)) conflicts.push(`${crew.name} : aucun conducteur désigné.`);
			for (const m of crew.members) {
				const a = avail(m, date);
				const ok = a.working && a.intervals.some((iv) => iv.start <= sched.depart && iv.end >= sched.returnAt);
				if (!ok) conflicts.push(`${workers.get(m)?.name ?? 'Un membre'} (${crew.name}) n’est pas disponible de ${minutesToHHMM(sched.depart)} à ${minutesToHHMM(sched.returnAt)}.`);
			}
			out.push({ date, workerId: driver, crewId: crew.id, members: crew.members, visits: vs, travelMin: sched.travelMin, meters: sched.meters, siteMin: sched.siteMin, returnMin: sched.legOut?.minutes ?? 0, depart: sched.depart, returnAt: sched.returnAt, feasible: conflicts.length === 0, conflicts });
			continue;
		}
		const wid = r.length > 1 ? Number(r.slice(1)) : null;
		const kind = wid !== null ? (workers.get(wid)?.kind ?? 'owner') : 'owner';
		if (kind === 'subcontractor') {
			out.push({ date, workerId: wid, crewId: null, members: wid ? [wid] : [], visits: vs, travelMin: 0, meters: 0, siteMin: vs.reduce((x, v) => x + v.term.duration_min, 0), returnMin: 0, depart: 0, returnAt: 0, feasible: true, conflicts: [] });
			continue;
		}
		const ctx = buildDay(b, date, { settings: s, visits: vs, scenarioId, workerId: wid });
		const sched = simulateDay(ctx.input, t);
		out.push({
			date,
			workerId: wid,
			crewId: null,
			members: wid !== null ? [wid] : [],
			visits: vs,
			travelMin: sched.travelMin,
			meters: sched.meters,
			siteMin: sched.siteMin,
			returnMin: sched.legOut?.minutes ?? 0,
			depart: sched.depart,
			returnAt: sched.returnAt,
			feasible: sched.feasible,
			conflicts: sched.conflicts.map((c) => c.message)
		});
	}
	// nobody on two routes at once (a person's own round and a crew round, or two crews)
	const byPersonDay = new Map<string, DayRoute[]>();
	for (const d of out) {
		if (!d.visits.length || d.depart === d.returnAt) continue;
		for (const m of d.members) byPersonDay.set(`${m}|${d.date}`, [...(byPersonDay.get(`${m}|${d.date}`) ?? []), d]);
	}
	for (const [key, ds] of byPersonDay) {
		if (ds.length < 2) continue;
		const sorted = [...ds].sort((x, y) => x.depart - y.depart);
		for (let i = 1; i < sorted.length; i++) {
			if (sorted[i].depart < sorted[i - 1].returnAt) {
				const who = workers.get(Number(key.split('|')[0]))?.name ?? 'Une personne';
				const msg = `${who} serait à deux endroits : ${minutesToHHMM(sorted[i - 1].depart)}–${minutesToHHMM(sorted[i - 1].returnAt)} et ${minutesToHHMM(sorted[i].depart)}–${minutesToHHMM(sorted[i].returnAt)}.`;
				for (const d of [sorted[i - 1], sorted[i]]) {
					d.conflicts.push(msg);
					d.feasible = false;
				}
			}
		}
	}
	return out;
}

/**
 * Ledger for [from, to]. Closed visits use their recorded actuals and frozen rates; planned visits use
 * the dated terms and assumptions. A past visit never recorded stays "past_unrecorded" (not earned).
 */
// Ledger results are memoised on everything they depend on: the plan version (baseline data,
// assumptions, availability), the scenario's own changes, the travel epoch and "today".
const ledgerMemo = new Map<string, ReturnType<typeof computeLedger>>();
function scenarioSignature(scenarioId: number | null): string {
	if (!scenarioId) return '-';
	const r = all<{ s: string }>(
		`SELECT (SELECT count(*) || ':' || ifnull(max(rowid), 0) FROM scenario_term WHERE scenario_id = ?) || '/' ||
		        (SELECT count(*) || ':' || ifnull(max(id), 0) FROM contract WHERE scenario_id = ?) || '/' ||
		        (SELECT count(*) || ':' || ifnull(max(id), 0) FROM scenario_change WHERE scenario_id = ?) || '/' ||
		        (SELECT count(*) FROM scenario_removal WHERE scenario_id = ?) || '/' ||
		        (SELECT ifnull(group_concat(contract_id || '@' || ifnull(from_date, '')), '') FROM scenario_removal WHERE scenario_id = ?) || '/' ||
		        (SELECT ifnull(group_concat(effective_from || length(data)), '') FROM scenario_term WHERE scenario_id = ?) s`,
		scenarioId, scenarioId, scenarioId, scenarioId, scenarioId, scenarioId
	);
	return r[0]?.s ?? '?';
}

export function ledger(b: number, from: ISODate, to: ISODate, scenarioId: number | null = null, opts: { today?: ISODate; travel?: TravelFn } = {}) {
	const today = opts.today ?? todayParis();
	if (opts.travel) return computeLedger(b, from, to, scenarioId, today, opts.travel);
	const key = `${b}|${from}|${to}|${scenarioId ?? ''}|${today}|${planVersion(b)}|${travelEpoch}|${scenarioSignature(scenarioId)}`;
	const hit = ledgerMemo.get(key);
	if (hit) return hit;
	const r = computeLedger(b, from, to, scenarioId, today, undefined);
	if (ledgerMemo.size > 40) ledgerMemo.delete(ledgerMemo.keys().next().value!);
	ledgerMemo.set(key, r);
	return r;
}

function computeLedger(b: number, from: ISODate, to: ISODate, scenarioId: number | null, today: ISODate, travel: TravelFn | undefined) {
	const opts = { travel };
	const { all: allVisits, inPeriod } = visitsForRevenue(b, from, to, scenarioId);
	const { perVisit, lines } = recogniseRevenue(b, allVisits, from, to, scenarioId);
	const workers = workersOf(b);
	const owner = [...workers.values()].find((w) => w.kind === 'owner')?.id ?? null;
	const avail = availabilityFor(b);
	const profiles = new Map<string, EconProfile>();
	const profileFor = (d: ISODate) => {
		const m = d.slice(0, 7);
		let p = profiles.get(d) ?? profiles.get(m);
		if (!p) {
			p = econProfileAt(b, d);
			profiles.set(d, p);
		}
		return p;
	};
	const days = routeDays(b, inPeriod, scenarioId, opts.travel);
	const records: LedgerRecord[] = [];
	const supplyDefault = getSettings(b).defaultSuppliesCents;
	for (const day of days) {
		const wid = day.workerId;
		const w = wid !== null ? workers.get(wid) : undefined;
		const kind: WorkerInfo['kind'] = day.crewId ? 'employee' : (w?.kind ?? 'owner');
		const crewMembers = day.crewId ? day.members.map((m) => workers.get(m)).filter((x): x is WorkerInfo => !!x) : [];
		const base = avail(wid, day.date).start;
		const baseLoc = makeLoc(base.lat, base.lng);
		// standalone round trip weights (straight-line, deterministic and inspectable)
		const weights = day.visits.map((v) => {
			if (v.contract.site_lat === null || v.contract.site_lng === null) return 0;
			const dLat = v.contract.site_lat - baseLoc.lat;
			const dLng = (v.contract.site_lng - baseLoc.lng) * Math.cos((baseLoc.lat * Math.PI) / 180);
			return Math.max(1, Math.round(Math.sqrt(dLat * dLat + dLng * dLng) * 1e5));
		});
		const tSplit = splitByWeights(Math.round(day.travelMin), weights);
		const mSplit = splitByWeights(Math.round(day.meters), weights);
		day.visits.forEach((v, i) => {
			const p = profileFor(v.date);
			const visit = v.visit;
			const closed = visit && ['completed', 'partial', 'missed'].includes(visit.status);
			const state: LedgerRecord['state'] = closed
				? visit!.status === 'completed'
					? 'done'
					: (visit!.status as 'partial' | 'missed')
				: v.date < today && !scenarioId
					? 'past_unrecorded'
					: 'planned';
			const rev = perVisit.get(v.key) ?? { cents: null, status: 'missing' as PriceStatus };
			let revenue: number | null = rev.cents;
			let revBasis: LedgerRecord['basis']['revenue'] = rev.cents !== null && v.term.billing_mode === 'monthly' ? 'allocated' : 'estimated';
			if (closed && visit!.actual_revenue_cents !== null) {
				revenue = visit!.actual_revenue_cents;
				revBasis = 'actual';
			}
			if (state === 'past_unrecorded') revenue = rev.cents === null ? null : 0; // not earned until recorded
			const siteMin = closed ? (visit!.actual_minutes ?? v.term.duration_min) : v.term.duration_min;
			const travelMin = closed && visit!.actual_travel_min !== null ? visit!.actual_travel_min : (tSplit[i] ?? 0);
			const meters = closed && visit!.actual_meters !== null ? visit!.actual_meters : (mSplit[i] ?? 0);
			const rates = closed && visit!.rates ? (JSON.parse(visit!.rates) as { vehicleCostPerKmCents?: number; hourlyValueCents?: number; overheadPerHourCents?: number; overheadPerVisitCents?: number; turnoverChargeBp?: number }) : null;
			const prof: EconProfile = rates
				? {
						...p,
						ownerTargetHourlyCents: rates.hourlyValueCents ?? p.ownerTargetHourlyCents,
						vehiclePerKmCents: rates.vehicleCostPerKmCents ?? p.vehiclePerKmCents,
						fixedPerOwnerHourCents: rates.overheadPerHourCents ?? p.fixedPerOwnerHourCents,
						fixedPerVisitCents: rates.overheadPerVisitCents ?? p.fixedPerVisitCents,
						turnoverChargeBp: rates.turnoverChargeBp ?? p.turnoverChargeBp
					}
				: p;
			const did = state !== 'missed' && state !== 'past_unrecorded';
			let ownerMinutes = 0;
			let employeeMinutes = 0;
			let employeeCost = 0;
			let sub = 0;
			const labour: { minutes: number; hourlyCostCents: number }[] = [];
			if (day.crewId) {
				// every member works the visit and rides the shared route; the vehicle is counted once
				for (const cm of crewMembers) {
					const mins = did ? siteMin + travelMin : 0;
					if (cm.kind === 'owner') ownerMinutes += mins;
					else {
						employeeMinutes += mins;
						employeeCost += Math.round(((cm.hourly_cost_cents ?? 0) * mins) / 60);
						labour.push({ minutes: mins, hourlyCostCents: cm.hourly_cost_cents ?? 0 });
					}
				}
			} else if (kind === 'owner') ownerMinutes = did ? siteMin + travelMin : 0;
			else if (kind === 'employee') {
				employeeMinutes = did ? siteMin + travelMin : 0;
				employeeCost = Math.round(((w?.hourly_cost_cents ?? 0) * employeeMinutes) / 60);
				labour.push({ minutes: employeeMinutes, hourlyCostCents: w?.hourly_cost_cents ?? 0 });
			} else {
				sub = did ? (w?.visit_rate_cents ?? Math.round(((w?.hourly_cost_cents ?? 0) * siteMin) / 60)) : 0;
				ownerMinutes = did ? (w?.coordination_min ?? 0) : 0;
			}
			const supplies = did ? (closed && visit!.actual_supplies_cents !== null ? visit!.actual_supplies_cents : (v.term.supplies_cents ?? supplyDefault)) : 0;
			const other = did ? (closed && visit!.actual_other_cents !== null ? visit!.actual_other_cents : v.term.parking_cents + v.term.other_cents) : 0;
			const e = jobEconomics(prof, {
				revenueCents: revenue,
				ownerMinutes,
				employees: labour,
				subcontractCents: sub,
				suppliesCents: supplies,
				otherCents: other,
				vehicleMeters: kind === 'subcontractor' ? 0 : did ? meters : 0,
				visits: did ? 1 : 0
			});
			records.push({
				key: v.key,
				date: v.date,
				contractId: v.contract.id,
				siteId: v.contract.site_id,
				site: v.contract.site_name,
				customerId: v.contract.customer_id,
				customer: v.contract.customer_name,
				workerId: wid ?? owner,
				crewId: day.crewId,
				workerKind: kind,
				state,
				revenueCents: revenue,
				plannedRevenueCents: rev.cents,
				billingMode: v.term.billing_mode,
				priceStatus: rev.status,
				siteMin: did ? siteMin : 0,
				travelMin: did ? travelMin : 0,
				meters: did && kind !== 'subcontractor' ? meters : 0,
				ownerMinutes,
				employeeMinutes,
				employeeCostCents: employeeCost,
				subcontractCents: sub,
				suppliesCents: supplies,
				otherCents: other,
				vehicleCents: e.vehicleCents,
				turnoverChargesCents: e.turnoverChargesCents,
				fixedShareCents: e.fixedShareCents,
				ownerTargetCents: e.ownerTargetCents,
				basis: { revenue: revBasis, time: closed ? 'actual' : 'estimated', rates: rates ? 'frozen' : 'dated' },
				scenario: v.isScenario
			});
		});
	}
	// monthly amounts with no visit (calendar proration): earned at month end, no costs
	const unattached = lines.filter((l) => l.recognition && l.recognition.unattachedCents > 0).map((l) => ({ contractId: l.contractId, site: l.site, month: l.month, cents: l.recognition!.unattachedCents }));
	return { from, to, today, records, days, unattached, profile: profileDataAt(b, from) };
}

export interface Measures {
	earnedCents: number;
	stillPlannedCents: number;
	expectedEndCents: number;
	pastUnrecordedCount: number;
	pastUnrecordedPlannedCents: number;
	missingPriceVisits: number;
	turnoverChargesCents: number;
	directCents: number;
	beforeFixedCents: number;
	fixedCents: number;
	forOwnerTimeCents: number;
	ownerMinutes: number;
	perOwnerHourCents: number | null;
	ownerTargetCents: number;
	gapToTargetCents: number;
	employeeMinutes: number;
	siteMin: number;
	travelMin: number;
	meters: number;
	visits: number;
}

/** Aggregate ledger records. `scope` picks realised (closed), remaining (planned), or both. */
export function measures(records: LedgerRecord[], scope: 'all' | 'realised' | 'remaining' = 'all', unattachedCents = 0): Measures {
	const rs = records.filter((r) => (scope === 'all' ? true : scope === 'realised' ? ['done', 'partial', 'missed'].includes(r.state) : r.state === 'planned'));
	const sum = (f: (r: LedgerRecord) => number) => rs.reduce((t, r) => t + f(r), 0);
	const earned = records.filter((r) => ['done', 'partial', 'missed'].includes(r.state)).reduce((t, r) => t + (r.revenueCents ?? 0), 0);
	const stillPlanned = records.filter((r) => r.state === 'planned').reduce((t, r) => t + (r.revenueCents ?? 0), 0);
	const past = records.filter((r) => r.state === 'past_unrecorded');
	const revenue = sum((r) => r.revenueCents ?? 0) + unattachedCents;
	const charges = sum((r) => r.turnoverChargesCents);
	const direct = sum((r) => r.employeeCostCents + r.subcontractCents + r.suppliesCents + r.otherCents + r.vehicleCents);
	const fixed = sum((r) => r.fixedShareCents);
	const ownerMinutes = sum((r) => r.ownerMinutes);
	const forOwner = revenue - charges - direct - fixed;
	const target = sum((r) => r.ownerTargetCents);
	return {
		earnedCents: earned,
		stillPlannedCents: stillPlanned,
		expectedEndCents: earned + stillPlanned + unattachedCents,
		pastUnrecordedCount: past.length,
		pastUnrecordedPlannedCents: past.reduce((t, r) => t + (r.plannedRevenueCents ?? 0), 0),
		missingPriceVisits: rs.filter((r) => r.priceStatus === 'missing').length,
		turnoverChargesCents: charges,
		directCents: direct,
		beforeFixedCents: revenue - charges - direct,
		fixedCents: fixed,
		forOwnerTimeCents: forOwner,
		ownerMinutes,
		perOwnerHourCents: ownerMinutes > 0 ? Math.round((forOwner * 60) / ownerMinutes) : null,
		ownerTargetCents: target,
		gapToTargetCents: forOwner - target,
		employeeMinutes: sum((r) => r.employeeMinutes),
		siteMin: sum((r) => r.siteMin),
		travelMin: sum((r) => r.travelMin),
		meters: sum((r) => r.meters),
		visits: rs.length
	};
}
