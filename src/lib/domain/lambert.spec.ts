import { describe, expect, it } from 'vitest';
import { lambert93ToWgs84 } from './lambert.ts';

describe('Lambert-93', () => {
	it('matches the IGN geocoder for 1 rue de la Paix, Nantes', () => {
		const p = lambert93ToWgs84(355499.81, 6689284.78)!;
		expect(p.lat).toBeCloseTo(47.21442, 4);
		expect(p.lng).toBeCloseTo(-1.554295, 4);
	});
	it('rejects missing coordinates', () => expect(lambert93ToWgs84(NaN, 1)).toBeNull());
});
