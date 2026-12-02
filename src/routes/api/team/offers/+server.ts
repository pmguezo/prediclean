import { json, error } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { createOffer, offersFor, withdrawOffer } from '#lib/server/team.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(offersFor(bid(locals)));
export const POST: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const p = await body<{ action: 'create' | 'withdraw'; id?: number; contractId?: number; date?: string; workerId?: number; priceCents?: number | null; message?: string | null }>(request);
	return json(
		guard(() => {
			if (p.action === 'create') return { id: createOffer(b, { contractId: p.contractId!, date: p.date!, workerId: p.workerId!, priceCents: p.priceCents, message: p.message }) };
			if (p.action === 'withdraw') return withdrawOffer(b, p.id!, locals.user?.id ?? null);
			error(400, 'Action inconnue');
		})
	);
};
