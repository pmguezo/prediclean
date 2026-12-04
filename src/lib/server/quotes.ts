// Quotes ("devis"): a persistent identity from the first UI action, numbered revisions,
// user-recorded sending, and a sign/scenario step that is safe under double clicks, lost
// responses and concurrent retries (idempotency key + DB invariant + one transaction).
// The floor is always recomputed here from server-signed route figures.
import { all, one, run, tx } from './db/index.ts';
import { getSettings, pricingSnapshot } from './settings.ts';
import { ValidationError, ConflictError } from './errors.ts';
import { createCustomer, createSite } from './records.ts';
import { createContract } from './records.ts';
import { validateTerm, type PriceStatus, type TermFields } from './terms.ts';
import { verifyPayload } from './sign.ts';
import { profileDataAt } from './econ.ts';
import type { OptionFacts } from './simulate.ts';
import { computePriceFloor, PricingError, type PricingAssumptions, type PriceFloorResult } from '#lib/domain/pricing.ts';
import { addDays, isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { Recurrence } from '#lib/domain/recurrence.ts';
import type { ProrationRule } from '#lib/domain/billing.ts';

export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'refused' | 'expired';

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
	draft: 'Brouillon',
	sent: 'Envoyé',
	accepted: 'Accepté',
	refused: 'Refusé',
	expired: 'Expiré'
};

export interface QuoteTarget {
	siteId?: number | null;
	prospectId?: number | null;
	lat?: number;
	lng?: number;
	label?: string;
	address?: string;
}

export interface QuoteLineInput {
	key?: string;
	label?: string | null;
	recurrence: Recurrence;
	start_date: string;
	end_date?: string | null;
	duration_min: number;
	window_start?: number;
	window_end?: number;
	fixed_start?: number | null;
	preferred_start?: number | null;
	billing_mode?: 'per_visit' | 'hourly' | 'monthly';
	price_cents?: number | null;
	price_status?: PriceStatus | null;
	proration?: ProrationRule;
	supplies_cents?: number | null;
	parking_cents?: number;
	other_cents?: number;
	worker_id?: number | null;
	/** signed simulation facts for this line (route figures) */
	token?: string | null;
}

export interface QuoteDraftInput {
	title?: string;
	target?: QuoteTarget;
	customer?: { id?: number | null; name?: string; kind?: string; email?: string | null; phone?: string | null } | null;
	lines?: QuoteLineInput[];
	assumptions?: Partial<PricingAssumptions> | null;
	/** free-form inputs kept for explanation (recurring check, sentence…) */
	inputs?: Record<string, unknown>;
	valid_until?: string | null;
}

export interface QuoteLine extends TermFields {
	key: string;
	label: string | null;
	start_date: string;
	end_date: string | null;
	facts: OptionFacts | null;
	floor: PriceFloorResult | null;
	floorNote: string | null;
}

interface QuoteRow {
	id: number;
	business_id: number;
	site_id: number | null;
	contract_id: number | null;
	scenario_id: number | null;
	title: string;
	status: string;
	ref: string | null;
	client_key: string | null;
	current_rev: number;
	sent_at: string | null;
	refused_at: string | null;
	accepted_at: string | null;
	valid_until: string | null;
	customer_id: number | null;
	prospect_id: number | null;
	created_at: string;
	updated_at: string | null;
	inputs: string;
}

interface RevisionRow {
	id: number;
	quote_id: number;
	rev: number;
	state: 'draft' | 'issued';
	created_at: string;
	issued_at: string | null;
	title: string;
	inputs: string;
	result: string;
	assumptions: string;
	lines: string;
	billing_mode: string;
	price_cents: number | null;
	price_status: PriceStatus;
	floor_cents: number | null;
}

// ------------------------------------------------------------ idempotency

/** Run `fn` once per (business, key): a retry with the same key gets the stored response. */
export function idempotent<T>(b: number, key: string | null | undefined, op: string, fn: () => T): T {
	if (!key) return tx(fn);
	if (!/^[\w-]{8,100}$/.test(key)) throw new ValidationError('Clé de requête invalide.');
	return tx(() => {
		const hit = one<{ op: string; response: string }>(`SELECT op, response FROM idempotency WHERE business_id = ? AND key = ?`, b, key);
		if (hit) {
			if (hit.op !== op) throw new ConflictError('Cette clé de requête a déjà servi pour une autre action.');
			return { ...(JSON.parse(hit.response) as object), replayed: true } as T;
		}
		const res = fn();
		run(`INSERT INTO idempotency (business_id, key, op, response) VALUES (?, ?, ?, ?)`, b, key, op, JSON.stringify(res));
		return res;
	});
}

// ------------------------------------------------------------ helpers

function quoteRow(b: number, id: number): QuoteRow {
	const q = one<QuoteRow>(`SELECT * FROM quote WHERE id = ? AND business_id = ?`, id, b);
	if (!q) throw new ValidationError('Devis introuvable.');
	return q;
}

function currentRevision(q: QuoteRow): RevisionRow {
	const r = one<RevisionRow>(`SELECT * FROM quote_revision WHERE quote_id = ? AND rev = ?`, q.id, q.current_rev);
	if (!r) throw new ValidationError('Version du devis introuvable.');
	return r;
}

export function effectiveStatus(q: { status: string; valid_until: string | null }, today = todayParis()): QuoteStatus {
	if (q.status === 'sent' && q.valid_until && q.valid_until < today) return 'expired';
	return (q.status as QuoteStatus) ?? 'draft';
}

function validAssumptions(b: number, a: Partial<PricingAssumptions> | null | undefined): PricingAssumptions {
	const s = getSettings(b);
	const num = (v: unknown, d: number, lo: number, hi: number, label: string) => {
		if (v === undefined || v === null) return d;
		const n = Number(v);
		if (!Number.isFinite(n) || n < lo || n > hi) throw new ValidationError(`${label} : valeur hors limites.`);
		return n;
	};
	return {
		hourlyValueCents: Math.round(num(a?.hourlyValueCents, s.hourlyValueCents, 0, 100000, 'Valeur de l’heure')),
		vehicleCostPerKmCents: num(a?.vehicleCostPerKmCents, s.vehicleCostPerKmCents, 0, 1000, 'Coût véhicule'),
		targetMarginBp: Math.round(num(a?.targetMarginBp, s.targetMarginBp, 0, 9999, 'Marge')),
		overheadPerHourCents: Math.round(num(a?.overheadPerHourCents, s.overheadPerHourCents, 0, 100000, 'Frais généraux / h')),
		overheadPerVisitCents: Math.round(num(a?.overheadPerVisitCents, s.overheadPerVisitCents, 0, 100000, 'Frais généraux / passage')),
		paidWaiting: a?.paidWaiting ?? s.paidWaiting,
		turnoverChargeBp: Math.round(num(a?.turnoverChargeBp, profileDataAt(b).turnoverChargeBp ?? 0, 0, 8999, 'Charges proportionnelles'))
	};
}

/** Validate lines, verify their signed route facts and recompute each floor on the server. */
function buildLines(b: number, lines: QuoteLineInput[], a: PricingAssumptions, targetKey: string | null): QuoteLine[] {
	if (lines.length > 12) throw new ValidationError('12 lignes au plus par devis.');
	const s = getSettings(b);
	const keys = new Set<string>();
	return lines.map((l, i) => {
		const key = (l.key || (i === 0 ? 'main' : `l${i + 1}`)).slice(0, 40);
		if (keys.has(key)) throw new ValidationError('Deux lignes du devis ont la même clé.');
		keys.add(key);
		if (!isValidDate(l.start_date)) throw new ValidationError('Date de début invalide.', 'start_date');
		if (l.end_date && (!isValidDate(l.end_date) || l.end_date < l.start_date)) throw new ValidationError('Date de fin invalide.', 'end_date');
		const t = validateTerm({ ...l, anchor_date: l.start_date }, { startDate: l.start_date });
		let facts: OptionFacts | null = null;
		let floor: PriceFloorResult | null = null;
		let note: string | null = null;
		if (l.token) {
			facts = verifyPayload<OptionFacts>(l.token);
			if (!facts || facts.b !== b) throw new ValidationError('Résultat de simulation non reconnu : relancez la simulation.');
			if (targetKey && facts.targetKey !== targetKey) throw new ValidationError('Ce créneau a été simulé pour une autre adresse.');
			if (facts.onSiteMin !== t.duration_min) note = `Durée modifiée depuis la simulation (${facts.onSiteMin} → ${t.duration_min} min) : trajets de la simulation conservés.`;
			try {
				floor = computePriceFloor(a, {
					deltaTravelMin: facts.deltaTravelMin,
					deltaMeters: facts.deltaMeters,
					onSiteMin: t.duration_min,
					deltaWaitMin: facts.deltaWaitMin,
					suppliesCents: t.supplies_cents ?? s.defaultSuppliesCents,
					parkingTollsCents: t.parking_cents,
					otherCents: t.other_cents
				});
			} catch (e) {
				if (e instanceof PricingError) throw new ValidationError(e.message);
				throw e;
			}
		} else note = 'Pas de simulation de trajet pour cette ligne : prix plancher non calculé.';
		return { ...t, key, label: l.label ?? null, start_date: t.recurrence.kind === 'once' ? t.recurrence.date : l.start_date, end_date: t.recurrence.kind === 'once' ? t.recurrence.date : (l.end_date ?? null), facts, floor, floorNote: note };
	});
}

function summarize(lines: QuoteLine[]) {
	const main = lines[0];
	const status: PriceStatus = lines.length === 0 ? 'missing' : lines.some((l) => l.price_status === 'missing') ? 'missing' : lines.every((l) => l.price_status === 'free') ? 'free' : 'set';
	return {
		billing_mode: main?.billing_mode ?? 'per_visit',
		price_cents: main?.price_cents ?? null,
		price_status: status,
		floor_cents: main?.floor?.floorCents ?? null
	};
}

// ------------------------------------------------------------ public API

/** Create the quote at the first UI action, or return the one already created for this client key. */
export function openQuote(b: number, clientKey: string, init: QuoteDraftInput = {}) {
	if (!/^[\w-]{8,100}$/.test(clientKey)) throw new ValidationError('Identifiant de devis invalide.');
	return tx(() => {
		const existing = one<{ id: number }>(`SELECT id FROM quote WHERE business_id = ? AND client_key = ?`, b, clientKey);
		if (existing) return quoteView(b, existing.id);
		const title = (init.title || init.target?.label || 'Nouveau devis').slice(0, 200);
		const id = run(
			`INSERT INTO quote (business_id, site_id, title, assumptions, inputs, result, billing_mode, price_cents, floor_cents, status, client_key, current_rev, prospect_id, updated_at)
			 VALUES (?, ?, ?, '{}', ?, '{}', 'per_visit', NULL, 0, 'draft', ?, 1, ?, datetime('now'))`,
			b, init.target?.siteId ?? null, title, JSON.stringify({ target: init.target ?? null, customer: init.customer ?? null }), clientKey, init.target?.prospectId ?? null
		).lastInsertRowid as number;
		run(`UPDATE quote SET ref = ? WHERE id = ?`, `D-${todayParis().slice(0, 4)}-${String(id).padStart(4, '0')}`, id);
		run(
			`INSERT INTO quote_revision (business_id, quote_id, rev, title, inputs, result, assumptions, lines, billing_mode) VALUES (?, ?, 1, ?, '{}', '{}', '{}', '[]', 'per_visit')`,
			b, id, title
		);
		return quoteView(b, id);
	});
}

/** Save the current draft revision (or start a new revision when the current one is issued). */
export function saveDraft(b: number, quoteId: number, input: QuoteDraftInput, actor: string | null = null) {
	return tx(() => {
		const q = quoteRow(b, quoteId);
		const st = effectiveStatus(q);
		if (st === 'accepted') throw new ConflictError('Ce devis est déjà accepté : créez une nouvelle version pour le modifier.');
		let rev = currentRevision(q);
		const prevInputs = JSON.parse(q.inputs || '{}') as { target?: QuoteTarget | null; customer?: QuoteDraftInput['customer'] };
		const target = input.target ?? prevInputs.target ?? null;
		const a = validAssumptions(b, input.assumptions ?? (JSON.parse(rev.assumptions || '{}').used as Partial<PricingAssumptions> | undefined));
		const targetKey = target && Number.isFinite(target.lat) && Number.isFinite(target.lng) ? `${target.lat!.toFixed(5)},${target.lng!.toFixed(5)}` : null;
		const lines = buildLines(b, input.lines ?? JSON.parse(rev.lines || '[]'), a, target?.siteId ? null : targetKey);
		if (input.valid_until && !isValidDate(input.valid_until)) throw new ValidationError('Date de validité invalide.');
		if (rev.state === 'issued') {
			const next = q.current_rev + 1;
			run(
				`INSERT INTO quote_revision (business_id, quote_id, rev, title, inputs, result, assumptions, lines, billing_mode) VALUES (?, ?, ?, ?, '{}', '{}', '{}', '[]', 'per_visit')`,
				b, q.id, next, input.title ?? q.title
			);
			run(`UPDATE quote SET current_rev = ?, status = 'draft' WHERE id = ?`, next, q.id);
			rev = one<RevisionRow>(`SELECT * FROM quote_revision WHERE quote_id = ? AND rev = ?`, q.id, next)!;
		}
		const sum = summarize(lines);
		const s = getSettings(b);
		run(
			`UPDATE quote_revision SET title = ?, inputs = ?, result = ?, assumptions = ?, lines = ?, billing_mode = ?, price_cents = ?, price_status = ?, floor_cents = ? WHERE id = ?`,
			(input.title ?? rev.title).slice(0, 200), JSON.stringify(input.inputs ?? JSON.parse(rev.inputs || '{}')),
			JSON.stringify({ floors: lines.map((l) => ({ key: l.key, floor: l.floor, note: l.floorNote })) }),
			JSON.stringify({ ...pricingSnapshot(s), used: a }), JSON.stringify(lines), sum.billing_mode, sum.price_cents, sum.price_status, sum.floor_cents, rev.id
		);
		run(
			`UPDATE quote SET title = ?, inputs = ?, site_id = COALESCE(?, site_id), prospect_id = COALESCE(?, prospect_id), billing_mode = ?, price_cents = ?, floor_cents = ?, valid_until = COALESCE(?, valid_until), updated_at = datetime('now') WHERE id = ?`,
			(input.title ?? q.title).slice(0, 200), JSON.stringify({ target, customer: input.customer ?? prevInputs.customer ?? null }), target?.siteId ?? null, target?.prospectId ?? null,
			sum.billing_mode, sum.price_cents, sum.floor_cents ?? 0, input.valid_until ?? null, q.id
		);
		void actor;
		return quoteView(b, q.id);
	});
}

/** Start a new revision from the current one (the previous stays as issued/archived). */
export function newRevision(b: number, quoteId: number) {
	return tx(() => {
		const q = quoteRow(b, quoteId);
		const rev = currentRevision(q);
		if (rev.state === 'draft') return quoteView(b, q.id);
		const next = q.current_rev + 1;
		run(
			`INSERT INTO quote_revision (business_id, quote_id, rev, title, inputs, result, assumptions, lines, billing_mode, price_cents, price_status, floor_cents)
			 SELECT business_id, quote_id, ?, title, inputs, result, assumptions, lines, billing_mode, price_cents, price_status, floor_cents FROM quote_revision WHERE id = ?`,
			next, rev.id
		);
		run(`UPDATE quote SET current_rev = ?, status = CASE WHEN status = 'accepted' THEN status ELSE 'draft' END, updated_at = datetime('now') WHERE id = ?`, next, q.id);
		return quoteView(b, q.id);
	});
}

function issue(rev: RevisionRow) {
	if (rev.state === 'issued') return;
	const lines = JSON.parse(rev.lines || '[]') as QuoteLine[];
	if (lines.length === 0) throw new ValidationError('Le devis n’a encore aucune prestation : choisissez un créneau.');
	run(`UPDATE quote_revision SET state = 'issued', issued_at = datetime('now') WHERE id = ?`, rev.id);
}

/** Sending stays a user-recorded action: this only records that the owner sent it. */
export function markSent(b: number, quoteId: number, validUntil?: string | null) {
	return tx(() => {
		const q = quoteRow(b, quoteId);
		if (q.status === 'accepted') throw new ConflictError('Ce devis est déjà accepté.');
		if (validUntil && !isValidDate(validUntil)) throw new ValidationError('Date de validité invalide.');
		const rev = currentRevision(q);
		const lines = JSON.parse(rev.lines || '[]') as QuoteLine[];
		if (lines.some((l) => l.price_status === 'missing')) throw new ValidationError('Indiquez un prix (ou cochez « passage offert ») avant d’envoyer le devis.');
		issue(rev);
		run(
			`UPDATE quote SET status = 'sent', sent_at = COALESCE(sent_at, datetime('now')), valid_until = ?, updated_at = datetime('now') WHERE id = ?`,
			validUntil ?? q.valid_until ?? addDays(todayParis(), getSettings(b).identity.quoteValidityDays), q.id
		);
		return quoteView(b, q.id);
	});
}

export function markRefused(b: number, quoteId: number, reason?: string | null) {
	return tx(() => {
		const q = quoteRow(b, quoteId);
		if (q.status === 'accepted') throw new ConflictError('Ce devis est déjà accepté.');
		run(`UPDATE quote SET status = 'refused', refused_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`, q.id);
		if (reason) run(`INSERT INTO audit_log (business_id, entity, entity_id, action, reason) VALUES (?, 'quote', ?, 'refused', ?)`, b, q.id, String(reason).slice(0, 500));
		return quoteView(b, q.id);
	});
}

export function reopenQuote(b: number, quoteId: number) {
	return tx(() => {
		const q = quoteRow(b, quoteId);
		if (q.status === 'accepted') throw new ConflictError('Ce devis est déjà accepté.');
		run(`UPDATE quote SET status = 'draft', refused_at = NULL, updated_at = datetime('now') WHERE id = ?`, q.id);
		return newRevision(b, q.id);
	});
}

/** Site for a quote: existing site, prospect site, or a new one from the address. */
function ensureSite(b: number, q: QuoteRow): number {
	const inputs = JSON.parse(q.inputs || '{}') as { target?: QuoteTarget | null; customer?: QuoteDraftInput['customer'] };
	const target = inputs.target ?? {};
	let siteId = q.site_id ?? target.siteId ?? null;
	if (siteId && !one(`SELECT 1 FROM site WHERE id = ? AND business_id = ?`, siteId, b)) throw new ValidationError('Site introuvable.');
	const prospectId = q.prospect_id ?? target.prospectId ?? null;
	if (!siteId && prospectId) {
		const p = one<{ site_id: number | null }>(`SELECT site_id FROM prospect WHERE id = ? AND business_id = ?`, prospectId, b);
		if (!p) throw new ValidationError('Prospect introuvable.');
		siteId = p.site_id;
	}
	if (!siteId) {
		if (!Number.isFinite(target.lat) || !Number.isFinite(target.lng)) throw new ValidationError('Adresse du chantier manquante.');
		let customerId = inputs.customer?.id ?? null;
		if (!customerId && inputs.customer?.name) customerId = createCustomer(b, { ...inputs.customer, name: inputs.customer.name, source: 'devis' });
		siteId = createSite(b, {
			customer_id: customerId,
			name: target.label || target.address || 'Nouveau chantier',
			address: target.address || target.label || '',
			lat: target.lat,
			lng: target.lng,
			geocode_status: 'ok',
			source: prospectId ? 'prospect' : 'devis'
		});
		if (prospectId) run(`UPDATE prospect SET site_id = ?, updated_at = datetime('now') WHERE id = ? AND business_id = ?`, siteId, prospectId, b);
	}
	run(`UPDATE quote SET site_id = ? WHERE id = ?`, siteId, q.id);
	return siteId;
}

function createLineContracts(b: number, q: QuoteRow, rev: RevisionRow, siteId: number, scenarioId: number | null) {
	const lines = JSON.parse(rev.lines || '[]') as QuoteLine[];
	if (lines.length === 0) throw new ValidationError('Le devis n’a encore aucune prestation : choisissez un créneau.');
	const ids: number[] = [];
	for (const l of lines) {
		ids.push(
			createContract(b, {
				site_id: siteId,
				label: l.label,
				recurrence: l.recurrence,
				start_date: l.start_date,
				end_date: l.end_date,
				duration_min: l.duration_min,
				window_start: l.window_start,
				window_end: l.window_end,
				fixed_start: l.fixed_start,
				preferred_start: l.preferred_start,
				billing_mode: l.billing_mode,
				price_cents: l.price_cents,
				price_status: l.price_status,
				proration: l.proration,
				supplies_cents: l.supplies_cents,
				parking_cents: l.parking_cents,
				other_cents: l.other_cents,
				worker_id: l.worker_id ?? null,
				scenario_id: scenarioId,
				status: scenarioId ? 'proposed' : 'confirmed',
				quote_id: q.id,
				quote_line: l.key,
				quote_revision_id: rev.id,
				term_source: 'quote',
				term_provenance: `Devis ${q.ref ?? q.id}, version ${rev.rev}`
			})
		);
	}
	return ids;
}

/**
 * "Je l'ai signé": confirms the current revision into the round, exactly once.
 * Contracts already created in a draft scenario for this quote are promoted instead.
 */
export function signQuote(b: number, quoteId: number, opts: { idempotencyKey?: string | null; rev?: number | null } = {}) {
	return idempotent(b, opts.idempotencyKey, `sign:${quoteId}`, () => {
		const q = quoteRow(b, quoteId);
		if (q.status === 'accepted') {
			const ids = all<{ id: number }>(`SELECT id FROM contract WHERE quote_id = ? AND business_id = ? ORDER BY id`, q.id, b).map((r) => r.id);
			return { quoteId: q.id, contractIds: ids, already: true };
		}
		const rev = currentRevision(q);
		if (opts.rev && opts.rev !== rev.rev) throw new ConflictError(`Le devis a changé (version ${rev.rev}) depuis votre affichage : vérifiez-le avant de signer.`);
		const lines = JSON.parse(rev.lines || '[]') as QuoteLine[];
		if (lines.some((l) => l.price_status === 'missing'))
			throw new ValidationError('Indiquez le prix convenu (ou cochez « passage offert ») avant de confirmer le chantier.');
		issue(rev);
		const inScenario = all<{ id: number; scenario_id: number }>(`SELECT id, scenario_id FROM contract WHERE quote_id = ? AND business_id = ? AND scenario_id IS NOT NULL`, q.id, b);
		let ids: number[];
		if (inScenario.length) {
			run(`UPDATE contract SET scenario_id = NULL, status = 'confirmed' WHERE quote_id = ? AND business_id = ?`, q.id, b);
			ids = inScenario.map((c) => c.id);
		} else {
			const siteId = ensureSite(b, q);
			ids = createLineContracts(b, q, rev, siteId, null);
		}
		run(
			`UPDATE quote SET status = 'accepted', accepted_at = datetime('now'), contract_id = ?, scenario_id = NULL, updated_at = datetime('now') WHERE id = ?`,
			ids[0], q.id
		);
		const site = one<{ site_id: number }>(`SELECT site_id FROM contract WHERE id = ?`, ids[0])!;
		run(`UPDATE prospect SET status = 'client', updated_at = datetime('now') WHERE site_id = ? AND business_id = ?`, site.site_id, b);
		return { quoteId: q.id, contractIds: ids, already: false };
	});
}

/** Add the quote's lines to a draft scenario (new or existing). Idempotent per quote. */
export function addQuoteToScenario(b: number, quoteId: number, opts: { scenarioId?: number | null; scenarioName?: string | null; idempotencyKey?: string | null }) {
	return idempotent(b, opts.idempotencyKey, `scenario:${quoteId}`, () => {
		const q = quoteRow(b, quoteId);
		const existing = all<{ id: number; scenario_id: number | null }>(`SELECT id, scenario_id FROM contract WHERE quote_id = ? AND business_id = ?`, q.id, b);
		if (existing.length) return { quoteId: q.id, scenarioId: existing[0].scenario_id, contractIds: existing.map((e) => e.id), already: true };
		let scenarioId = opts.scenarioId ?? null;
		if (scenarioId) {
			const sc = one<{ status: string }>(`SELECT status FROM scenario WHERE id = ? AND business_id = ?`, scenarioId, b);
			if (!sc) throw new ValidationError('Scénario introuvable.');
			if (sc.status !== 'draft') throw new ValidationError('Ce scénario est déjà accepté ou abandonné.');
		} else {
			scenarioId = run(
				`INSERT INTO scenario (business_id, name, kind, origin, base_version) VALUES (?, ?, 'take_job', ?, (SELECT plan_version FROM business WHERE id = ?))`,
				b, (opts.scenarioName || `Prendre ${q.title}`).slice(0, 120), JSON.stringify({ quoteId: q.id }), b
			).lastInsertRowid as number;
		}
		const rev = currentRevision(q);
		const siteId = ensureSite(b, q);
		const ids = createLineContracts(b, q, rev, siteId, scenarioId);
		run(`UPDATE quote SET scenario_id = ?, updated_at = datetime('now') WHERE id = ?`, scenarioId, q.id);
		return { quoteId: q.id, scenarioId, contractIds: ids, already: false };
	});
}

export function quoteView(b: number, id: number) {
	const q = quoteRow(b, id);
	const revisions = all<RevisionRow>(`SELECT * FROM quote_revision WHERE quote_id = ? ORDER BY rev`, q.id);
	const rev = revisions.find((r) => r.rev === q.current_rev)!;
	const contracts = all<{ id: number; scenario_id: number | null; status: string; quote_line: string }>(
		`SELECT id, scenario_id, status, quote_line FROM contract WHERE quote_id = ? AND business_id = ?`,
		q.id, b
	);
	const inputs = JSON.parse(q.inputs || '{}');
	return {
		id: q.id,
		ref: q.ref,
		clientKey: q.client_key,
		title: q.title,
		status: effectiveStatus(q),
		statusLabel: QUOTE_STATUS_LABELS[effectiveStatus(q)],
		siteId: q.site_id,
		prospectId: q.prospect_id,
		target: inputs.target ?? null,
		customer: inputs.customer ?? null,
		sentAt: q.sent_at,
		acceptedAt: q.accepted_at,
		refusedAt: q.refused_at,
		validUntil: q.valid_until,
		createdAt: q.created_at,
		updatedAt: q.updated_at,
		rev: q.current_rev,
		revision: {
			rev: rev.rev,
			state: rev.state,
			issuedAt: rev.issued_at,
			lines: JSON.parse(rev.lines || '[]') as QuoteLine[],
			assumptions: JSON.parse(rev.assumptions || '{}'),
			inputs: JSON.parse(rev.inputs || '{}'),
			priceCents: rev.price_cents,
			priceStatus: rev.price_status,
			floorCents: rev.floor_cents
		},
		revisions: revisions.map((r) => ({ rev: r.rev, state: r.state, createdAt: r.created_at, issuedAt: r.issued_at, priceCents: r.price_cents, priceStatus: r.price_status, floorCents: r.floor_cents })),
		contracts
	};
}

export function listQuotes(b: number, filter: { status?: QuoteStatus | null } = {}) {
	const rows = all<QuoteRow & { site_name: string | null; customer_name: string | null; rev_price: number | null; rev_status: PriceStatus | null; rev_floor: number | null; rev_mode: string | null }>(
		`SELECT q.*, s.name site_name, cu.name customer_name, r.price_cents rev_price, r.price_status rev_status, r.floor_cents rev_floor, r.billing_mode rev_mode
		 FROM quote q LEFT JOIN site s ON s.id = q.site_id LEFT JOIN customer cu ON cu.id = s.customer_id
		 LEFT JOIN quote_revision r ON r.quote_id = q.id AND r.rev = q.current_rev
		 WHERE q.business_id = ? ORDER BY COALESCE(q.updated_at, q.created_at) DESC, q.id DESC LIMIT 300`,
		b
	);
	const today = todayParis();
	return rows
		.map((q) => ({
			id: q.id,
			ref: q.ref,
			title: q.title,
			site: q.site_name,
			customer: q.customer_name,
			status: effectiveStatus(q, today),
			rev: q.current_rev,
			priceCents: q.rev_price,
			priceStatus: q.rev_status ?? 'missing',
			floorCents: q.rev_floor,
			billingMode: q.rev_mode ?? 'per_visit',
			validUntil: q.valid_until,
			sentAt: q.sent_at,
			updatedAt: q.updated_at ?? q.created_at,
			scenarioId: q.scenario_id
		}))
		.filter((q) => !filter.status || q.status === filter.status);
}

// ------------------------------------------------------------ legacy single-call API

export interface ApplyInput {
	quoteId?: number | null;
	clientKey?: string | null;
	idempotencyKey?: string | null;
	title: string;
	target: QuoteTarget;
	customer?: QuoteDraftInput['customer'];
	contract: Omit<QuoteLineInput, 'token'> & { token?: string | null };
	snapshot?: { inputs?: unknown; result?: unknown; assumptions?: Partial<PricingAssumptions> | null; floor_cents?: number };
	mode: 'draft' | 'scenario' | 'confirm';
	scenarioId?: number | null;
	scenarioName?: string | null;
}

/** Former one-shot endpoint (kept for API compatibility): open/save, then sign or add to a scenario. */
export function saveOrApply(b: number, input: ApplyInput) {
	return tx(() => {
		const key = input.clientKey ?? (input.quoteId ? null : `legacy-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
		const opened = input.quoteId ? quoteView(b, input.quoteId) : openQuote(b, key!, { title: input.title, target: input.target, customer: input.customer });
		if (opened.status === 'accepted' || opened.contracts.length) {
			return { quoteId: opened.id, contractId: opened.contracts[0]?.id ?? null, siteId: opened.siteId, scenarioId: opened.contracts[0]?.scenario_id ?? null, already: true };
		}
		saveDraft(b, opened.id, {
			title: input.title,
			target: input.target,
			customer: input.customer,
			lines: [input.contract],
			assumptions: input.snapshot?.assumptions ?? null,
			inputs: (input.snapshot?.inputs as Record<string, unknown>) ?? {}
		});
		if (input.mode === 'draft') return { quoteId: opened.id, contractId: null, siteId: quoteView(b, opened.id).siteId, already: false };
		if (input.mode === 'scenario') {
			const r = addQuoteToScenario(b, opened.id, { scenarioId: input.scenarioId, scenarioName: input.scenarioName, idempotencyKey: input.idempotencyKey });
			return { quoteId: opened.id, contractId: r.contractIds[0], siteId: quoteView(b, opened.id).siteId, scenarioId: r.scenarioId, already: r.already };
		}
		const r = signQuote(b, opened.id, { idempotencyKey: input.idempotencyKey });
		return { quoteId: opened.id, contractId: r.contractIds[0], siteId: quoteView(b, opened.id).siteId, scenarioId: null, already: r.already };
	});
}
