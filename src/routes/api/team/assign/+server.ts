import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { assignVisit, dayResources } from '#lib/server/team.ts';
import type { RequestHandler } from './$types';

/** { contractId, date, to: { workerId? crewId? }, preview?, force? } — preview returns both days' routes. */
export const POST: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const p = await body<{ contractId: number; date: string; to: { workerId?: number | null; crewId?: number | null }; preview?: boolean; force?: boolean }>(request);
	return json(
		guard(() => {
			if (p.preview) {
				const strip = (ds: ReturnType<typeof dayResources>) => ds.map((d) => ({ workerId: d.workerId, crewId: d.crewId, members: d.members, visits: d.visits.length, travelMin: d.travelMin, depart: d.depart, returnAt: d.returnAt, feasible: d.feasible, conflicts: d.conflicts }));
				return { before: strip(dayResources(b, p.date)), after: strip(dayResources(b, p.date, { contractId: p.contractId, to: p.to })) };
			}
			return assignVisit(b, p.contractId, p.date, p.to, { force: !!p.force && locals.role === 'owner', actor: locals.user?.id ?? null });
		})
	);
};
