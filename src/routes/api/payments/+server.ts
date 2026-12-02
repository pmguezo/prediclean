import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { recordPayment } from '#lib/server/cash.ts';
import { tx } from '#lib/server/db/index.ts';
import type { RequestHandler } from './$types';

type P = { contractId: number; period: string; date: string; amountCents: number; method?: string | null; note?: string | null; externalRef?: string | null };

/** One payment, or { rows: [...] } from a CSV (status update import): all or nothing, duplicates skipped by reference. */
export const POST: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const p = await body<P | { rows: P[] }>(request);
	if ('rows' in p) return json(guard(() => tx(() => p.rows.slice(0, 1000).map((r) => recordPayment(b, { ...r, source: 'csv' })))));
	return json(guard(() => recordPayment(b, p)));
};
