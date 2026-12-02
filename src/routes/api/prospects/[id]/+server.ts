import { json, error } from '@sveltejs/kit';
import { all, one, run } from '#lib/server/db/index.ts';
import { bid, intParam } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params }) => {
	const b = bid(locals);
	const p = one(`SELECT * FROM prospect WHERE id = ? AND business_id = ?`, intParam(params.id), b);
	if (!p) error(404, 'Prospect introuvable');
	const log = all(`SELECT at, channel, outcome, note FROM contact_log WHERE prospect_id = ? AND business_id = ? ORDER BY id DESC`, intParam(params.id), b);
	return json({ prospect: p, log });
};

/** Next action and its date, status. */
export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	const b = bid(locals);
	const id = intParam(params.id);
	if (!one(`SELECT 1 FROM prospect WHERE id = ? AND business_id = ?`, id, b)) error(404, 'Prospect introuvable');
	const p = (await request.json().catch(() => ({}))) as { next_action?: string | null; next_action_date?: string | null; status?: string };
	if (p.next_action_date && !/^\d{4}-\d{2}-\d{2}$/.test(p.next_action_date)) error(400, 'Date invalide');
	if (p.status && !['nouveau', 'a_contacter', 'contacte', 'interesse', 'refus', 'client', 'ecarte'].includes(p.status)) error(400, 'Statut inconnu');
	run(
		`UPDATE prospect SET next_action = CASE WHEN ? THEN ? ELSE next_action END, next_action_date = CASE WHEN ? THEN ? ELSE next_action_date END, status = COALESCE(?, status), updated_at = datetime('now') WHERE id = ? AND business_id = ?`,
		'next_action' in p ? 1 : 0, p.next_action?.slice(0, 200) ?? null, 'next_action_date' in p ? 1 : 0, p.next_action_date ?? null, p.status ?? null, id, b
	);
	return json({ ok: true });
};
