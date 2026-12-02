import { json, error } from '@sveltejs/kit';
import { bid, guard } from '#lib/server/http.ts';
import { roundView } from '#lib/server/roundview.ts';
import { addDays, isValidDate } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url, locals }) => {
	const from = url.searchParams.get('from') ?? '';
	const to = url.searchParams.get('to') ?? from;
	if (!isValidDate(from) || !isValidDate(to) || to < from || addDays(from, 42) < to) error(400, 'Période invalide');
	const scenario = Number(url.searchParams.get('scenario')) || null;
	const resource = url.searchParams.get('resource');
	if (resource && !/^[wc]\d+$/.test(resource)) error(400, 'Ressource invalide');
	return json(guard(() => roundView(bid(locals), from, to, scenario, resource)));
};
