import { json, error } from '@sveltejs/kit';
import { tx } from '#lib/server/db/index.ts';
import { bid, body, guard } from '#lib/server/http.ts';
import { upsertVisit } from '#lib/server/visits.ts';
import { setException } from '#lib/server/records.ts';
import { isValidDate } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

/** Explicit apply of a previewed change: move one visit, or apply a reorder (list of planned starts). */
export const POST: RequestHandler = async ({ request, locals }) => {
	const b = bid(locals);
	const p = await body<{
		kind: 'move' | 'reorder' | 'lock' | 'unlock';
		contractId?: number;
		date: string;
		newDate?: string;
		newStart?: number;
		lock?: boolean;
		order?: { contractId: number; start: number }[];
	}>(request);
	if (!isValidDate(p.date)) error(400, 'Date invalide');
	return json(
		guard(() =>
			tx(() => {
				if (p.kind === 'move') {
					if (!p.contractId || p.newStart === undefined) error(400, 'Déplacement incomplet');
					if (!p.newDate || p.newDate === p.date) {
						upsertVisit(b, { contract_id: p.contractId, date: p.date, planned_start: p.newStart, earliest_start: p.lock ? null : p.newStart, locked: !!p.lock });
					} else {
						setException(b, p.contractId, { date: p.date, kind: 'move', new_date: p.newDate, new_start: p.lock ? p.newStart : null, note: 'Déplacé depuis le calendrier' });
						upsertVisit(b, { contract_id: p.contractId, date: p.newDate, planned_start: p.newStart, earliest_start: p.lock ? null : p.newStart, locked: !!p.lock });
					}
				} else if (p.kind === 'reorder') {
					for (const o of p.order ?? []) upsertVisit(b, { contract_id: o.contractId, date: p.date, planned_start: o.start, earliest_start: null });
				} else if (p.kind === 'lock' || p.kind === 'unlock') {
					if (!p.contractId) error(400, 'Passage manquant');
					upsertVisit(b, { contract_id: p.contractId, date: p.date, locked: p.kind === 'lock', ...(p.newStart !== undefined ? { planned_start: p.newStart } : {}) });
				}
				return { ok: true };
			})
		)
	);
};
