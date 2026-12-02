import { json, error } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { recordMyVisit } from '#lib/server/me.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, request }) => {
	if (!locals.workerId) error(403, 'Aucune fiche personne liée à ce compte');
	const p = await body<{ contractId: number; date: string; outcome: 'completed' | 'partial' | 'missed'; minutes?: number | null; issue?: string | null }>(request);
	if (!['completed', 'partial', 'missed'].includes(p.outcome)) error(400, 'Résultat inconnu');
	return json(guard(() => recordMyVisit(bid(locals), locals.workerId!, locals.user!.id, p)));
};
