// Milestone B — working patterns: split shifts, overrides, absences, previews of affected work.
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, newBusiness, overrides } from './testkit.ts';
import { one } from './db/index.ts';
import { createContract, createSite } from './records.ts';
import { scheduleDay, plannedVisits } from './round.ts';
import { applyAvailability, ownerWorkerId, previewAvailability, setOverride, setWeeklyPattern } from './availability.ts';

const HOME = { lat: 47.2, lng: -1.6 };
const A = { lat: 47.21, lng: -1.58 };
const B = { lat: 47.22, lng: -1.55 };
let b = 0, w = 0, cA = 0, cB = 0;

beforeAll(() => {
	freshDb();
	b = newBusiness();
	w = ownerWorkerId(b)!;
	overrides(b, [[HOME, A, 10, 6], [HOME, B, 12, 8], [A, B, 9, 5]]);
	const sA = createSite(b, { name: 'Matin', address: 'a', ...A });
	const sB = createSite(b, { name: 'Soir', address: 'b', ...B });
	cA = createContract(b, { site_id: sA, recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, start_date: '2027-01-05', duration_min: 90, window_start: 360, window_end: 600, price_cents: 6000 });
	cB = createContract(b, { site_id: sB, recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, start_date: '2027-01-05', duration_min: 60, window_start: 1020, window_end: 1200, price_cents: 5000 });
	// split shift 06:00–09:00 and 17:00–20:00, Monday to Friday
	setWeeklyPattern(b, w, '2027-01-01', [1, 2, 3, 4, 5].map((weekday) => ({ weekday, intervals: [{ start: 360, end: 540 }, { start: 1020, end: 1200 }] })));
});

describe('split shift 06:00–09:00 and 17:00–20:00', () => {
	it('places the morning visit in the morning, goes home for the break, and the evening visit after 17:00', () => {
		const d = scheduleDay(b, '2027-01-05');
		const items = d.schedule.items;
		const morning = items.find((i) => i.stop.meta?.contractId === cA)!;
		const evening = items.find((i) => i.stop.meta?.contractId === cB)!;
		expect(morning.start).toBe(370); // leaves at 06:00, 10 min drive
		expect(evening.start).toBeGreaterThanOrEqual(1020 + 12);
		expect(items.some((i) => i.stop.meta?.block && i.stop.loc)).toBe(true);
		expect(d.schedule.feasible).toBe(true);
		// travel: home→A 10, A→home 10 (coupure), home→B 12, B→home 12
		expect(d.schedule.travelMin).toBe(44);
	});
	it('a morning visit that would run into the coupure is a conflict', () => {
		const s = createSite(b, { name: 'Long', address: 'l', lat: 47.205, lng: -1.59 });
		const c = createContract(b, { site_id: s, recurrence: { kind: 'once', date: '2027-01-06' }, start_date: '2027-01-06', duration_min: 200, window_start: 360, window_end: 900, price_cents: 9000 });
		const d = scheduleDay(b, '2027-01-06');
		expect(d.schedule.feasible).toBe(false);
		expect(d.schedule.conflicts[0].message).toMatch(/coupure/i);
		void c;
	});
});

describe('overrides, absences and previews', () => {
	it('a one-off day off makes the day unavailable', () => {
		setOverride(b, w, '2027-01-12', [], 'Rendez-vous médical');
		const d = scheduleDay(b, '2027-01-12');
		expect(d.input.working).toBe(false);
		expect(d.input.offReason).toMatch(/médical/);
	});
	it('previewing an absence lists the visits it affects and saves nothing', async () => {
		const p = await previewAvailability(b, { workerId: w, absence: { start: '2027-01-19', end: '2027-01-19', label: 'Congés' } }, '2027-01-18', '2027-01-24');
		expect(p.affected.map((a) => a.date)).toEqual(['2027-01-19', '2027-01-19']);
		expect(p.affected[0].suggestedDate).toBe('2027-01-20');
		expect(one(`SELECT 1 FROM unavailability WHERE business_id = ? AND start_date = '2027-01-19'`, b)).toBeUndefined();
	});
	it('applying the absence with a move and a skip changes exactly those visits', () => {
		applyAvailability(b, { workerId: w, absence: { start: '2027-01-19', end: '2027-01-19', label: 'Congés' } }, [
			{ contractId: cA, date: '2027-01-19', action: 'move', newDate: '2027-01-20' },
			{ contractId: cB, date: '2027-01-19', action: 'skip' }
		]);
		const wk = plannedVisits(b, '2027-01-18', '2027-01-24').map((v) => `${v.contract.id}@${v.date}`);
		expect(wk).toEqual([`${cA}@2027-01-20`]);
	});
	it('a new pattern from a date leaves earlier weeks unchanged', () => {
		setWeeklyPattern(b, w, '2027-02-01', [1, 2, 3, 4, 5].map((weekday) => ({ weekday, intervals: [{ start: 420, end: 1110 }] })));
		expect(scheduleDay(b, '2027-01-26').input.stops.some((s) => s.meta?.block)).toBe(true);
		expect(scheduleDay(b, '2027-02-02').input.stops.some((s) => s.meta?.block)).toBe(false);
	});
});
