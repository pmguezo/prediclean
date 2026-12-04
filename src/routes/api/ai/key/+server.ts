import { json, error } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { allowDataCollection, availableModels, configuredModels, keyStatus, saveKey, setAllowDataCollection, spendStatus } from '#lib/server/ai.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	let available: { id: string; inPerM: number; outPerM: number }[] | null = null;
	let checkError: string | null = null;
	try {
		available = (await availableModels()).map((m) => ({ id: m.id, inPerM: m.promptPerToken * 1e6, outPerM: m.completionPerToken * 1e6 }));
	} catch (e) {
		checkError = (e as Error).message;
	}
	return json({ ...keyStatus(bid(locals)), models: configuredModels(), available, checkError, spend: spendStatus(), allowDataCollection: allowDataCollection(bid(locals)) });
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
