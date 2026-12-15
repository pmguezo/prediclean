import { json, error } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { previewDraftRound, type DraftStopInput } from '#lib/server/roundcompose.ts';
import { ValidationError } from '#lib/server/errors.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const p = await body<{ date: string; stops: DraftStopInput[]; includeExisting?: boolean; optimize?: boolean; workerId?: number | null }>(request);
	try {
		return json(await previewDraftRound(bid(locals), p));
	} catch (e) {
		if (e instanceof ValidationError) error(400, e.message);
		throw e;
	}
};
