import { json, error } from '@sveltejs/kit';
import { bid, guard } from '#lib/server/http.ts';
import { myDay } from '#lib/server/me.ts';
import { todayParis } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	if (!locals.workerId) error(403, 'Aucune fiche personne liée à ce compte');
	return json(guard(() => myDay(bid(locals), locals.workerId!, url.searchParams.get('date') ?? todayParis())));
};
