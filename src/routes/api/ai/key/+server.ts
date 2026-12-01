import { json, error } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { APPROVED_FREE_MODELS, allowDataCollection, freeApprovedModels, keyStatus, saveKey, setAllowDataCollection } from '#lib/server/ai.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	let free: string[] | null = null;
	let checkError: string | null = null;
	try {
		free = await freeApprovedModels();
	} catch (e) {
		checkError = (e as Error).message;
	}
	return json({ ...keyStatus(bid(locals)), approved: APPROVED_FREE_MODELS, freeNow: free, checkError, allowDataCollection: allowDataCollection(bid(locals)) });
};
/** Write-only: the key is never sent back to the browser. */
export const PUT: RequestHandler = async ({ request, locals }) => {
	const b = await body<{ key?: string | null; allowDataCollection?: boolean }>(request);
	try {
		if (b.key !== undefined) saveKey(bid(locals), b.key);
		if (b.allowDataCollection !== undefined) setAllowDataCollection(bid(locals), b.allowDataCollection);
	} catch (e) {
		error(400, (e as Error).message);
	}
	return json({ ...keyStatus(bid(locals)), allowDataCollection: allowDataCollection(bid(locals)) });
};
