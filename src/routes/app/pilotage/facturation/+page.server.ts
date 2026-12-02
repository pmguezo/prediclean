import { all } from '#lib/server/db/index.ts';
import { BILLING_COLUMNS } from '#lib/server/billing.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({
	columns: BILLING_COLUMNS,
	sites: all<{ id: number; name: string }>(`SELECT id, name FROM site WHERE business_id = ? AND archived_at IS NULL ORDER BY name`, locals.businessId!)
});
