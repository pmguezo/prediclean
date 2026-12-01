import { json, error } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { simulate, type SimRequest } from '#lib/server/simulate.ts';
import { ValidationError } from '#lib/server/settings.ts';
import { PricingError } from '#lib/domain/pricing.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const req = await body<SimRequest>(request);
	try {
		return json(await simulate(bid(locals), req));
	} catch (e) {
		if (e instanceof ValidationError || e instanceof PricingError) error(400, e.message);
		throw e;
	}
};
