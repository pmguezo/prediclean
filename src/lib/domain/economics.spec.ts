// Financial acceptance fixtures 1, 2 and 4 of the v2 brief (every input fictional).
import { describe, expect, it } from 'vitest';
import { jobEconomics, ownerVsSubcontract, sensitivity, targetPrice, threePrices, EconError, type EconProfile } from './economics.ts';

const legacy: EconProfile = { ownerTargetHourlyCents: 2400, turnoverChargeBp: 0, reserveBp: 2000, vehiclePerKmCents: 40, fixedPerOwnerHourCents: 0, fixedPerVisitCents: 0 };

describe('fixture 1 — legacy quote', () => {
	const job = { ownerMinutes: 75, vehicleMeters: 10_000, suppliesCents: 600 };
	it('economic cost €40, floor €50 HT with a 20 % reserve on the selling price', () => {
		const p = threePrices(legacy, { revenueCents: null, ...job });
		expect(p.work.costCents).toBe(4000);
		expect(p.work.reservePriceCents).toBe(5000);
		expect(p.work.priceCents).toBe(4000);
		expect(p.incremental.outlaysCents).toBe(1000);
		expect(p.incremental.ownerMinutes).toBe(75);
	});
	it('at €55 HT the residual after valuing owner time is €15; four visits €220 and €60', () => {
		const e = jobEconomics(legacy, { revenueCents: 5500, ...job });
		expect(e.gapToTargetCents).toBe(1500);
		const four = jobEconomics(legacy, { revenueCents: 22000, ownerMinutes: 300, vehicleMeters: 40_000, suppliesCents: 2400, visits: 4 });
		expect(four.revenueCents).toBe(22000);
		expect(four.gapToTargetCents).toBe(6000);
	});
	it('synthetic: €40 cost, 10 % turnover charge and 20 % reserve on the same base → €57.15', () => {
		expect(targetPrice(4000, 1000, 2000)).toBe(5715);
	});
	it('rejects an impossible denominator', () => {
		expect(() => targetPrice(4000, 6000, 4000)).toThrow(EconError);
	});
	it('with zero owner hours the €/h is undefined but the amount is shown', () => {
		const e = jobEconomics(legacy, { revenueCents: 5000, ownerMinutes: 0, subcontractCents: 3000 });
		expect(e.perOwnerHourCents).toBeNull();
		expect(e.forOwnerTimeCents).toBe(2000);
	});
});

describe('fixture 2 — owner versus subcontractor', () => {
	const p: EconProfile = { ...legacy, reserveBp: 0, vehiclePerKmCents: 0 };
	const x = { revenueCents: 8400, own: { ownerMinutes: 75, directCents: 1000 }, sub: { priceCents: 5200, coordinationMinutes: 10 }, fixedShareCents: 800 };
	const r = ownerVsSubcontract(p, x);
	it('per visit: 74/32, 66/24, 30/4, 36/20, 65 min released', () => {
		expect(r.perVisit.own).toEqual({ afterDirect: 7400, forOwnerTime: 6600, ownerTime: 3000, residual: 3600 });
		expect(r.perVisit.sub).toEqual({ afterDirect: 3200, forOwnerTime: 2400, ownerTime: 400, residual: 2000 });
		expect(r.perVisit.releasedMinutes).toBe(65);
		expect(r.givesUpCents).toBe(1600);
	});
	it('switching price €36', () => {
		expect(r.switchingPriceCents).toBe(3600);
		const at = ownerVsSubcontract(p, { ...x, sub: { ...x.sub, priceCents: r.switchingPriceCents } });
		expect(at.perVisit.sub.residual).toBe(at.perVisit.own.residual);
	});
	it('four occurrences: €336 earned, €144 versus €80, 4 h 20 min released', () => {
		const four = ownerVsSubcontract(p, { ...x, occurrences: 4 });
		expect(four.total).toEqual({ earned: 33600, ownResidual: 14400, subResidual: 8000, releasedMinutes: 260 });
	});
	it('sensitivity finds the same switching point on the subcontract price', () => {
		const s = sensitivity((price) => ownerVsSubcontract(p, { ...x, sub: { ...x.sub, priceCents: price } }).givesUpCents, 2000, 6000, 40);
		expect(Math.round(s.crossing!)).toBe(3600);
	});
});

describe('fixture 4 — staff and vehicles', () => {
	const p: EconProfile = { ownerTargetHourlyCents: 2400, turnoverChargeBp: 0, reserveBp: 0, vehiclePerKmCents: 40, fixedPerOwnerHourCents: 0, fixedPerVisitCents: 0 };
	it('two workers 15 min together + 1 h: 2.5 worker-hours (€50) and 10 km (€4)', () => {
		const e = jobEconomics(p, { revenueCents: null, ownerMinutes: 0, employees: [{ minutes: 75, hourlyCostCents: 2000 }, { minutes: 75, hourlyCostCents: 2000 }], vehicleMeters: 10_000 });
		expect(e.labourFullCents).toBe(5000);
		expect(e.vehicleCents).toBe(400);
	});
	it('an already-paid shift: full cost still €50, incremental cash labour €0', () => {
		const e = jobEconomics(p, { revenueCents: null, ownerMinutes: 0, employees: [{ minutes: 75, hourlyCostCents: 2000, alreadyPaid: true }, { minutes: 75, hourlyCostCents: 2000, alreadyPaid: true }], vehicleMeters: 10_000 });
		expect(e.labourFullCents).toBe(5000);
		expect(e.labourCashCents).toBe(0);
		const t = threePrices(p, { revenueCents: null, ownerMinutes: 0, employees: [{ minutes: 75, hourlyCostCents: 2000, alreadyPaid: true }], vehicleMeters: 10_000 });
		expect(t.incremental.employeeCashCents).toBe(0);
		expect(t.fullCostCents).toBe(2500 + 400);
	});
	it('owner compensation already in payroll is never deducted twice', () => {
		const e = jobEconomics({ ...p, ownerCompInPayroll: true }, { revenueCents: 5000, ownerMinutes: 60, employees: [{ minutes: 60, hourlyCostCents: 3000 }] });
		expect(e.ownerTargetCents).toBe(0);
		expect(e.gapToTargetCents).toBe(2000);
	});
});
