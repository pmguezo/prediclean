import { describe, it, expect, beforeEach } from 'vitest';
import { freshDb, newBusiness } from './testkit.ts';
import { createContract, createCustomer, createSite } from './records.ts';
import { saveTaxSetup, profileDataAt, econProfileAt } from './econ.ts';
import { revenusMonth, revenusYear } from './revenus.ts';
import { setInitialProfile } from './profile.ts';

describe('revenus: one engine from quote to month', () => {
	beforeEach(() => freshDb());

	it('a solo month: the path ends on revenue − contributions − tax − fixed − expenses', () => {
		const b = newBusiness('Solo', { vehicleComponents: { fuelPerKmCents: 0, maintenancePerKmCents: 0, tyresPerKmCents: 0, depreciationPerKmCents: 0, insurancePerKmCents: 0, otherPerKmCents: 0 }, defaultSuppliesCents: 0 });
		setInitialProfile(b, 'solo', { source: 'onboarding' });
		const c = createCustomer(b, { name: 'Syndic', kind: 'syndic' });
		const s = createSite(b, { customer_id: c, name: 'Résidence', address: 'x', lat: 47.2, lng: -1.6 });
		// 4 Thursdays in January 2027 at 100 €, no travel (same place as home), no supplies
		createContract(b, { site_id: s, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-12-01', duration_min: 120, window_start: 480, window_end: 1080, price_cents: 10_000, supplies_cents: 0 });
		saveTaxSetup(b, { regime: 'micro', registration: 'artisan', versementLiberatoire: true, activityStart: '2024-01-01', cfeAnnualCents: 60_000, insuranceAnnualCents: 0, otherFixedAnnualCents: 0, netHourlyGoalCents: 1500 }, { effectiveFrom: '2026-12-01', reason: 'test' });
		expect(profileDataAt(b, '2027-01-10').turnoverChargeBp).toBe(2368);
		expect(econProfileAt(b, '2027-01-10').turnoverParts?.map((p) => p.key)).toEqual(['social', 'cfp', 'chamber', 'tax']);
		const r = revenusMonth(b, '2027-01-15');
		// 4 × 100 € = 400 € ; 23,68 % = 94,72 € ; CFE 600/12 = 50 € → 255,28 €
		expect(r.will.revenueCents).toBe(40_000);
		expect(r.will.lines.find((l) => l.key === 'social')?.cents).toBe(8_480);
		expect(r.will.remainsCents).toBe(40_000 - 9_472 - 5_000);
		const y = revenusYear(b, '2027-01-15');
		expect(y.months).toHaveLength(12);
		expect(y.alerts).toEqual([]);
	});
});
