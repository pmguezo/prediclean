import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { upsertVisit, type VisitPatch } from '#lib/server/visits.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ request, locals }) => {
	const p = await body<VisitPatch>(request);
	return json(guard(() => upsertVisit(bid(locals), p)));
};
