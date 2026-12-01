import { error, json } from '@sveltejs/kit';
import { run } from '#lib/server/db/index.ts';
import { bid, body } from '#lib/server/http.ts';
import { isValidDate } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const b = await body<{ start_date: string; end_date: string; label?: string }>(request);
	if (!isValidDate(b.start_date) || !isValidDate(b.end_date) || b.end_date < b.start_date) error(400, 'Dates invalides');
	const id = run(
		`INSERT INTO unavailability (business_id, start_date, end_date, label) VALUES (?, ?, ?, ?)`,
		bid(locals), b.start_date, b.end_date, (b.label || 'Congés').slice(0, 80)
	).lastInsertRowid;
	return json({ id });
};

export const DELETE: RequestHandler = ({ url, locals }) => {
	run(`DELETE FROM unavailability WHERE id = ? AND business_id = ?`, Number(url.searchParams.get('id')), bid(locals));
	return json({ ok: true });
};
