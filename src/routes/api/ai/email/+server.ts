import { json } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { AiUnavailable, draftEmail } from '#lib/server/ai.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const b = await body<{ template: { subject: string; body: string }; context: { type: string; lots: number | null; day: string | null; slot: string | null; price: string | null } }>(request);
	try {
		return json(await draftEmail(bid(locals), b));
	} catch (e) {
		if (e instanceof AiUnavailable) return json({ unavailable: e.message }, { status: 503 });
		throw e;
	}
};
