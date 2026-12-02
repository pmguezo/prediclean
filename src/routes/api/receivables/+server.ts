import { json, error } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { receivables, upsertReceivable } from '#lib/server/cash.ts';
import { addDays, isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const from = url.searchParams.get('from') ?? addDays(todayParis(), -120);
	const to = url.searchParams.get('to') ?? todayParis();
	if (!isValidDate(from) || !isValidDate(to)) error(400, 'Période invalide');
	return json(receivables(bid(locals), from, to).list);
};
export const PATCH: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const p = await body<{ contractId: number; period: string; dueDate?: string; note?: string | null }>(request);
	return json({ id: guard(() => upsertReceivable(b, p.contractId, p.period, { dueDate: p.dueDate, note: p.note })) });
};
