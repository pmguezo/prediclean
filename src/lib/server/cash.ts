// Trésorerie prévisionnelle: a compact receipts/payments timeline.
// Service date, billing date, expected payment date and actual receipt are kept apart.
// Earned revenue → a receivable per contract and service month (projected until exported or
// edited) → expected on its due date → replaced by actual payments as they are recorded.
// Imputed owner time, allocated overhead and depreciation are never cash.
import { all, one, run, tx } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { getSettings } from './settings.ts';
import { ledger } from './ledger.ts';
import { profileDataAt } from './econ.ts';
import { addDays, endOfMonth, isValidDate, monthKey, startOfMonth, type ISODate } from '#lib/domain/dates.ts';
import { months } from './revenue.ts';

export interface Receivable {
	id: number | null;
	contractId: number;
	site: string;
	customer: string | null;
	period: string;
	amountHtCents: number;
	vatCents: number;
	amountTtcCents: number;
	billedOn: ISODate | null;
	dueDate: ISODate;
	paidCents: number;
	openCents: number;
	status: 'projected' | 'open' | 'partial' | 'paid';
	source: 'projected' | 'stored';
}

interface ReceivableRow {
	id: number;
	amount_fixed: number;
	contract_id: number;
	period: string;
	amount_ht_cents: number;
	vat_cents: number;
	amount_ttc_cents: number;
	billed_on: string | null;
	due_date: string;
	status: string;
}

function vatFor(b: number, ht: number) {
	const s = getSettings(b);
	return s.identity.vatRegime === 'assujetti' ? Math.round((ht * s.identity.vatRateBp) / 10000) : 0;
}

/** Earned amount per contract and service month over [from, to] (whole months). */
function earnedByContractMonth(b: number, from: ISODate, to: ISODate, scenarioId: number | null, today?: ISODate) {
	const l = ledger(b, startOfMonth(from), endOfMonth(to), scenarioId, { today });
	const m = new Map<string, { contractId: number; site: string; customer: string | null; period: string; cents: number; unknown: number }>();
	for (const r of l.records) {
		// a monthly forfait is billed under its contract rule: a visit not yet recorded does not reduce it
		if (r.state === 'past_unrecorded' && r.billingMode !== 'monthly') continue;
		const k = `${r.contractId}|${monthKey(r.date)}`;
		const x = m.get(k) ?? { contractId: r.contractId, site: r.site, customer: r.customer, period: monthKey(r.date), cents: 0, unknown: 0 };
		const cents = r.state === 'past_unrecorded' ? r.plannedRevenueCents : r.revenueCents;
		if (cents === null) x.unknown++;
		else x.cents += cents;
		m.set(k, x);
	}
	for (const u of l.unattached) {
		const k = `${u.contractId}|${u.month}`;
		const x = m.get(k) ?? { contractId: u.contractId, site: u.site, customer: null, period: u.month, cents: 0, unknown: 0 };
		x.cents += u.cents;
		m.set(k, x);
	}
	return { byKey: m, ledger: l };
}

/** Receivables for service months in [from, to]: stored rows win over projections. */
export function receivables(b: number, from: ISODate, to: ISODate, scenarioId: number | null = null, opts: { today?: ISODate } = {}): { list: Receivable[]; unknownVisits: number; ledger: ReturnType<typeof ledger> } {
	const delay = profileDataAt(b).paymentDelayDays ?? 30;
	const { byKey, ledger: l } = earnedByContractMonth(b, from, to, scenarioId, opts.today);
	const stored = new Map(
		all<ReceivableRow>(`SELECT * FROM receivable WHERE business_id = ? AND period BETWEEN ? AND ?`, b, monthKey(from), monthKey(to)).map((r) => [`${r.contract_id}|${r.period}`, r])
	);
	const paid = new Map(
		all<{ receivable_id: number; cents: number }>(`SELECT receivable_id, sum(amount_cents) cents FROM payment WHERE business_id = ? AND receivable_id IS NOT NULL GROUP BY receivable_id`, b).map((p) => [p.receivable_id, p.cents])
	);
	const list: Receivable[] = [];
	let unknown = 0;
	const keys = new Set([...byKey.keys(), ...stored.keys()]);
	for (const k of keys) {
		const e = byKey.get(k);
		const st = stored.get(k);
		if (e) unknown += e.unknown;
		if (st) {
			if (!st.amount_fixed && e) {
				const vat = vatFor(b, e.cents);
				st.amount_ht_cents = e.cents;
				st.vat_cents = vat;
				st.amount_ttc_cents = e.cents + vat;
			}
			const p = paid.get(st.id) ?? 0;
			const open = Math.max(0, st.amount_ttc_cents - p);
			list.push({
				id: st.id,
				contractId: st.contract_id,
				site: e?.site ?? one<{ name: string }>(`SELECT s.name FROM contract c JOIN site s ON s.id = c.site_id WHERE c.id = ?`, st.contract_id)?.name ?? '',
				customer: e?.customer ?? null,
				period: st.period,
				amountHtCents: st.amount_ht_cents,
				vatCents: st.vat_cents,
				amountTtcCents: st.amount_ttc_cents,
				billedOn: st.billed_on,
				dueDate: st.due_date,
				paidCents: p,
				openCents: open,
				status: open === 0 ? 'paid' : p > 0 ? 'partial' : 'open',
				source: 'stored'
			});
		} else if (e && e.cents > 0) {
			const billed = endOfMonth(`${e.period}-01`);
			const vat = vatFor(b, e.cents);
			list.push({
				id: null,
				contractId: e.contractId,
				site: e.site,
				customer: e.customer,
				period: e.period,
				amountHtCents: e.cents,
				vatCents: vat,
				amountTtcCents: e.cents + vat,
				billedOn: null,
				dueDate: addDays(billed, delay),
				paidCents: 0,
				openCents: e.cents + vat,
				status: 'projected',
				source: 'projected'
			});
		}
	}
	list.sort((a, c) => a.period.localeCompare(c.period) || a.site.localeCompare(c.site));
	return { list, unknownVisits: unknown, ledger: l };
}

/** Store (or update) a receivable: e.g. after a billing export or to move its due date. */
export function upsertReceivable(b: number, contractId: number, period: string, patch: { dueDate?: ISODate; billedOn?: ISODate | null; amountHtCents?: number; exportId?: string | null; note?: string | null }, opts: { today?: ISODate } = {}) {
	if (!/^\d{4}-\d{2}$/.test(period)) throw new ValidationError('Période invalide.');
	if (!one(`SELECT 1 FROM contract WHERE id = ? AND business_id = ?`, contractId, b)) throw new ValidationError('Contrat introuvable.');
	if (patch.dueDate && !isValidDate(patch.dueDate)) throw new ValidationError('Échéance invalide.');
	return tx(() => {
		const cur = one<ReceivableRow>(`SELECT * FROM receivable WHERE contract_id = ? AND period = ?`, contractId, period);
		if (cur) {
			const ht = patch.amountHtCents ?? cur.amount_ht_cents;
			const vat = patch.amountHtCents !== undefined ? vatFor(b, ht) : cur.vat_cents;
			const fixed = cur.amount_fixed || patch.amountHtCents !== undefined || !!patch.exportId || !!patch.billedOn ? 1 : 0;
			run(
				`UPDATE receivable SET amount_ht_cents = ?, vat_cents = ?, amount_ttc_cents = ?, due_date = ?, billed_on = ?, export_id = COALESCE(?, export_id), note = COALESCE(?, note), amount_fixed = ?, updated_at = datetime('now') WHERE id = ?`,
				ht, vat, ht + vat, patch.dueDate ?? cur.due_date, patch.billedOn === undefined ? cur.billed_on : patch.billedOn, patch.exportId ?? null, patch.note ?? null, fixed, cur.id
			);
			return cur.id;
		}
		const proj = receivables(b, `${period}-01`, endOfMonth(`${period}-01`), null, opts).list.find((r) => r.contractId === contractId && r.period === period);
		const ht = patch.amountHtCents ?? proj?.amountHtCents;
		if (ht === undefined) throw new ValidationError('Aucun montant gagné pour ce contrat ce mois-ci.');
		const vat = vatFor(b, ht);
		return run(
			`INSERT INTO receivable (business_id, contract_id, period, amount_ht_cents, vat_cents, amount_ttc_cents, billed_on, due_date, export_id, note, amount_fixed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			b, contractId, period, ht, vat, ht + vat, patch.billedOn ?? null, patch.dueDate ?? proj!.dueDate, patch.exportId ?? null, patch.note ?? null,
			patch.amountHtCents !== undefined || !!patch.exportId || !!patch.billedOn ? 1 : 0
		).lastInsertRowid as number;
	});
}

/** Record an actual receipt. It replaces the expectation (once) and leaves the rest open. */
export function recordPayment(b: number, p: { contractId: number; period: string; date: ISODate; amountCents: number; method?: string | null; note?: string | null; externalRef?: string | null; source?: string }, opts: { today?: ISODate } = {}) {
	if (!isValidDate(p.date)) throw new ValidationError('Date de paiement invalide.');
	const amount = Math.round(Number(p.amountCents));
	if (!(amount > 0)) throw new ValidationError('Montant invalide.');
	return tx(() => {
		if (p.externalRef) {
			const dup = one<{ id: number }>(`SELECT id FROM payment WHERE business_id = ? AND external_ref = ?`, b, p.externalRef);
			if (dup) return { id: dup.id, duplicate: true };
		}
		const rid = upsertReceivable(b, p.contractId, p.period, {}, opts);
		const cur = receivables(b, `${p.period}-01`, endOfMonth(`${p.period}-01`), null, opts).list.find((x) => x.id === rid);
		const r = { amount_ttc_cents: cur?.amountTtcCents ?? one<{ amount_ttc_cents: number }>(`SELECT amount_ttc_cents FROM receivable WHERE id = ?`, rid)!.amount_ttc_cents };
		const already = one<{ c: number | null }>(`SELECT sum(amount_cents) c FROM payment WHERE receivable_id = ?`, rid)!.c ?? 0;
		if (already + amount > r.amount_ttc_cents) throw new ValidationError(`Ce paiement dépasse le montant restant dû (${((r.amount_ttc_cents - already) / 100).toFixed(2).replace('.', ',')} €).`);
		const id = run(
			`INSERT INTO payment (business_id, receivable_id, date, amount_cents, method, note, source, external_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			b, rid, p.date, amount, p.method ?? null, p.note ?? null, p.source ?? 'manuel', p.externalRef ?? null
		).lastInsertRowid as number;
		const total = already + amount;
		run(`UPDATE receivable SET status = ?, updated_at = datetime('now') WHERE id = ?`, total >= r.amount_ttc_cents ? 'paid' : 'partial', rid);
		return { id, duplicate: false, openCents: r.amount_ttc_cents - total };
	});
}

export interface CashItem {
	id?: number;
	label: string;
	category: 'fixed' | 'payroll' | 'subcontract' | 'tax' | 'purchase' | 'other';
	direction: 'in' | 'out';
	amountCents: number;
	startDate: ISODate;
	recurrence: 'once' | 'monthly' | 'quarterly' | 'yearly';
	endDate?: ISODate | null;
	scenarioId?: number | null;
}

export function addCashItem(b: number, c: CashItem) {
	if (!c.label?.trim()) throw new ValidationError('Libellé manquant.');
	if (!isValidDate(c.startDate) || (c.endDate && !isValidDate(c.endDate))) throw new ValidationError('Dates invalides.');
	if (!['fixed', 'payroll', 'subcontract', 'tax', 'purchase', 'other'].includes(c.category)) throw new ValidationError('Catégorie inconnue.');
	if (!['once', 'monthly', 'quarterly', 'yearly'].includes(c.recurrence)) throw new ValidationError('Récurrence inconnue.');
	const a = Math.round(Number(c.amountCents));
	if (!(a > 0)) throw new ValidationError('Montant invalide.');
	return run(
		`INSERT INTO cash_item (business_id, label, category, direction, amount_cents, start_date, recurrence, end_date, scenario_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		b, c.label.trim().slice(0, 120), c.category, c.direction === 'in' ? 'in' : 'out', a, c.startDate, c.recurrence, c.endDate ?? null, c.scenarioId ?? null
	).lastInsertRowid as number;
}

function itemDates(c: { start_date: string; recurrence: string; end_date: string | null }, from: ISODate, to: ISODate): ISODate[] {
	const out: ISODate[] = [];
	if (c.recurrence === 'once') return c.start_date >= from && c.start_date <= to ? [c.start_date] : [];
	const step = c.recurrence === 'monthly' ? 1 : c.recurrence === 'quarterly' ? 3 : 12;
	const [y, m, d] = c.start_date.split('-').map(Number);
	for (let i = 0; i < 600; i++) {
		const mm = m - 1 + i * step;
		const yy = y + Math.floor(mm / 12);
		const mo = (mm % 12) + 1;
		const last = Number(endOfMonth(`${yy}-${String(mo).padStart(2, '0')}-01`).slice(8));
		const date = `${yy}-${String(mo).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
		if (date > to || (c.end_date && date > c.end_date)) break;
		if (date >= from) out.push(date);
	}
	return out;
}

export interface CashMonth {
	month: string;
	receiptsActualCents: number;
	receiptsExpectedCents: number;
	outflows: Record<string, number>;
	outTotalCents: number;
	netCents: number;
	openingCents: number | null;
	closingCents: number | null;
}

/**
 * Month-by-month cash for [fromMonth, +n months]. Receivables of earlier service months are
 * included so that a December service expected in January appears in January.
 */
export function cashTimeline(b: number, from: ISODate, monthsCount = 3, scenarioId: number | null = null, opts: { today?: ISODate } = {}) {
	const start = startOfMonth(from);
	let end = start;
	for (let i = 1; i < monthsCount; i++) end = addDays(endOfMonth(end), 1);
	end = endOfMonth(end);
	const s = getSettings(b);
	const prof = profileDataAt(b, start);
	const lookback = startOfMonth(addDays(start, -120));
	const rec = receivables(b, lookback, end, scenarioId, opts);
	const ms = months(start, end);
	const row = (m: string): CashMonth => ({ month: m, receiptsActualCents: 0, receiptsExpectedCents: 0, outflows: {}, outTotalCents: 0, netCents: 0, openingCents: null, closingCents: null });
	const byMonth = new Map(ms.map((m) => [m, row(m)]));
	const add = (date: ISODate, f: (r: CashMonth) => void) => {
		const r = byMonth.get(monthKey(date));
		if (r) f(r);
	};
	// actual receipts
	for (const p of all<{ date: string; amount_cents: number }>(`SELECT date, amount_cents FROM payment WHERE business_id = ? AND date BETWEEN ? AND ?`, b, start, end)) add(p.date, (r) => (r.receiptsActualCents += p.amount_cents));
	// expected receipts: what is still open, on its due date (overdue → first month of the view)
	for (const r of rec.list) {
		if (r.openCents <= 0) continue;
		// overdue amounts are still expected: shown in the first month of the view
		const due = r.dueDate < start ? start : r.dueDate;
		add(due, (x) => (x.receiptsExpectedCents += r.openCents));
	}
	// outflows from the plan: purchases at close, subcontract and payroll, vehicle running costs (cash part), turnover charges on receipts
	const vc = s.vehicleComponents;
	const cashPerKm = (vc.fuelPerKmCents || 0) + (vc.maintenancePerKmCents || 0) + (vc.tyresPerKmCents || 0) + (vc.otherPerKmCents || 0);
	for (const x of rec.ledger.records) {
		if (x.date < start || x.date > end || x.state === 'missed' || x.state === 'past_unrecorded') continue;
		if (x.suppliesCents) add(x.date, (r) => (r.outflows.supplies = (r.outflows.supplies ?? 0) + x.suppliesCents));
		if (x.otherCents) add(x.date, (r) => (r.outflows.other = (r.outflows.other ?? 0) + x.otherCents));
		if (x.meters) add(x.date, (r) => (r.outflows.vehicle = (r.outflows.vehicle ?? 0) + Math.round((cashPerKm * x.meters) / 1000)));
		if (x.subcontractCents) add(addDays(endOfMonth(x.date), 30), (r) => (r.outflows.subcontract = (r.outflows.subcontract ?? 0) + x.subcontractCents));
	}
	// salaried staff: paid hours of the month at loaded cost, paid at month end (whatever the work)
	const staff = all<{ name: string; hourly_cost_cents: number | null; paid_hours_week: number | null }>(`SELECT name, hourly_cost_cents, paid_hours_week FROM worker WHERE business_id = ? AND kind = 'employee' AND active = 1`, b);
	const missing: string[] = [];
	for (const w of staff) {
		if (!w.hourly_cost_cents || !w.paid_hours_week) {
			missing.push(`Coût ou heures payées de ${w.name} non renseignés`);
			continue;
		}
		for (const m of ms) add(`${m}-28`, (r) => (r.outflows.payroll = (r.outflows.payroll ?? 0) + Math.round((w.hourly_cost_cents! * w.paid_hours_week! * 52) / 12)));
	}
	// entered items (fixed costs, taxes, payroll…) — scenario items only in their scenario
	for (const c of all<{ label: string; category: string; direction: string; amount_cents: number; start_date: string; recurrence: string; end_date: string | null; scenario_id: number | null }>(
		`SELECT label, category, direction, amount_cents, start_date, recurrence, end_date, scenario_id FROM cash_item WHERE business_id = ? AND (scenario_id IS NULL OR scenario_id = ?)`,
		b, scenarioId ?? -1
	)) {
		for (const d of itemDates(c, start, end)) {
			if (c.direction === 'in') add(d, (r) => (r.receiptsActualCents += c.amount_cents));
			else add(d, (r) => (r.outflows[c.category] = (r.outflows[c.category] ?? 0) + c.amount_cents));
		}
	}
	// turnover-based charges: on the previous month's receipts, paid the following month
	if (prof.turnoverChargeBp > 0) {
		const prevStart = startOfMonth(addDays(start, -1));
		const prevReceipts = (all<{ c: number | null }>(`SELECT sum(amount_cents) c FROM payment WHERE business_id = ? AND date BETWEEN ? AND ?`, b, prevStart, addDays(start, -1))[0]?.c ?? 0);
		let carry = prevReceipts;
		for (const m of ms) {
			const r = byMonth.get(m)!;
			const due = Math.round((carry * prof.turnoverChargeBp) / 10000);
			if (due) r.outflows.charges = (r.outflows.charges ?? 0) + due;
			carry = r.receiptsActualCents + r.receiptsExpectedCents;
		}
	} else missing.push('Charges sur le chiffre d’affaires non renseignées (profil économique)');
	if (!all(`SELECT 1 FROM cash_item WHERE business_id = ? AND category = 'fixed' LIMIT 1`, b).length) missing.push('Aucun frais fixe saisi (assurance, téléphone, comptabilité…)');
	if (rec.unknownVisits) missing.push(`${rec.unknownVisits} passage(s) sans prix : leurs encaissements sont inconnus`);
	// balance
	const opening = s.openingBalanceCents ?? null;
	let bal = opening !== null && (!s.openingBalanceDate || s.openingBalanceDate <= start) ? opening : null;
	const list = ms.map((m) => {
		const r = byMonth.get(m)!;
		r.outTotalCents = Object.values(r.outflows).reduce((t, x) => t + x, 0);
		r.netCents = r.receiptsActualCents + r.receiptsExpectedCents - r.outTotalCents;
		r.openingCents = bal;
		r.closingCents = bal === null ? null : bal + r.netCents;
		bal = r.closingCents;
		return r;
	});
	return { months: list, receivables: rec.list.filter((r) => r.openCents > 0 || r.period >= monthKey(start)), missing, openingKnown: opening !== null, excluded: 'Valeur de votre temps, frais fixes répartis et amortissement du véhicule ne sont pas des sorties de trésorerie.' };
}
