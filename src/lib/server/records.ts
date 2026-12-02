// Customers (décideurs), sites (lieux d'intervention) and contracts (passages).
import { all, one, run, tx } from './db/index.ts';
import { ValidationError } from './settings.ts';
import { validateRecurrence, type Recurrence } from '#lib/domain/recurrence.ts';
import { audit, changeTerms, insertTerm, mirrorContract, validateTerm, type PriceStatus } from './terms.ts';
import type { ProrationRule } from '#lib/domain/billing.ts';
import { isValidDate, todayParis } from '#lib/domain/dates.ts';

const str = (v: unknown, max = 300) => (v === null || v === undefined ? null : String(v).trim().slice(0, max) || null);

export interface CustomerInput {
	name: string;
	kind?: string;
	siren?: string | null;
	siret?: string | null;
	address?: string | null;
	lat?: number | null;
	lng?: number | null;
	email?: string | null;
	phone?: string | null;
	contact_name?: string | null;
	notes?: string | null;
	do_not_contact?: boolean;
	source?: string;
}

export function createCustomer(b: number, c: CustomerInput): number {
	const name = str(c.name, 160);
	if (!name) throw new ValidationError('Le nom du client est obligatoire.', 'name');
	const email = str(c.email, 200);
	if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Adresse e-mail invalide.', 'email');
	return run(
		`INSERT INTO customer (business_id, name, kind, siren, siret, address, lat, lng, email, phone, contact_name, notes, do_not_contact, source)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		b, name, str(c.kind, 30) ?? 'syndic', str(c.siren, 9), str(c.siret, 14), str(c.address), c.lat ?? null, c.lng ?? null, email,
		str(c.phone, 40), str(c.contact_name, 120), str(c.notes, 2000), c.do_not_contact ? 1 : 0, str(c.source, 30) ?? 'manuel'
	).lastInsertRowid as number;
}

export function updateCustomer(b: number, id: number, c: Partial<CustomerInput>) {
	const cur = one<Record<string, unknown>>(`SELECT * FROM customer WHERE id = ? AND business_id = ?`, id, b);
	if (!cur) throw new ValidationError('Client introuvable.');
	const m = { ...cur, ...c } as Record<string, unknown>;
	if (!str(m.name)) throw new ValidationError('Le nom du client est obligatoire.', 'name');
	run(
		`UPDATE customer SET name = ?, kind = ?, siren = ?, siret = ?, address = ?, lat = ?, lng = ?, email = ?, phone = ?, contact_name = ?, notes = ?, do_not_contact = ? WHERE id = ? AND business_id = ?`,
		str(m.name, 160), str(m.kind, 30), str(m.siren, 9), str(m.siret, 14), str(m.address), m.lat ?? null, m.lng ?? null, str(m.email, 200),
		str(m.phone, 40), str(m.contact_name, 120), str(m.notes, 2000), m.do_not_contact ? 1 : 0, id, b
	);
}

export interface SiteInput {
	customer_id?: number | null;
	name: string;
	address: string;
	lat?: number | null;
	lng?: number | null;
	geocode_status?: string;
	geocode_score?: number | null;
	geocode_label?: string | null;
	access_notes?: string | null;
	source?: string;
	source_ref?: string | null;
}

export function createSite(b: number, s: SiteInput): number {
	const name = str(s.name, 160);
	const address = str(s.address, 300);
	if (!name) throw new ValidationError('Le nom du site est obligatoire.', 'name');
	if (!address) throw new ValidationError("L'adresse du site est obligatoire.", 'address');
	if (s.customer_id && !one(`SELECT 1 FROM customer WHERE id = ? AND business_id = ?`, s.customer_id, b))
		throw new ValidationError('Client introuvable.', 'customer_id');
	const hasPos = typeof s.lat === 'number' && typeof s.lng === 'number';
	return run(
		`INSERT INTO site (business_id, customer_id, name, address, lat, lng, geocode_status, geocode_score, geocode_label, access_notes, source, source_ref)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		b, s.customer_id ?? null, name, address, hasPos ? s.lat : null, hasPos ? s.lng : null,
		hasPos ? (s.geocode_status ?? 'ok') : 'failed', s.geocode_score ?? null, str(s.geocode_label), str(s.access_notes, 2000),
		str(s.source, 30) ?? 'manuel', str(s.source_ref, 60)
	).lastInsertRowid as number;
}

export function updateSite(b: number, id: number, s: Partial<SiteInput>) {
	const cur = one<Record<string, unknown>>(`SELECT * FROM site WHERE id = ? AND business_id = ?`, id, b);
	if (!cur) throw new ValidationError('Site introuvable.');
	const m = { ...cur, ...s } as Record<string, unknown>;
	run(
		`UPDATE site SET customer_id = ?, name = ?, address = ?, lat = ?, lng = ?, geocode_status = ?, geocode_score = ?, geocode_label = ?, access_notes = ? WHERE id = ? AND business_id = ?`,
		m.customer_id ?? null, str(m.name, 160), str(m.address, 300), m.lat ?? null, m.lng ?? null, m.geocode_status ?? 'pending', m.geocode_score ?? null,
		str(m.geocode_label), str(m.access_notes, 2000), id, b
	);
}

/** Archive a site: future visits stop (contracts end yesterday), past actuals are kept. */
export function archiveSite(b: number, id: number) {
	const today = todayParis();
	tx(() => {
		run(`UPDATE site SET archived_at = datetime('now') WHERE id = ? AND business_id = ?`, id, b);
		run(
			`UPDATE contract SET end_date = CASE WHEN end_date IS NULL OR end_date >= ? THEN date(?, '-1 day') ELSE end_date END, status = CASE WHEN start_date >= ? THEN 'ended' ELSE status END
			 WHERE site_id = ? AND business_id = ? AND scenario_id IS NULL`,
			today, today, today, id, b
		);
		run(`DELETE FROM visit WHERE business_id = ? AND date >= ? AND status = 'planned' AND contract_id IN (SELECT id FROM contract WHERE site_id = ?)`, b, today, id);
	});
}

export interface ContractInput {
	site_id: number;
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
	/** null/undefined = price to be defined; 0 only with price_status 'free' */
	price_cents?: number | null;
	price_status?: PriceStatus | null;
	proration?: ProrationRule;
	supplies_cents?: number | null;
	parking_cents?: number;
	other_cents?: number;
	status?: 'confirmed' | 'proposed';
	scenario_id?: number | null;
	quote_id?: number | null;
	quote_line?: string | null;
	quote_revision_id?: number | null;
	worker_id?: number | null;
	term_source?: string;
	term_provenance?: string | null;
}

function validateDates(c: { recurrence: Recurrence; start_date: string; end_date?: string | null }) {
	if (c.recurrence.kind === 'once') return { start: c.recurrence.date, end: c.recurrence.date };
	if (!isValidDate(c.start_date)) throw new ValidationError('Date de début invalide.', 'start_date');
	if (c.end_date && (!isValidDate(c.end_date) || c.end_date < c.start_date)) throw new ValidationError('Date de fin invalide.', 'end_date');
	return { start: c.start_date, end: c.end_date || null };
}

export function createContract(b: number, input: ContractInput): number {
	const rec = validateRecurrence(input.recurrence);
	const dates = validateDates({ ...input, recurrence: rec });
	const t = validateTerm({ ...input, recurrence: rec, anchor_date: dates.start, price_cents: input.price_cents as number | null }, { startDate: dates.start });
	if (!one(`SELECT 1 FROM site WHERE id = ? AND business_id = ?`, input.site_id, b)) throw new ValidationError('Site introuvable.', 'site_id');
	if (input.scenario_id && !one(`SELECT 1 FROM scenario WHERE id = ? AND business_id = ?`, input.scenario_id, b)) throw new ValidationError('Scénario introuvable.');
	if (input.worker_id && !one(`SELECT 1 FROM worker WHERE id = ? AND business_id = ?`, input.worker_id, b)) throw new ValidationError('Intervenant introuvable.');
	return tx(() => {
		const id = run(
			`INSERT INTO contract (business_id, site_id, worker_id, scenario_id, status, label, recurrence, start_date, end_date, duration_min, window_start, window_end, fixed_start, preferred_start, billing_mode, price_cents, supplies_cents, parking_cents, other_cents, quote_id, quote_line)
			 VALUES (?, ?, COALESCE(?, (SELECT id FROM worker WHERE business_id = ? AND is_owner = 1 ORDER BY id LIMIT 1)), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			b, input.site_id, input.worker_id ?? null, b, input.scenario_id ?? null, input.scenario_id ? 'proposed' : (input.status ?? 'confirmed'), str(input.label, 120),
			JSON.stringify(t.recurrence), dates.start, dates.end, t.duration_min, t.window_start, t.window_end, t.fixed_start, t.preferred_start,
			t.billing_mode, t.price_cents ?? 0, t.supplies_cents, t.parking_cents, t.other_cents, input.quote_id ?? null, input.quote_line ?? 'main'
		).lastInsertRowid as number;
		insertTerm(b, id, dates.start, t, { source: input.term_source ?? 'creation', provenance: input.term_provenance ?? null, quoteRevisionId: input.quote_revision_id ?? null });
		return id;
	});
}

/**
 * Edit a contract. Identity fields (label, start/end, assigned worker) change in place with an
 * audit entry; what is sold (recurrence, duration, price, costs, proration) changes from
 * `effective_from` (default: today, or the start date for a contract that has not started).
 */
export function updateContract(
	b: number,
	id: number,
	input: Partial<ContractInput> & { effective_from?: string | null; reason?: string | null },
	actor: string | null = null
) {
	const cur = one<{ id: number; start_date: string; end_date: string | null; label: string | null; worker_id: number | null; scenario_id: number | null }>(
		`SELECT id, start_date, end_date, label, worker_id, scenario_id FROM contract WHERE id = ? AND business_id = ?`,
		id, b
	);
	if (!cur) throw new ValidationError('Contrat introuvable.');
	return tx(() => {
		const start = input.start_date ?? cur.start_date;
		const end = 'end_date' in input ? input.end_date || null : cur.end_date;
		if (!isValidDate(start)) throw new ValidationError('Date de début invalide.', 'start_date');
		if (end && (!isValidDate(end) || end < start)) throw new ValidationError('Date de fin invalide.', 'end_date');
		const label = 'label' in input ? str(input.label, 120) : cur.label;
		const worker = 'worker_id' in input ? (input.worker_id ?? null) : cur.worker_id;
		if (worker && !one(`SELECT 1 FROM worker WHERE id = ? AND business_id = ?`, worker, b)) throw new ValidationError('Intervenant introuvable.');
		if (start !== cur.start_date || end !== cur.end_date || label !== cur.label || worker !== cur.worker_id) {
			run(`UPDATE contract SET start_date = ?, end_date = ?, label = ?, worker_id = ? WHERE id = ? AND business_id = ?`, start, end, label, worker, id, b);
			if (start !== cur.start_date) run(`UPDATE contract_term SET effective_from = ?, anchor_date = CASE WHEN anchor_date = ? THEN ? ELSE anchor_date END WHERE contract_id = ? AND effective_from = ?`, start, cur.start_date, start, id, cur.start_date);
			audit(b, { entity: 'contract', entityId: id, action: 'contract_edited', reason: input.reason ?? null, old: { start_date: cur.start_date, end_date: cur.end_date, label: cur.label, worker_id: cur.worker_id }, new: { start_date: start, end_date: end, label, worker_id: worker }, actor });
		}
		const termKeys = ['recurrence', 'duration_min', 'window_start', 'window_end', 'fixed_start', 'preferred_start', 'billing_mode', 'price_cents', 'price_status', 'proration', 'supplies_cents', 'parking_cents', 'other_cents'] as const;
		const changes: Record<string, unknown> = {};
		for (const k of termKeys) if (k in input) changes[k] = (input as Record<string, unknown>)[k];
		let res: ReturnType<typeof changeTerms> | null = null;
		if (Object.keys(changes).length) {
			const today = todayParis();
			const from = input.effective_from || (start > today ? start : today);
			res = changeTerms(b, id, changes as never, { effectiveFrom: from, reason: input.reason, actor, source: cur.scenario_id ? 'scenario_edit' : 'edit' });
		}
		mirrorContract(id);
		return { ok: true, term: res };
	});
}

export function setException(b: number, contractId: number, e: { date: string; kind: 'skip' | 'move'; new_date?: string | null; new_start?: number | null; note?: string | null }) {
	if (!one(`SELECT 1 FROM contract WHERE id = ? AND business_id = ?`, contractId, b)) throw new ValidationError('Contrat introuvable.');
	if (!isValidDate(e.date)) throw new ValidationError('Date invalide.');
	if (e.kind === 'move' && e.new_date && !isValidDate(e.new_date)) throw new ValidationError('Nouvelle date invalide.');
	run(
		`INSERT INTO contract_exception (contract_id, date, kind, new_date, new_start, note) VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT(contract_id, date) DO UPDATE SET kind = excluded.kind, new_date = excluded.new_date, new_start = excluded.new_start, note = excluded.note`,
		contractId, e.date, e.kind, e.new_date ?? null, e.new_start ?? null, str(e.note, 300)
	);
}

export function clearException(b: number, contractId: number, date: string) {
	if (!one(`SELECT 1 FROM contract WHERE id = ? AND business_id = ?`, contractId, b)) throw new ValidationError('Contrat introuvable.');
	run(`DELETE FROM contract_exception WHERE contract_id = ? AND date = ?`, contractId, date);
}

export function customersWithSites(b: number) {
	const customers = all<{ id: number; name: string; kind: string; email: string | null; phone: string | null; address: string | null; do_not_contact: number; source: string }>(
		`SELECT id, name, kind, email, phone, address, do_not_contact, source FROM customer WHERE business_id = ? AND archived_at IS NULL ORDER BY name COLLATE NOCASE`,
		b
	);
	const sites = all<{ id: number; customer_id: number | null; name: string; address: string; lat: number | null; lng: number | null; geocode_status: string; archived_at: string | null; contracts: number }>(
		`SELECT s.id, s.customer_id, s.name, s.address, s.lat, s.lng, s.geocode_status, s.archived_at,
		   (SELECT count(*) FROM contract c WHERE c.site_id = s.id AND c.scenario_id IS NULL AND c.status = 'confirmed' AND c.archived_at IS NULL AND (c.end_date IS NULL OR c.end_date >= date('now'))) contracts
		 FROM site s WHERE s.business_id = ? ORDER BY s.name COLLATE NOCASE`,
		b
	);
	return { customers, sites };
}
