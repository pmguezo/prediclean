import { pilotageHome } from '#lib/server/pilotage.ts';
import { isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const d = url.searchParams.get('date');
	return { home: pilotageHome(locals.businessId!, d && isValidDate(d) ? d : todayParis()) };
};
