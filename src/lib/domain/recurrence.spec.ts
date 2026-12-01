import { describe, expect, it } from 'vitest';
import { generateOccurrences, occurrencesPerYear } from './recurrence.ts';
import { isoWeekday, parisOffsetMinutes, startOfWeek } from './dates.ts';

describe('recurrence', () => {
	it('weekly Thursdays across the March 2027 DST change keep their local time', () => {
		// DST in France: Sunday 28 March 2027
		const occ = generateOccurrences({ kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, { startDate: '2027-03-01' }, '2027-03-22', '2027-04-04');
		expect(occ.map((o) => o.date)).toEqual(['2027-03-25', '2027-04-01']);
		expect(parisOffsetMinutes('2027-03-25', 8 * 60)).toBe(60);
		expect(parisOffsetMinutes('2027-04-01', 8 * 60)).toBe(120);
		expect(occ.every((o) => o.startOverride === null)).toBe(true);
	});
	it('a week across the change still has 7 days, Monday first', () => {
		expect(startOfWeek('2027-03-28')).toBe('2027-03-22');
		expect(isoWeekday('2027-03-22')).toBe(1);
	});
	it('applies a single-date exception (skip and move)', () => {
		const occ = generateOccurrences(
			{ kind: 'weekly', weekdays: [4], intervalWeeks: 1 },
			{ startDate: '2026-12-01' },
			'2026-12-01',
			'2026-12-31',
			[
				{ date: '2026-12-24', kind: 'skip' },
				{ date: '2026-12-31', kind: 'move', newDate: '2026-12-30', newStart: 600 }
			]
		);
		expect(occ.map((o) => o.date)).toEqual(['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-30']);
		expect(occ[3]).toMatchObject({ moved: true, originalDate: '2026-12-31', startOverride: 600 });
	});
	it('respects contract start and end', () => {
		const occ = generateOccurrences({ kind: 'weekly', weekdays: [1, 3], intervalWeeks: 1 }, { startDate: '2026-12-02', endDate: '2026-12-09' }, '2026-11-01', '2027-01-31');
		expect(occ.map((o) => o.date)).toEqual(['2026-12-02', '2026-12-07', '2026-12-09']);
	});
	it('every other week', () => {
		const occ = generateOccurrences({ kind: 'weekly', weekdays: [2], intervalWeeks: 2 }, { startDate: '2026-12-01' }, '2026-12-01', '2026-12-31');
		expect(occ.map((o) => o.date)).toEqual(['2026-12-01', '2026-12-15', '2026-12-29']);
	});
	it('monthly last Friday and day 31 clamps', () => {
		expect(generateOccurrences({ kind: 'monthly_nth', weekday: 5, nth: -1 }, { startDate: '2026-01-01' }, '2026-02-01', '2026-03-31').map((o) => o.date)).toEqual(['2026-02-27', '2026-03-27']);
		expect(generateOccurrences({ kind: 'monthly_day', day: 31 }, { startDate: '2026-01-01' }, '2026-02-01', '2026-04-30').map((o) => o.date)).toEqual(['2026-02-28', '2026-03-31', '2026-04-30']);
	});
	it('a month with five Thursdays', () => {
		// December 2026 has Thursdays 3, 10, 17, 24, 31
		const occ = generateOccurrences({ kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, { startDate: '2026-12-01' }, '2026-12-01', '2026-12-31');
		expect(occ).toHaveLength(5);
		expect(occurrencesPerYear({ kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, '2026-12-01')).toBe(52);
	});
});
