import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { previewMove } from '#lib/server/roundview.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const p = await body<{ contractId: number; date: string; newDate: string; newStart: number; lock?: boolean }>(request);
	return json(guard(() => previewMove(bid(locals), p)));
};
