import { json } from '@sveltejs/kit';
import { bid, body, guard, intParam } from '#lib/server/http.ts';
import { archiveSite, updateSite, type SiteInput } from '#lib/server/records.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = async ({ request, locals, params }) => {
	const s = await body<Partial<SiteInput>>(request);
	guard(() => updateSite(bid(locals), intParam(params.id), s));
	return json({ ok: true });
};
/** Archive: future visits stop, past actuals are kept. */
export const DELETE: RequestHandler = ({ locals, params }) => {
	archiveSite(bid(locals), intParam(params.id));
	return json({ ok: true });
};
