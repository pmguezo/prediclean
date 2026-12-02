import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { applyAction, type ActionInput } from '#lib/server/scenariolab.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const a = await body<ActionInput>(request);
	return json(guard(() => applyAction(b, a)));
};
