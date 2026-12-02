// Fixture-based acceptance checks (isolated in-memory database, no provider calls).
import { beforeAll, describe, expect, it } from 'vitest';
import { openDb, setDb, one, run } from './db/index.ts';
import { updateSettings } from './settings.ts';
import { createContract, createSite, setException } from './records.ts';
import { simulate } from './simulate.ts';
import { saveOrApply } from './quotes.ts';
import { forecast, monthlyReconciliation, planTotals } from './forecast.ts';
import { acceptScenario, createScenario, discardScenario, removeFromScenario } from './scenarios.ts';
import { plannedVisits, scheduleDay } from './round.ts';
import { makeLoc } from './geo/travel.ts';
import { ensureDemoWorkspace } from './demo.ts';

process.env.PROVIDERS_OFFLINE = '1';
process.env.JOBS = 'off';

let b = 0;
const BASE = { lat: 47.2, lng: -1.6 };
const A = { lat: 47.21, lng: -1.58 };
const B = { lat: 47.22, lng: -1.55 };
const N = { lat: 47.215, lng: -1.565 };
let siteA = 0, siteB = 0, siteN = 0;
let contractA = 0;

function override(from: { lat: number; lng: number }, to: { lat: number; lng: number }, minutes: number, km: number) {
	run(
		`INSERT OR REPLACE INTO travel_override (business_id, from_key, to_key, minutes, meters) VALUES (?, ?, ?, ?, ?)`,
		b, makeLoc(from.lat, from.lng).key, makeLoc(to.lat, to.lng).key, minutes, km * 1000
	);
}

beforeAll(() => {
	setDb(openDb(':memory:'));
	b = Number(run(`INSERT INTO business (name) VALUES ('Test')`).lastInsertRowid);
	run(`INSERT INTO worker (business_id, name, is_owner) VALUES (?, 'Moi', 1)`, b);
	run(`INSERT INTO settings (business_id) VALUES (?)`, b);
	updateSettings(b, {
		onboarded: true,
		base: { label: 'Maison', ...BASE },
		end: { label: 'Maison', ...BASE },
		workingDays: [1, 2, 3, 4, 5],
		dayStart: 420,
		dayEnd: 1140,
		breaks: [],
		bufferMin: 0,
		hourlyValueCents: 2400,
		vehicleComponents: { fuelPerKmCents: 0, maintenancePerKmCents: 0, tyresPerKmCents: 0, depreciationPerKmCents: 0, insurancePerKmCents: 0, otherPerKmCents: 40 },
		targetMarginBp: 2000,
		defaultSuppliesCents: 600,
		overheadPerHourCents: 0,
		overheadPerVisitCents: 0,
		paidWaiting: false
	});
	siteA = createSite(b, { name: 'A', address: 'A', ...A });
	siteB = createSite(b, { name: 'B', address: 'B', ...B });
	siteN = createSite(b, { name: 'Nouveau', address: 'N', ...N });
	contractA = createContract(b, { site_id: siteA, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-11-01', duration_min: 60, window_start: 480, window_end: 600, fixed_start: 480, price_cents: 5000 });
	createContract(b, { site_id: siteB, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-11-01', duration_min: 60, window_start: 540, window_end: 1080, price_cents: 5000 });
	// explicit test travel inputs: old leg A→B 12 min / 8 km; A→N + N→B = 27 min / 18 km
	override(BASE, A, 10, 6);
	override(A, B, 12, 8);
	override(B, BASE, 10, 6);
	override(A, N, 15, 10);
	override(N, B, 12, 8);
	override(BASE, N, 20, 14);
	override(N, BASE, 20, 14);
	override(B, N, 14, 9);
	override(BASE, B, 10, 6);
	override(N, A, 15, 10);
	override(B, A, 12, 8);
	override(A, BASE, 10, 6);
});

describe('acceptance 3 — price floor through the simulator', () => {
	it('shows +15 driving minutes, +10 km, 30 € time, 4 € vehicle, 40 € cost, 50 € HT minimum, 15 € at 55 €', async () => {
		const r = await simulate(b, { siteId: siteN, durationMin: 60, windowStart: 360, windowEnd: 1260, from: '2026-12-03', to: '2026-12-03', rankBy: 'cost' });
		const o = r.options.find((x) => x.prevLabel === 'A' && x.nextLabel === 'B')!;
		expect(o).toBeTruthy();
		expect(o.deltaTravelMin).toBe(15);
		expect(o.deltaMeters).toBe(10000);
		expect(o.displaced?.minutes).toBe(12);
		expect(o.newLegs.reduce((s, l) => s + l.minutes, 0)).toBe(27);
		expect(o.floor.valuedTimeCents).toBe(3000);
		expect(o.floor.vehicleCents).toBe(400);
		expect(o.floor.totalCostCents).toBe(4000);
		expect(o.floor.floorCents).toBe(5000);
		expect(5500 - o.floor.totalCostCents).toBe(1500);
		expect(o.uncertain).toBe(false);
		expect(r.options[0].id).toBe(o.id); // cheapest insertion ranks first
	});
});

describe('acceptance 4 — scenario integrity', () => {
	let scenarioId = 0;
	let quoteId = 0;
	let baselineBefore: ReturnType<typeof planTotals>['totals'];

	it('adds exactly four occurrences at 55 € → +220 € revenue and +60 € contribution, baseline unchanged', async () => {
		baselineBefore = planTotals(b, '2026-12-01', '2026-12-31').totals;
		const r = await simulate(b, { siteId: siteN, durationMin: 60, windowStart: 360, windowEnd: 1260, from: '2026-12-03', to: '2026-12-03' });
		const o = r.options[0];
		const res = saveOrApply(b, {
			title: 'Nouveau',
			target: { siteId: siteN },
			contract: {
				recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 },
				start_date: '2026-12-03',
				end_date: '2026-12-24',
				duration_min: 60,
				window_start: 360,
				window_end: 1260,
				preferred_start: o.start,
				billing_mode: 'per_visit',
				price_cents: 5500,
				supplies_cents: 600
			},
			snapshot: { inputs: {}, result: {}, assumptions: {}, floor_cents: o.floor.floorCents },
			mode: 'scenario',
			scenarioName: 'Avec Nouveau'
		});
		scenarioId = res.scenarioId!;
		quoteId = res.quoteId;
		const f = forecast(b, 'month', '2026-12-15', scenarioId);
		expect(plannedVisits(b, '2026-12-01', '2026-12-31', scenarioId).filter((v) => v.contract.site_id === siteN)).toHaveLength(4);
		expect(f.scenario!.revenueCents - f.confirmed.revenueCents).toBe(22000);
		expect(f.scenario!.marginCents - f.confirmed.marginCents).toBe(6000);
		expect(f.confirmed).toEqual(baselineBefore);
	});

	it('applying the same quote again returns the same contract (no duplicate)', () => {
		const again = saveOrApply(b, {
			quoteId,
			title: 'Nouveau',
			target: { siteId: siteN },
			contract: { recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-12-03', end_date: '2026-12-24', duration_min: 60 },
			snapshot: { inputs: {}, result: {}, assumptions: {}, floor_cents: 5000 },
			mode: 'scenario',
			scenarioId
		});
		expect(again.already).toBe(true);
		expect((one<{ n: number }>(`SELECT count(*) n FROM contract WHERE site_id = ?`, siteN))!.n).toBe(1);
	});

	it('removing the scenario restores the original route totals', () => {
		const other = createScenario(b, 'Brouillon');
		const withN = createContract(b, { site_id: siteN, scenario_id: other, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-12-03', end_date: '2026-12-24', duration_min: 60, price_cents: 5500 });
		expect(planTotals(b, '2026-12-01', '2026-12-31', other).totals.travelMin).toBeGreaterThan(baselineBefore.travelMin);
		discardScenario(b, other);
		expect(one(`SELECT 1 FROM contract WHERE id = ?`, withN)).toBeUndefined();
		expect(planTotals(b, '2026-12-01', '2026-12-31').totals).toEqual(baselineBefore);
	});

	it('accepting twice never duplicates revenue or visits', () => {
		const expected = forecast(b, 'month', '2026-12-15', scenarioId).scenario!;
		const first = acceptScenario(b, scenarioId);
		expect(first.promoted).toBe(1);
		const second = acceptScenario(b, scenarioId);
		expect(second.already).toBe(true);
		const after = planTotals(b, '2026-12-01', '2026-12-31').totals;
		expect(after.revenueCents).toBe(expected.revenueCents);
		expect(after.visits).toBe(expected.visits);
		expect(plannedVisits(b, '2026-12-01', '2026-12-31').filter((v) => v.contract.site_id === siteN)).toHaveLength(4);
	});

	it('a scenario removal ends the baseline contract only on acceptance, and recomputes connecting legs', () => {
		const s2 = createScenario(b, 'Sans B');
		const before = planTotals(b, '2027-01-01', '2027-01-31').totals;
		const bContract = one<{ id: number }>(`SELECT id FROM contract WHERE site_id = ? AND scenario_id IS NULL`, siteB)!.id;
		removeFromScenario(b, s2, bContract, '2027-01-01');
		const scen = planTotals(b, '2027-01-01', '2027-01-31', s2).totals;
		expect(planTotals(b, '2027-01-01', '2027-01-31').totals).toEqual(before);
		expect(scen.visits).toBe(before.visits - 4);
		// A→B→home (12+10) replaced by A→home (10) each Thursday
		expect(before.travelMin - scen.travelMin).toBe(4 * 12);
	});
});

describe('fixed-monthly billing in a month with five visits', () => {
	it('recognises the monthly price once and reconciles visit-level allocations', () => {
		const site = createSite(b, { name: 'Bureaux', address: 'C', lat: 47.23, lng: -1.57 });
		const c = createContract(b, { site_id: site, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-12-01', end_date: '2026-12-31', duration_min: 30, billing_mode: 'monthly', price_cents: 22000 });
		const rec = monthlyReconciliation(b, '2026-12').find((r) => r.contractId === c)!;
		expect(rec.visits).toBe(5);
		expect(rec.allocations.map((a) => a.allocated)).toEqual([4400, 4400, 4400, 4400, 4400]);
		expect(rec.allocations.reduce((s, a) => s + (a.allocated ?? 0), 0)).toBe(22000);
		const withC = planTotals(b, '2026-12-01', '2026-12-31').totals.revenueCents;
		run(`DELETE FROM contract WHERE id = ?`, c);
		expect(withC - planTotals(b, '2026-12-01', '2026-12-31').totals.revenueCents).toBe(22000);
	});
});

describe('calendar and resilience', () => {
	it('a locked job keeps its time and a recurring exception removes one date', () => {
		setException(b, contractA, { date: '2027-01-07', kind: 'skip' });
		const jan = plannedVisits(b, '2027-01-01', '2027-01-31').filter((v) => v.contract.id === contractA).map((v) => v.date);
		expect(jan).not.toContain('2027-01-07');
		const d = scheduleDay(b, '2026-12-10');
		expect(d.schedule.items.find((i) => i.stop.meta?.contractId === contractA)!.start).toBe(480);
	});
	it('the week across the DST change keeps local times', () => {
		const before = scheduleDay(b, '2027-03-25').schedule.items.find((i) => i.stop.meta?.contractId === contractA)!.start;
		const after = scheduleDay(b, '2027-04-01').schedule.items.find((i) => i.stop.meta?.contractId === contractA)!.start;
		expect(before).toBe(480);
		expect(after).toBe(480);
	});
	it('an unknown route (provider timeout/offline) is a visible estimate, never zero', async () => {
		const far = createSite(b, { name: 'Loin', address: 'L', lat: 47.3, lng: -1.4 });
		const r = await simulate(b, { siteId: far, durationMin: 60, windowStart: 360, windowEnd: 1260, from: '2026-12-03', to: '2026-12-03' });
		const o = r.options[0];
		expect(o.uncertain).toBe(true);
		expect(o.newLegs.every((l) => l.minutes > 0 && l.source === 'estimate')).toBe(true);
		expect(r.provider.messages.join(' ')).toMatch(/estimation/);
	});
	it('the demo workspace is separate from real records', () => {
		run(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u1', 'T', 't@x.invalid', 1, datetime('now'), datetime('now'))`);
		run(`INSERT INTO membership (user_id, business_id) VALUES ('u1', ?)`, b);
		const demo = ensureDemoWorkspace('u1');
		expect(demo).not.toBe(b);
		expect(ensureDemoWorkspace('u1')).toBe(demo);
		expect(one<{ n: number }>(`SELECT count(*) n FROM site WHERE business_id = ? AND source = 'exemple'`, b)!.n).toBe(0);
	});
});
