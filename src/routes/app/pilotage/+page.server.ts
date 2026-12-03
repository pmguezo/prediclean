import { pilotageHome } from '#lib/server/pilotage.ts';
import { paidToOthers, revenusMonth, revenusYear } from '#lib/server/revenus.ts';
import { isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const d = url.searchParams.get('date');
	const date = d && isValidDate(d) ? d : todayParis();
	const sc = Number(url.searchParams.get('scenario'));
	const b = locals.businessId!;
	const revenus = revenusMonth(b, date, Number.isInteger(sc) && sc > 0 ? sc : null);
	return {
		home: pilotageHome(b, date),
		revenus,
		year: url.searchParams.get('annee') === '1' || locals.profile === 'solo' ? revenusYear(b, date) : null,
		others: locals.profile === 'solo' ? [] : paidToOthers(b, date)
	};
};
