import { json, error } from '@sveltejs/kit';
import { bid } from '#lib/server/http.ts';
import { nearbyRound } from '#lib/server/bundle.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const lat = Number(url.searchParams.get('lat'));
	const lng = Number(url.searchParams.get('lng'));
	if (!Number.isFinite(lat) || !Number.isFinite(lng)) error(400, 'Position invalide');
	const n = nearbyRound(bid(locals), lat, lng);
	return json(n ? { weekday: n.weekday, km: Math.round(n.km * 10) / 10 } : null);
};
