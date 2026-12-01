import { all } from '#lib/server/db/index.ts';
import { territories } from '#lib/server/prospecting.ts';
import { activeContracts } from '#lib/server/round.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const b = locals.businessId!;
	const contracts = activeContracts(b);
	const seen = new Set<number>();
	const roundSites = contracts
		.filter((c) => c.site_lat !== null && c.site_lng !== null && !seen.has(c.site_id) && (seen.add(c.site_id), true))
		.map((c) => ({ id: c.site_id, name: c.site_name, lat: c.site_lat!, lng: c.site_lng! }));
	const roundDays = [...new Set(contracts.flatMap((c) => { const r = JSON.parse(c.recurrence); return r.kind === 'weekly' ? r.weekdays : []; }))].sort() as number[];
	return {
		territories: territories(b),
		roundSites,
		roundDays,
		templates: all<{ id: number; name: string; subject: string; body: string }>(`SELECT id, name, subject, body FROM email_template WHERE business_id = ? ORDER BY id`, b)
	};
};
