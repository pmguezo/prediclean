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
import { makeLoc } from './geo/travel.ts';
import { availabilityFor } from './round.ts';
import { todayParis, type ISODate } from '#lib/domain/dates.ts';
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
	workerKind: WorkerInfo['kind'];
	state: 'done' | 'partial' | 'missed' | 'planned' | 'past_unrecorded';
	revenueCents: number | null;
	/** revenue the plan expected for this visit (kept for past visits never recorded) */
	plannedRevenueCents: number | null;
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
	workerId: number | null;
	visits: PlannedVisit[];
	travelMin: number;
	meters: number;
	siteMin: number;
	returnMin: number;
	feasible: boolean;
	conflicts: string[];
}

/** Group a period's visits by person and day and route each group (subcontractors are not routed). */
export function routeDays(b: number, visits: PlannedVisit[], scenarioId: number | null, travel?: TravelFn): DayRoute[] {
	const s = getSettings(b);
	const t = travel ?? travelFn(b);
	const workers = workersOf(b);
	const owner = [...workers.values()].find((w) => w.kind === 'owner')?.id ?? null;
	const groups = new Map<string, PlannedVisit[]>();
	for (const v of visits) {
		const wid = v.workerId ?? owner;
		const k = `${v.date}|${wid ?? ''}`;
		groups.set(k, [...(groups.get(k) ?? []), v]);
	}
	const out: DayRoute[] = [];
	for (const [k, vs] of [...groups.entries()].sort(([a], [c]) => a.localeCompare(c))) {
		const [date, w] = k.split('|');
		const wid = w ? Number(w) : null;
		const kind = wid !== null ? (workers.get(wid)?.kind ?? 'owner') : 'owner';
		if (kind === 'subcontractor') {
			out.push({ date, workerId: wid, visits: vs, travelMin: 0, meters: 0, siteMin: vs.reduce((x, v) => x + v.term.duration_min, 0), returnMin: 0, feasible: true, conflicts: [] });
			continue;
		}
		const ctx = buildDay(b, date, { settings: s, visits: vs, scenarioId, workerId: wid });
		const sched = simulateDay(ctx.input, t);
		out.push({
			date,
			workerId: wid,
			visits: vs,
			travelMin: sched.travelMin,
			meters: sched.meters,
			siteMin: sched.siteMin,
			returnMin: sched.legOut?.minutes ?? 0,
			feasible: sched.feasible,
			conflicts: sched.conflicts.map((c) => c.message)
		});
	}
	return out;
}

/**
 * Ledger for [from, to]. Closed visits use their recorded actuals and frozen rates; planned visits use
 * the dated terms and assumptions. A past visit never recorded stays "past_unrecorded" (not earned).
 */
export function ledger(b: number, from: ISODate, to: ISODate, scenarioId: number | null = null, opts: { today?: ISODate; travel?: TravelFn } = {}) {
	const today = opts.today ?? todayParis();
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
		const kind: WorkerInfo['kind'] = w?.kind ?? 'owner';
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
			if (kind === 'owner') ownerMinutes = did ? siteMin + travelMin : 0;
			else if (kind === 'employee') {
				employeeMinutes = did ? siteMin + travelMin : 0;
				employeeCost = Math.round(((w?.hourly_cost_cents ?? 0) * employeeMinutes) / 60);
			} else {
				sub = did ? (w?.visit_rate_cents ?? Math.round(((w?.hourly_cost_cents ?? 0) * siteMin) / 60)) : 0;
				ownerMinutes = did ? (w?.coordination_min ?? 0) : 0;
			}
			const supplies = did ? (closed && visit!.actual_supplies_cents !== null ? visit!.actual_supplies_cents : (v.term.supplies_cents ?? supplyDefault)) : 0;
			const other = did ? (closed && visit!.actual_other_cents !== null ? visit!.actual_other_cents : v.term.parking_cents + v.term.other_cents) : 0;
			const e = jobEconomics(prof, {
				revenueCents: revenue,
				ownerMinutes,
				employees: employeeMinutes ? [{ minutes: employeeMinutes, hourlyCostCents: w?.hourly_cost_cents ?? 0 }] : [],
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
				workerKind: kind,
				state,
				revenueCents: revenue,
				plannedRevenueCents: rev.cents,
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
