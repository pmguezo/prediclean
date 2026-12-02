import { error } from '@sveltejs/kit';
import { bid, intParam } from '#lib/server/http.ts';
import { carnetPdf } from '#lib/server/billing.ts';
import { ValidationError } from '#lib/server/errors.ts';
import type { RequestHandler } from './$types';

/** ?month=AAAA-MM&times=1&durations=1&workers=0&issues=1 — the owner chooses what the recipient sees. */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const f = (k: string) => url.searchParams.get(k) === '1';
	try {
		const r = await carnetPdf(bid(locals), intParam(params.id), url.searchParams.get('month') ?? '', { times: f('times'), durations: f('durations'), workers: f('workers'), issues: f('issues') });
		return new Response(new Uint8Array(r.pdf), { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${r.filename}"`, 'cache-control': 'private, no-store' } });
	} catch (e) {
		if (e instanceof ValidationError) error(400, e.message);
		throw e;
	}
};
