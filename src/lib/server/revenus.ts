// « Combien je vais vraiment gagner »: the month and the year from turnover to pocket, at three
// levels (what I will earn, could earn, would earn), earned versus received. Built on the same
// ledger, cash timeline and economics engine as every other figure.
import { all, one } from './db/index.ts';
import { ledger, type LedgerRecord } from './ledger.ts';
import { cashTimeline } from './cash.ts';
import { listQuotes } from './quotes.ts';
import { listScenarios } from './scenarios.ts';
import { profileDataAt } from './econ.ts';
import { getSettings } from './settings.ts';
import { currentProfile } from './profile.ts';
import { DEFAULT_TAX_SETUP, jobEconomics, netPath, thresholdAlerts, workedMinutes, yearlyFixed, type MicroRates, type NetLine, type TaxSetup } from '#lib/domain/economics.ts';
import { generateOccurrences, type Recurrence } from '#lib/domain/recurrence.ts';
import { endOfMonth, startOfMonth, todayParis, type ISODate } from '#lib/domain/dates.ts';
import { econProfileAt } from './econ.ts';

export interface PathView {
	lines: NetLine[];
	revenueCents: number;
	remainsCents: number;
	perWorkedHourCents: number | null;
	workedMinutes: number;
	ownerMinutes: number;
	notes: string[];
}

type Prof = ReturnType<typeof profileDataAt>;

function ratesOf(p: Prof): MicroRates {
	if (p.turnoverParts?.length) return { parts: p.turnoverParts, totalBp: p.turnoverChargeBp, notes: p.taxNotes ?? [], own: [] };
	return { parts: p.turnoverChargeBp ? [{ key: 'charges', label: 'Charges sur le chiffre d’affaires', bp: p.turnoverChargeBp, detail: p.turnoverChargeSource }] : [], totalBp: p.turnoverChargeBp ?? 0, notes: [], own: [] };
}

function fixedOf(p: Prof, year: number) {
	const t: TaxSetup | null = p.tax ?? null;
	if (t) return yearlyFixed({ ...DEFAULT_TAX_SETUP, ...t }, year);
	return { cfeCents: 0, cfeNote: null, insuranceCents: 0, otherCents: p.fixedAnnualCents ?? 0, totalCents: p.fixedAnnualCents ?? 0, source: '' };
}

interface Sums {
	revenue: number;
	charges: number;
	vehicle: number;
	supplies: number;
	other: number;
	others: number;
	ownerMinutes: number;
}

function sums(records: LedgerRecord[], unattached = 0): Sums {
	const s: Sums = { revenue: unattached, charges: 0, vehicle: 0, supplies: 0, other: 0, others: 0, ownerMinutes: 0 };
	for (const r of records) {
		if (r.state === 'missed' || r.state === 'past_unrecorded') continue;
		s.revenue += r.revenueCents ?? 0;
		s.charges += r.turnoverChargesCents;
		s.vehicle += r.vehicleCents;
		s.supplies += r.suppliesCents;
		s.other += r.otherCents;
		s.others += r.subcontractCents + r.employeeCostCents;
		s.ownerMinutes += r.ownerMinutes;
	}
	return s;
}

function path(p: Prof, s: Sums, months: number, year: number, revenueOverride?: number): PathView {
	const rates = ratesOf(p);
	const revenue = revenueOverride ?? s.revenue;
	const worked = Math.round(workedMinutes({ unbilledShareBp: p.unbillableShareBp }, s.ownerMinutes));
	const n = netPath({
		revenueCents: revenue,
		rates,
		months,
		fixed: fixedOf(p, year),
		vehicleCents: s.vehicle,
		suppliesCents: s.supplies,
		otherDirectCents: s.other,
		othersCents: s.others,
		workedMinutes: worked,
		chargesCents: revenueOverride === undefined ? s.charges : undefined
	});
	return { lines: n.lines, revenueCents: revenue, remainsCents: n.remainsCents, perWorkedHourCents: n.perWorkedHourCents, workedMinutes: worked, ownerMinutes: s.ownerMinutes, notes: n.notes };
}

/** Open quotes (draft with a price, or sent) as jobs in a period: the « could earn » increment. */
function quoteJobs(b: number, from: ISODate, to: ISODate) {
	const prof = econProfileAt(b, from);
	const open = listQuotes(b).filter((q) => (q.status === 'sent' || (q.status === 'draft' && q.priceStatus === 'set')) && !q.scenarioId);
	const out: { id: number; ref: string | null; title: string; status: string; visits: number; revenueCents: number; ownerMinutes: number; extra: Sums }[] = [];
	for (const q of open) {
		const rev = one<{ lines: string }>(`SELECT lines FROM quote_revision WHERE quote_id = ? AND rev = ?`, q.id, q.rev);
		const lines = rev ? (JSON.parse(rev.lines) as { recurrence: Recurrence; anchor_date?: string; start_date?: string; end_date?: string | null; duration_min: number; billing_mode: string; price_cents: number | null; supplies_cents: number | null; parking_cents?: number; other_cents?: number; facts?: { deltaTravelMin?: number; deltaMeters?: number } | null }[]) : [];
		const extra: Sums = { revenue: 0, charges: 0, vehicle: 0, supplies: 0, other: 0, others: 0, ownerMinutes: 0 };
		let visits = 0;
		for (const l of lines) {
			if (!l.price_cents) continue;
			const occ = generateOccurrences(l.recurrence, { startDate: l.start_date ?? from, endDate: l.end_date ?? null, anchor: l.anchor_date ?? null }, from, to);
			if (!occ.length) continue;
			visits += occ.length;
			const minutes = l.duration_min + Math.max(0, l.facts?.deltaTravelMin ?? 0);
			const revenue = l.billing_mode === 'monthly' ? l.price_cents : l.billing_mode === 'hourly' ? Math.round((l.price_cents * l.duration_min * occ.length) / 60) : l.price_cents * occ.length;
			const e = jobEconomics(prof, { revenueCents: revenue, ownerMinutes: minutes * occ.length, vehicleMeters: Math.max(0, l.facts?.deltaMeters ?? 0) * occ.length, suppliesCents: (l.supplies_cents ?? 0) * occ.length, otherCents: ((l.parking_cents ?? 0) + (l.other_cents ?? 0)) * occ.length, visits: occ.length });
			extra.revenue += revenue;
			extra.charges += e.turnoverChargesCents;
			extra.vehicle += e.vehicleCents;
			extra.supplies += (l.supplies_cents ?? 0) * occ.length;
			extra.other += ((l.parking_cents ?? 0) + (l.other_cents ?? 0)) * occ.length;
			extra.ownerMinutes += minutes * occ.length;
		}
		if (visits) out.push({ id: q.id, ref: q.ref, title: q.title, status: q.status, visits, revenueCents: extra.revenue, ownerMinutes: extra.ownerMinutes, extra });
	}
	return out;
}

const add = (a: Sums, b: Sums): Sums => ({ revenue: a.revenue + b.revenue, charges: a.charges + b.charges, vehicle: a.vehicle + b.vehicle, supplies: a.supplies + b.supplies, other: a.other + b.other, others: a.others + b.others, ownerMinutes: a.ownerMinutes + b.ownerMinutes });

export function revenusMonth(b: number, anchor: ISODate = todayParis(), scenarioId: number | null = null) {
	const from = startOfMonth(anchor);
	const to = endOfMonth(anchor);
	const year = Number(from.slice(0, 4));
	// assumptions in force on the day looked at (today for the current month): a status saved today counts
	const today = todayParis();
	const p = profileDataAt(b, today >= from && today <= to ? today : from);
	const l = ledger(b, from, to, null);
	const unattached = l.unattached.reduce((t, u) => t + u.cents, 0);
	const will = sums(l.records, unattached);
	const willPath = path(p, will, 1, year);
	// earned versus received: contributions are due on what is received
	const cash = cashTimeline(b, from, 1).months[0];
	const received = (cash?.receiptsActualCents ?? 0) + (cash?.receiptsExpectedCents ?? 0);
	const receivedPath = path(p, will, 1, year, received);
	// could: plus open quotes
	const quotes = quoteJobs(b, from, to);
	const couldSums = quotes.reduce((acc, q) => add(acc, q.extra), will);
	const couldPath = path(p, couldSums, 1, year);
	// would: a scenario
	let wouldPath: PathView | null = null;
	let wouldName: string | null = null;
	if (scenarioId) {
		const sl = ledger(b, from, to, scenarioId);
		wouldPath = path(p, sums(sl.records, sl.unattached.reduce((t, u) => t + u.cents, 0)), 1, year);
		wouldName = one<{ name: string }>(`SELECT name FROM scenario WHERE id = ? AND business_id = ?`, scenarioId, b)?.name ?? null;
	}
	const missing = l.records.filter((r) => r.priceStatus === 'missing').length;
	const unrecorded = l.records.filter((r) => r.state === 'past_unrecorded').length;
	return {
		month: from.slice(0, 7),
		from,
		to,
		profile: currentProfile(b),
		will: willPath,
		received: receivedPath,
		receivedCents: received,
		could: couldPath,
		quotes: quotes.map((q) => ({ id: q.id, ref: q.ref, title: q.title, status: q.status, visits: q.visits, revenueCents: q.revenueCents })),
		would: wouldPath,
		wouldName,
		scenarios: listScenarios(b).map((s: { id: number; name: string }) => ({ id: s.id, name: s.name })),
		tax: p.tax ?? null,
		goalPerWorkedHourCents: p.tax?.netHourlyGoalCents ?? null,
		confidence: [
			...(missing ? [`${missing} passage(s) sans prix : non comptés`] : []),
			...(unrecorded ? [`${unrecorded} passage(s) passé(s) non relevé(s) : non comptés tant qu’ils ne sont pas relevés`] : []),
			...(!p.tax ? ['Statut fiscal non renseigné : impôt et cotisations détaillées non calculés'] : [])
		]
	};
}

/** The year, month by month and in total, with the threshold alerts on projected turnover. */
export function revenusYear(b: number, anchor: ISODate = todayParis()) {
	const year = Number(anchor.slice(0, 4));
	const from = `${year}-01-01`;
	const to = `${year}-12-31`;
	const p = profileDataAt(b, anchor);
	const l = ledger(b, from, to, null);
	const months: { month: string; revenueCents: number; remainsCents: number; perWorkedHourCents: number | null }[] = [];
	for (let m = 1; m <= 12; m++) {
		const key = `${year}-${String(m).padStart(2, '0')}`;
		const recs = l.records.filter((r) => r.date.startsWith(key));
		const un = l.unattached.filter((u) => u.month === key).reduce((t, u) => t + u.cents, 0);
		const pm = path(profileDataAt(b, `${key}-01`), sums(recs, un), 1, year);
		months.push({ month: key, revenueCents: pm.revenueCents, remainsCents: pm.remainsCents, perWorkedHourCents: pm.perWorkedHourCents });
	}
	const total = path(p, sums(l.records, l.unattached.reduce((t, u) => t + u.cents, 0)), 12, year);
	const s = getSettings(b);
	return { year, months, total, alerts: p.tax?.regime === 'micro' || !p.tax ? thresholdAlerts(total.revenueCents, anchor, s.identity.vatRegime) : [] };
}

/** For renfort/equipe: per worker kind, what was paid to others in a month. */
export function paidToOthers(b: number, anchor: ISODate = todayParis()) {
	const from = startOfMonth(anchor);
	const l = ledger(b, from, endOfMonth(anchor), null);
	const names = new Map(all<{ id: number; name: string; kind: string; occasional: number }>(`SELECT id, name, kind, occasional FROM worker WHERE business_id = ?`, b).map((w) => [w.id, w]));
	const by = new Map<string, { name: string; kind: string; cents: number; visits: number }>();
	for (const r of l.records) {
		const c = r.subcontractCents + r.employeeCostCents;
		if (!c) continue;
		const w = r.workerId ? names.get(r.workerId) : null;
		const key = r.crewId ? `crew:${r.crewId}` : `w:${r.workerId}`;
		const cur = by.get(key) ?? { name: w?.name ?? (r.crewId ? 'Équipe' : '—'), kind: w ? (w.kind === 'subcontractor' ? 'partenaire' : w.occasional ? 'renfort ponctuel' : 'salarié') : 'équipe', cents: 0, visits: 0 };
		cur.cents += c;
		cur.visits++;
		by.set(key, cur);
	}
	return [...by.values()].sort((a, c) => c.cents - a.cents);
}
