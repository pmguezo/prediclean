import { all } from '#lib/server/db/index.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const b = locals.businessId!;
	return {
		log: all<{ changed_at: string; field: string; old_value: string; new_value: string }>(
			`SELECT changed_at, field, old_value, new_value FROM assumption_log WHERE business_id = ? ORDER BY id DESC LIMIT 30`,
			b
		),
		catalog: all<{ id: number; name: string; unit: string; unit_price_cents: number | null; price_date: string | null; notes: string | null }>(
			`SELECT id, name, unit, unit_price_cents, price_date, notes FROM catalog_item WHERE business_id = ? ORDER BY name`,
			b
		),
		unavailability: all<{ id: number; start_date: string; end_date: string; label: string }>(
			`SELECT id, start_date, end_date, label FROM unavailability WHERE business_id = ? ORDER BY start_date DESC`,
			b
		)
	};
};
