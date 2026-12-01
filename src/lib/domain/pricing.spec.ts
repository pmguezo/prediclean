import { describe, expect, it } from 'vitest';
import { allocateMonthly, checkPrice, computePriceFloor, floorFromCost, PricingError } from './pricing.ts';

const A = { hourlyValueCents: 2400, vehicleCostPerKmCents: 40, targetMarginBp: 2000 };

describe('prix minimum conseillé (acceptance #3)', () => {
	// old leg 12 min / 8 km, replacement legs 27 min / 18 km, visit 60 min
	const r = computePriceFloor(A, { deltaTravelMin: 27 - 12, deltaMeters: 18000 - 8000, onSiteMin: 60, suppliesCents: 600 });
	it('values time, vehicle and supplies', () => {
		expect(r.valuedTimeCents).toBe(3000);
		expect(r.vehicleCents).toBe(400);
		expect(r.totalCostCents).toBe(4000);
	});
	it('floor = cost ÷ (1 − margin) = 50 €', () => {
		expect(r.floorCents).toBe(5000);
	});
	it('contribution at 55 € is 15 €', () => {
		const c = checkPrice(r, 'per_visit', 5500, { onSiteMin: 60, extraMinutes: 75 });
		expect(c.contributionCents).toBe(1500);
		expect(c.belowFloor).toBe(false);
		expect(c.contributionPerHourCents).toBe(1200);
	});
	it('flags a price below floor', () => {
		expect(checkPrice(r, 'per_visit', 4999, { onSiteMin: 60, extraMinutes: 75 }).belowFloor).toBe(true);
	});
	it('markup equivalent of 20 % margin is 25 %', () => {
		expect(r.equivalentMarkup).toBeCloseTo(0.25, 10);
	});
});

describe('floor rounding and margin validation', () => {
	it('zero margin returns cost', () => expect(floorFromCost(4000, 0)).toBe(4000));
	it('rounds up to next cent', () => {
		// 1000 / 0.7 = 1428.57… → 1429
		expect(floorFromCost(1000, 3000)).toBe(1429);
	});
	it('exact division does not round up', () => expect(floorFromCost(4000, 2000)).toBe(5000));
	it('rejects 100 % and more', () => {
		expect(() => floorFromCost(4000, 10000)).toThrow(PricingError);
		expect(() => floorFromCost(4000, 12000)).toThrow(PricingError);
	});
	it('rejects negative margin', () => expect(() => floorFromCost(4000, -1)).toThrow(PricingError));
	it('rejects negative supplies', () =>
		expect(() => computePriceFloor(A, { deltaTravelMin: 0, deltaMeters: 0, onSiteMin: 60, suppliesCents: -1 })).toThrow(PricingError));
	it('rejects unknown travel', () =>
		expect(() => computePriceFloor(A, { deltaTravelMin: NaN, deltaMeters: 0, onSiteMin: 60, suppliesCents: 0 })).toThrow(PricingError));
});

describe('billing modes', () => {
	const r = computePriceFloor(A, { deltaTravelMin: 15, deltaMeters: 10000, onSiteMin: 60, suppliesCents: 600 });
	it('hourly floor per on-site hour', () => {
		const c = checkPrice(r, 'hourly', 5000, { onSiteMin: 60, extraMinutes: 75 });
		expect(c.floorInUnitCents).toBe(5000);
		expect(c.revenuePerVisitCents).toBe(5000);
	});
	it('monthly floor uses visits per month', () => {
		const c = checkPrice(r, 'monthly', 22000, { onSiteMin: 60, visitsPerMonth: 4, extraMinutes: 75 });
		expect(c.floorInUnitCents).toBe(20000);
		expect(c.revenuePerVisitCents).toBe(5500);
		expect(c.belowFloor).toBe(false);
	});
	it('monthly allocation sums exactly to the price over 5 visits', () => {
		const parts = allocateMonthly(22000, 5);
		expect(parts).toEqual([4400, 4400, 4400, 4400, 4400]);
		const odd = allocateMonthly(10000, 3);
		expect(odd.reduce((a, b) => a + b, 0)).toBe(10000);
	});
});
