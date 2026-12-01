import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { commitImport, type ImportRow } from '#lib/server/importer.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const r = await body<{ rows: ImportRow[] }>(request);
	return json(guard(() => commitImport(bid(locals), r.rows ?? [])));
};
