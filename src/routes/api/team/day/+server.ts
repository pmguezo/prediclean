import { json, error } from '@sveltejs/kit';
import { bid } from '#lib/server/http.ts';
import { dayResources } from '#lib/server/team.ts';
import { workersOf, crewsOf } from '#lib/server/ledger.ts';
import { isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

/** Who does what on a date: one route per person or crew, with conflicts. No prices. */
export const GET: RequestHandler = ({ locals, url }) => {
	const b = bid(locals);
	const d = url.searchParams.get('date') ?? todayParis();
	if (!isValidDate(d)) error(400, 'Date invalide');
	const ws = workersOf(b);
	const cs = crewsOf(b);
	return json({
		date: d,
		people: [...ws.values()].map((w) => ({ id: w.id, name: w.name, kind: w.kind })),
		crews: [...cs.values()].map((c) => ({ id: c.id, name: c.name, members: c.members })),
		routes: dayResources(b, d).map((r) => ({
			workerId: r.workerId,
			crewId: r.crewId,
			label: r.crewId ? cs.get(r.crewId)?.name : (ws.get(r.workerId ?? -1)?.name ?? 'Vous'),
			kind: r.crewId ? 'crew' : (ws.get(r.workerId ?? -1)?.kind ?? 'owner'),
			members: r.members,
			depart: r.depart,
			returnAt: r.returnAt,
			travelMin: r.travelMin,
			feasible: r.feasible,
			conflicts: r.conflicts,
			visits: r.visits.map((v) => ({ contractId: v.contract.id, site: v.contract.site_name, duration: v.term.duration_min, locked: !!v.visit?.locked, status: v.visit?.status ?? 'planned' }))
		}))
	});
};
