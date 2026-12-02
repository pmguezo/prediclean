import { listQuotes } from '#lib/server/quotes.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({ quotes: listQuotes(locals.businessId!) });
