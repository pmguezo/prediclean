import { json, error } from '@sveltejs/kit';
import { bid, guard } from '#lib/server/http.ts';
import { compare } from '#lib/server/scenariolab.ts';
import { isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const kind = (url.searchParams.get('period') ?? 'month') as 'week' | 'month' | 'year';
	const d = url.searchParams.get('date') ?? todayParis();
	if (!['week', 'month', 'year'].includes(kind) || !isValidDate(d)) error(400, 'Période invalide');
	const ids = (url.searchParams.get('ids') ?? '').split(',').map(Number).filter((x) => x > 0);
	return json(guard(() => compare(bid(locals), ids, kind, d)));
};
