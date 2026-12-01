import { json } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { geocodeRows } from '#lib/server/importer.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const r = await body<{ rows: { address: string }[] }>(request);
	return json(await geocodeRows(bid(locals), r.rows ?? []));
};
