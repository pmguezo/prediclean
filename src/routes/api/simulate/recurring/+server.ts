import { json, error } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { checkRecurring, type SimRequest } from '#lib/server/simulate.ts';
import { validateRecurrence, type Recurrence } from '#lib/domain/recurrence.ts';
import { ValidationError } from '#lib/server/settings.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const req = await body<SimRequest & { recurrence: Recurrence; startDate: string; horizonWeeks: number }>(request);
	try {
		req.recurrence = validateRecurrence(req.recurrence);
		return json(await checkRecurring(bid(locals), req));
	} catch (e) {
		if (e instanceof ValidationError || e instanceof Error) error(400, e.message);
		throw e;
	}
};
