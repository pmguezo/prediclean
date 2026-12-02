import { bumpTravelEpoch } from '#lib/server/geo/travel.ts';
import { json, error } from '@sveltejs/kit';
import { run } from '#lib/server/db/index.ts';
import { bid, body } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/** Correct a travel assumption (direction-specific). Removing it falls back to the route provider. */
export const PUT: RequestHandler = async ({ request, locals }) => {
	const b = await body<{ from_key: string; to_key: string; minutes: number; meters: number; note?: string }>(request);
	const key = /^-?\d+\.\d{5},-?\d+\.\d{5}$/;
	if (!key.test(b.from_key) || !key.test(b.to_key)) error(400, 'Trajet invalide');
	const m = Number(b.minutes);
	const d = Number(b.meters);
	if (!(m > 0 && m < 600)) error(400, 'Durée de trajet invalide (elle ne peut pas être nulle)');
	if (!(d >= 0 && d < 1_000_000)) error(400, 'Distance invalide');
	bumpTravelEpoch();
	run(
		`INSERT INTO travel_override (business_id, from_key, to_key, minutes, meters, note) VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT(business_id, from_key, to_key) DO UPDATE SET minutes = excluded.minutes, meters = excluded.meters, note = excluded.note, updated_at = datetime('now')`,
		bid(locals), b.from_key, b.to_key, m, d, b.note?.slice(0, 200) ?? 'corrigé par vous'
	);
	return json({ ok: true });
};

export const DELETE: RequestHandler = ({ url, locals }) => {
	bumpTravelEpoch();
	run(`DELETE FROM travel_override WHERE business_id = ? AND from_key = ? AND to_key = ?`, bid(locals), url.searchParams.get('from'), url.searchParams.get('to'));
	return json({ ok: true });
};
