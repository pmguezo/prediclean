import { json } from '@sveltejs/kit';
import { bid, body, guard, intParam } from '#lib/server/http.ts';
import { clearException, setException } from '#lib/server/records.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, params }) => {
	const e = await body<{ date: string; kind: 'skip' | 'move'; new_date?: string; new_start?: number; note?: string }>(request);
	guard(() => setException(bid(locals), intParam(params.id), e));
	return json({ ok: true });
};
export const DELETE: RequestHandler = ({ locals, params, url }) => {
	guard(() => clearException(bid(locals), intParam(params.id), url.searchParams.get('date') ?? ''));
	return json({ ok: true });
};
