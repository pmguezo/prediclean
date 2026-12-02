import { json, error } from '@sveltejs/kit';
import { bid } from '#lib/server/http.ts';
import { capacity } from '#lib/server/capacity.ts';
import { addDays, isValidDate, startOfWeek, todayParis } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const from = startOfWeek(url.searchParams.get('date') ?? todayParis());
	if (!isValidDate(from)) error(400, 'Date invalide');
	const weeks = Math.max(1, Math.min(8, Number(url.searchParams.get('weeks')) || 4));
	return json(capacity(bid(locals), from, addDays(from, weeks * 7 - 1)));
};
