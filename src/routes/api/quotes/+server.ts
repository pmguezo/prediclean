import { json } from '@sveltejs/kit';
import { all } from '#lib/server/db/index.ts';
import { bid, body, guard } from '#lib/server/http.ts';
import { saveOrApply, type ApplyInput } from '#lib/server/quotes.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) =>
	json(all(`SELECT id, title, status, billing_mode, price_cents, floor_cents, created_at, accepted_at, contract_id, scenario_id FROM quote WHERE business_id = ? ORDER BY id DESC LIMIT 50`, bid(locals)));

/** Save a draft quote, add it to a scenario, or confirm it into the round (idempotent per quote). */
export const POST: RequestHandler = async ({ request, locals }) => {
	const input = await body<ApplyInput>(request);
	return json(guard(() => saveOrApply(bid(locals), input)));
};
