import { all } from '#lib/server/db/index.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => ({
	customers: all<{ id: number; name: string }>(`SELECT id, name FROM customer WHERE business_id = ? AND archived_at IS NULL ORDER BY name COLLATE NOCASE`, locals.businessId),
	preselect: Number(url.searchParams.get('client')) || null
});
