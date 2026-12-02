import { json, error } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { addCashItem, cashTimeline, type CashItem } from '#lib/server/cash.ts';
import { all, run } from '#lib/server/db/index.ts';
import { isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const b = bid(locals);
	const d = url.searchParams.get('date') ?? todayParis();
	if (!isValidDate(d)) error(400, 'Date invalide');
	const n = Math.max(1, Math.min(12, Number(url.searchParams.get('months')) || 3));
	return json({ ...cashTimeline(b, d, n), items: all(`SELECT id, label, category, direction, amount_cents, start_date, recurrence, end_date FROM cash_item WHERE business_id = ? AND scenario_id IS NULL ORDER BY start_date`, b) });
};
export const POST: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const c = await body<CashItem>(request);
	return json({ id: guard(() => addCashItem(b, { ...c, scenarioId: null })) });
};
export const DELETE: RequestHandler = ({ locals, url }) => {
	run(`DELETE FROM cash_item WHERE id = ? AND business_id = ? AND scenario_id IS NULL`, Number(url.searchParams.get('id')), bid(locals));
	return json({ ok: true });
};
