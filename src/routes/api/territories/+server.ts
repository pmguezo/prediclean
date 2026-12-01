import { json, error } from '@sveltejs/kit';
import { run } from '#lib/server/db/index.ts';
import { bid, body } from '#lib/server/http.ts';
import { territories } from '#lib/server/prospecting.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(territories(bid(locals)));

export function _checkTerritory(t: { name?: string; kind?: string; geojson?: GeoJSON.FeatureCollection; params?: Record<string, unknown> }) {
	if (!t.name?.trim()) error(400, 'Nom de la zone manquant');
	if (!['polygon', 'radius', 'isochrone'].includes(t.kind ?? '')) error(400, 'Type de zone inconnu');
	if (t.kind === 'radius') {
		const centers = (t.params?.centers as { lat: number; lng: number }[]) ?? [];
		const km = Number(t.params?.km);
		if (!centers.length || centers.some((c) => !Number.isFinite(c.lat) || !Number.isFinite(c.lng))) error(400, 'Ajoutez au moins une adresse de centre');
		if (!(km > 0 && km <= 100)) error(400, 'Rayon entre 0 et 100 km');
	} else {
		const f = t.geojson?.features ?? [];
		if (!f.length || f.some((x) => x.geometry?.type !== 'Polygon' && x.geometry?.type !== 'MultiPolygon')) error(400, 'Zone vide ou invalide');
		if (JSON.stringify(t.geojson).length > 2_000_000) error(400, 'Zone trop détaillée');
	}
}

export const POST: RequestHandler = async ({ request, locals }) => {
	const t = await body<{ name: string; kind: string; geojson: GeoJSON.FeatureCollection; params: Record<string, unknown>; color?: string }>(request);
	_checkTerritory(t);
	const id = run(
		`INSERT INTO territory (business_id, name, kind, geojson, params, color) VALUES (?, ?, ?, ?, ?, ?)`,
		bid(locals), t.name.trim().slice(0, 80), t.kind, JSON.stringify(t.geojson ?? { type: 'FeatureCollection', features: [] }), JSON.stringify(t.params ?? {}), (t.color ?? '#2b6cb0').slice(0, 9)
	).lastInsertRowid;
	return json({ id });
};
