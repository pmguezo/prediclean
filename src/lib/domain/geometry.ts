// Exact geometry tests used after the R*Tree bounding-box prefilter.
import { haversineKm } from './schedule.ts';

export type Ring = [number, number][]; // [lng, lat]

function inRing(lng: number, lat: number, ring: Ring): boolean {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

export function pointInPolygon(lng: number, lat: number, poly: GeoJSON.Polygon | GeoJSON.MultiPolygon): boolean {
	const polys = poly.type === 'Polygon' ? [poly.coordinates] : poly.coordinates;
	for (const rings of polys) {
		if (!rings.length) continue;
		if (!inRing(lng, lat, rings[0] as Ring)) continue;
		let inHole = false;
		for (let h = 1; h < rings.length; h++) if (inRing(lng, lat, rings[h] as Ring)) inHole = true;
		if (!inHole) return true;
	}
	return false;
}

export interface BBox {
	minLng: number;
	maxLng: number;
	minLat: number;
	maxLat: number;
}

export function bboxOfGeometry(g: GeoJSON.Polygon | GeoJSON.MultiPolygon): BBox {
	const b = { minLng: Infinity, maxLng: -Infinity, minLat: Infinity, maxLat: -Infinity };
	const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
	for (const rings of polys)
		for (const ring of rings)
			for (const [x, y] of ring) {
				if (x < b.minLng) b.minLng = x;
				if (x > b.maxLng) b.maxLng = x;
				if (y < b.minLat) b.minLat = y;
				if (y > b.maxLat) b.maxLat = y;
			}
	return b;
}

export function bboxOfCircle(lat: number, lng: number, km: number): BBox {
	const dLat = km / 111.32;
	const dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180));
	return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}

export function inCircle(lat: number, lng: number, c: { lat: number; lng: number; km: number }): boolean {
	return haversineKm({ lat, lng }, c) <= c.km;
}

/** Area used by a search: a polygon (drawn or isochrone) or a circle. */
export type SearchArea =
	| { id: string; name: string; kind: 'polygon' | 'isochrone'; geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon; minutes?: number }
	| { id: string; name: string; kind: 'radius'; lat: number; lng: number; km: number };

export function areaBBox(a: SearchArea): BBox {
	return a.kind === 'radius' ? bboxOfCircle(a.lat, a.lng, a.km) : bboxOfGeometry(a.geometry);
}

export function areaContains(a: SearchArea, lat: number, lng: number): boolean {
	return a.kind === 'radius' ? inCircle(lat, lng, a) : pointInPolygon(lng, lat, a.geometry);
}
