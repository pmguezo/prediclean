// Forecasts: actuals, confirmed forecast and scenario, kept separate.
// Uses cached routes and labelled estimates only (no provider call in this path).
import { all, one } from './db/index.ts';
import { getSettings, type Settings } from './settings.ts';
import { buildDay, plannedVisits, type PlannedVisit } from './round.ts';
import { travelFn } from './geo/travel.ts';
import { simulateDay } from '#lib/domain/schedule.ts';
import { allocateMonthly } from '#lib/domain/pricing.ts';
import { eachDay, endOfMonth, monthKey, startOfMonth, todayParis, type ISODate } from '#lib/domain/dates.ts';
import { ValidationError } from './settings.ts';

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
	uncertainLegs: 0
});

function finish(t: Totals, s: Settings): Totals {
	const valuedMin = t.travelMin + t.siteMin + (s.paidWaiting ? t.waitMin : 0);
	t.labourCents = Math.round((s.hourlyValueCents * valuedMin) / 60);
	t.vehicleCents = Math.round((s.vehicleCostPerKmCents * t.meters) / 1000);
	t.overheadCents = Math.round((s.overheadPerHourCents * valuedMin) / 60) + s.overheadPerVisitCents * t.visits;
	t.hours = Math.round(((t.travelMin + t.siteMin) / 60) * 10) / 10;
	t.marginCents = t.revenueCents - t.labourCents - t.vehicleCents - t.suppliesCents - t.otherCents - t.overheadCents;
	return t;
}

/** Revenue per visit for a set of planned visits; fixed-monthly price split equally across that month's visits. */
export function revenueMap(b: number, visits: PlannedVisit[], scenarioId: number | null): Map<string, number> {
	const out = new Map<string, number>();
	const monthly = new Map<string, PlannedVisit[]>(); // contractId|YYYY-MM → visits of that month (full month)
	for (const v of visits) {
		const c = v.contract;
		if (c.billing_mode === 'per_visit') out.set(v.key, c.price_cents);
		else if (c.billing_mode === 'hourly') out.set(v.key, Math.round((c.price_cents * c.duration_min) / 60));
		else monthly.set(`${c.id}|${monthKey(v.date)}`, []);
	}
	for (const k of monthly.keys()) {
		const [cid, m] = k.split('|');
		const month = plannedVisits(b, `${m}-01`, endOfMonth(`${m}-01`), scenarioId).filter((v) => v.contract.id === Number(cid));
		const parts = allocateMonthly(month[0]?.contract.price_cents ?? 0, month.length);
		month.forEach((v, i) => out.set(v.key, parts[i]));
	}
	return out;
}

/** Plan totals for a period (baseline when scenarioId is null). */
export function planTotals(b: number, from: ISODate, to: ISODate, scenarioId: number | null = null): { totals: Totals; byDay: { date: ISODate; travelMin: number; meters: number; visits: number }[] } {
	const s = getSettings(b);
	const visits = plannedVisits(b, from, to, scenarioId);
	const rev = revenueMap(b, visits, scenarioId);
	const travel = travelFn(b);
	const t = zero();
	const byDay: { date: ISODate; travelMin: number; meters: number; visits: number }[] = [];
	for (const d of eachDay(from, to)) {
		const dayVisits = visits.filter((v) => v.date === d);
		if (dayVisits.length === 0) continue;
		const ctx = buildDay(b, d, { settings: s, visits: dayVisits });
		const sched = simulateDay(ctx.input, travel);
		t.travelMin += sched.travelMin;
		t.meters += sched.meters;
		t.waitMin += sched.waitMin;
		t.uncertainLegs += sched.uncertainLegs;
		byDay.push({ date: d, travelMin: sched.travelMin, meters: sched.meters, visits: dayVisits.length });
		for (const v of dayVisits) {
			t.visits++;
			t.siteMin += v.contract.duration_min;
			t.revenueCents += rev.get(v.key) ?? 0;
			t.suppliesCents += v.contract.supplies_cents ?? s.defaultSuppliesCents;
			t.otherCents += (v.contract.parking_cents ?? 0) + (v.contract.other_cents ?? 0);
		}
	}
	return { totals: finish(t, s), byDay };
}

/** Actuals: visits marked completed, whatever happened to their contract or site since. */
export function actualTotals(b: number, from: ISODate, to: ISODate): Totals & { estimateRevenueCents: number; estimateMinutes: number } {
	const s = getSettings(b);
	const rows = all<{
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
	}>(`SELECT * FROM visit WHERE business_id = ? AND status = 'completed' AND date BETWEEN ? AND ?`, b, from, to);
	const t = zero();
	let estRev = 0;
	let estMin = 0;
	for (const r of rows) {
		t.visits++;
		t.siteMin += r.actual_minutes ?? r.est_minutes ?? 0;
		t.travelMin += r.actual_travel_min ?? r.est_travel_min ?? 0;
		t.meters += r.actual_meters ?? r.est_meters ?? 0;
		t.suppliesCents += r.actual_supplies_cents ?? r.est_supplies_cents ?? s.defaultSuppliesCents;
		t.otherCents += r.actual_other_cents ?? 0;
		t.revenueCents += r.actual_revenue_cents ?? r.est_revenue_cents ?? 0;
		estRev += r.est_revenue_cents ?? 0;
		estMin += r.est_minutes ?? 0;
	}
	return { ...finish(t, s), estimateRevenueCents: estRev, estimateMinutes: estMin };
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
	return { from, to, kind, today: todayParis(), actual, confirmed: baseline.totals, scenario: scenario?.totals ?? null, byDay: baseline.byDay };
}

/** Fixed-monthly contracts: monthly price vs visit-level actuals for a month. */
export function monthlyReconciliation(b: number, month: string) {
	const from = `${month}-01`;
	const to = endOfMonth(from);
	const visits = plannedVisits(b, from, to, null).filter((v) => v.contract.billing_mode === 'monthly');
	const byContract = new Map<number, PlannedVisit[]>();
	for (const v of visits) byContract.set(v.contract.id, [...(byContract.get(v.contract.id) ?? []), v]);
	return [...byContract.entries()].map(([id, vs]) => {
		const c = vs[0].contract;
		const parts = allocateMonthly(c.price_cents, vs.length);
		const done = vs.map((v, i) => ({ date: v.date, allocated: parts[i], completed: v.visit?.status === 'completed', actual: v.visit?.actual_revenue_cents ?? null }));
		const recorded = done.filter((d) => d.completed).reduce((s, d) => s + (d.actual ?? d.allocated), 0);
		return {
			contractId: id,
			site: c.site_name,
			priceCents: c.price_cents,
			visits: vs.length,
			allocations: done,
			recordedCents: recorded,
			remainingCents: c.price_cents - recorded,
			rule: `Forfait de ${(c.price_cents / 100).toFixed(2).replace('.', ',')} € reconnu une fois pour le mois, réparti à parts égales sur ses ${vs.length} passages (centimes restants sur le dernier).`
		};
	});
}
