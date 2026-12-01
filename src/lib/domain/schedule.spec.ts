import { describe, expect, it } from 'vitest';
import { bindingConstraint, evaluateInsertions, reorderDay, simulateDay, type DayInput, type Leg, type Loc, type Stop } from './schedule.ts';

const L = (key: string, lat = 47.2, lng = -1.55): Loc => ({ key, lat, lng, label: key });
const base = L('base');
const A = L('A');
const B = L('B');
const N = L('N');

function table(entries: Record<string, [number, number]>) {
	return (from: Loc, to: Loc): Leg => {
		const v = entries[`${from.key}>${to.key}`];
		if (!v) return { minutes: 30, meters: 20000, source: 'estimate', uncertain: true };
		return { minutes: v[0], meters: v[1] * 1000, source: 'test', uncertain: false };
	};
}

const visit = (id: string, loc: Loc, o: Partial<Stop> = {}): Stop => ({
	id, kind: 'visit', label: id, loc, duration: 60, windowStart: 6 * 60, windowEnd: 20 * 60, status: 'confirmed', ...o
});

function day(stops: Stop[], o: Partial<DayInput> = {}): DayInput {
	return { date: '2026-12-03', startLoc: base, endLoc: base, dayStart: 7 * 60, dayEnd: 18 * 60, bufferMin: 0, stops, working: true, ...o };
}

describe('insertion (acceptance #3 travel inputs)', () => {
	// A→B old leg 12 min / 8 km. A→N 15 min / 10 km, N→B 12 min / 8 km: total 27 min / 18 km.
	const travel = table({
		'base>A': [10, 6], 'A>B': [12, 8], 'B>base': [10, 6],
		'A>N': [15, 10], 'N>B': [12, 8], 'base>N': [20, 14], 'N>base': [20, 14], 'B>N': [14, 9]
	});
	const d = day([visit('A', A, { fixedStart: 8 * 60 }), visit('B', B)]);
	const cand: Stop = { id: 'N', kind: 'visit', label: 'Nouveau', loc: N, duration: 60, windowStart: 6 * 60, windowEnd: 13 * 60, status: 'proposed' };
	const { options } = evaluateInsertions(d, cand, travel);
	const between = options.find((o) => o.position === 1)!;
	it('adds 15 driving minutes and 10 km between A and B', () => {
		expect(between.feasible).toBe(true);
		expect(between.deltaTravelMin).toBe(15);
		expect(between.deltaMeters).toBe(10000);
		expect(between.displacedLeg?.leg.minutes).toBe(12);
		expect(between.newLegs.reduce((s, l) => s + l.leg.minutes, 0)).toBe(27);
		expect(between.newLegs.reduce((s, l) => s + l.leg.meters, 0)).toBe(18000);
	});
	it('reports reserved time = travel + site + waiting', () => {
		expect(between.deltaCommittedMin).toBe(75);
		expect(between.start).toBe(9 * 60 + 15);
	});
	it('reports the confirmed visit it shifts', () => {
		expect(between.shiftedConfirmed.map((s) => s.id)).toEqual(['B']);
	});
});

describe('constraints', () => {
	const travel = table({ 'base>A': [10, 6], 'A>base': [10, 6], 'A>B': [12, 8], 'B>base': [10, 6], 'base>B': [10, 6] });
	it('a locked job keeps its time and blocks an insertion that would make it late', () => {
		const d = day([visit('A', A, { fixedStart: 9 * 60, locked: true })]);
		const cand: Stop = { id: 'B', kind: 'visit', label: 'B', loc: B, duration: 120, windowStart: 7 * 60, windowEnd: 18 * 60, status: 'proposed' };
		const { options } = evaluateInsertions(d, cand, travel);
		const before = options.find((o) => o.position === 0)!;
		expect(before.feasible).toBe(false);
		expect(before.conflicts[0].kind).toBe('fixed');
		expect(options.find((o) => o.position === 1)!.feasible).toBe(true);
	});
	it('an impossible access window is explained', () => {
		const d = day([]);
		const cand: Stop = { id: 'B', kind: 'visit', label: 'B', loc: B, duration: 90, windowStart: 8 * 60, windowEnd: 9 * 60, status: 'proposed' };
		const { options } = evaluateInsertions(d, cand, travel);
		expect(options.every((o) => !o.feasible)).toBe(true);
		const c = bindingConstraint(options);
		expect(c?.kind).toBe('duration');
		expect(c?.message).toMatch(/créneau d'accès/);
	});
	it('late return is reported against end of day', () => {
		const d = day([visit('A', A, { duration: 600 })], { dayEnd: 12 * 60 });
		const s = simulateDay(d, travel);
		expect(s.feasible).toBe(false);
		expect(s.conflicts[0].kind).toBe('day_end');
	});
	it('a day off rejects visits', () => {
		const s = simulateDay(day([visit('A', A)], { working: false, offReason: 'Congés' }), travel);
		expect(s.conflicts[0]).toMatchObject({ kind: 'day_off', message: 'Congés' });
	});
	it('breaks are respected inside their window', () => {
		const br: Stop = { id: 'p', kind: 'break', label: 'Déjeuner', duration: 45, windowStart: 12 * 60, windowEnd: 14 * 60 };
		const s = simulateDay(day([visit('A', A, { fixedStart: 11 * 60 }), br, visit('B', B)]), travel);
		const p = s.items.find((i) => i.stop.id === 'p')!;
		expect(p.start).toBe(12 * 60);
		expect(s.items.find((i) => i.stop.id === 'B')!.arrive).toBe(12 * 60 + 45 + 12);
		expect(s.breakMin).toBe(45);
	});
	it('unknown legs are estimates, never zero', () => {
		const s = simulateDay(day([visit('X', L('X'))]), table({}));
		expect(s.travelMin).toBeGreaterThan(0);
		expect(s.uncertainLegs).toBe(2);
	});
});

describe('reorder', () => {
	it('finds a shorter order and preserves locked visits', () => {
		const C = L('C');
		const t = table({
			'base>A': [10, 5], 'A>B': [30, 20], 'B>C': [30, 20], 'C>base': [10, 5],
			'A>C': [5, 3], 'C>B': [5, 3], 'B>base': [10, 5], 'base>C': [10, 5], 'base>B': [10, 5], 'B>A': [30, 20], 'C>A': [5, 3]
		});
		const d = day([visit('A', A, { locked: true, fixedStart: 8 * 60 }), visit('B', B), visit('C', C)]);
		const r = reorderDay(d, t);
		expect(r.order.map((s) => s.id)).toEqual(['A', 'C', 'B']);
		expect(r.savedTravelMin).toBe(50);
		expect(r.improved.items[0].start).toBe(8 * 60);
	});
});
