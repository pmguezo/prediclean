import { portfolio } from '#lib/server/portfolio.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({ pf: portfolio(locals.businessId!) });
