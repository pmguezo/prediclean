// Characterization tests written BEFORE the v2 refactor: they pin the current
// behaviour of orderDay, moves/reorder/locks, recurring checks, near-round results,
// import commits, actual totals and week/year forecasts.
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, newBusiness, overrides } from './testkit.ts';
import { all, one, run } from './db/index.ts';
import { createContract, createSite } from './records.ts';
import { buildDay, plannedVisits, scheduleDay } from './round.ts';
import { previewMove, reorderPreview } from './roundview.ts';
import { upsertVisit } from './visits.ts';
import { setException } from './records.ts';
import { checkRecurring } from './simulate.ts';
import { nearRound } from './nearround.ts';
import { commitImport } from './importer.ts';
import { actualTotals, forecast, planTotals } from './forecast.ts';
import { orderDay, simulateDay } from '#lib/domain/schedule.ts';
import { travelFn } from './geo/travel.ts';

const HOME = { lat: 47.2, lng: -1.6 };
const A = { lat: 47.21, lng: -1.58 };
const B = { lat: 47.22, lng: -1.55 };
const C = { lat: 47.23, lng: -1.57 };
const N = { lat: 47.215, lng: -1.565 };
let b = 0;
let sA = 0, sB = 0, sC = 0, sN = 0;
let cA = 0, cB = 0, cC = 0;

beforeAll(() => {
	freshDb();
	b = newBusiness();
	overrides(b, [
		[HOME, A, 10, 6], [HOME, B, 10, 6], [HOME, C, 12, 8], [HOME, N, 20, 14],
		[A, B, 12, 8], [A, C, 8, 5], [B, C, 9, 6], [A, N, 15, 10], [B, N, 12, 8], [C, N, 7, 4]
	]);
	sA = createSite(b, { name: 'A', address: 'a', ...A });
	sB = createSite(b, { name: 'B', address: 'b', ...B });
	sC = createSite(b, { name: 'C', address: 'c', ...C });
	sN = createSite(b, { name: 'N', address: 'n', ...N });
	// Thursday round: A fixed 08:00, B and C flexible
	cA = createContract(b, { site_id: sA, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-11-02', duration_min: 60, window_start: 480, window_end: 600, fixed_start: 480, price_cents: 5000 });
	cB = createContract(b, { site_id: sB, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-11-02', duration_min: 60, window_start: 540, window_end: 1080, price_cents: 5000 });
	cC = createContract(b, { site_id: sC, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-11-02', duration_min: 45, window_start: 540, window_end: 1080, billing_mode: 'monthly', price_cents: 20000 });
});

describe('orderDay', () => {
	it('keeps the fixed visit first and inserts flexible visits where they add the least driving', () => {
		const d = buildDay(b, '2026-12-03');
		expect(d.input.stops.map((s) => s.label)).toEqual(['A', 'C', 'B']);
		const sched = simulateDay(d.input, travelFn(b));
		expect(sched.travelMin).toBe(10 + 8 + 9 + 10);
		expect(sched.items.map((i) => i.start)).toEqual([480, 548, 602]);
	});
	it('is deterministic for an unchanged input', () => {
		const d = buildDay(b, '2026-12-03');
		const again = orderDay(d.input, travelFn(b));
		expect(again.map((s) => s.id)).toEqual(d.input.stops.map((s) => s.id));
	});
});

describe('moves, reorder and locks', () => {
	it('previews a same-day move without saving anything', () => {
		const p = previewMove(b, { contractId: cB, date: '2026-12-10', newDate: '2026-12-10', newStart: 900 });
		expect(p.sameDay).toBe(true);
		const after = p.after.items.find((i) => i.contractId === cB)!;
		// pilot behaviour: an unlocked planned start only orders the day; the visit starts
		// as early as the route allows (finding F-move, fixed in v2 by an earliest-start pin)
		expect(after.start).toBe(602);
		expect(one(`SELECT 1 FROM visit WHERE contract_id = ? AND date = '2026-12-10'`, cB)).toBeUndefined();
	});
	it('previews a move to another day with both days before and after', () => {
		const p = previewMove(b, { contractId: cB, date: '2026-12-10', newDate: '2026-12-11', newStart: 600 });
		expect(p.sameDay).toBe(false);
		expect(p.after.items.some((i) => i.contractId === cB)).toBe(false);
		expect(p.targetAfter!.items.some((i) => i.contractId === cB)).toBe(true);
	});
	it('applying a move to another day writes a move exception and a planned visit', () => {
		setException(b, cB, { date: '2026-12-17', kind: 'move', new_date: '2026-12-18', new_start: null, note: 'test' });
		upsertVisit(b, { contract_id: cB, date: '2026-12-18', planned_start: 600, locked: false });
		const dates = plannedVisits(b, '2026-12-14', '2026-12-20').filter((v) => v.contract.id === cB).map((v) => v.date);
		expect(dates).toEqual(['2026-12-18']);
		const fri = scheduleDay(b, '2026-12-18');
		// pilot behaviour: unlocked planned start is an ordering hint only (see F-move)
		expect(fri.schedule.items.find((i) => i.stop.meta?.contractId === cB)!.start).toBe(540);
	});
	it('a locked visit keeps its pinned time and refuses a move preview without unlock', () => {
		upsertVisit(b, { contract_id: cC, date: '2026-12-24', planned_start: 700, locked: true });
		const d = scheduleDay(b, '2026-12-24');
		expect(d.schedule.items.find((i) => i.stop.meta?.contractId === cC)!.start).toBe(700);
		expect(() => previewMove(b, { contractId: cC, date: '2026-12-24', newDate: '2026-12-24', newStart: 800 })).toThrow(/verrouillé/);
	});
	it('reorder benchmark reports its method and never worsens the day', () => {
		const r = reorderPreview(b, '2026-12-03');
		expect(r.method).toBe('exhaustif');
		expect(r.savedTravelMin).toBeGreaterThanOrEqual(0);
		expect(r.improved.travelMin).toBeLessThanOrEqual(r.original.travelMin);
	});
});

describe('recurring check', () => {
	it('tests each Thursday and reports average/maximum floor and off days', async () => {
		run(`INSERT INTO unavailability (business_id, start_date, end_date, label) VALUES (?, '2027-01-07', '2027-01-07', 'Congés')`, b);
		const r = await checkRecurring(b, {
			siteId: sN, durationMin: 60, windowStart: 360, windowEnd: 1260, from: '2026-12-31', to: '2026-12-31',
			recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, startDate: '2026-12-31', horizonWeeks: 4
		});
		expect(r.occurrences.map((o) => o.date)).toEqual(['2026-12-31', '2027-01-07', '2027-01-14', '2027-01-21']);
		expect(r.feasibleCount).toBe(3);
		expect(r.exceptions).toEqual([{ date: '2027-01-07', reason: 'Indisponible : Congés' }]);
		expect(r.avgFloorCents).toBe(r.maxFloorCents);
		expect(r.occurrences[0].deltaTravelMin).toBe(10);
	});
});

describe('near-round prospects', () => {
	it('shortlists public buildings near a stop with a straight-line then road detour', async () => {
		const ins = (id: number, rnic: string, p: { lat: number; lng: number }) => {
			run(
				`INSERT INTO pub_copro (id, rnic_id, name, address, city, lat, lng, lots_total, source_date, seen_at) VALUES (?, ?, ?, 'rue', 'Nantes', ?, ?, 20, '2026-10-01', '2026-10-01')`,
				id, rnic, `Copro ${rnic}`, p.lat, p.lng
			);
			run(`INSERT INTO pub_copro_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)`, id, p.lng, p.lng, p.lat, p.lat);
		};
		ins(1, 'AA1', { lat: 47.2105, lng: -1.5805 });
		ins(2, 'AA2', { lat: 47.26, lng: -1.4 });
		const r = await nearRound(b, { weekday: 4, categories: ['copro'], maxKm: 1, durationMin: 30 });
		expect(r.candidates).toBe(1);
		expect(r.shortlist[0].sourceId).toBe('AA1');
		expect(r.shortlist[0].uncertain).toBe(true);
		expect(r.shortlist[0].roadDetourMin).toBeGreaterThan(0);
	});
});

describe('import commit', () => {
	it('creates customers once by normalised name, sites and weekly contracts in one transaction', () => {
		const r = commitImport(b, [
			{ customer: 'Syndic Alpha', site: 'Résidence 1', address: '1 rue X', lat: 47.24, lng: -1.56, geocodeStatus: 'ok', weekdays: [2], duration: 45, priceCents: 4000 },
			{ customer: 'SYNDIC  alpha', site: 'Résidence 2', address: '2 rue X', lat: 47.25, lng: -1.56, geocodeStatus: 'ok' },
			{ customer: '', site: '', address: '' }
		] as never);
		expect(r).toMatchObject({ customers: 1, sites: 2, contracts: 1, skipped: [] });
		const n = one<{ n: number }>(`SELECT count(*) n FROM customer WHERE business_id = ? AND name LIKE 'Syndic%'`, b)!.n;
		expect(n).toBe(1);
	});
	it('rolls back everything when one row is invalid', () => {
		const before = one<{ n: number }>(`SELECT count(*) n FROM site WHERE business_id = ?`, b)!.n;
		expect(() =>
			commitImport(b, [
				{ customer: 'Beta', site: 'Ok', address: '3 rue', lat: 47.2, lng: -1.5, geocodeStatus: 'ok' },
				{ customer: 'Beta', site: 'Bad', address: '4 rue', lat: 47.3, lng: -1.4, geocodeStatus: 'ok', weekdays: [2], duration: 2 }
			] as never)
		).toThrow();
		expect(one<{ n: number }>(`SELECT count(*) n FROM site WHERE business_id = ?`, b)!.n).toBe(before);
	});
});

describe('actual totals', () => {
	it('uses actual values when entered and frozen estimates otherwise', () => {
		run(
			`INSERT INTO visit (business_id, contract_id, date, status, est_minutes, est_travel_min, est_meters, est_supplies_cents, est_revenue_cents, actual_minutes, actual_meters, actual_revenue_cents)
			 VALUES (?, ?, '2026-11-05', 'completed', 60, 10, 6000, 600, 5000, 70, 9000, NULL)`,
			b, cA
		);
		run(
			`INSERT INTO visit (business_id, contract_id, date, status, est_minutes, est_travel_min, est_meters, est_supplies_cents, est_revenue_cents)
			 VALUES (?, ?, '2026-11-05', 'completed', 60, 12, 8000, 600, 5000)`,
			b, cB
		);
		const t = actualTotals(b, '2026-11-01', '2026-11-30');
		expect(t.visits).toBe(2);
		expect(t.siteMin).toBe(130);
		expect(t.travelMin).toBe(22);
		expect(t.meters).toBe(17000);
		expect(t.revenueCents).toBe(10000);
		// labour = 24 €/h × 152 min; vehicle = 0.40 €/km × 17 km; supplies 12 €
		expect(t.labourCents).toBe(6080);
		expect(t.vehicleCents).toBe(680);
		expect(t.marginCents).toBe(10000 - 6080 - 680 - 1200);
	});
});

describe('week and year forecasts', () => {
	it('a week sums its days', () => {
		const f = forecast(b, 'week', '2026-12-02', null);
		expect(f.from).toBe('2026-11-30');
		expect(f.to).toBe('2026-12-06');
		expect(f.confirmed.visits).toBe(3);
		expect(f.confirmed.travelMin).toBe(37);
		// per-visit 50 + 50, monthly 200 € over December's 5 Thursdays = 40 €
		expect(f.confirmed.revenueCents).toBe(14000);
	});
	it('a year counts every Thursday occurrence and each monthly forfait once per month', () => {
		const y = planTotals(b, '2027-01-01', '2027-12-31').totals;
		const thursdays = all<{ d: string }>(`WITH RECURSIVE d(x) AS (SELECT '2027-01-01' UNION ALL SELECT date(x, '+1 day') FROM d WHERE x < '2027-12-31') SELECT x d FROM d WHERE strftime('%w', x) = '4'`).length;
		expect(thursdays).toBe(52);
		// A: 52 − 1 day off; C: 52 − 1 (day off); B: 52 − 1 (day off) − nothing moved in 2027
		expect(y.visits).toBeGreaterThanOrEqual(3 * 52 - 3);
		expect(y.revenueCents % 100).toBe(0);
	});
});
