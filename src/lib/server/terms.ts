// Effective-dated contract terms and planning assumptions, with an audit trail.
// A term is what is sold from a date: recurrence, duration, window, price, proration, costs.
// Past figures never change when a later term or assumption version is added.
import { all, getDb, one, run } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { validateRecurrence, type Recurrence } from '#lib/domain/recurrence.ts';
import { isValidDate, todayParis, type ISODate } from '#lib/domain/dates.ts';
import type { ProrationRule } from '#lib/domain/billing.ts';

export type PriceStatus = 'set' | 'missing' | 'free';
export type BillingMode = 'per_visit' | 'hourly' | 'monthly';

export interface TermFields {
	recurrence: Recurrence;
	anchor_date: ISODate;
	duration_min: number;
	window_start: number;
	window_end: number;
	fixed_start: number | null;
	preferred_start: number | null;
	billing_mode: BillingMode;
	price_cents: number | null;
	price_status: PriceStatus;
	proration: ProrationRule;
	supplies_cents: number | null;
	parking_cents: number;
	other_cents: number;
	/** who delivers it from this date (null = the contract's assignee) */
	worker_id?: number | null;
	/** a crew delivers it (people travelling together); takes precedence over worker_id */
	crew_id?: number | null;
	required_skill?: string | null;
}

export interface Term extends TermFields {
	id: number | null;
	contract_id: number;
	effective_from: ISODate;
	source: string;
	reason: string | null;
	provenance: string | null;
	quote_revision_id: number | null;
	/** true when the term comes from a scenario overlay */
	scenario?: boolean;
}

interface TermRow extends Omit<Term, 'recurrence'> {
	recurrence: string;
}

const TERM_COLS = [
	'recurrence', 'anchor_date', 'duration_min', 'window_start', 'window_end', 'fixed_start', 'preferred_start', 'billing_mode',
	'price_cents', 'price_status', 'proration', 'supplies_cents', 'parking_cents', 'other_cents', 'worker_id', 'crew_id', 'required_skill'
] as const;

function parse(r: TermRow): Term {
	return { ...r, recurrence: JSON.parse(r.recurrence) as Recurrence };
}

/** Normalise and validate a full set of term fields. Price: null/undefined → missing; 0 only when explicitly free. */
export function validateTerm(t: Partial<Omit<TermFields, 'price_status'>> & { price_status?: PriceStatus | null }, ctx: { startDate?: ISODate } = {}): TermFields {
	const recurrence = validateRecurrence(t.recurrence);
	const d = Math.round(Number(t.duration_min));
	if (!(d >= 5 && d <= 720)) throw new ValidationError('La durée doit être comprise entre 5 min et 12 h.', 'duration_min');
	const ws = Math.round(Number(t.window_start ?? 360));
	const we = Math.round(Number(t.window_end ?? 1260));
	if (!(ws >= 0 && we <= 1440 && we > ws)) throw new ValidationError("Créneau d'accès invalide.", 'window');
	if (we - ws < d) throw new ValidationError("Le créneau d'accès est plus court que la durée du passage.", 'window');
	const fixedRaw = t.fixed_start as unknown;
	const fixed = fixedRaw === null || fixedRaw === undefined || fixedRaw === '' ? null : Math.round(Number(fixedRaw));
	if (fixed !== null && (fixed < ws || fixed + d > we)) throw new ValidationError("L'heure fixe doit tenir dans le créneau d'accès.", 'fixed_start');
	const prefRaw = t.preferred_start as unknown;
	const pref = prefRaw === null || prefRaw === undefined || prefRaw === '' ? null : Math.round(Number(prefRaw));
	const mode = t.billing_mode ?? 'per_visit';
	if (!['per_visit', 'hourly', 'monthly'].includes(mode)) throw new ValidationError('Mode de facturation inconnu.', 'billing_mode');
	const proration = t.proration ?? 'full';
	if (!['full', 'calendar_days', 'scheduled_visits'].includes(proration)) throw new ValidationError('Règle de prorata inconnue.', 'proration');
	let status: PriceStatus;
	let price: number | null;
	const rawPrice = t.price_cents as unknown;
	if (t.price_status === 'free') {
		status = 'free';
		price = 0;
	} else if (rawPrice === null || rawPrice === undefined || rawPrice === '' || t.price_status === 'missing') {
		status = 'missing';
		price = null;
	} else {
		price = Math.round(Number(rawPrice));
		if (!Number.isFinite(price) || price < 0) throw new ValidationError('Prix invalide.', 'price_cents');
		if (price === 0)
			throw new ValidationError('Prix à 0 € : cochez « passage offert » si c’est volontaire, ou laissez le prix vide (« à définir »).', 'price_cents');
		status = 'set';
	}
	const money = (v: unknown, label: string) => {
		if (v === null || v === undefined || v === '') return 0;
		const n = Math.round(Number(v));
		if (!Number.isFinite(n) || n < 0) throw new ValidationError(`${label} invalide.`);
		return n;
	};
	const supplies = t.supplies_cents === null || t.supplies_cents === undefined ? null : money(t.supplies_cents, 'Fournitures');
	const anchor = t.anchor_date && isValidDate(t.anchor_date) ? t.anchor_date : (ctx.startDate ?? todayParis());
	return {
		recurrence,
		anchor_date: recurrence.kind === 'once' ? recurrence.date : anchor,
		duration_min: d,
		window_start: ws,
		window_end: we,
		fixed_start: fixed,
		preferred_start: pref,
		billing_mode: mode,
		price_cents: price,
		price_status: status,
		proration,
		supplies_cents: supplies,
		parking_cents: money(t.parking_cents, 'Parking'),
		other_cents: money(t.other_cents, 'Autres frais'),
		worker_id: t.worker_id === null || t.worker_id === undefined || (t.worker_id as unknown) === '' ? null : Math.round(Number(t.worker_id)),
		crew_id: t.crew_id === null || t.crew_id === undefined || (t.crew_id as unknown) === '' ? null : Math.round(Number(t.crew_id)),
		required_skill: t.required_skill ? String(t.required_skill).slice(0, 60) : null
	};
}

export function audit(b: number, e: { entity: string; entityId?: number | null; action: string; effectiveDate?: string | null; reason?: string | null; old?: unknown; new?: unknown; actor?: string | null }) {
	run(
		`INSERT INTO audit_log (business_id, actor, entity, entity_id, action, effective_date, reason, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		b, e.actor ?? null, e.entity, e.entityId ?? null, e.action, e.effectiveDate ?? null, e.reason ?? null,
		e.old === undefined ? null : JSON.stringify(e.old), e.new === undefined ? null : JSON.stringify(e.new)
	);
}

export function insertTerm(b: number, contractId: number, from: ISODate, f: TermFields, meta: { source: string; reason?: string | null; provenance?: string | null; quoteRevisionId?: number | null; actor?: string | null }) {
	return run(
		`INSERT INTO contract_term (business_id, contract_id, effective_from, ${TERM_COLS.join(', ')}, source, reason, provenance, quote_revision_id, created_by)
		 VALUES (?, ?, ?, ${TERM_COLS.map(() => '?').join(', ')}, ?, ?, ?, ?, ?)`,
		b, contractId, from, JSON.stringify(f.recurrence), f.anchor_date, f.duration_min, f.window_start, f.window_end, f.fixed_start, f.preferred_start,
		f.billing_mode, f.price_cents, f.price_status, f.proration, f.supplies_cents, f.parking_cents, f.other_cents, f.worker_id ?? null, f.crew_id ?? null, f.required_skill ?? null,
		meta.source, meta.reason ?? null, meta.provenance ?? null, meta.quoteRevisionId ?? null, meta.actor ?? null
	).lastInsertRowid as number;
}

/** Baseline terms of these contracts, oldest first, with an optional scenario overlay. */
export function termsByContract(contractIds: number[], scenarioId: number | null = null): Map<number, Term[]> {
	const m = new Map<number, Term[]>();
	if (contractIds.length === 0) return m;
	const rows: TermRow[] = [];
	for (let i = 0; i < contractIds.length; i += 500) {
		const chunk = contractIds.slice(i, i + 500);
		rows.push(...all<TermRow>(`SELECT * FROM contract_term WHERE contract_id IN (${chunk.map(() => '?').join(',')}) ORDER BY contract_id, effective_from`, ...chunk));
	}
	for (const r of rows) {
		const list = m.get(r.contract_id) ?? [];
		list.push(parse(r));
		m.set(r.contract_id, list);
	}
	if (scenarioId !== null) {
		const ov = all<{ contract_id: number; effective_from: string; data: string; reason: string | null }>(
			`SELECT contract_id, effective_from, data, reason FROM scenario_term WHERE scenario_id = ? ORDER BY effective_from`,
			scenarioId
		);
		for (const o of ov) {
			const list = m.get(o.contract_id);
			if (!list) continue;
			const data = JSON.parse(o.data) as Partial<TermFields>;
			const at = termAt(list, o.effective_from);
			if (!at) continue;
			// the change applies from its date onward, also on top of later baseline terms
			const later = list.filter((t) => t.effective_from > o.effective_from).map((t) => ({ ...t, ...data, scenario: true }));
			const earlier = list.filter((t) => t.effective_from < o.effective_from);
			const merged: Term = { ...at, ...data, id: null, effective_from: o.effective_from, source: 'scenario', reason: o.reason, provenance: null, scenario: true };
			if (data.recurrence) merged.anchor_date = data.anchor_date ?? o.effective_from;
			m.set(o.contract_id, [...earlier, merged, ...later]);
		}
	}
	return m;
}

/** Term in effect on a date; before the first term, the first one. */
export function termAt(terms: Term[] | undefined, date: ISODate): Term | null {
	if (!terms || terms.length === 0) return null;
	let cur = terms[0];
	for (const t of terms) if (t.effective_from <= date) cur = t;
	return cur;
}

/** Keep the legacy contract columns in step with the current term (compatibility, lists). */
export function mirrorContract(contractId: number, today = todayParis()) {
	const terms = termsByContract([contractId]).get(contractId);
	const t = termAt(terms, today);
	if (!t) return;
	run(
		`UPDATE contract SET recurrence = ?, duration_min = ?, window_start = ?, window_end = ?, fixed_start = ?, preferred_start = ?, billing_mode = ?, price_cents = ?, supplies_cents = ?, parking_cents = ?, other_cents = ? WHERE id = ?`,
		JSON.stringify(t.recurrence), t.duration_min, t.window_start, t.window_end, t.fixed_start, t.preferred_start, t.billing_mode, t.price_cents ?? 0,
		t.supplies_cents, t.parking_cents, t.other_cents, contractId
	);
}

export interface TermChangeOpts {
	effectiveFrom: ISODate;
	reason?: string | null;
	actor?: string | null;
	source?: string;
	quoteRevisionId?: number | null;
}

/**
 * Change what is sold from a date. Earlier periods keep their terms; closed visits keep
 * their frozen figures. A change dated in the past needs a reason.
 */
export function changeTerms(b: number, contractId: number, changes: Partial<Omit<TermFields, 'price_status'>> & { price_status?: PriceStatus | null }, o: TermChangeOpts) {
	const c = one<{ id: number; start_date: string; end_date: string | null; scenario_id: number | null }>(
		`SELECT id, start_date, end_date, scenario_id FROM contract WHERE id = ? AND business_id = ?`,
		contractId, b
	);
	if (!c) throw new ValidationError('Contrat introuvable.');
	if (!isValidDate(o.effectiveFrom)) throw new ValidationError('Date d’effet invalide.', 'effective_from');
	const from = o.effectiveFrom < c.start_date ? c.start_date : o.effectiveFrom;
	if (from < todayParis() && !o.reason?.trim()) throw new ValidationError('Une correction rétroactive demande un motif.', 'reason');
	const terms = termsByContract([contractId]).get(contractId) ?? [];
	const cur = termAt(terms, from);
	if (!cur) throw new ValidationError('Contrat sans conditions.');
	const next: Partial<Omit<TermFields, 'price_status'>> & { price_status?: PriceStatus | null } = { ...cur, ...changes };
	if ('price_cents' in changes && !('price_status' in changes)) next.price_status = undefined;
	if (changes.recurrence && !changes.anchor_date) next.anchor_date = from;
	const f = validateTerm(next, { startDate: c.start_date });
	const before = Object.fromEntries(TERM_COLS.map((k) => [k, cur[k]]));
	const after = Object.fromEntries(TERM_COLS.map((k) => [k, f[k]]));
	const diff = Object.fromEntries(TERM_COLS.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).map((k) => [k, { old: before[k], new: after[k] }]));
	if (Object.keys(diff).length === 0) return { changed: false, termId: cur.id };
	const existing = terms.find((t) => t.effective_from === from);
	let termId: number;
	if (existing) {
		run(
			`UPDATE contract_term SET ${TERM_COLS.map((k) => `${k} = ?`).join(', ')}, reason = ?, source = ? WHERE id = ?`,
			JSON.stringify(f.recurrence), f.anchor_date, f.duration_min, f.window_start, f.window_end, f.fixed_start, f.preferred_start, f.billing_mode,
			f.price_cents, f.price_status, f.proration, f.supplies_cents, f.parking_cents, f.other_cents, f.worker_id ?? null, f.crew_id ?? null, f.required_skill ?? null, o.reason ?? null, o.source ?? 'correction', existing.id
		);
		termId = existing.id!;
	} else {
		termId = insertTerm(b, contractId, from, f, { source: o.source ?? 'edit', reason: o.reason, actor: o.actor, quoteRevisionId: o.quoteRevisionId });
	}
	audit(b, { entity: 'contract', entityId: contractId, action: existing ? 'term_corrected' : 'term_changed', effectiveDate: from, reason: o.reason, old: before, new: diff, actor: o.actor });
	mirrorContract(contractId);
	return { changed: true, termId, effectiveFrom: from };
}

// ---------------------------------------------------------------- assumptions

export interface EconomicAssumptions {
	hourlyValueCents: number;
	vehicleCostPerKmCents: number;
	vehicleComponents?: unknown;
	targetMarginBp: number;
	defaultSuppliesCents: number;
	overheadPerHourCents: number;
	overheadPerVisitCents: number;
	paidWaiting: boolean;
	bufferMin: number;
	[k: string]: unknown;
}

export const ECONOMIC_FIELDS = [
	'hourlyValueCents', 'vehicleCostPerKmCents', 'vehicleComponents', 'targetMarginBp', 'defaultSuppliesCents',
	'overheadPerHourCents', 'overheadPerVisitCents', 'paidWaiting', 'bufferMin'
] as const;

export interface AssumptionVersion {
	id: number;
	effective_from: ISODate;
	data: EconomicAssumptions;
	source: string;
	reason: string | null;
	provenance: string | null;
	created_at: string;
}

export function assumptionVersions(b: number): AssumptionVersion[] {
	return all<Omit<AssumptionVersion, 'data'> & { data: string }>(
		`SELECT id, effective_from, data, source, reason, provenance, created_at FROM assumption_version WHERE business_id = ? ORDER BY effective_from`,
		b
	).map((r) => ({ ...r, data: JSON.parse(r.data) }));
}

/** Resolver for the assumptions in effect on each date (one query per call site). */
export function assumptionResolver(b: number, fallback?: EconomicAssumptions) {
	const versions = assumptionVersions(b);
	return (date: ISODate): { data: EconomicAssumptions; version: AssumptionVersion | null } => {
		let cur: AssumptionVersion | null = versions[0] ?? null;
		for (const v of versions) if (v.effective_from <= date) cur = v;
		if (!cur) return { data: fallback!, version: null };
		return { data: cur.data, version: cur };
	};
}

/** Record a new assumption version from a date (or correct the one at that exact date). */
export function recordAssumptions(b: number, data: EconomicAssumptions, effectiveFrom: ISODate, meta: { source: string; reason?: string | null; actor?: string | null }) {
	const db = getDb();
	const prev = assumptionResolver(b)(effectiveFrom);
	const exists = one<{ id: number }>(`SELECT id FROM assumption_version WHERE business_id = ? AND effective_from = ?`, b, effectiveFrom);
	if (exists) {
		db.prepare(`UPDATE assumption_version SET data = ?, source = ?, reason = ? WHERE id = ?`).run(JSON.stringify(data), meta.source, meta.reason ?? null, exists.id);
	} else {
		db.prepare(`INSERT INTO assumption_version (business_id, effective_from, data, source, reason, created_by) VALUES (?, ?, ?, ?, ?, ?)`).run(
			b, effectiveFrom, JSON.stringify(data), meta.source, meta.reason ?? null, meta.actor ?? null
		);
	}
	audit(b, { entity: 'assumptions', action: exists ? 'corrected' : 'new_version', effectiveDate: effectiveFrom, reason: meta.reason, old: prev.data, new: data, actor: meta.actor });
}

export function planVersion(b: number): number {
	return one<{ plan_version: number }>(`SELECT plan_version FROM business WHERE id = ?`, b)?.plan_version ?? 0;
}
