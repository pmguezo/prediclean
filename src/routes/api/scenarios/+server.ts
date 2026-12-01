import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { createScenario, listScenarios } from '#lib/server/scenarios.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(listScenarios(bid(locals)));
export const POST: RequestHandler = async ({ request, locals }) => {
	const b = await body<{ name: string }>(request);
	return json({ id: guard(() => createScenario(bid(locals), b.name)) });
};
