import { json, error } from '@sveltejs/kit';
import { all, run } from '#lib/server/db/index.ts';
import { bid, body, guard } from '#lib/server/http.ts';
import { applyAvailability, clearOverride, patternOf, previewAvailability, type AffectedAction, type AvailabilityChange } from '#lib/server/availability.ts';
import { ValidationError } from '#lib/server/errors.ts';
import { addDays, isValidDate, todayParis } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const b = bid(locals);
	const workers = all<{ id: number; name: string; is_owner: number; active: number }>(`SELECT id, name, is_owner, active FROM worker WHERE business_id = ? ORDER BY is_owner DESC, name`, b);
	const wid = Number(url.searchParams.get('worker')) || workers[0]?.id;
	return json({
		workers,
		workerId: wid,
		patterns: patternOf(b, wid),
		overrides: all(`SELECT date, intervals, reason FROM availability_override WHERE business_id = ? AND worker_id = ? AND date >= ? ORDER BY date`, b, wid, addDays(todayParis(), -30)),
		absences: all(`SELECT id, start_date, end_date, label, worker_id FROM unavailability WHERE business_id = ? AND (worker_id IS NULL OR worker_id = ?) AND end_date >= ? ORDER BY start_date`, b, wid, addDays(todayParis(), -30))
	});
};

/** preview: what a change would leave off or in conflict (nothing saved); apply: change + decisions in one transaction. */
export const POST: RequestHandler = async ({ request, locals }) => {
	const b = bid(locals);
	const p = await body<{ action: 'preview' | 'apply'; change: AvailabilityChange; actions?: AffectedAction[]; from?: string; to?: string }>(request);
	if (!p.change?.workerId) error(400, 'Intervenant manquant');
	if (p.action === 'preview') {
		const from = p.from && isValidDate(p.from) ? p.from : todayParis();
		const to = p.to && isValidDate(p.to) ? p.to : addDays(from, 55);
		try {
			return json(await previewAvailability(b, p.change, from, to));
		} catch (e) {
			if (e instanceof ValidationError) error(400, e.message);
			throw e;
		}
	}
	return json(guard(() => applyAvailability(b, p.change, p.actions ?? [], locals.user?.id ?? null)));
};

export const DELETE: RequestHandler = ({ locals, url }) => {
	const b = bid(locals);
	const absence = Number(url.searchParams.get('absence'));
	if (absence) run(`DELETE FROM unavailability WHERE id = ? AND business_id = ?`, absence, b);
	const date = url.searchParams.get('date');
	const worker = Number(url.searchParams.get('worker'));
	if (date && worker) clearOverride(b, worker, date);
	return json({ ok: true });
};
