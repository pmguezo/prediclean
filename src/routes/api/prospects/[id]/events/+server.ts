import { json, error } from '@sveltejs/kit';
import { all, one, run } from '#lib/server/db/index.ts';
import { bid, intParam } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** Dated events (meeting, tender, renewal, AG), each marked verified or estimated, never mixed. */
export const GET: RequestHandler = ({ locals, params }) => json(all(`SELECT id, kind, date, certainty, source, note FROM prospect_event WHERE prospect_id = ? AND business_id = ? ORDER BY date`, intParam(params.id), bid(locals)));
export const POST: RequestHandler = async ({ locals, params, request }) => {
	const b = bid(locals);
	const id = intParam(params.id);
	if (!one(`SELECT 1 FROM prospect WHERE id = ? AND business_id = ?`, id, b)) error(404, 'Prospect introuvable');
	const p = (await request.json().catch(() => ({}))) as { kind: string; date: string; certainty: string; source?: string; note?: string };
	if (!['rendez_vous', 'appel_offres', 'renouvellement', 'assemblee_generale', 'autre'].includes(p.kind)) error(400, 'Type inconnu');
	if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) error(400, 'Date invalide');
	if (!['verified', 'estimated'].includes(p.certainty)) error(400, 'Indiquez si la date est vérifiée ou estimée');
	const eid = run(`INSERT INTO prospect_event (business_id, prospect_id, kind, date, certainty, source, note) VALUES (?, ?, ?, ?, ?, ?, ?)`, b, id, p.kind, p.date, p.certainty, p.source?.slice(0, 200) ?? null, p.note?.slice(0, 500) ?? null).lastInsertRowid;
	return json({ id: eid });
};
export const DELETE: RequestHandler = ({ locals, params, url }) => {
	run(`DELETE FROM prospect_event WHERE id = ? AND prospect_id = ? AND business_id = ?`, Number(url.searchParams.get('event')), intParam(params.id), bid(locals));
	return json({ ok: true });
};
