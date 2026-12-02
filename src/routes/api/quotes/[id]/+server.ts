import { json, error } from '@sveltejs/kit';
import { bid, body, guard, intParam } from '#lib/server/http.ts';
import { addQuoteToScenario, markRefused, markSent, newRevision, quoteView, reopenQuote, saveDraft, signQuote, type QuoteDraftInput } from '#lib/server/quotes.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params }) => json(guard(() => quoteView(bid(locals), intParam(params.id))));

/** Save the current draft revision (a new revision starts automatically after sending). */
export const PUT: RequestHandler = async ({ request, locals, params }) => {
	const b = bid(locals);
	const input = await body<QuoteDraftInput>(request);
	return json(guard(() => saveDraft(b, intParam(params.id), input, locals.user?.id ?? null)));
};

/** Status actions. Send an Idempotency-Key header with sign/scenario so a retry never duplicates. */
export const POST: RequestHandler = async ({ request, locals, params }) => {
	const b = bid(locals);
	const id = intParam(params.id);
	const p = await body<{ action: string; validUntil?: string | null; reason?: string | null; rev?: number | null; scenarioId?: number | null; scenarioName?: string | null }>(request);
	const key = request.headers.get('idempotency-key');
	return json(
		guard(() => {
			switch (p.action) {
				case 'sent':
					return markSent(b, id, p.validUntil);
				case 'refused':
					return markRefused(b, id, p.reason);
				case 'reopen':
					return reopenQuote(b, id);
				case 'revision':
					return newRevision(b, id);
				case 'sign':
					return { ...signQuote(b, id, { idempotencyKey: key, rev: p.rev }), quote: quoteView(b, id) };
				case 'scenario':
					return { ...addQuoteToScenario(b, id, { scenarioId: p.scenarioId, scenarioName: p.scenarioName, idempotencyKey: key }), quote: quoteView(b, id) };
				default:
					error(400, 'Action inconnue');
			}
		})
	);
};
