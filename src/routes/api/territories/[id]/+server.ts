import { json } from '@sveltejs/kit';
import { run } from '#lib/server/db/index.ts';
import { bid, body, intParam } from '#lib/server/http.ts';
import { _checkTerritory } from '../+server.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async ({ request, locals, params }) => {
	const t = await body<{ name: string; kind: string; geojson: GeoJSON.FeatureCollection; params: Record<string, unknown>; active?: boolean }>(request);
	_checkTerritory(t);
	run(
		`UPDATE territory SET name = ?, kind = ?, geojson = ?, params = ?, active = ?, updated_at = datetime('now') WHERE id = ? AND business_id = ?`,
		t.name.trim().slice(0, 80), t.kind, JSON.stringify(t.geojson ?? { type: 'FeatureCollection', features: [] }), JSON.stringify(t.params ?? {}), t.active === false ? 0 : 1, intParam(params.id), bid(locals)
	);
	return json({ ok: true });
};
export const DELETE: RequestHandler = ({ locals, params }) => {
	run(`DELETE FROM territory WHERE id = ? AND business_id = ?`, intParam(params.id), bid(locals));
	return json({ ok: true });
};
