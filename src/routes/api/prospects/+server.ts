import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { prospectList, upsertProspect, type ProspectInput } from '#lib/server/prospects.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(prospectList(bid(locals)));
/** Save or update a prospect keyed by its stable source id (annotations survive data refreshes). */
export const PUT: RequestHandler = async ({ request, locals }) => {
	const p = await body<ProspectInput>(request);
	return json({ id: guard(() => upsertProspect(bid(locals), p)) });
};
