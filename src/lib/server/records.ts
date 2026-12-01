// Customers (décideurs), sites (lieux d'intervention) and contracts (passages).
import { all, one, run, tx } from './db/index.ts';
import { ValidationError } from './settings.ts';
import { validateRecurrence, type Recurrence } from '#lib/domain/recurrence.ts';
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
	price_cents?: number;
	supplies_cents?: number | null;
	parking_cents?: number;
	other_cents?: number;
	status?: 'confirmed' | 'proposed';
	scenario_id?: number | null;
	quote_id?: number | null;
}

function validateContract(c: ContractInput): ContractInput {
	const rec = validateRecurrence(c.recurrence);
	if (!isValidDate(c.start_date)) throw new ValidationError('Date de début invalide.', 'start_date');
	if (c.end_date && (!isValidDate(c.end_date) || c.end_date < c.start_date)) throw new ValidationError('Date de fin invalide.', 'end_date');
	const d = Math.round(Number(c.duration_min));
	if (!(d >= 5 && d <= 720)) throw new ValidationError('La durée doit être comprise entre 5 min et 12 h.', 'duration_min');
	const ws = Math.round(Number(c.window_start ?? 360));
	const we = Math.round(Number(c.window_end ?? 1260));
	if (!(ws >= 0 && we <= 1440 && we > ws)) throw new ValidationError("Créneau d'accès invalide.", 'window');
	if (we - ws < d) throw new ValidationError("Le créneau d'accès est plus court que la durée du passage.", 'window');
	const fixed = c.fixed_start === null || c.fixed_start === undefined || (c.fixed_start as unknown) === '' ? null : Math.round(Number(c.fixed_start));
	if (fixed !== null && (fixed < ws || fixed + d > we)) throw new ValidationError("L'heure fixe doit tenir dans le créneau d'accès.", 'fixed_start');
	const mode = c.billing_mode ?? 'per_visit';
	if (!['per_visit', 'hourly', 'monthly'].includes(mode)) throw new ValidationError('Mode de facturation inconnu.', 'billing_mode');
	const price = Math.round(Number(c.price_cents ?? 0));
	if (!(price >= 0)) throw new ValidationError('Prix invalide.', 'price_cents');
	if (rec.kind === 'once') {
		return { ...c, recurrence: rec, start_date: rec.date, end_date: rec.date, duration_min: d, window_start: ws, window_end: we, fixed_start: fixed, billing_mode: mode, price_cents: price };
	}
	return { ...c, recurrence: rec, duration_min: d, window_start: ws, window_end: we, fixed_start: fixed, billing_mode: mode, price_cents: price };
}

export function createContract(b: number, input: ContractInput): number {
	const c = validateContract(input);
	if (!one(`SELECT 1 FROM site WHERE id = ? AND business_id = ?`, c.site_id, b)) throw new ValidationError('Site introuvable.', 'site_id');
	if (c.scenario_id && !one(`SELECT 1 FROM scenario WHERE id = ? AND business_id = ?`, c.scenario_id, b)) throw new ValidationError('Scénario introuvable.');
	return run(
		`INSERT INTO contract (business_id, site_id, worker_id, scenario_id, status, label, recurrence, start_date, end_date, duration_min, window_start, window_end, fixed_start, preferred_start, billing_mode, price_cents, supplies_cents, parking_cents, other_cents, quote_id)
		 VALUES (?, ?, (SELECT id FROM worker WHERE business_id = ? AND is_owner = 1 ORDER BY id LIMIT 1), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		b, c.site_id, b, c.scenario_id ?? null, c.scenario_id ? 'proposed' : (c.status ?? 'confirmed'), str(c.label, 120), JSON.stringify(c.recurrence),
		c.start_date, c.end_date ?? null, c.duration_min, c.window_start, c.window_end, c.fixed_start ?? null, c.preferred_start ?? null,
		c.billing_mode, c.price_cents, c.supplies_cents ?? null, Math.round(Number(c.parking_cents ?? 0)), Math.round(Number(c.other_cents ?? 0)), c.quote_id ?? null
	).lastInsertRowid as number;
}

export function updateContract(b: number, id: number, input: Partial<ContractInput>) {
	const cur = one<Record<string, unknown>>(`SELECT * FROM contract WHERE id = ? AND business_id = ?`, id, b);
	if (!cur) throw new ValidationError('Contrat introuvable.');
	const merged = {
		site_id: cur.site_id as number,
		label: cur.label as string | null,
		recurrence: JSON.parse(cur.recurrence as string),
		start_date: cur.start_date as string,
		end_date: cur.end_date as string | null,
		duration_min: cur.duration_min as number,
		window_start: cur.window_start as number,
		window_end: cur.window_end as number,
		fixed_start: cur.fixed_start as number | null,
		preferred_start: cur.preferred_start as number | null,
		billing_mode: cur.billing_mode as ContractInput['billing_mode'],
		price_cents: cur.price_cents as number,
		supplies_cents: cur.supplies_cents as number | null,
		parking_cents: cur.parking_cents as number,
		other_cents: cur.other_cents as number,
		...input
	};
	const c = validateContract(merged);
	run(
		`UPDATE contract SET label = ?, recurrence = ?, start_date = ?, end_date = ?, duration_min = ?, window_start = ?, window_end = ?, fixed_start = ?, preferred_start = ?, billing_mode = ?, price_cents = ?, supplies_cents = ?, parking_cents = ?, other_cents = ? WHERE id = ? AND business_id = ?`,
		str(c.label, 120), JSON.stringify(c.recurrence), c.start_date, c.end_date ?? null, c.duration_min, c.window_start, c.window_end, c.fixed_start ?? null,
		c.preferred_start ?? null, c.billing_mode, c.price_cents, c.supplies_cents ?? null, c.parking_cents ?? 0, c.other_cents ?? 0, id, b
	);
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
