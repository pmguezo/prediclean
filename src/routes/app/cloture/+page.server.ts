import { error } from '@sveltejs/kit';
import { todayView, outstandingDays, closeHistory } from '#lib/server/dayclose.ts';
import { isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const b = locals.businessId!;
	const date = url.searchParams.get('date') ?? todayParis();
	if (!isValidDate(date)) error(400, 'Date invalide');
	return { day: todayView(b, date), outstanding: outstandingDays(b), today: todayParis(), history: closeHistory(b, date) };
};
