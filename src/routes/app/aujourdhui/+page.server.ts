import { error } from '@sveltejs/kit';
import { todayView, outstandingDays } from '#lib/server/dayclose.ts';
import { addDays, isValidDate, todayParis } from '#lib/domain/dates.ts';
import { plannedVisits } from '#lib/server/round.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const b = locals.businessId!;
	const date = url.searchParams.get('date') ?? todayParis();
	if (!isValidDate(date)) error(400, 'Date invalide');
	const day = todayView(b, date);
	let nextDay: string | null = null;
	if (day.stops.length === 0) {
		const vs = plannedVisits(b, addDays(date, 1), addDays(date, 21));
		nextDay = vs[0]?.date ?? null;
	}
	return { day, nextDay, outstanding: outstandingDays(b), today: todayParis() };
};
