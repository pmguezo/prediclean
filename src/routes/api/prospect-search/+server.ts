import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { areasFor, search, territories, type MandateFilter, type SearchCategory, type SearchSort } from '#lib/server/prospecting.ts';
import type { SearchArea } from '#lib/domain/geometry.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const b = bid(locals);
	const req = await body<{
		territoryIds?: number[];
		areas?: SearchArea[];
		categories: SearchCategory[];
		minLots?: number;
		maxLots?: number;
		onlyProSyndic?: boolean;
		mandateFilter?: MandateFilter;
		excludePublic?: boolean;
		onlyWithContacts?: boolean;
		sortBy?: SearchSort;
		text?: string;
		statuses?: string[];
	}>(request);
	const ids = new Set(req.territoryIds ?? []);
	const areas = [...areasFor(territories(b).filter((t) => ids.has(t.id))), ...(req.areas ?? []).slice(0, 10)];
	return json(
		guard(() =>
			search(b, areas, {
				categories: req.categories ?? ['copro'],
				minLots: req.minLots,
				maxLots: req.maxLots,
				onlyProSyndic: req.onlyProSyndic,
				mandateFilter: req.mandateFilter,
				excludePublic: req.excludePublic,
				onlyWithContacts: req.onlyWithContacts,
				sortBy: req.sortBy,
				text: req.text,
				statuses: req.statuses
			})
		)
	);
};
