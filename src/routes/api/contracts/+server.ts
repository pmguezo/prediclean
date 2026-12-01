import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { createContract, type ContractInput } from '#lib/server/records.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const c = await body<ContractInput>(request);
	return json({ id: guard(() => createContract(bid(locals), c)) });
};
