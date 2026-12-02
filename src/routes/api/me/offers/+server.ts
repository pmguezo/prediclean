import { json, error } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { answerOffer, myOffers } from '#lib/server/me.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => {
	if (!locals.workerId) error(403, 'Aucune fiche liée à ce compte');
	return json(myOffers(bid(locals), locals.workerId));
};
export const POST: RequestHandler = async ({ locals, request }) => {
	if (!locals.workerId || locals.role !== 'subcontractor') error(403, 'Réservé aux partenaires');
	const p = await body<{ id: number; accept: boolean }>(request);
	return json(guard(() => answerOffer(bid(locals), locals.workerId!, locals.user!.id, p.id, !!p.accept)));
};
