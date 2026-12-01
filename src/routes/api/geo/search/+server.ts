import { json } from '@sveltejs/kit';
import { geocode, ProviderError } from '#lib/server/geo/ign.ts';
import { getSettings } from '#lib/server/settings.ts';
import { bid } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, locals }) => {
	const q = (url.searchParams.get('q') ?? '').trim();
	if (q.length < 3) return json({ candidates: [], status: 'failed', reason: 'Saisissez au moins 3 caractères' });
	const s = getSettings(bid(locals));
	try {
		const r = await geocode(q.slice(0, 200), { limit: 6, lat: s.base?.lat ?? s.regionLat, lng: s.base?.lng ?? s.regionLng });
		return json(r);
	} catch (e) {
		const msg = e instanceof ProviderError ? e.message : 'erreur';
		return json({ candidates: [], status: 'unavailable', reason: `Recherche d'adresse indisponible (${msg}). Placez le point à la main sur la carte.` });
	}
};
