import { all, one, run } from './db/index.ts';
import { ValidationError } from './settings.ts';

export const PROSPECT_STATUSES = ['nouveau', 'a_contacter', 'contacte', 'interesse', 'refus', 'client', 'ecarte'] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];

export interface ProspectInput {
	source: 'rnic' | 'sirene' | 'manuel';
	source_id: string;
	title: string;
	status?: ProspectStatus;
	note?: string | null;
	objections?: string | null;
	contact_source?: string | null;
	do_not_contact?: boolean;
	qualification?: string | null;
	buyer_siret?: string | null;
	buyer_status?: 'resolved' | 'unresolved' | 'none';
	contact_email?: string | null;
	contact_phone?: string | null;
	contact_name?: string | null;
}

export function upsertProspect(b: number, p: ProspectInput): number {
	if (!['rnic', 'sirene', 'manuel'].includes(p.source)) throw new ValidationError('Source inconnue.');
	if (!p.source_id || String(p.source_id).length > 40) throw new ValidationError('Identifiant source invalide.');
	if (p.status && !PROSPECT_STATUSES.includes(p.status)) throw new ValidationError('Statut inconnu.');
	const cur = one<{ id: number }>(`SELECT id FROM prospect WHERE business_id = ? AND source = ? AND source_id = ?`, b, p.source, p.source_id);
	if (!cur) {
		const id = run(
			`INSERT INTO prospect (business_id, source, source_id, title, status, note, objections, contact_source, do_not_contact, qualification, buyer_siret, buyer_status)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			b, p.source, p.source_id, p.title.slice(0, 200), p.status ?? 'nouveau', p.note ?? null, p.objections ?? null, p.contact_source ?? null,
			p.do_not_contact ? 1 : 0, p.qualification ?? null, p.buyer_siret ?? null, p.buyer_status ?? 'unresolved'
		).lastInsertRowid as number;
		if (p.contact_email !== undefined || p.contact_phone !== undefined || p.contact_name !== undefined) {
			return upsertProspect(b, { ...p, status: undefined }) ?? id;
		}
		return id;
	}
	const sets: string[] = [];
	const vals: unknown[] = [];
	const set = (c: string, v: unknown) => {
		sets.push(`${c} = ?`);
		vals.push(v);
	};
	if (p.status) set('status', p.status);
	if ('note' in p) set('note', p.note ?? null);
	if ('objections' in p) set('objections', p.objections ?? null);
	if ('contact_source' in p) set('contact_source', p.contact_source ?? null);
	if ('do_not_contact' in p) set('do_not_contact', p.do_not_contact ? 1 : 0);
	if ('qualification' in p) set('qualification', p.qualification ?? null);
	if ('buyer_siret' in p) set('buyer_siret', p.buyer_siret ?? null);
	if (p.buyer_status) set('buyer_status', p.buyer_status);
	if ('contact_email' in p) {
		const e = p.contact_email?.trim() || null;
		if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new ValidationError('Adresse e-mail invalide.');
		set('contact_email', e);
	}
	if ('contact_phone' in p) set('contact_phone', p.contact_phone?.trim().slice(0, 40) || null);
	if ('contact_name' in p) set('contact_name', p.contact_name?.trim().slice(0, 120) || null);
	if (sets.length) run(`UPDATE prospect SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ? AND business_id = ?`, ...vals, cur.id, b);
	return cur.id;
}

export function logContact(b: number, prospectId: number, c: { channel: string; outcome?: string | null; note?: string | null; status?: ProspectStatus }) {
	const p = one<{ id: number; do_not_contact: number }>(`SELECT id, do_not_contact FROM prospect WHERE id = ? AND business_id = ?`, prospectId, b);
	if (!p) throw new ValidationError('Prospect introuvable.');
	if (!['email', 'tel', 'courrier', 'visite', 'autre'].includes(c.channel)) throw new ValidationError('Canal inconnu.');
	run(`INSERT INTO contact_log (business_id, prospect_id, channel, outcome, note) VALUES (?, ?, ?, ?, ?)`, b, prospectId, c.channel, c.outcome ?? null, c.note ?? null);
	run(
		`UPDATE prospect SET last_contact_at = datetime('now'), status = ?, updated_at = datetime('now') WHERE id = ?`,
		c.status ?? 'contacte',
		prospectId
	);
}

export function prospectList(b: number) {
	return all<{ id: number; source: string; source_id: string; title: string; status: string; note: string | null; do_not_contact: number; last_contact_at: string | null; updated_at: string; site_id: number | null }>(
		`SELECT id, source, source_id, title, status, note, do_not_contact, last_contact_at, updated_at, site_id FROM prospect WHERE business_id = ? ORDER BY updated_at DESC`,
		b
	);
}
