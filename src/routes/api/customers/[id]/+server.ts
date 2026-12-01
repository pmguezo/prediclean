import { json } from '@sveltejs/kit';
import { run } from '#lib/server/db/index.ts';
import { bid, body, guard, intParam } from '#lib/server/http.ts';
import { updateCustomer, type CustomerInput } from '#lib/server/records.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ request, locals, params }) => {
	const c = await body<Partial<CustomerInput>>(request);
	guard(() => updateCustomer(bid(locals), intParam(params.id), c));
	return json({ ok: true });
};
export const DELETE: RequestHandler = ({ locals, params }) => {
	run(`UPDATE customer SET archived_at = datetime('now') WHERE id = ? AND business_id = ?`, intParam(params.id), bid(locals));
	return json({ ok: true });
};
