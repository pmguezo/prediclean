import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { closeDay, closeHistory, type CloseDayInput } from '#lib/server/dayclose.ts';
import { isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const date = url.searchParams.get('date') ?? todayParis();
	return json(isValidDate(date) ? closeHistory(bid(locals), date) : []);
};

export const POST: RequestHandler = async ({ request, locals }) => {
	const b = bid(locals);
	const input = await body<CloseDayInput>(request);
	return json(guard(() => closeDay(b, { ...input, idempotencyKey: input.idempotencyKey ?? request.headers.get('idempotency-key') }, locals.user?.id ?? null)));
};
