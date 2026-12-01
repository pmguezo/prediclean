import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { createCustomer, customersWithSites, type CustomerInput } from '#lib/server/records.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(customersWithSites(bid(locals)));
export const POST: RequestHandler = async ({ request, locals }) => {
	const c = await body<CustomerInput>(request);
	return json({ id: guard(() => createCustomer(bid(locals), c)) });
};
