// Forecasts: actuals, confirmed plan and scenario, kept separate.
// Uses cached routes and labelled estimates only (no provider call in this path).
// Costs use the assumptions in effect on each day; completed visits use the rates frozen
// when they were closed. Revenue follows each contract's dated terms (see revenue.ts).
import { all, one } from './db/index.ts';
import { getSettings, economicSnapshot } from './settings.ts';
import { buildDay, type PlannedVisit } from './round.ts';
import { travelFn } from './geo/travel.ts';
import { simulateDay } from '#lib/domain/schedule.ts';
import { recogniseRevenue, visitsForRevenue, type MonthLine } from './revenue.ts';
import { assumptionResolver, type EconomicAssumptions } from './terms.ts';
import { endOfMonth, startOfMonth, todayParis, type ISODate } from '#lib/domain/dates.ts';
import { ValidationError } from './errors.ts';
import { PRORATION_LABELS } from '#lib/domain/billing.ts';
import { purchasesBetween } from './dayclose.ts';

export interface Totals {
	visits: number;
	revenueCents: number;
	labourCents: number;
	vehicleCents: number;
	suppliesCents: number;
	otherCents: number;
	overheadCents: number;
	marginCents: number;
	meters: number;
	travelMin: number;
	siteMin: number;
	waitMin: number;
	hours: number;
	uncertainLegs: number;
	/** visits whose price is still to be defined (their revenue is unknown, not zero) */
	missingPriceVisits: number;
	missingPriceContracts: number;
	/** intentionally free visits (confirmed €0) */
	freeVisits: number;
	/** monthly amounts recognised for a month without any visit (calendar proration) */
	unattachedRevenueCents: number;
}

const zero = (): Totals => ({
	visits: 0,
	revenueCents: 0,
	labourCents: 0,
	vehicleCents: 0,
	suppliesCents: 0,
	otherCents: 0,
	overheadCents: 0,
	marginCents: 0,
	meters: 0,
	travelMin: 0,
	siteMin: 0,
	waitMin: 0,
	hours: 0,
	uncertainLegs: 0,
	missingPriceVisits: 0,
	missingPriceContracts: 0,
	freeVisits: 0,
	unattachedRevenueCents: 0
});

/** Valued cost of one day's (or one visit's) minutes and metres under given assumptions. */
export function costOf(a: EconomicAssumptions, x: { travelMin: number; siteMin: number; waitMin: number; meters: number; visits: number }) {
	const valuedMin = x.travelMin + x.siteMin + (a.paidWaiting ? x.waitMin : 0);
	return {
		labour: Math.round((a.hourlyValueCents * valuedMin) / 60),
		vehicle: Math.round((a.vehicleCostPerKmCents * x.meters) / 1000),
		overhead: Math.round((a.overheadPerHourCents * valuedMin) / 60) + a.overheadPerVisitCents * x.visits
	};
}

function close(t: Totals): Totals {
	t.hours = Math.round(((t.travelMin + t.siteMin) / 60) * 10) / 10;
	t.marginCents = t.revenueCents - t.labourCents - t.vehicleCents - t.suppliesCents - t.otherCents - t.overheadCents;
	return t;
}

export interface PlanResult {
	totals: Totals;
	byDay: { date: ISODate; travelMin: number; meters: number; visits: number }[];
	months: MonthLine[];
	pastUnrecorded: { count: number; revenueCents: number; dates: ISODate[] };
	missingPrice: { contractId: number; site: string; visits: number }[];
	assumptionVersions: { effectiveFrom: string; source: string; provenance: string | null }[];
}

/** Plan totals for a period (baseline when scenarioId is null). */
export function planTotals(b: number, from: ISODate, to: ISODate, scenarioId: number | null = null, opts: { today?: ISODate } = {}): PlanResult {
	const s = getSettings(b);
	const today = opts.today ?? todayParis();
	const { all: allVisits, inPeriod } = visitsForRevenue(b, from, to, scenarioId);
	const { perVisit, lines } = recogniseRevenue(b, allVisits, from, to, scenarioId);
	const travel = travelFn(b);
	const assume = assumptionResolver(b, economicSnapshot(s));
	const t = zero();
	const byDay: PlanResult['byDay'] = [];
	const byDate = new Map<string, PlannedVisit[]>();
	for (const v of inPeriod) byDate.set(v.date, [...(byDate.get(v.date) ?? []), v]);
	const missing = new Map<number, { contractId: number; site: string; visits: number }>();
	const usedVersions = new Map<string, { effectiveFrom: string; source: string; provenance: string | null }>();
	const past = { count: 0, revenueCents: 0, dates: [] as ISODate[] };
	for (const [d, dayVisits] of [...byDate.entries()].sort(([a], [c]) => a.localeCompare(c))) {
		const ctx = buildDay(b, d, { settings: s, visits: dayVisits, scenarioId });
		const sched = simulateDay(ctx.input, travel);
		const { data: a, version } = assume(d);
		if (version) usedVersions.set(version.effective_from, { effectiveFrom: version.effective_from, source: version.source, provenance: version.provenance });
		const cost = costOf(a, { travelMin: sched.travelMin, siteMin: 0, waitMin: sched.waitMin, meters: sched.meters, visits: 0 });
		t.travelMin += sched.travelMin;
		t.meters += sched.meters;
		t.waitMin += sched.waitMin;
		t.uncertainLegs += sched.uncertainLegs;
		t.labourCents += cost.labour;
		t.vehicleCents += cost.vehicle;
		t.overheadCents += cost.overhead;
		byDay.push({ date: d, travelMin: sched.travelMin, meters: sched.meters, visits: dayVisits.length });
		for (const v of dayVisits) {
			const term = v.term;
			const vc = costOf(a, { travelMin: 0, siteMin: term.duration_min, waitMin: 0, meters: 0, visits: 1 });
			t.visits++;
			t.siteMin += term.duration_min;
			t.labourCents += vc.labour;
			t.overheadCents += vc.overhead;
			t.suppliesCents += term.supplies_cents ?? a.defaultSuppliesCents;
			t.otherCents += term.parking_cents + term.other_cents;
			const r = perVisit.get(v.key);
			if (!r || r.status === 'missing') {
				t.missingPriceVisits++;
				const m = missing.get(v.contract.id) ?? { contractId: v.contract.id, site: v.contract.site_name, visits: 0 };
				m.visits++;
				missing.set(v.contract.id, m);
			} else {
				if (r.status === 'free') t.freeVisits++;
				t.revenueCents += r.cents ?? 0;
			}
			if (d < today && !scenarioId && v.visit?.status !== 'completed' && v.visit?.status !== 'partial' && v.visit?.status !== 'missed') {
				past.count++;
				past.revenueCents += r?.cents ?? 0;
				if (!past.dates.includes(d)) past.dates.push(d);
			}
		}
	}
	for (const l of lines) {
		if (!l.recognition || l.recognition.unattachedCents === 0) continue;
		const mEnd = endOfMonth(`${l.month}-01`);
		if (mEnd >= from && mEnd <= to) {
			t.revenueCents += l.recognition.unattachedCents;
			t.unattachedRevenueCents += l.recognition.unattachedCents;
		}
	}
	t.missingPriceContracts = missing.size;
	return {
		totals: close(t),
		byDay,
		months: lines,
		pastUnrecorded: past,
		missingPrice: [...missing.values()],
		assumptionVersions: [...usedVersions.values()]
	};
}

interface VisitActualRow {
	id: number;
	date: string;
	status: string;
	rates: string | null;
	rates_source: string | null;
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
}

/**
 * Actuals: closed visits (completed or partial), whatever happened to their contract since.
 * Each visit is valued with the rates frozen when it was closed; visits closed before rates
 * were frozen use the assumptions in effect on their date (counted in `estimatedRates`).
 */
export function actualTotals(b: number, from: ISODate, to: ISODate): Totals & { estimateRevenueCents: number; estimateMinutes: number; estimatedRates: number; actualFields: number; estimatedFields: number } {
	const s = getSettings(b);
	const assume = assumptionResolver(b, economicSnapshot(s));
	// missed visits count too: their travel is zero but a forfait allocation may still be earned
	const rows = all<VisitActualRow>(`SELECT * FROM visit WHERE business_id = ? AND status IN ('completed', 'partial', 'missed') AND date BETWEEN ? AND ?`, b, from, to);
	const t = zero();
	let estRev = 0;
	let estMin = 0;
	let estimatedRates = 0;
	let actualFields = 0;
	let estimatedFields = 0;
	const pick = (a: number | null, e: number | null, d = 0) => {
		if (a !== null) {
			actualFields++;
			return a;
		}
		estimatedFields++;
		return e ?? d;
	};
	for (const r of rows) {
		let rates: EconomicAssumptions;
		if (r.rates) rates = JSON.parse(r.rates);
		else {
			rates = assume(r.date).data;
			estimatedRates++;
		}
		const siteMin = pick(r.actual_minutes, r.est_minutes);
		const travelMin = pick(r.actual_travel_min, r.est_travel_min);
		const meters = pick(r.actual_meters, r.est_meters);
		const c = costOf(rates, { travelMin, siteMin, waitMin: 0, meters, visits: 1 });
		t.visits++;
		t.siteMin += siteMin;
		t.travelMin += travelMin;
		t.meters += meters;
		t.labourCents += c.labour;
		t.vehicleCents += c.vehicle;
		t.overheadCents += c.overhead;
		t.suppliesCents += pick(r.actual_supplies_cents, r.est_supplies_cents, rates.defaultSuppliesCents);
		t.otherCents += r.actual_other_cents ?? 0;
		t.revenueCents += pick(r.actual_revenue_cents, r.est_revenue_cents);
		estRev += r.est_revenue_cents ?? 0;
		estMin += r.est_minutes ?? 0;
	}
	t.otherCents += purchasesBetween(b, from, to);
	return { ...close(t), estimateRevenueCents: estRev, estimateMinutes: estMin, estimatedRates, actualFields, estimatedFields };
}

export function periodBounds(kind: 'week' | 'month' | 'year', anchor: ISODate): { from: ISODate; to: ISODate } {
	if (kind === 'week') {
		const d = new Date(anchor + 'T00:00:00Z');
		const wd = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
		const from = new Date(d.getTime() - (wd - 1) * 86400_000).toISOString().slice(0, 10);
		const to = new Date(d.getTime() + (7 - wd) * 86400_000).toISOString().slice(0, 10);
		return { from, to };
	}
	if (kind === 'month') return { from: startOfMonth(anchor), to: endOfMonth(anchor) };
	return { from: `${anchor.slice(0, 4)}-01-01`, to: `${anchor.slice(0, 4)}-12-31` };
}

export function forecast(b: number, kind: 'week' | 'month' | 'year', anchor: ISODate, scenarioId: number | null) {
	if (scenarioId && !one(`SELECT 1 FROM scenario WHERE id = ? AND business_id = ?`, scenarioId, b)) throw new ValidationError('Scénario introuvable.');
	const { from, to } = periodBounds(kind, anchor);
	const baseline = planTotals(b, from, to, null);
	const scenario = scenarioId ? planTotals(b, from, to, scenarioId) : null;
	const actual = actualTotals(b, from, to);
	return {
		from,
		to,
		kind,
		today: todayParis(),
		actual,
		confirmed: baseline.totals,
		scenario: scenario?.totals ?? null,
		byDay: baseline.byDay,
		pastUnrecorded: baseline.pastUnrecorded,
		missingPrice: baseline.missingPrice,
		assumptionVersions: baseline.assumptionVersions
	};
}

/** Fixed-monthly contracts: recognised amount, its rule, visit allocations and what is recorded. */
export function monthlyReconciliation(b: number, month: string, scenarioId: number | null = null) {
	const from = `${month}-01`;
	const to = endOfMonth(from);
	const { all: visits } = visitsForRevenue(b, from, to, scenarioId);
	const { lines } = recogniseRevenue(b, visits, from, to, scenarioId);
	return lines.map((l) => {
		const rec = l.recognition;
		const done = l.visits.map((v, i) => ({
			date: v.date,
			allocated: rec ? rec.allocations[i].cents : null,
			completed: v.visit?.status === 'completed' || v.visit?.status === 'partial',
			actual: v.visit?.actual_revenue_cents ?? null
		}));
		const recorded = done.filter((d) => d.completed).reduce((s, d) => s + (d.actual ?? d.allocated ?? 0), 0);
		return {
			contractId: l.contractId,
			site: l.site,
			priceCents: l.priceCents,
			priceStatus: l.status,
			proration: l.rule,
			prorationLabel: PRORATION_LABELS[l.rule],
			recognisedCents: rec?.amountCents ?? null,
			unattachedCents: rec?.unattachedCents ?? 0,
			visits: l.visits.length,
			allocations: done,
			recordedCents: recorded,
			remainingCents: rec ? rec.amountCents - recorded : null,
			rule: rec ? rec.explanation : 'Prix à définir : le montant du mois est inconnu.'
		};
	});
}
