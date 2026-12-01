import { customersWithSites } from '#lib/server/records.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => customersWithSites(locals.businessId!);
