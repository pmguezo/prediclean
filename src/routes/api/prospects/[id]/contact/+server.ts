import { json } from '@sveltejs/kit';
import { bid, body, guard, intParam } from '#lib/server/http.ts';
import { logContact, type ProspectStatus } from '#lib/server/prospects.ts';
import type { RequestHandler } from './$types';

/** Record a contact that actually happened (opening a draft does not change anything). */
export const POST: RequestHandler = async ({ request, locals, params }) => {
	const c = await body<{ channel: string; outcome?: string; note?: string; status?: ProspectStatus }>(request);
	guard(() => logContact(bid(locals), intParam(params.id), c));
	return json({ ok: true });
};
