import { json, error } from '@sveltejs/kit';
import { body } from '#lib/server/http.ts';
import { isochroneIgn, ProviderError } from '#lib/server/geo/ign.ts';
import type { RequestHandler } from './$types';

/** One driving-time polygon per origin and threshold (IGN, cached 90 days). */
export const POST: RequestHandler = async ({ request }) => {
	const b = await body<{ origins: { lat: number; lng: number; label?: string }[]; minutes: number[] }>(request);
	const origins = (b.origins ?? []).slice(0, 6);
	const minutes = [...new Set((b.minutes ?? []).map(Number))].filter((m) => m >= 2 && m <= 60).slice(0, 3);
	if (!origins.length || !minutes.length) error(400, 'Indiquez au moins une origine et une durée (2 à 60 min)');
	const features: GeoJSON.Feature[] = [];
	const failures: string[] = [];
	for (const o of origins)
		for (const m of minutes) {
			try {
				const g = await isochroneIgn(o, m);
				features.push({ type: 'Feature', geometry: g, properties: { minutes: m, label: o.label ?? '', lat: o.lat, lng: o.lng } });
			} catch (e) {
				failures.push(`${o.label ?? 'origine'} ${m} min : ${e instanceof ProviderError ? e.message : 'erreur'}`);
			}
		}
	return json({ type: 'FeatureCollection', features, failures });
};
