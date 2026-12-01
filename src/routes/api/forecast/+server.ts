import { json, error } from '@sveltejs/kit';
import { bid, guard } from '#lib/server/http.ts';
import { forecast, monthlyReconciliation } from '#lib/server/forecast.ts';
import { isValidDate } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url, locals }) => {
	const kind = (url.searchParams.get('period') ?? 'month') as 'week' | 'month' | 'year';
	const anchor = url.searchParams.get('date') ?? '';
	if (!['week', 'month', 'year'].includes(kind) || !isValidDate(anchor)) error(400, 'Période invalide');
	const scenario = Number(url.searchParams.get('scenario')) || null;
	const b = bid(locals);
	const f = guard(() => forecast(b, kind, anchor, scenario));
	return json({ ...f, reconciliation: kind === 'month' ? monthlyReconciliation(b, anchor.slice(0, 7)) : [] });
};
