// Géoplateforme (IGN) services: geocoding, routing, isochrones.
// Terms: Etalab 2.0 open licence, no key needed. Rate limits per IP (checked 2026-12-01):
// géocodage 50 req/s, itinéraire 10 req/s, isochrone 5 req/s. We stay well below.
import { getDb } from '../db/index.ts';

const GEOCODE_URL = 'https://data.geopf.fr/geocodage/search';
const REVERSE_URL = 'https://data.geopf.fr/geocodage/reverse';
const ROUTE_URL = 'https://data.geopf.fr/navigation/itineraire';
const ISO_URL = 'https://data.geopf.fr/navigation/isochrone';

export const IGN_ATTRIBUTION = 'Itinéraires et adresses : IGN Géoplateforme (licence Etalab 2.0)';

class Throttle {
	private next = 0;
	private intervalMs: number;
	constructor(intervalMs: number) {
		this.intervalMs = intervalMs;
	}
	async wait() {
		const now = Date.now();
		const at = Math.max(now, this.next);
		this.next = at + this.intervalMs;
		if (at > now) await new Promise((r) => setTimeout(r, at - now));
	}
}
const routeThrottle = new Throttle(200); // ≤ 5 req/s (limit 10)
const isoThrottle = new Throttle(500); // ≤ 2 req/s (limit 5)
const geoThrottle = new Throttle(50); // ≤ 20 req/s (limit 50)

export type ProviderErrorKind = 'timeout' | 'http' | 'network' | 'empty' | 'disabled';
export class ProviderError extends Error {
	kind: ProviderErrorKind;
	constructor(message: string, kind: ProviderErrorKind) {
		super(message);
		this.kind = kind;
	}
}

function providersDisabled() {
	return process.env.PROVIDERS_OFFLINE === '1';
}

async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
	if (providersDisabled()) throw new ProviderError('Fournisseur désactivé (mode hors ligne)', 'disabled');
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json', 'user-agent': 'prediclean-pilot/1.0' } });
		if (!res.ok) throw new ProviderError(`HTTP ${res.status}`, 'http');
		return await res.json();
	} catch (e) {
		if (e instanceof ProviderError) throw e;
		if ((e as Error).name === 'AbortError') throw new ProviderError(`Délai dépassé (${timeoutMs} ms)`, 'timeout');
		throw new ProviderError((e as Error).message, 'network');
	} finally {
		clearTimeout(timer);
	}
}

export interface GeocodeCandidate {
	label: string;
	lat: number;
	lng: number;
	score: number;
	type: string;
	city: string;
	postcode: string;
	citycode: string;
}

export interface GeocodeResult {
	candidates: GeocodeCandidate[];
	status: 'ok' | 'ambiguous' | 'failed';
	reason?: string;
	cached: boolean;
}

export function classifyGeocode(c: GeocodeCandidate[]): { status: 'ok' | 'ambiguous' | 'failed'; reason?: string } {
	if (c.length === 0) return { status: 'failed', reason: 'Adresse introuvable' };
	const [a, b] = c;
	if (a.score < 0.6) return { status: 'ambiguous', reason: 'Correspondance faible' };
	if (a.type !== 'housenumber') return { status: 'ambiguous', reason: 'Numéro de rue non trouvé : position approximative (rue ou commune)' };
	if (b && b.score > a.score - 0.03 && b.label !== a.label) return { status: 'ambiguous', reason: 'Plusieurs adresses possibles' };
	return { status: 'ok' };
}

export async function geocode(q: string, opts: { limit?: number; lat?: number; lng?: number } = {}): Promise<GeocodeResult> {
	const query = q.trim().replace(/\s+/g, ' ');
	const key = `${query.toLowerCase()}|${opts.limit ?? 5}`;
	const db = getDb();
	const hit = db.prepare(`SELECT result FROM geocode_cache WHERE query = ?`).get(key) as { result: string } | undefined;
	if (hit) {
		const candidates = JSON.parse(hit.result) as GeocodeCandidate[];
		return { candidates, ...classifyGeocode(candidates), cached: true };
	}
	const params = new URLSearchParams({ q: query, limit: String(opts.limit ?? 5), index: 'address' });
	if (opts.lat !== undefined && opts.lng !== undefined) {
		params.set('lat', String(opts.lat));
		params.set('lon', String(opts.lng));
	}
	await geoThrottle.wait();
	const json = (await fetchJson(`${GEOCODE_URL}?${params}`, 6000)) as {
		features: { geometry: { coordinates: [number, number] }; properties: Record<string, unknown> }[];
	};
	const candidates: GeocodeCandidate[] = (json.features ?? []).map((f) => ({
		label: String(f.properties.label ?? ''),
		lng: f.geometry.coordinates[0],
		lat: f.geometry.coordinates[1],
		score: Number(f.properties.score ?? 0),
		type: String(f.properties.type ?? ''),
		city: String(f.properties.city ?? ''),
		postcode: String(f.properties.postcode ?? ''),
		citycode: String(f.properties.citycode ?? '')
	}));
	db.prepare(`INSERT OR REPLACE INTO geocode_cache (query, result) VALUES (?, ?)`).run(key, JSON.stringify(candidates));
	return { candidates, ...classifyGeocode(candidates), cached: false };
}

export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
	try {
		await geoThrottle.wait();
		const json = (await fetchJson(`${REVERSE_URL}?lat=${lat}&lon=${lng}&limit=1&index=address`, 5000)) as {
			features: { properties: { label?: string } }[];
		};
		return json.features?.[0]?.properties?.label ?? null;
	} catch {
		return null;
	}
}

export interface RouteResult {
	minutes: number;
	meters: number;
}

/** One car route between two points (fastest), via bdtopo-osrm. */
export async function routeIgn(from: { lat: number; lng: number }, to: { lat: number; lng: number }, timeoutMs = 8000): Promise<RouteResult> {
	const params = new URLSearchParams({
		resource: 'bdtopo-osrm',
		start: `${from.lng},${from.lat}`,
		end: `${to.lng},${to.lat}`,
		profile: 'car',
		optimization: 'fastest',
		getSteps: 'false',
		getBbox: 'false',
		geometryFormat: 'geojson',
		distanceUnit: 'meter',
		timeUnit: 'minute'
	});
	await routeThrottle.wait();
	const json = (await fetchJson(`${ROUTE_URL}?${params}`, timeoutMs)) as { duration?: number; distance?: number };
	if (typeof json.duration !== 'number' || typeof json.distance !== 'number') throw new ProviderError('Réponse itinéraire incomplète', 'empty');
	return { minutes: json.duration, meters: json.distance };
}

/** Driving-time polygon around a point (departure), via bdtopo-valhalla. */
export async function isochroneIgn(point: { lat: number; lng: number }, minutes: number, timeoutMs = 15000): Promise<GeoJSON.Geometry> {
	const key = `${point.lat.toFixed(5)},${point.lng.toFixed(5)},${minutes}`;
	const db = getDb();
	const hit = db.prepare(`SELECT geojson FROM isochrone_cache WHERE key = ? AND fetched_at > datetime('now', '-90 days')`).get(key) as
		| { geojson: string }
		| undefined;
	if (hit) return JSON.parse(hit.geojson);
	const params = new URLSearchParams({
		resource: 'bdtopo-valhalla',
		point: `${point.lng},${point.lat}`,
		costValue: String(minutes * 60),
		costType: 'time',
		timeUnit: 'second',
		profile: 'car',
		direction: 'departure',
		geometryFormat: 'geojson'
	});
	await isoThrottle.wait();
	const json = (await fetchJson(`${ISO_URL}?${params}`, timeoutMs)) as { geometry?: GeoJSON.Geometry };
	if (!json.geometry) throw new ProviderError('Réponse isochrone vide', 'empty');
	db.prepare(`INSERT OR REPLACE INTO isochrone_cache (key, geojson) VALUES (?, ?)`).run(key, JSON.stringify(json.geometry));
	return json.geometry;
}
