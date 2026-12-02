// Milestone C — fixture 6: multi-change scenario (remove a neighbour, add a twice-weekly building,
// subcontract one day, a dated expense), two staffing plans, changed legs, discard; concurrent
// baseline edit and double acceptance; sensitivity with switching point.
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, newBusiness, overrides } from './testkit.ts';
import { all, one, run } from './db/index.ts';
import { createContract, createSite, setException } from './records.ts';
import { applyAction, compare, contractSensitivity } from './scenariolab.ts';
import { acceptScenario, discardScenario, scenarioPreview } from './scenarios.ts';
import { openQuote, saveDraft } from './quotes.ts';
import { checkRecurring } from './simulate.ts';
import { upsertVisit } from './visits.ts';
import { plannedVisits } from './round.ts';
import { addDays, todayParis, startOfWeek } from '#lib/domain/dates.ts';

const HOME = { lat: 47.2, lng: -1.6 };
const A = { lat: 47.21, lng: -1.58 };
const B = { lat: 47.22, lng: -1.55 };
const C = { lat: 47.23, lng: -1.57 };
const N = { lat: 47.215, lng: -1.565 };
let b = 0, cA = 0, cB = 0, cC = 0, sN = 0;
const monday = addDays(startOfWeek(todayParis()), 7);

beforeAll(() => {
	freshDb();
	b = newBusiness();
	overrides(b, [[HOME, A, 10, 6], [HOME, B, 10, 6], [HOME, C, 12, 8], [HOME, N, 14, 9], [A, B, 12, 8], [A, C, 8, 5], [B, C, 9, 6], [A, N, 8, 5], [B, N, 7, 4], [C, N, 6, 4]]);
	const sA = createSite(b, { name: 'A', address: 'a', ...A });
	const sB = createSite(b, { name: 'B', address: 'b', ...B });
	const sC = createSite(b, { name: 'C', address: 'c', ...C });
	sN = createSite(b, { name: 'N', address: 'n', ...N });
	cA = createContract(b, { site_id: sA, recurrence: { kind: 'weekly', weekdays: [2, 4], intervalWeeks: 1 }, start_date: '2026-11-02', duration_min: 60, window_start: 480, window_end: 1080, price_cents: 5000 });
	cB = createContract(b, { site_id: sB, recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, start_date: '2026-11-02', duration_min: 60, window_start: 480, window_end: 1080, price_cents: 5500 });
	cC = createContract(b, { site_id: sC, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-11-02', duration_min: 45, window_start: 480, window_end: 1080, price_cents: 4500 });
	// pinned future visit and a recorded actual that must survive
	upsertVisit(b, { contract_id: cA, date: addDays(monday, 8), planned_start: 600, locked: true });
	upsertVisit(b, { contract_id: cA, date: '2026-11-03', status: 'completed', actual_minutes: 62 });
});

describe('fixture 6 — multi-change scenario', () => {
	let s1 = 0, s2 = 0;
	it('builds a combined scenario from actions and compares two staffing plans', async () => {
		// remove a neighbouring site
		s1 = applyAction(b, { kind: 'lose_client', contractId: cB, from: monday, name: 'Plan 1 : moi seul + sous-traitance du jeudi' }).scenarioId;
		// add a twice-weekly building from a quote
		const rc = await checkRecurring(b, { siteId: sN, durationMin: 45, windowStart: 480, windowEnd: 1080, from: monday, to: monday, recurrence: { kind: 'weekly', weekdays: [2, 4], intervalWeeks: 1 }, startDate: monday, horizonWeeks: 6 });
		const q = openQuote(b, 'lab-quote-0001', { title: 'N', target: { siteId: sN } });
		saveDraft(b, q.id, { lines: [{ recurrence: { kind: 'weekly', weekdays: [2, 4], intervalWeeks: 1 }, start_date: monday, duration_min: 45, window_start: 480, window_end: 1080, price_cents: 6000, token: rc.token }] });
		applyAction(b, { scenarioId: s1, kind: 'take_job', quoteId: q.id, from: monday });
		// subcontract one day (C on Thursdays) and a dated expense
		applyAction(b, { scenarioId: s1, kind: 'self_or_sub', contractId: cC, from: monday, subcontractor: { name: 'Partenaire (fictif)', visitRateCents: 3000, coordinationMin: 10 } });
		applyAction(b, { scenarioId: s1, kind: 'expense', from: monday, expense: { label: 'Aspirateur dorsal', amountCents: 45000, recurrence: 'once' } });
		// plan 2: same changes but hire 10 h/week instead of subcontracting
		s2 = applyAction(b, { kind: 'lose_client', contractId: cB, from: monday, name: 'Plan 2 : 10 h salariées' }).scenarioId;
		applyAction(b, { scenarioId: s2, kind: 'add_hours', from: monday, hours: { hoursPerWeek: 10, hourlyCostCents: 2200, label: 'Agent 10 h' } });
		const cmp = compare(b, [s1, s2], 'month', addDays(monday, 7));
		expect(cmp.alternatives).toHaveLength(2);
		const p1 = cmp.alternatives[0];
		expect(p1.outcome.extraCostsCents).toBe(45000);
		expect(p1.drivers.join(' ')).toMatch(/passage/);
		expect(cmp.alternatives[1].outcome.addedHours).toBe(10);
		expect(cmp.alternatives[1].deltas.relevantCosts).toBeGreaterThan(0);
	});
	it('reveals changed connecting legs and keeps locks and actuals, then discard restores everything', () => {
		const pv = scenarioPreview(b, s1, monday, addDays(monday, 13));
		expect(pv.appointments.removed.some((a) => a.contractId === cB)).toBe(true);
		expect(pv.appointments.added.some((a) => a.site === 'N')).toBe(true);
		expect(pv.days.some((d) => d.travelDeltaMin !== 0)).toBe(true);
		const before = plannedVisits(b, monday, addDays(monday, 13)).map((v) => v.key).join();
		discardScenario(b, s1);
		expect(plannedVisits(b, monday, addDays(monday, 13)).map((v) => v.key).join()).toBe(before);
		expect(one(`SELECT 1 FROM visit WHERE contract_id = ? AND locked = 1`, cA)).toBeTruthy();
		expect(one(`SELECT 1 FROM visit WHERE contract_id = ? AND status = 'completed'`, cA)).toBeTruthy();
		expect(all(`SELECT 1 FROM cash_item WHERE scenario_id = ?`, s1)).toHaveLength(1); // kept with the discarded scenario, never in the baseline
	});
	it('a concurrent baseline edit then a double acceptance: one acceptance, everything consistent', () => {
		const reviewed = scenarioPreview(b, s2).currentVersion;
		setException(b, cA, { date: addDays(monday, 1), kind: 'skip' });
		expect(() => acceptScenario(b, s2, { reviewedVersion: reviewed })).toThrow(/changé/);
		const v = scenarioPreview(b, s2).currentVersion;
		const r1 = acceptScenario(b, s2, { reviewedVersion: v, idempotencyKey: 'lab-accept-0001' });
		const r2 = acceptScenario(b, s2, { reviewedVersion: v, idempotencyKey: 'lab-accept-0002' });
		expect(r1.ended).toBe(1);
		expect(r2.already).toBe(true);
		expect(one(`SELECT 1 FROM visit WHERE contract_id = ? AND locked = 1`, cA)).toBeTruthy();
		expect(plannedVisits(b, addDays(monday, 1), addDays(monday, 1)).some((v) => v.contract.id === cA)).toBe(false);
		void run;
	});
});

describe('sensitivity', () => {
	it('finds the subcontract switching price for a contract and keeps payment delay out of earnings', () => {
		const s = contractSensitivity(b, cA, 'subcontract_rate', { coordinationMin: 10 });
		expect(s.crossing).not.toBeNull();
		expect(s.crossing!).toBeGreaterThan(0);
		const d = contractSensitivity(b, cA, 'payment_delay');
		expect(new Set(d.points.map((p) => p.result)).size).toBe(1);
		const m = contractSensitivity(b, cA, 'site_minutes');
		expect(m.points[0].result).toBeGreaterThan(m.points[m.points.length - 1].result);
	});
});
