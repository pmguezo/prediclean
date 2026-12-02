// Visit generation from calendar dates, contract start/end and exceptions.
import { addDays, diffDays, isoWeekday, parseDate, startOfWeek, type ISODate } from './dates.ts';

export type Recurrence =
	| { kind: 'once'; date: ISODate }
	| { kind: 'weekly'; weekdays: number[]; intervalWeeks: number }
	| { kind: 'monthly_nth'; weekday: number; nth: number } // nth: 1..4 or -1 (last)
	| { kind: 'monthly_day'; day: number };

export interface ExceptionRule {
	date: ISODate;
	kind: 'skip' | 'move';
	newDate?: ISODate | null;
	newStart?: number | null;
	note?: string | null;
}

export interface Occurrence {
	date: ISODate;
	originalDate: ISODate;
	moved: boolean;
	startOverride: number | null;
}

export function validateRecurrence(r: unknown): Recurrence {
	const x = r as Recurrence;
	if (!x || typeof x !== 'object') throw new Error('Récurrence invalide');
	switch (x.kind) {
		case 'once':
			if (!/^\d{4}-\d{2}-\d{2}$/.test(x.date)) throw new Error('Date du passage invalide');
			return { kind: 'once', date: x.date };
		case 'weekly': {
			const wd = [...new Set((x.weekdays ?? []).map(Number))].filter((d) => d >= 1 && d <= 7).sort();
			if (wd.length === 0) throw new Error('Choisissez au moins un jour de la semaine');
			const iv = Math.max(1, Math.min(8, Math.round(Number(x.intervalWeeks) || 1)));
			return { kind: 'weekly', weekdays: wd, intervalWeeks: iv };
		}
		case 'monthly_nth': {
			const nth = Number(x.nth);
			if (![1, 2, 3, 4, -1].includes(nth)) throw new Error('Rang dans le mois invalide');
			const wd = Number(x.weekday);
			if (wd < 1 || wd > 7) throw new Error('Jour invalide');
			return { kind: 'monthly_nth', weekday: wd, nth };
		}
		case 'monthly_day': {
			const d = Math.round(Number(x.day));
			if (d < 1 || d > 31) throw new Error('Jour du mois invalide');
			return { kind: 'monthly_day', day: d };
		}
		default:
			throw new Error('Type de récurrence inconnu');
	}
}

function matches(r: Recurrence, d: ISODate, anchor: ISODate): boolean {
	switch (r.kind) {
		case 'once':
			return d === r.date;
		case 'weekly': {
			if (!r.weekdays.includes(isoWeekday(d))) return false;
			if (r.intervalWeeks === 1) return true;
			const weeks = Math.floor(diffDays(startOfWeek(anchor), startOfWeek(d)) / 7);
			return weeks >= 0 && weeks % r.intervalWeeks === 0;
		}
		case 'monthly_nth': {
			if (isoWeekday(d) !== r.weekday) return false;
			const day = Number(d.slice(8, 10));
			if (r.nth > 0) return Math.ceil(day / 7) === r.nth;
			// last: adding 7 days changes the month
			return addDays(d, 7).slice(0, 7) !== d.slice(0, 7);
		}
		case 'monthly_day': {
			const day = Number(d.slice(8, 10));
			if (day === r.day) return true;
			// day 31 in a 30-day month → last day of month
			const last = addDays(d, 1).slice(0, 7) !== d.slice(0, 7);
			return last && r.day > day;
		}
	}
}

/**
 * Occurrences between [from, to] (inclusive), bounded by the contract
 * [start, end]. Skips and moves are applied; a move can bring an occurrence
 * into or out of the range.
 */
export function generateOccurrences(
	r: Recurrence,
	contract: { startDate: ISODate; endDate?: ISODate | null; anchor?: ISODate | null },
	from: ISODate,
	to: ISODate,
	exceptions: ExceptionRule[] = []
): Occurrence[] {
	const lo = from > contract.startDate ? from : contract.startDate;
	const hi = contract.endDate && contract.endDate < to ? contract.endDate : to;
	const exByDate = new Map(exceptions.map((e) => [e.date, e]));
	const out: Occurrence[] = [];
	const pushIfInRange = (o: Occurrence) => {
		if (o.date >= from && o.date <= to) out.push(o);
	};
	// scan a slightly wider window so moved occurrences can enter the range
	const scanLo = addDays(lo, -31) > contract.startDate ? addDays(lo, -31) : contract.startDate;
	const scanHi = contract.endDate && contract.endDate < addDays(hi, 31) ? contract.endDate : addDays(hi, 31);
	if (parseDate(scanHi) < parseDate(scanLo)) return [];
	for (let d = scanLo; d <= scanHi; d = addDays(d, 1)) {
		if (!matches(r, d, contract.anchor ?? contract.startDate)) continue;
		const ex = exByDate.get(d);
		if (ex?.kind === 'skip') continue;
		if (ex?.kind === 'move' && ex.newDate) {
			pushIfInRange({ date: ex.newDate, originalDate: d, moved: true, startOverride: ex.newStart ?? null });
			continue;
		}
		if (d < lo || d > hi) continue;
		out.push({ date: d, originalDate: d, moved: ex?.kind === 'move', startOverride: ex?.newStart ?? null });
	}
	return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Occurrences per year (for monthly volume assumptions), counted over a reference year. */
export function occurrencesPerYear(r: Recurrence, refStart: ISODate): number {
	if (r.kind === 'once') return 1;
	const end = addDays(refStart, 364);
	return generateOccurrences(r, { startDate: refStart }, refStart, end).length;
}

export function describeRecurrence(r: Recurrence): string {
	const days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
	switch (r.kind) {
		case 'once':
			return `Une seule fois, le ${r.date.split('-').reverse().join('/')}`;
		case 'weekly': {
			const list = r.weekdays.map((d) => days[d - 1]).join(', ');
			if (r.intervalWeeks === 1) return `Chaque semaine : ${list}`;
			return `Toutes les ${r.intervalWeeks} semaines : ${list}`;
		}
		case 'monthly_nth': {
			const rank = r.nth === -1 ? 'dernier' : ['premier', 'deuxième', 'troisième', 'quatrième'][r.nth - 1];
			return `Chaque mois, le ${rank} ${days[r.weekday - 1]}`;
		}
		case 'monthly_day':
			return `Chaque mois, le ${r.day}`;
	}
}
