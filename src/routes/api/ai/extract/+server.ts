import { json, error } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { AiUnavailable, extractSchedule } from '#lib/server/ai.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const b = await body<{ brief: string }>(request);
	if (!b.brief?.trim()) error(400, 'Descriptif vide');
	try {
		return json(await extractSchedule(bid(locals), b.brief));
	} catch (e) {
		if (e instanceof AiUnavailable) return json({ unavailable: e.message }, { status: 503 });
		throw e;
	}
};
