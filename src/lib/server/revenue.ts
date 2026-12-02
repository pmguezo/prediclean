// Revenue recognition per visit (HT), shared by the round, forecasts, scenarios and exports.
// Per visit and hourly prices come from the term in effect; monthly prices follow the
// term's proration rule (see #lib/domain/billing.ts). A missing price is never zero.
import { plannedVisits, termSegments, activeContracts, type PlannedVisit } from './round.ts';
import { termsByContract, termAt, type PriceStatus, type Term } from './terms.ts';
import { recogniseMonth, type MonthRecognition } from '#lib/domain/billing.ts';
import { generateOccurrences } from '#lib/domain/recurrence.ts';
import { addDays, endOfMonth, monthKey, startOfMonth, type ISODate } from '#lib/domain/dates.ts';

export interface VisitRevenue {
	cents: number | null;
	status: PriceStatus;
	mode: Term['billing_mode'];
}

export interface MonthLine {
	contractId: number;
	site: string;
	month: string;
	priceCents: number | null;
	status: PriceStatus;
	rule: Term['proration'];
	recognition: MonthRecognition | null;
	visits: PlannedVisit[];
}

export function months(from: ISODate, to: ISODate): string[] {
	const out: string[] = [];
	for (let m = startOfMonth(from); m <= to; m = addDays(endOfMonth(m), 1)) out.push(monthKey(m));
	return out;
}

/** Visits of [from, to] expanded to whole months, so monthly forfaits can be recognised. */
export function visitsForRevenue(b: number, from: ISODate, to: ISODate, scenarioId: number | null) {
	const all = plannedVisits(b, startOfMonth(from), endOfMonth(to), scenarioId);
	return { all, inPeriod: all.filter((v) => v.date >= from && v.date <= to) };
}

/**
 * Revenue of each visit (keyed by PlannedVisit.key) and month-level recognition for
 * monthly contracts. `all` must cover whole months.
 */
export function recogniseRevenue(b: number, allVisits: PlannedVisit[], from: ISODate, to: ISODate, scenarioId: number | null) {
	const perVisit = new Map<string, VisitRevenue>();
	const monthly = new Map<string, PlannedVisit[]>();
	for (const v of allVisits) {
		const t = v.term;
		if (t.billing_mode === 'monthly') {
			const k = `${v.contract.id}|${monthKey(v.date)}`;
			monthly.set(k, [...(monthly.get(k) ?? []), v]);
			continue;
		}
		if (t.price_status === 'missing') perVisit.set(v.key, { cents: null, status: 'missing', mode: t.billing_mode });
		else if (t.billing_mode === 'per_visit') perVisit.set(v.key, { cents: t.price_cents!, status: t.price_status, mode: 'per_visit' });
		else perVisit.set(v.key, { cents: Math.round((t.price_cents! * t.duration_min) / 60), status: t.price_status, mode: 'hourly' });
	}
	// monthly contracts: every month of the period where the contract is active (a calendar-rule
	// month can be billed with no visit)
	const lines: MonthLine[] = [];
	const contracts = activeContracts(b, scenarioId);
	const terms = termsByContract(contracts.map((c) => c.id), scenarioId);
	for (const c of contracts) {
		const cTerms = terms.get(c.id) ?? [];
		if (!cTerms.some((t) => t.billing_mode === 'monthly')) continue;
		const segs = termSegments(c, cTerms);
		for (const m of months(from, to)) {
			const mStart = `${m}-01`;
			const mEnd = endOfMonth(mStart);
			const inMonth = segs.filter((s) => s.from <= mEnd && (!s.to || s.to >= mStart));
			if (inMonth.length === 0) continue;
			// the term in effect at the first active day of the month governs the month
			const firstActive = inMonth[0].from > mStart ? inMonth[0].from : mStart;
			const t = termAt(cTerms, firstActive)!;
			if (t.billing_mode !== 'monthly') continue;
			const vs = (monthly.get(`${c.id}|${m}`) ?? []).filter((v) => v.term.billing_mode === 'monthly');
			const activeFrom = inMonth[0].from;
			const activeTo = inMonth[inMonth.length - 1].to;
			if (t.price_status === 'missing') {
				for (const v of vs) perVisit.set(v.key, { cents: null, status: 'missing', mode: 'monthly' });
				lines.push({ contractId: c.id, site: c.site_name, month: m, priceCents: null, status: 'missing', rule: t.proration, recognition: null, visits: vs });
				continue;
			}
			const nominal = generateOccurrences(t.recurrence, { startDate: mStart, endDate: mEnd, anchor: t.anchor_date }, mStart, mEnd).length;
			const rec = recogniseMonth({ month: m, priceCents: t.price_cents!, rule: t.proration, activeFrom, activeTo, scheduled: vs.map((v) => v.date), nominal });
			vs.forEach((v, i) => perVisit.set(v.key, { cents: rec.allocations[i].cents, status: t.price_status, mode: 'monthly' }));
			lines.push({ contractId: c.id, site: c.site_name, month: m, priceCents: t.price_cents, status: t.price_status, rule: t.proration, recognition: rec, visits: vs });
		}
	}
	return { perVisit, lines };
}
