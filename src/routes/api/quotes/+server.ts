import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { listQuotes, openQuote, saveOrApply, type ApplyInput, type QuoteDraftInput, type QuoteStatus } from '#lib/server/quotes.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) =>
	json(listQuotes(bid(locals), { status: (url.searchParams.get('status') as QuoteStatus) || null }));

/**
 * { action: 'open', clientKey, ...draft } creates the quote at the first UI action (idempotent per
 * clientKey). Without an action: the former one-shot save/scenario/confirm call (idempotent).
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const b = bid(locals);
	const input = await body<(ApplyInput & { action?: undefined }) | (QuoteDraftInput & { action: 'open'; clientKey: string })>(request);
	if (input.action === 'open') return json(guard(() => openQuote(b, input.clientKey, input)));
	return json(guard(() => saveOrApply(b, { ...(input as ApplyInput), idempotencyKey: (input as ApplyInput).idempotencyKey ?? request.headers.get('idempotency-key') })));
};
