// Monthly billing rules (forfait mensuel), in integer cents.
//
// Three explicit rules, chosen per contract term:
//
//  - full ("Forfait plein", the pilot rule, kept for existing records):
//      the whole monthly amount for each calendar month that has at least one
//      scheduled visit after exceptions. A month with no visit is not billed.
//      Skips, starts and stops inside the month do not change the amount.
//  - calendar_days ("Prorata des jours calendaires"):
//      amount × active days ÷ days in the month, where active days are the days
//      between the contract start and end (inclusive) inside the month.
//      Skips do not change it. A month with active days but no visit is still
//      billed; that amount is attached to the month, not to a visit.
//  - scheduled_visits ("Prorata des passages prévus"):
//      amount × scheduled visits ÷ nominal visits, where nominal visits are the
//      occurrences the recurrence would have in the whole month without the
//      contract start/end and without exceptions (the unshortened period).
//      Capped at the full amount. A month with no visit is not billed.
//
// Rounding: the month amount is rounded half-up to the cent once. It is then split
// equally across the month's visits; the leftover cents go to the last visit, so
// visit allocations always add up to the month amount exactly.

import type { Cents } from './money.ts';
import { diffDays, endOfMonth, startOfMonth, type ISODate } from './dates.ts';

export type ProrationRule = 'full' | 'calendar_days' | 'scheduled_visits';

export const PRORATION_LABELS: Record<ProrationRule, string> = {
	full: 'Forfait complet (montant entier pour chaque mois comptant au moins un passage)',
	calendar_days: 'Prorata des jours calendaires (début et fin de contrat)',
	scheduled_visits: 'Prorata des passages prévus (par rapport au mois complet)'
};

/** a × num ÷ den rounded half-up, exact on integers. */
export function mulDivRound(a: number, num: number, den: number): number {
	if (den <= 0) throw new Error('dénominateur nul');
	return Math.floor((2 * a * num + den) / (2 * den));
}

export function allocateEqually(amount: Cents, count: number): Cents[] {
	if (count <= 0) return [];
	const base = Math.floor(amount / count);
	const out = Array.from({ length: count }, () => base);
	out[count - 1] += amount - base * count;
	return out;
}

export interface MonthInput {
	month: string; // YYYY-MM
	priceCents: Cents;
	rule: ProrationRule;
	/** contract active period (start/end of the contract, clipped by term changes) */
	activeFrom: ISODate;
	activeTo: ISODate | null;
	/** scheduled visit dates in the month, after exceptions, sorted */
	scheduled: ISODate[];
	/** occurrences in the whole month ignoring contract bounds and exceptions */
	nominal: number;
}

export interface MonthRecognition {
	amountCents: Cents;
	allocations: { date: ISODate; cents: Cents }[];
	/** part of the amount not attached to any visit (calendar rule, month with no visit) */
	unattachedCents: Cents;
	explanation: string;
	numerator: number;
	denominator: number;
}

const eur = (c: number) => (c / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';

export function recogniseMonth(m: MonthInput): MonthRecognition {
	const first = startOfMonth(`${m.month}-01`);
	const last = endOfMonth(first);
	const dim = diffDays(first, last) + 1;
	const n = m.scheduled.length;
	let amount = 0;
	let num = 0;
	let den = 1;
	let explanation = '';
	if (m.rule === 'full') {
		amount = n > 0 ? m.priceCents : 0;
		num = n > 0 ? 1 : 0;
		explanation =
			n > 0
				? `Forfait complet : ${eur(m.priceCents)} retenus pour le mois (${n} passage${n > 1 ? 's' : ''} prévu${n > 1 ? 's' : ''}).`
				: 'Forfait complet : aucun passage ce mois-ci, rien n’est facturé.';
	} else if (m.rule === 'calendar_days') {
		const lo = m.activeFrom > first ? m.activeFrom : first;
		const hi = m.activeTo && m.activeTo < last ? m.activeTo : last;
		const active = hi >= lo ? diffDays(lo, hi) + 1 : 0;
		num = active;
		den = dim;
		amount = mulDivRound(m.priceCents, active, dim);
		explanation = `Prorata calendaire : ${eur(m.priceCents)} × ${active}/${dim} jours actifs = ${eur(amount)}.`;
	} else {
		const nominal = Math.max(0, m.nominal);
		num = Math.min(n, nominal);
		den = Math.max(1, nominal);
		amount = nominal > 0 ? mulDivRound(m.priceCents, num, nominal) : 0;
		explanation =
			nominal > 0
				? `Prorata des passages : ${eur(m.priceCents)} × ${num}/${nominal} passages du mois complet = ${eur(amount)}.`
				: 'Prorata des passages : la récurrence ne prévoit aucun passage ce mois-ci.';
	}
	const parts = allocateEqually(amount, n);
	const allocations = m.scheduled.map((date, i) => ({ date, cents: parts[i] }));
	const unattached = n === 0 ? amount : 0;
	if (n > 0) explanation += ` Réparti à parts égales sur ${n} passage${n > 1 ? 's' : ''}, centimes restants sur le dernier.`;
	else if (unattached > 0) explanation += ' Montant rattaché au mois (aucun passage).';
	return { amountCents: amount, allocations, unattachedCents: unattached, explanation, numerator: num, denominator: den };
}
