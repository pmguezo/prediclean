import { json, error } from '@sveltejs/kit';
import { bid } from '#lib/server/http.ts';
import { pilotageHome } from '#lib/server/pilotage.ts';
import { isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const d = url.searchParams.get('date') ?? todayParis();
	if (!isValidDate(d)) error(400, 'Date invalide');
	return json(pilotageHome(bid(locals), d));
};
