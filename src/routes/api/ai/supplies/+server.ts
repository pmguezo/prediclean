import { json } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { AiUnavailable, suggestSupplies } from '#lib/server/ai.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const b = await body<{ siteType: string; lots: number | null; durationMin: number; visitsPerMonth: number; notes: string }>(request);
	try {
		return json(await suggestSupplies(bid(locals), b));
	} catch (e) {
		if (e instanceof AiUnavailable) return json({ unavailable: e.message }, { status: 503 });
		throw e;
	}
};
