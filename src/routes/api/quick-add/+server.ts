import { json } from '@sveltejs/kit';
import { tx } from '#lib/server/db/index.ts';
import { bid, body, guard } from '#lib/server/http.ts';
import { createContract, createCustomer, createSite, type ContractInput, type CustomerInput, type SiteInput } from '#lib/server/records.ts';
import type { RequestHandler } from './$types';

/** Create customer (or reuse), site and optional recurring visit in one transaction. */
export const POST: RequestHandler = async ({ request, locals }) => {
	const b = bid(locals);
	const input = await body<{ customer_id?: number | null; customer?: CustomerInput | null; site: SiteInput; contract?: Omit<ContractInput, 'site_id'> | null }>(request);
	const result = guard(() =>
		tx(() => {
			let customerId = input.customer_id ?? null;
			if (!customerId && input.customer?.name) customerId = createCustomer(b, input.customer);
			const siteId = createSite(b, { ...input.site, customer_id: customerId });
			const contractId = input.contract ? createContract(b, { ...input.contract, site_id: siteId }) : null;
			return { customerId, siteId, contractId };
		})
	);
	return json(result);
};
