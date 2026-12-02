import { error, json } from '@sveltejs/kit';
import { bid } from '#lib/server/http.ts';
import { billingExport } from '#lib/server/billing.ts';
import { ValidationError } from '#lib/server/errors.ts';
import type { RequestHandler } from './$types';

/** GET ?month=AAAA-MM[&format=csv] — owner only (hooks). Re-runnable, stable IDs, never marks money received. */
export const GET: RequestHandler = ({ locals, url }) => {
	const b = bid(locals);
	try {
		const r = billingExport(b, url.searchParams.get('month') ?? '');
		if (url.searchParams.get('format') === 'csv')
			return new Response(r.csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="prediclean-facturation-${r.month}.csv"`, 'cache-control': 'private, no-store' } });
		return json({ month: r.month, rows: r.rows, missing: r.missing, totalHtCents: r.totalHtCents });
	} catch (e) {
		if (e instanceof ValidationError) error(400, e.message);
		throw e;
	}
};
