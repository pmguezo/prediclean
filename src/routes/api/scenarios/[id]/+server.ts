import { json, error } from '@sveltejs/kit';
import { bid, body, guard, intParam } from '#lib/server/http.ts';
import { acceptScenario, discardScenario, modifyInScenario, removeFromScenario, restoreInScenario } from '#lib/server/scenarios.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, params }) => {
	const b = bid(locals);
	const id = intParam(params.id);
	const a = await body<{ action: 'remove' | 'restore' | 'modify' | 'accept' | 'discard'; contractId?: number; fromDate?: string; changes?: Record<string, unknown> }>(request);
	return json(
		guard(() => {
			switch (a.action) {
				case 'remove':
					return removeFromScenario(b, id, a.contractId!, a.fromDate), { ok: true };
				case 'restore':
					return restoreInScenario(b, id, a.contractId!), { ok: true };
				case 'modify':
					return { id: modifyInScenario(b, id, a.contractId!, a.changes ?? {}, a.fromDate!) };
				case 'accept':
					return acceptScenario(b, id);
				case 'discard':
					return discardScenario(b, id), { ok: true };
				default:
					error(400, 'Action inconnue');
			}
		})
	);
};
