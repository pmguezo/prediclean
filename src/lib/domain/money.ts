// Money is handled in integer cents to avoid floating point drift.

export type Cents = number;

export function eurosToCents(eur: number): Cents {
	return Math.round(eur * 100);
}

export function centsToEuros(c: Cents): number {
	return c / 100;
}

const fmt = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const fmt0 = new Intl.NumberFormat('fr-FR', {
	style: 'currency',
	currency: 'EUR',
	minimumFractionDigits: 0,
	maximumFractionDigits: 0
});

/** "50,00 €" */
export function formatEur(c: Cents): string {
	// typographic minus, like formatSignedEur, so negative amounts look the same everywhere
	return fmt.format(c / 100).replace('-', '−');
}

/** "50 €" when whole, "50,25 €" otherwise. */
export function formatEurShort(c: Cents): string {
	// never "12,3 €": either whole euros or two decimals
	return (c % 100 === 0 ? fmt0.format(c / 100) : fmt.format(c / 100)).replace('-', '−');
}

export function formatSignedEur(c: Cents): string {
	return (c > 0 ? '+' : c < 0 ? '−' : '') + formatEurShort(Math.abs(c));
}

/** Parse "12,50", "12.5", "12 €" → cents. Returns null when not a number. */
export function parseEurInput(s: string | number | null | undefined): Cents | null {
	if (s === null || s === undefined) return null;
	if (typeof s === 'number') return Number.isFinite(s) ? eurosToCents(s) : null;
	const t = s.replace(/\s|€| | /g, '').replace(',', '.');
	if (t === '') return null;
	if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
	return eurosToCents(Number(t));
}

const kmFmt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
export function formatKm(meters: number): string {
	return `${kmFmt.format(meters / 1000)} km`;
}

export function formatMinutes(min: number): string {
	const m = Math.round(min);
	if (Math.abs(m) < 60) return `${m} min`;
	const h = Math.trunc(m / 60);
	const r = Math.abs(m % 60);
	return r === 0 ? `${h} h` : `${h} h ${String(r).padStart(2, '0')}`;
}

export function formatSignedMinutes(min: number): string {
	const m = Math.round(min);
	return (m > 0 ? '+' : m < 0 ? '−' : '') + formatMinutes(Math.abs(m));
}

const pctFmt = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
export function formatPct(fraction: number): string {
	return `${pctFmt.format(fraction * 100)} %`;
}
