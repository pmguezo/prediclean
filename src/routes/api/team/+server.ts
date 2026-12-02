import { json, error } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { addPerson, addVehicle, saveCrew, team, updatePerson, type PersonInput } from '#lib/server/team.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(team(bid(locals)));

/** { kind: 'person' | 'vehicle' | 'crew', ... } */
export const POST: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const p = await body<{ kind: string; id?: number; person?: PersonInput; vehicle?: { name: string; cost_per_km_cents?: number; seats?: number }; crew?: Parameters<typeof saveCrew>[1] }>(request);
	return json(
		guard(() => {
			if (p.kind === 'person' && p.person) return p.id ? (updatePerson(b, p.id, p.person), { id: p.id }) : { id: addPerson(b, p.person) };
			if (p.kind === 'vehicle' && p.vehicle) return { id: addVehicle(b, p.vehicle) };
			if (p.kind === 'crew' && p.crew) return { id: saveCrew(b, p.crew) };
			error(400, 'Requête invalide');
		})
	);
};
