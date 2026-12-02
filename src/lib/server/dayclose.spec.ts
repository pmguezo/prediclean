// Milestone B — closing the day: outcomes, minutes and km including the journey home,
// purchases, exact attribution, later audited correction, outstanding days.
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, newBusiness, overrides } from './testkit.ts';
import { one } from './db/index.ts';
import { createContract, createSite } from './records.ts';
import { closeDay, closeHistory, outstandingDays, splitByWeights, todayView } from './dayclose.ts';
import { actualTotals } from './forecast.ts';
import { updateSettings } from './settings.ts';

const HOME = { lat: 47.2, lng: -1.6 };
const A = { lat: 47.21, lng: -1.58 };
const B = { lat: 47.22, lng: -1.55 };
let b = 0, cA = 0, cB = 0;

beforeAll(() => {
	freshDb();
	b = newBusiness();
	overrides(b, [[HOME, A, 10, 6], [A, B, 12, 8], [HOME, B, 10, 6]]);
	const sA = createSite(b, { name: 'A', address: 'a', ...A, access_notes: 'Code 1234, local poubelles au fond' });
	const sB = createSite(b, { name: 'B', address: 'b', ...B });
	cA = createContract(b, { site_id: sA, recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, start_date: '2026-11-03', duration_min: 60, window_start: 480, window_end: 600, fixed_start: 480, price_cents: 5000 });
	cB = createContract(b, { site_id: sB, recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, start_date: '2026-11-03', duration_min: 60, window_start: 540, window_end: 1080, billing_mode: 'hourly', price_cents: 3000 });
});

describe('largest-remainder split', () => {
	it('always sums to the total', () => {
		expect(splitByWeights(31, [10, 12, 10])).toEqual([10, 11, 10]);
		expect(splitByWeights(5, [0, 0])).toEqual([2, 3]);
	});
});

describe('today and closing the day', () => {
	it('shows the next stops with access notes', () => {
		const v = todayView(b, '2026-11-24');
		expect(v.stops.map((s) => s.label)).toEqual(['A', 'B']);
		expect(v.stops[0].access).toMatch(/Code/);
		expect(v.returnLeg?.minutes).toBe(10);
	});
	it('closes the day with real km including the way home, a partial visit and a purchase', () => {
		const r = closeDay(b, {
			date: '2026-11-24',
			visits: [
				{ contractId: cA, outcome: 'done' },
				{ contractId: cB, outcome: 'partial', minutes: 40, issue: 'Ascenseur en panne' }
			],
			vehicleKm: 25,
			purchases: [{ label: 'Sacs', cents: 450 }],
			idempotencyKey: 'close-key-0001'
		});
		expect(r.travelMinutes).toBe(32); // planned 10 + 12 + 10 (home) since none entered
		expect(r.vehicleMeters).toBe(25000);
		expect(r.workerMinutes).toBe(60 + 40 + 32);
		const t = actualTotals(b, '2026-11-24', '2026-11-24');
		expect(t.travelMin).toBe(32);
		expect(t.meters).toBe(25000);
		expect(t.siteMin).toBe(100);
		// per visit 50 € + hourly 30 €/h × 40 min = 20 €
		expect(t.revenueCents).toBe(7000);
		expect(t.otherCents).toBe(450);
	});
	it('a retry with the same key does not close twice; a correction needs a reason and keeps history', () => {
		closeDay(b, { date: '2026-11-24', visits: [{ contractId: cA, outcome: 'done' }, { contractId: cB, outcome: 'partial', minutes: 40 }], idempotencyKey: 'close-key-0001' });
		expect(closeHistory(b, '2026-11-24')).toHaveLength(1);
		expect(() => closeDay(b, { date: '2026-11-24', visits: [{ contractId: cA, outcome: 'done' }, { contractId: cB, outcome: 'done' }] })).toThrow(/motif/);
		const before = actualTotals(b, '2026-11-24', '2026-11-24');
		updateSettings(b, { hourlyValueCents: 3600 }, { effectiveFrom: '2026-12-01', reason: 'Nouveau tarif' });
		closeDay(b, { date: '2026-11-24', visits: [{ contractId: cA, outcome: 'done' }, { contractId: cB, outcome: 'done' }], vehicleKm: 25, reason: 'B fini en fait', purchases: [{ label: 'Sacs', cents: 450 }] });
		const h = closeHistory(b, '2026-11-24');
		expect(h.map((x) => x.version)).toEqual([2, 1]);
		expect(h[1].superseded_at).not.toBeNull();
		const after = actualTotals(b, '2026-11-24', '2026-11-24');
		expect(after.siteMin).toBe(120);
		// November rates are still the ones in force on the 24th (24 €/h), not December's
		expect(after.labourCents - before.labourCents).toBe(Math.round((2400 * 20) / 60));
		expect(one<{ n: number }>(`SELECT count(*) n FROM audit_log WHERE action = 'day_close_correction'`)!.n).toBe(2);
	});
	it('a missed visit earns nothing per visit and costs no travel; days never closed stay outstanding', () => {
		closeDay(b, { date: '2026-11-17', visits: [{ contractId: cA, outcome: 'missed' }, { contractId: cB, outcome: 'done' }] });
		const t = actualTotals(b, '2026-11-17', '2026-11-17');
		expect(t.revenueCents).toBe(3000);
		const out = outstandingDays(b, null, 30, '2026-12-02');
		expect(out.map((o) => o.date)).toEqual(['2026-12-01', '2026-11-10', '2026-11-03'].filter((d) => d >= '2026-11-02'));
	});
	it('refuses a future day and an incomplete declaration', () => {
		expect(() => closeDay(b, { date: '2099-01-06', visits: [] })).toThrow(/venir/);
		expect(() => closeDay(b, { date: '2026-12-01', visits: [{ contractId: cA, outcome: 'done' }] })).toThrow(/chaque passage/);
	});
});
