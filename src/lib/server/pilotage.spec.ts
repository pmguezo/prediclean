// Milestone C — cash timing (fixture 3), the ledger and its exact allocation, owner vs subcontract
// through real records, and the common fixed-cost pool recognised once.
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, newBusiness, overrides } from './testkit.ts';
import { run } from './db/index.ts';
import { createContract, createSite } from './records.ts';
import { cashTimeline, receivables, recordPayment, upsertReceivable } from './cash.ts';
import { ledger, measures } from './ledger.ts';
import { saveProfile } from './econ.ts';
import { upsertVisit } from './visits.ts';

const HOME = { lat: 47.2, lng: -1.6 };
const A = { lat: 47.21, lng: -1.58 };
const B = { lat: 47.22, lng: -1.55 };
let b = 0, cM = 0;

beforeAll(() => {
	freshDb();
	b = newBusiness();
	overrides(b, [[HOME, A, 10, 6], [A, B, 12, 8], [HOME, B, 10, 6]]);
	const sA = createSite(b, { name: 'Bureaux', address: 'a', ...A });
	// €520 monthly, Tuesday + Thursday: ten visits in December 2026
	cM = createContract(b, { site_id: sA, recurrence: { kind: 'weekly', weekdays: [2, 4], intervalWeeks: 1 }, start_date: '2026-12-01', duration_min: 60, window_start: 480, window_end: 900, billing_mode: 'monthly', price_cents: 52000 });
});

describe('fixture 3 — cash timing', () => {
	it('€520 earned in December, €0 December receipts, €520 expected in January', () => {
		const l = ledger(b, '2026-12-01', '2026-12-31', null, { today: '2026-12-01' });
		expect(l.records.filter((r) => r.contractId === cM)).toHaveLength(10);
		expect(measures(l.records).expectedEndCents).toBe(52000);
		const c = cashTimeline(b, '2026-12-01', 3, null, { today: '2026-12-01' });
		expect(c.months[0].receiptsActualCents + c.months[0].receiptsExpectedCents).toBe(0);
		expect(c.months[1].receiptsExpectedCents).toBe(52000);
		expect(c.openingKnown).toBe(false);
		expect(c.months[0].closingCents).toBeNull();
	});
	it('moving the due date to February changes the cash months only', () => {
		const earnedBefore = measures(ledger(b, '2026-12-01', '2026-12-31', null, { today: '2026-12-01' }).records).expectedEndCents;
		upsertReceivable(b, cM, '2026-12', { dueDate: '2027-02-15' }, { today: '2026-12-01' });
		const c = cashTimeline(b, '2026-12-01', 3, null, { today: '2026-12-01' });
		expect(c.months[1].receiptsExpectedCents).toBe(0);
		expect(c.months[2].receiptsExpectedCents).toBe(52000);
		expect(measures(ledger(b, '2026-12-01', '2026-12-31', null, { today: '2026-12-01' }).records).expectedEndCents).toBe(earnedBefore);
	});
	it('a €200 partial payment leaves €320 open; the receipt replaces the expectation once', () => {
		recordPayment(b, { contractId: cM, period: '2026-12', date: '2027-01-10', amountCents: 20000, externalRef: 'virement-001' }, { today: '2026-12-01' });
		const again = recordPayment(b, { contractId: cM, period: '2026-12', date: '2027-01-10', amountCents: 20000, externalRef: 'virement-001' }, { today: '2026-12-01' });
		expect(again.duplicate).toBe(true);
		const r = receivables(b, '2026-12-01', '2026-12-31', null, { today: '2026-12-01' }).list.find((x) => x.contractId === cM)!;
		expect(r.paidCents).toBe(20000);
		expect(r.openCents).toBe(32000);
		const c = cashTimeline(b, '2026-12-01', 3, null, { today: '2026-12-01' });
		expect(c.months[1].receiptsActualCents).toBe(20000);
		expect(c.months[2].receiptsExpectedCents).toBe(32000);
		expect(() => recordPayment(b, { contractId: cM, period: '2026-12', date: '2027-01-12', amountCents: 40000 }, { today: '2026-12-01' })).toThrow(/dépasse/);
	});
	it('with an opening balance the timeline shows balances', () => {
		run(`UPDATE settings SET opening_balance_cents = 100000, opening_balance_date = '2026-12-01' WHERE business_id = ?`, b);
		const c = cashTimeline(b, '2026-12-01', 2, null, { today: '2026-12-01' });
		expect(c.months[0].openingCents).toBe(100000);
		expect(c.months[1].closingCents).toBe(100000 + c.months[0].netCents + c.months[1].netCents);
	});
});

describe('ledger allocation and owner economics', () => {
	it('splits each day’s travel (return included) exactly across visits', () => {
		const sB = createSite(b, { name: 'Copro', address: 'b', ...B });
		createContract(b, { site_id: sB, recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, start_date: '2027-01-05', duration_min: 45, window_start: 480, window_end: 1080, price_cents: 4500 });
		const l = ledger(b, '2027-01-05', '2027-01-05', null, { today: '2027-01-01' });
		const day = l.days[0];
		const sum = l.records.reduce((t, r) => t + r.travelMin, 0);
		expect(sum).toBe(Math.round(day.travelMin));
		expect(l.records.reduce((t, r) => t + r.meters, 0)).toBe(Math.round(day.meters));
	});
	it('the fixed-cost pool is recognised once across the portfolio', () => {
		saveProfile(b, { hourlyValueCents: 2400, weeksWorked: 45, hoursPerWeek: 35, unbillableShareBp: 2000, fixedAnnualCents: 252000, turnoverChargeBp: 2120 }, { effectiveFrom: '2027-01-01', reason: 'test' });
		const l = ledger(b, '2027-01-04', '2027-01-10', null, { today: '2027-01-01' });
		const m = measures(l.records);
		// 2520 € / (45 × 35 × 0.8 = 1260 h) = 2 €/h, charged once per owner hour
		expect(Math.abs(m.fixedCents - (200 * m.ownerMinutes) / 60)).toBeLessThanOrEqual(m.visits);
		expect(m.fixedCents).toBeGreaterThan(0);
		expect(m.turnoverChargesCents).toBe(Math.round(l.records.reduce((t, r) => t + Math.round(((r.revenueCents ?? 0) * 2120) / 10000), 0)));
		expect(m.forOwnerTimeCents).toBe(m.expectedEndCents - m.turnoverChargesCents - m.directCents - m.fixedCents);
	});
	it('a subcontracted visit leaves the owner route and costs the partner price plus coordination', () => {
		const w = Number(run(`INSERT INTO worker (business_id, name, is_owner, kind, visit_rate_cents, coordination_min) VALUES (?, 'Partenaire (fictif)', 0, 'subcontractor', 5200, 10)`, b).lastInsertRowid);
		upsertVisit(b, { contract_id: cM, date: '2027-01-07', planned_start: null });
		run(`UPDATE visit SET worker_id = ? WHERE contract_id = ? AND date = '2027-01-07'`, w, cM);
		const l = ledger(b, '2027-01-07', '2027-01-07', null, { today: '2027-01-01' });
		const r = l.records.find((x) => x.contractId === cM)!;
		expect(r.workerKind).toBe('subcontractor');
		expect(r.subcontractCents).toBe(5200);
		expect(r.ownerMinutes).toBe(10);
		expect(r.travelMin).toBe(0);
	});
});
