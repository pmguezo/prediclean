import { json } from '@sveltejs/kit';
import { run } from '#lib/server/db/index.ts';
import { bid, body, guard, intParam } from '#lib/server/http.ts';
import { updateContract, type ContractInput } from '#lib/server/records.ts';
import { todayParis, addDays } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ request, locals, params }) => {
	const c = await body<Partial<ContractInput> & { effective_from?: string | null; reason?: string | null }>(request);
	return json(guard(() => updateContract(bid(locals), intParam(params.id), c, locals.user?.id ?? null)));
};
/** End a contract: no visits from today on; past visits and actuals stay. */
export const DELETE: RequestHandler = ({ locals, params }) => {
	const b = bid(locals);
	const id = intParam(params.id);
	const today = todayParis();
	run(`UPDATE contract SET end_date = CASE WHEN start_date > ? THEN start_date ELSE ? END, status = CASE WHEN start_date >= ? THEN 'ended' ELSE status END WHERE id = ? AND business_id = ?`, addDays(today, -1), addDays(today, -1), today, id, b);
	run(`DELETE FROM visit WHERE contract_id = ? AND business_id = ? AND date >= ? AND status = 'planned'`, id, b, today);
	return json({ ok: true });
};
