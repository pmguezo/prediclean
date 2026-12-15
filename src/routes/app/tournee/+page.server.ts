import { all } from '#lib/server/db/index.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const b = locals.businessId!;
	const sites = all<{ id: number; name: string; address: string; lat: number | null; lng: number | null; customer_name: string | null }>(
		`SELECT s.id, s.name, s.address, s.lat, s.lng, c.name AS customer_name
		 FROM site s LEFT JOIN customer c ON c.id = s.customer_id
		 WHERE s.business_id = ? AND s.archived_at IS NULL AND s.lat IS NOT NULL AND s.lng IS NOT NULL
		 ORDER BY s.name COLLATE NOCASE`,
		b
	);
	return { sites };
};
