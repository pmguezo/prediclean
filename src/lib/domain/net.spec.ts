// Net-earnings fixtures (v3), each worked by hand in the comments. Rates: legal.ts, checked 2026-12-03.
import { describe, it, expect } from 'vitest';
import {
	DEFAULT_TAX_SETUP,
	acreEnd,
	estimateHouseholdRate,
	jobEconomics,
	microRatesAt,
	netFloorPrice,
	netPath,
	thresholdAlerts,
	yearlyFixed,
	type EconProfile,
	type TaxSetup
} from './economics.ts';

const setup = (x: Partial<TaxSetup> = {}): TaxSetup => ({
	...DEFAULT_TAX_SETUP,
	activityStart: '2024-03-01',
	cfeAnnualCents: 54_000,
	insuranceAnnualCents: 36_000,
	otherFixedAnnualCents: 24_000,
	...x
});

// A November month: 3 000 € received, 120 € vehicle, 60 € supplies, 100 h on site and on the road,
// 20 % of extra unbilled time → 125 h actually worked.
const month = (t: TaxSetup, date = '2026-11-15', revenue = 300_000) =>
	netPath({ revenueCents: revenue, rates: microRatesAt(t, date), months: 1, fixed: yearlyFixed(t, Number(date.slice(0, 4))), vehicleCents: 12_000, suppliesCents: 6_000, otherDirectCents: 0, workedMinutes: 7_500 });
const line = (p: ReturnType<typeof month>, k: string) => p.lines.find((l) => l.key === k)?.cents;

describe('net earnings: micro-entrepreneur (BIC services, artisan)', () => {
	it('fixture N1 — a month with the versement libératoire', () => {
		// 21,2 % + CFP 0,3 % + chambre de métiers 0,48 % + VL 1,7 % = 23,68 % of 3 000 € = 710,40 €
		//   cotisations 636,00 ; CFP 9,00 ; chambre 14,40 ; impôt 51,00
		// CFE 540 €/12 = 45,00 ; assurance 360 €/12 = 30,00 ; autres 240 €/12 = 20,00
		// 3 000 − 710,40 − 45 − 30 − 120 − 60 − 20 = 2 014,60 € ; ÷ 125 h = 16,12 €/h
		const p = month(setup({ versementLiberatoire: true }));
		expect(microRatesAt(setup({ versementLiberatoire: true }), '2026-11-15').totalBp).toBe(2368);
		expect([line(p, 'social'), line(p, 'cfp'), line(p, 'chamber'), line(p, 'tax')]).toEqual([63_600, 900, 1_440, 5_100]);
		expect([line(p, 'cfe'), line(p, 'insurance'), line(p, 'other')]).toEqual([4_500, 3_000, 2_000]);
		expect(p.remainsCents).toBe(201_460);
		expect(p.perWorkedHourCents).toBe(1_612);
	});

	it('fixture N2 — the same month without it: household rate 11 % on half the turnover', () => {
		// impôt estimé : 11 % × 50 % = 5,5 % of 3 000 € = 165,00 € ; total 27,48 % = 824,40 €
		// 3 000 − 824,40 − 45 − 30 − 120 − 60 − 20 = 1 900,60 €
		const p = month(setup({ householdRateBp: 1100 }));
		expect(line(p, 'tax')).toBe(16_500);
		expect(p.chargesCents).toBe(82_440);
		expect(p.remainsCents).toBe(190_060);
		// without any tax information, the tax is not counted and the screen says so
		expect(microRatesAt(setup(), '2026-11-15').notes.join(' ')).toMatch(/Impôt sur le revenu non compté/);
	});

	it('estimates the household rate from three answers (barème 2026)', () => {
		// 1 part, no other income, 36 000 € turnover → 18 000 € taxable after 50 % ;
		// (18 000 − 11 600) × 11 % = 704 € → 704 ÷ 18 000 = 3,91 %
		const a = estimateHouseholdRate({ parts: 1, otherTaxableCents: 0, microTurnoverCents: 3_600_000, date: '2026-06-01' });
		expect(a.extraTaxCents).toBe(70_400);
		expect(a.rateBp).toBe(391);
		// 1 part, 25 000 € other income, 20 000 € turnover → 10 000 € taxable :
		// with: (29 579 − 11 600) × 11 % + (35 000 − 29 579) × 30 % = 1 977,69 + 1 626,30 = 3 603,99
		// without: (25 000 − 11 600) × 11 % = 1 474,00 → extra 2 129,99 € → 21,30 %
		const b = estimateHouseholdRate({ parts: 1, otherTaxableCents: 2_500_000, microTurnoverCents: 2_000_000, date: '2026-06-01' });
		expect(b.extraTaxCents).toBe(212_999);
		expect(b.rateBp).toBe(2130);
	});

	it('fixture N3 — ACRE: 50 % before 1 July 2026, 25 % after, until the end of the 3rd following quarter', () => {
		// started 10 February 2026 (Q1) → ACRE until 31 December 2026 ; first year: no chamber tax, no CFE
		expect(acreEnd('2026-02-10')).toBe('2026-12-31');
		expect(acreEnd('2026-09-03')).toBe('2027-06-30'); // the official example
		const t = setup({ activityStart: '2026-02-10', acre: true, versementLiberatoire: true });
		// 10,6 % + 0,3 % + 1,7 % = 12,6 % of 2 000 € = 252,00 € (212 + 6 + 34)
		const p = month(t, '2026-11-15', 200_000);
		expect([line(p, 'social'), line(p, 'cfp'), line(p, 'chamber'), line(p, 'tax')]).toEqual([21_200, 600, undefined, 3_400]);
		expect(line(p, 'cfe')).toBe(0);
		// January 2027: ACRE over, second year → 21,2 + 0,3 + 0,48 + 1,7 = 23,68 % ; CFE base halved
		expect(microRatesAt(t, '2027-01-15').totalBp).toBe(2368);
		expect(yearlyFixed(t, 2027).cfeCents).toBe(27_000);
		// started 3 September 2026: 25 % → 15,9 %
		expect(microRatesAt(setup({ activityStart: '2026-09-03', acre: true }), '2026-11-15').parts[0].bp).toBe(1590);
	});

	it('fixture N4 — projected turnover crossing the VAT franchise thresholds and the micro ceiling', () => {
		// 37 500 € base, 41 250 € majoré (services, 2026), alert from 90 % ; micro ceiling 83 600 €
		expect(thresholdAlerts(3_300_000, '2026-06-01')).toEqual([]);
		expect(thresholdAlerts(3_400_000, '2026-06-01').map((a) => `${a.key}:${a.level}`)).toEqual(['vat_base:near']);
		const crossed = thresholdAlerts(3_900_000, '2026-06-01');
		expect(crossed.map((a) => `${a.key}:${a.level}`)).toEqual(['vat_base:crossed']);
		expect(crossed[0].message).toMatch(/1er janvier suivant/);
		expect(thresholdAlerts(4_200_000, '2026-06-01')[0].message).toMatch(/dès le jour du dépassement/);
		expect(thresholdAlerts(8_400_000, '2026-06-01').map((a) => a.key)).toContain('micro_ceiling');
		expect(thresholdAlerts(8_000_000, '2025-06-01').map((a) => `${a.key}:${a.level}`)).toContain('micro_ceiling:crossed'); // 77 700 € in 2025
		// already liable for VAT: no franchise alert
		expect(thresholdAlerts(3_900_000, '2026-06-01', 'assujetti')).toEqual([]);
	});

	it('net floor: « pour qu’il vous reste 15 € net de l’heure, il faut annoncer au moins 43,82 € HT »', () => {
		// 15 min of extra road + 60 min on site = 75 min ; +20 % unbilled → 93,75 min worked
		// goal 15 €/h × 93,75 min = 23,44 € ; vehicle 10 km × 0,40 = 4 € ; supplies 6 € → 33,44 €
		// ÷ (1 − 23,68 %) = 43,8155… → 43,82 € HT ; check: 43,82 × 0,7632 − 10 = 23,44 €
		const r = microRatesAt(setup({ versementLiberatoire: true }), '2026-11-15');
		const p: EconProfile = { ownerTargetHourlyCents: 0, turnoverChargeBp: r.totalBp, turnoverParts: r.parts, reserveBp: 0, vehiclePerKmCents: 40, fixedPerOwnerHourCents: 0, fixedPerVisitCents: 0, unbilledShareBp: 2000 };
		const job = { revenueCents: null, ownerMinutes: 75, vehicleMeters: 10_000, suppliesCents: 600 };
		expect(netFloorPrice(p, job, 1500)).toBe(4382);
		const at = jobEconomics(p, { ...job, revenueCents: 4382 });
		expect(at.perWorkedHourCents).toBe(1500);
		expect(at.lines.filter((l) => l.kind === 'proportional').map((l) => l.label)).toEqual(['Cotisations sociales', 'Formation professionnelle (CFP)', 'Taxe pour frais de chambre de métiers', 'Impôt sur le revenu (versement libératoire)']);
	});

	it('fixture N5 — renfort: a 60 € visit handed to a subcontractor at 40 €, contributions on the full 60 €', () => {
		// 23,68 % of 60 € = 14,208 → 14,21 € (not 23,68 % of the 20 € kept = 4,74 €)
		// 60 − 14,21 − 40 = 5,79 € left for 10 min of coordination
		const r = microRatesAt(setup({ versementLiberatoire: true }), '2026-11-15');
		const p: EconProfile = { ownerTargetHourlyCents: 0, turnoverChargeBp: r.totalBp, turnoverParts: r.parts, reserveBp: 0, vehiclePerKmCents: 0, fixedPerOwnerHourCents: 0, fixedPerVisitCents: 0 };
		const e = jobEconomics(p, { revenueCents: 6000, ownerMinutes: 10, subcontractCents: 4000 });
		expect(e.turnoverChargesCents).toBe(1421);
		expect(e.forOwnerTimeCents).toBe(579);
	});

	it('company forms are not modelled by the micro calculation', () => {
		expect(microRatesAt(setup({ regime: 'societe' }), '2026-11-15').totalBp).toBe(0);
	});
});
