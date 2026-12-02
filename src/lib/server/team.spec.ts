// Milestone D — fixture 4 through real records: two cleaners sharing a van (2.5 worker-hours,
// 10 vehicle-km), an already-paid shift, and an overlapping second job rejected.
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, newBusiness, overrides } from './testkit.ts';
import { run } from './db/index.ts';
import { createContract, createSite } from './records.ts';
import { ledger, routeDays } from './ledger.ts';
import { plannedVisits } from './round.ts';
import { setWeeklyPattern } from './availability.ts';
import { jobEconomics } from '#lib/domain/economics.ts';

const BASE = { lat: 47.2, lng: -1.6 };
const J = { lat: 47.21, lng: -1.58 };
let b = 0, w1 = 0, w2 = 0, crew = 0, cJ = 0;

beforeAll(() => {
	freshDb();
	b = newBusiness('Équipe', { vehicleComponents: { fuelPerKmCents: 0, maintenancePerKmCents: 0, tyresPerKmCents: 0, depreciationPerKmCents: 0, insurancePerKmCents: 0, otherPerKmCents: 40 } });
	overrides(b, [[BASE, J, 15, 10]]);
	w1 = Number(run(`INSERT INTO worker (business_id, name, is_owner, kind, hourly_cost_cents, paid_hours_week, can_drive) VALUES (?, 'Agent A (fictif)', 0, 'employee', 2000, 35, 1)`, b).lastInsertRowid);
	w2 = Number(run(`INSERT INTO worker (business_id, name, is_owner, kind, hourly_cost_cents, paid_hours_week, can_drive) VALUES (?, 'Agent B (fictif)', 0, 'employee', 2000, 35, 0)`, b).lastInsertRowid);
	for (const w of [w1, w2]) setWeeklyPattern(b, w, '2000-01-01', [1, 2, 3, 4, 5].map((weekday) => ({ weekday, intervals: [{ start: 420, end: 1080 }] })));
	const v = Number(run(`INSERT INTO vehicle (business_id, name, cost_per_km_cents) VALUES (?, 'Utilitaire (fictif)', 40)`, b).lastInsertRowid);
	crew = Number(run(`INSERT INTO crew (business_id, name, vehicle_id, driver_worker_id, meeting_lat, meeting_lng, meeting_label) VALUES (?, 'Binôme', ?, ?, ?, ?, 'Dépôt')`, b, v, w1, BASE.lat, BASE.lng).lastInsertRowid);
	run(`INSERT INTO crew_member (crew_id, worker_id) VALUES (?, ?), (?, ?)`, crew, w1, crew, w2);
	const sJ = createSite(b, { name: 'Chantier une heure', address: 'j', ...J });
	// one hour on site; the return to the depot is not part of the fixture: the job is the last stop of a longer day
	cJ = createContract(b, { site_id: sJ, recurrence: { kind: 'once', date: '2027-03-02' }, start_date: '2027-03-02', duration_min: 60, window_start: 480, window_end: 900, price_cents: 15000 });
	run(`UPDATE contract_term SET crew_id = ? WHERE contract_id = ?`, crew, cJ);
});

describe('fixture 4 — two cleaners sharing a van', () => {
	it('15 min together + 1 h = 2.5 worker-hours (€50) and 10 km (€4) for the outbound leg', () => {
		const e = jobEconomics({ ownerTargetHourlyCents: 2400, turnoverChargeBp: 0, reserveBp: 0, vehiclePerKmCents: 40, fixedPerOwnerHourCents: 0, fixedPerVisitCents: 0 }, {
			revenueCents: null, ownerMinutes: 0, employees: [{ minutes: 75, hourlyCostCents: 2000 }, { minutes: 75, hourlyCostCents: 2000 }], vehicleMeters: 10_000
		});
		expect(e.labourFullCents).toBe(5000);
		expect(e.vehicleCents).toBe(400);
	});
	it('through the ledger: the crew route is counted once for the vehicle and per member for hours', () => {
		const l = ledger(b, '2027-03-02', '2027-03-02', null, { today: '2027-03-01' });
		const r = l.records.find((x) => x.contractId === cJ)!;
		expect(r.crewId).toBe(crew);
		// out 15 + back 15 = 30 min shared; each member 60 + 30 = 90 min; vehicle 20 km once
		expect(r.employeeMinutes).toBe(180);
		expect(r.employeeCostCents).toBe(6000);
		expect(r.meters).toBe(20_000);
		expect(r.vehicleCents).toBe(800);
	});
	it('a second job overlapping either worker’s visit is rejected as a conflict', () => {
		const s2 = createSite(b, { name: 'Autre chantier', address: 'k', lat: 47.215, lng: -1.57 });
		const c2 = createContract(b, { site_id: s2, recurrence: { kind: 'once', date: '2027-03-02' }, start_date: '2027-03-02', duration_min: 60, window_start: 480, window_end: 600, fixed_start: 480, price_cents: 6000 });
		run(`UPDATE contract_term SET worker_id = ? WHERE contract_id = ?`, w2, c2);
		const days = routeDays(b, plannedVisits(b, '2027-03-02', '2027-03-02'), null);
		const bad = days.filter((d) => !d.feasible);
		expect(bad.length).toBe(2);
		expect(bad[0].conflicts.join(' ')).toMatch(/deux endroits/);
	});
});

describe('offers, assignments, access, replacements', () => {
	let sub1 = 0, sub2 = 0, cK = 0;
	beforeAll(async () => {
		const { addPerson } = await import('./team.ts');
		sub1 = addPerson(b, { name: 'Partenaire 1 (fictif)', kind: 'subcontractor', visit_rate_cents: 4000, coordination_min: 10 });
		sub2 = addPerson(b, { name: 'Partenaire 2 (fictif)', kind: 'subcontractor', visit_rate_cents: 4500 });
		const sK = createSite(b, { name: 'K', address: 'k', lat: 47.212, lng: -1.575 });
		cK = createContract(b, { site_id: sK, recurrence: { kind: 'weekly', weekdays: [3], intervalWeeks: 1 }, start_date: '2027-03-01', duration_min: 60, window_start: 480, window_end: 1080, price_cents: 7000 });
		run(`UPDATE contract_term SET worker_id = ? WHERE contract_id = ?`, w1, cK);
		run(`UPDATE contract SET worker_id = ? WHERE id = ?`, w1, cK);
	});
	it('two partners accept the same visit: one wins, the other is told', async () => {
		const { createOffer, respondOffer } = await import('./team.ts');
		const o1 = createOffer(b, { contractId: cK, date: '2099-03-04', workerId: sub1 });
		const o2 = createOffer(b, { contractId: cK, date: '2099-03-04', workerId: sub2 });
		expect(respondOffer(b, o1, sub1, true, null).status).toBe('accepted');
		expect(() => respondOffer(b, o2, sub2, true, null)).toThrow(/plus disponible|juste avant/);
		const v = plannedVisits(b, '2099-03-04', '2099-03-04').find((x) => x.contract.id === cK)!;
		expect(v.workerId).toBe(sub1);
	});
	it('a withdrawal returns an accepted visit to planning explicitly', async () => {
		const { createOffer, respondOffer, withdrawOffer } = await import('./team.ts');
		const o = createOffer(b, { contractId: cK, date: '2099-03-11', workerId: sub2 });
		respondOffer(b, o, sub2, true, null);
		expect(withdrawOffer(b, o, null).wasAccepted).toBe(true);
		const v = plannedVisits(b, '2099-03-11', '2099-03-11').find((x) => x.contract.id === cK)!;
		expect(v.workerId).toBe(w1);
	});
	it('assigning a visit that overlaps the person’s crew route is refused', async () => {
		const { assignVisit } = await import('./team.ts');
		expect(() => assignVisit(b, cK, '2027-03-02', { workerId: w2 })).toThrow();
	});
	it('replacement proposals after an absence: colleagues or partners, with the trade-off', async () => {
		const { replacementProposals } = await import('./team.ts');
		const w3 = Number(run(`INSERT INTO worker (business_id, name, is_owner, kind, hourly_cost_cents) VALUES (?, 'Agent C (fictif)', 0, 'employee', 2100)`, b).lastInsertRowid);
		setWeeklyPattern(b, w3, '2000-01-01', [3].map((weekday) => ({ weekday, intervals: [{ start: 420, end: 1080 }] })));
		const ps = replacementProposals(b, w1, '2027-03-10', '2027-03-10');
		expect(ps).toHaveLength(2);
		expect(ps[0].moves[0]?.to.workerId).toBeDefined();
		expect(ps[0].method).toMatch(/pas forcément optimale/);
		expect(ps[1].subcontractCents).toBe(4000);
	});
	it('owner-provisioned access can be granted and revoked', async () => {
		const { grantAccess, revokeAccess } = await import('./team.ts');
		const g = await grantAccess(b, w2, 'employee', 'agent.b@exemple.invalid', null);
		expect(g.password).toMatch(/^[\w]{5}-/);
		const { one: o } = await import('./db/index.ts');
		expect(o(`SELECT role FROM membership WHERE worker_id = ?`, w2)).toEqual({ role: 'employee' });
		revokeAccess(b, w2, null);
		expect(o<{ r: string | null }>(`SELECT revoked_at r FROM membership WHERE worker_id = ?`, w2)!.r).not.toBeNull();
	});
});

describe('billing export and visit report', () => {
	it('re-running the same month gives the same IDs and amounts, and never marks money received', async () => {
		const { billingExport, carnetPdf } = await import('./billing.ts');
		const { createContract: cc, createSite: cs } = await import('./records.ts');
		const s = cs(b, { name: 'Bureaux mensuels', address: 'm', lat: 47.211, lng: -1.579 });
		const c = cc(b, { site_id: s, recurrence: { kind: 'weekly', weekdays: [2, 4], intervalWeeks: 1 }, start_date: '2026-11-01', duration_min: 45, window_start: 480, window_end: 1080, billing_mode: 'monthly', price_cents: 52000 });
		for (const d of ['2026-11-03', '2026-11-05']) run(`INSERT INTO visit (business_id, contract_id, date, status, actual_minutes) VALUES (?, ?, ?, 'completed', 45)`, b, c, d);
		const e1 = billingExport(b, '2026-11', { today: '2026-12-02' });
		const row = e1.rows.find((r) => r.contrat_id === c)!;
		// forfait plein: the whole monthly amount is billed, whatever has been recorded so far
		expect(row.montant_ht_centimes).toBe(52000);
		expect(row.id_export).toBe(`PRED-${c}-202611`);
		const e2 = billingExport(b, '2026-11', { today: '2026-12-05' });
		expect(e2.rows.find((r) => r.contrat_id === c)).toEqual(row);
		expect(e1.csv.split('\r\n')[0]).toMatch(/^﻿id_export;periode_debut/);
		const { one: o } = await import('./db/index.ts');
		expect(o<{ n: number }>(`SELECT count(*) n FROM payment`)!.n).toBe(0);
		const pdf = await carnetPdf(b, s, '2026-11', { times: true, durations: true, workers: false, issues: true });
		expect(pdf.pdf.subarray(0, 5).toString()).toBe('%PDF-');
	});
});
