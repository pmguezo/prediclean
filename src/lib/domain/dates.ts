// Calendar dates are handled as local Europe/Paris wall-clock values.
// A date is 'YYYY-MM-DD'; a time is minutes since local midnight.
// Visits are stored as (date, minutes) so a daylight-saving change never
// shifts an 08:00 appointment: arithmetic below is done on pure dates in UTC.

export type ISODate = string;

const DAY_MS = 86_400_000;

export function parseDate(d: ISODate): number {
	const [y, m, day] = d.split('-').map(Number);
	return Date.UTC(y, m - 1, day);
}

export function formatDate(ms: number): ISODate {
	const dt = new Date(ms);
	const y = dt.getUTCFullYear();
	const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
	const d = String(dt.getUTCDate()).padStart(2, '0');
	return `${y}-${m}-${d}`;
}

export function isValidDate(d: unknown): d is ISODate {
	if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
	return formatDate(parseDate(d)) === d;
}

export function addDays(d: ISODate, n: number): ISODate {
	return formatDate(parseDate(d) + n * DAY_MS);
}

export function diffDays(a: ISODate, b: ISODate): number {
	return Math.round((parseDate(b) - parseDate(a)) / DAY_MS);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(d: ISODate): number {
	const w = new Date(parseDate(d)).getUTCDay();
	return w === 0 ? 7 : w;
}

/** Monday of the week containing d (Monday-first weeks). */
export function startOfWeek(d: ISODate): ISODate {
	return addDays(d, 1 - isoWeekday(d));
}

export function startOfMonth(d: ISODate): ISODate {
	return d.slice(0, 8) + '01';
}

export function endOfMonth(d: ISODate): ISODate {
	const [y, m] = d.split('-').map(Number);
	return formatDate(Date.UTC(y, m, 0));
}

export function monthKey(d: ISODate): string {
	return d.slice(0, 7);
}

export function eachDay(from: ISODate, to: ISODate): ISODate[] {
	const out: ISODate[] = [];
	for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
	return out;
}

/** Today's date in Europe/Paris. */
export function todayParis(now: Date = new Date()): ISODate {
	const parts = new Intl.DateTimeFormat('fr-FR', {
		timeZone: 'Europe/Paris',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).formatToParts(now);
	const get = (t: string) => parts.find((p) => p.type === t)!.value;
	return `${get('year')}-${get('month')}-${get('day')}`;
}

/** UTC offset of Europe/Paris on a given date at a given local minute (for display/export only). */
export function parisOffsetMinutes(d: ISODate, minute = 12 * 60): number {
	const guess = parseDate(d) + minute * 60_000;
	const parts = new Intl.DateTimeFormat('en-GB', {
		timeZone: 'Europe/Paris',
		hour12: false,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit'
	}).formatToParts(new Date(guess));
	const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
	const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
	return Math.round((asUtc - guess) / 60_000);
}

export function minutesToHHMM(min: number): string {
	const sign = min < 0 ? '-' : '';
	const m = Math.abs(Math.round(min));
	return `${sign}${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function hhmmToMinutes(s: string): number | null {
	const m = /^(\d{1,2})[:hH](\d{2})$/.exec(s.trim());
	if (!m) return null;
	const h = Number(m[1]);
	const mm = Number(m[2]);
	if (h > 24 || mm > 59 || (h === 24 && mm > 0)) return null;
	return h * 60 + mm;
}

export const WEEKDAY_LABELS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
export const WEEKDAY_SHORT = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];

export function formatDateFr(d: ISODate, opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }): string {
	return new Intl.DateTimeFormat('fr-FR', { ...opts, timeZone: 'UTC' }).format(new Date(parseDate(d)));
}

/** "matin" / "après-midi" / "soir" for a start minute ("jeudi matin"). */
export function partOfDay(min: number): string {
	if (min < 12 * 60) return 'matin';
	if (min < 18 * 60) return 'après-midi';
	return 'soir';
}
