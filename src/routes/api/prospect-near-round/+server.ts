import { json, error } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { nearRound } from '#lib/server/nearround.ts';
import { ValidationError } from '#lib/server/settings.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const r = await body<{ weekday: number; categories: string[]; maxKm: number; durationMin?: number; onlyProSyndic?: boolean; minLots?: number }>(request);
	try {
		return json(
			await nearRound(bid(locals), {
				weekday: Number(r.weekday),
				categories: r.categories ?? ['copro'],
				maxKm: Number(r.maxKm) || 1.5,
				durationMin: Number(r.durationMin) || 60,
				onlyProSyndic: Boolean(r.onlyProSyndic),
				minLots: r.minLots ? Number(r.minLots) : undefined
			})
		);
	} catch (e) {
		if (e instanceof ValidationError) error(400, e.message);
		throw e;
	}
};
