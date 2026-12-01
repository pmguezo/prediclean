import { describe, expect, it } from 'vitest';
import { areaContains, pointInPolygon, type SearchArea } from './geometry.ts';

const square: GeoJSON.Polygon = { type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]], [[0.5, 0.5], [1, 0.5], [1, 1], [0.5, 1], [0.5, 0.5]]] };

describe('geometry', () => {
	it('point in polygon with a hole', () => {
		expect(pointInPolygon(1.5, 1.5, square)).toBe(true);
		expect(pointInPolygon(0.75, 0.75, square)).toBe(false);
		expect(pointInPolygon(3, 1, square)).toBe(false);
	});
	it('radius area uses great-circle distance', () => {
		const a: SearchArea = { id: 'r', name: 'r', kind: 'radius', lat: 47.2184, lng: -1.5536, km: 2 };
		expect(areaContains(a, 47.2290, -1.5536)).toBe(true); // ~1.2 km north
		expect(areaContains(a, 47.2400, -1.5536)).toBe(false); // ~2.4 km
	});
});
