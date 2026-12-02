import { json, error } from '@sveltejs/kit';
import { bid, guard } from '#lib/server/http.ts';
import { contractSensitivity, type SensitivityInput } from '#lib/server/scenariolab.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const c = Number(url.searchParams.get('contract'));
	const input = url.searchParams.get('input') as SensitivityInput;
	if (!c || !['site_minutes', 'visits', 'subcontract_rate', 'journey_minutes', 'supplies', 'payment_delay'].includes(input)) error(400, 'Paramètres invalides');
	return json(guard(() => contractSensitivity(bid(locals), c, input, { scenarioId: Number(url.searchParams.get('scenario')) || null, coordinationMin: Number(url.searchParams.get('coord')) || 10 })));
};
