import { json, error } from '@sveltejs/kit';
import { all, one } from '#lib/server/db/index.ts';
import { bid, intParam } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params }) => {
	const b = bid(locals);
	const p = one(`SELECT * FROM prospect WHERE id = ? AND business_id = ?`, intParam(params.id), b);
	if (!p) error(404, 'Prospect introuvable');
	const log = all(`SELECT at, channel, outcome, note FROM contact_log WHERE prospect_id = ? AND business_id = ? ORDER BY id DESC`, intParam(params.id), b);
	return json({ prospect: p, log });
};
