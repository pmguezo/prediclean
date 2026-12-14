import { json, error } from '@sveltejs/kit';
import { bid, body, guard, intParam } from '#lib/server/http.ts';
import {
	acceptScenario, discardScenario, markReviewed, modifyInScenario, removeFromScenario, removeScenarioChange, renameScenario, restoreInScenario, scenarioPreview
} from '#lib/server/scenarios.ts';
import { isValidDate } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

/** Preview: appointments, terms and money that change; conflicts classified; stale baseline flag. */
export const GET: RequestHandler = ({ locals, params, url }) => {
	const from = url.searchParams.get('from');
	const to = url.searchParams.get('to');
	if ((from && !isValidDate(from)) || (to && !isValidDate(to))) error(400, 'Période invalide');
	return json(guard(() => scenarioPreview(bid(locals), intParam(params.id), from ?? undefined, to ?? undefined)));
};

export const POST: RequestHandler = async ({ request, locals, params }) => {
	const b = bid(locals);
	const id = intParam(params.id);
	const a = await body<{
		action: 'remove' | 'restore' | 'modify' | 'accept' | 'discard' | 'reviewed' | 'rename' | 'remove_change';
		contractId?: number;
		changeId?: number;
		fromDate?: string;
		changes?: Record<string, unknown>;
		reason?: string | null;
		name?: string;
		reviewedVersion?: number | null;
		acknowledge?: string[];
	}>(request);
	return json(
		guard(() => {
			switch (a.action) {
				case 'remove':
					return removeFromScenario(b, id, a.contractId!, a.fromDate), { ok: true };
				case 'restore':
					return restoreInScenario(b, id, a.contractId!), { ok: true };
				case 'remove_change':
					return removeScenarioChange(b, id, a.changeId!), { ok: true };
				case 'modify':
					return { id: modifyInScenario(b, id, a.contractId!, a.changes ?? {}, a.fromDate!, a.reason) };
				case 'reviewed':
					return markReviewed(b, id);
				case 'rename':
					return renameScenario(b, id, a.name ?? ''), { ok: true };
				case 'accept':
					return acceptScenario(b, id, { reviewedVersion: a.reviewedVersion, acknowledge: a.acknowledge, idempotencyKey: request.headers.get('idempotency-key') });
				case 'discard':
					return discardScenario(b, id), { ok: true };
				default:
					error(400, 'Action inconnue');
			}
		})
	);
};
