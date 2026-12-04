// Milestone A — trust: quote identity and idempotent signing, effective-dated terms and
// assumptions, explicit missing/free prices, monthly proration rules, transactional import
// duplicates, scenario term changes that keep visits, conflict review and stale baselines.
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, newBusiness, overrides } from './testkit.ts';
import { all, one, run } from './db/index.ts';
import { createContract, createSite, setException, updateContract } from './records.ts';
import { simulate } from './simulate.ts';
import { addQuoteToScenario, listQuotes, markSent, openQuote, quoteView, saveDraft, signQuote } from './quotes.ts';
import { actualTotals, monthlyReconciliation, planTotals } from './forecast.ts';
import { updateSettings } from './settings.ts';
import { upsertVisit } from './visits.ts';
import { commitImport } from './importer.ts';
import { acceptScenario, createScenario, discardScenario, modifyInScenario, removeFromScenario, scenarioPreview } from './scenarios.ts';
import { plannedVisits } from './round.ts';
import { recogniseMonth } from '#lib/domain/billing.ts';
import { planVersion } from './terms.ts';

const HOME = { lat: 47.2, lng: -1.6 };
const A = { lat: 47.21, lng: -1.58 };
const B = { lat: 47.22, lng: -1.55 };
const N = { lat: 47.215, lng: -1.565 };
let b = 0;
let sA = 0, sB = 0, sN = 0;

beforeAll(() => {
	freshDb();
	b = newBusiness();
	overrides(b, [[HOME, A, 10, 6], [A, B, 12, 8], [HOME, B, 10, 6], [A, N, 15, 10], [N, B, 12, 8], [HOME, N, 20, 14]]);
	sA = createSite(b, { name: 'A', address: 'a', ...A });
	sB = createSite(b, { name: 'B', address: 'b', ...B });
	sN = createSite(b, { name: 'N', address: 'n', ...N });
	createContract(b, { site_id: sA, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-11-02', duration_min: 60, window_start: 480, window_end: 600, fixed_start: 480, price_cents: 5000 });
	createContract(b, { site_id: sB, recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-11-02', duration_min: 60, window_start: 540, window_end: 1080, price_cents: 5000 });
});

async function draftQuote(key: string, price: number | null = 5500) {
	const sim = await simulate(b, { siteId: sN, durationMin: 60, windowStart: 360, windowEnd: 1260, from: '2026-12-03', to: '2026-12-03' });
	const o = sim.options.find((x) => x.prevLabel === 'A' && x.nextLabel === 'B')!;
	const q = openQuote(b, key, { title: 'Nouveau', target: { siteId: sN } });
	return saveDraft(b, q.id, {
		lines: [{ recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2026-12-03', end_date: '2026-12-24', duration_min: 60, window_start: 360, window_end: 1260, preferred_start: o.start, billing_mode: 'per_visit', price_cents: price, supplies_cents: 600, token: o.token }]
	});
}

describe('quote identity and signing', () => {
	it('the first UI action creates one quote; the same client key never creates a second', async () => {
		const q1 = openQuote(b, 'client-key-0001', { title: 'Nouveau', target: { siteId: sN } });
		const q2 = openQuote(b, 'client-key-0001', { title: 'Autre titre' });
		expect(q2.id).toBe(q1.id);
		expect(q1.ref).toMatch(/^D-\d{4}-\d{4}$/);
	});
	it('the server recomputes the floor from signed route figures (50 € HT for the €50 fixture)', async () => {
		const q = await draftQuote('client-key-0002');
		expect(q.revision.lines[0].floor!.totalCostCents).toBe(4000);
		expect(q.revision.lines[0].floor!.floorCents).toBe(5000);
		expect(q.revision.floorCents).toBe(5000);
	});
	it('a tampered simulation token is refused', async () => {
		const q = openQuote(b, 'client-key-0003', { target: { siteId: sN } });
		expect(() =>
			saveDraft(b, q.id, { lines: [{ recurrence: { kind: 'once', date: '2026-12-03' }, start_date: '2026-12-03', duration_min: 60, price_cents: 5500, token: 'eyJiIjoxfQ.forged' }] })
		).toThrow(/simulation/);
	});
	it('sign twice with the first acknowledgement lost: one conversion, one confirmed contract', async () => {
		const q = await draftQuote('client-key-0004');
		const first = signQuote(b, q.id, { idempotencyKey: 'sign-attempt-0001' });
		// the response is lost: the browser retries with the same key, then the user clicks again (new key)
		const retry = signQuote(b, q.id, { idempotencyKey: 'sign-attempt-0001' });
		const again = signQuote(b, q.id, { idempotencyKey: 'sign-attempt-0002' });
		expect(retry.contractIds).toEqual(first.contractIds);
		expect(again.already).toBe(true);
		expect(one<{ n: number }>(`SELECT count(*) n FROM contract WHERE quote_id = ?`, q.id)!.n).toBe(1);
		expect(quoteView(b, q.id).status).toBe('accepted');
		// the database refuses a second contract for the same quote line, whatever the code path
		expect(() => run(`INSERT INTO contract (business_id, site_id, recurrence, start_date, duration_min, quote_id, quote_line) VALUES (?, ?, '{}', '2026-12-03', 60, ?, 'main')`, b, sN, q.id)).toThrow(/UNIQUE/);
		// clean up for the forecasts below
		run(`DELETE FROM contract WHERE quote_id = ?`, q.id);
	});
	it('a quote with no price cannot be sent or signed; an edit after sending starts a new revision', async () => {
		const q = await draftQuote('client-key-0005', null);
		expect(() => markSent(b, q.id)).toThrow(/prix/);
		expect(() => signQuote(b, q.id)).toThrow(/prix/);
		await draftQuote('client-key-0005', 6000);
		const sent = markSent(b, q.id, '2027-01-31');
		expect(sent.status).toBe('sent');
		expect(sent.revision.state).toBe('issued');
		const edited = saveDraft(b, q.id, { title: 'Nouveau (v2)' });
		expect(edited.rev).toBe(2);
		expect(edited.revisions.find((r) => r.rev === 1)!.state).toBe('issued');
		expect(listQuotes(b).find((x) => x.id === q.id)!.status).toBe('draft');
	});
	it('a sent quote past its validity date is listed as expired', async () => {
		const q = await draftQuote('client-key-0006');
		markSent(b, q.id, '2020-01-31');
		expect(listQuotes(b).find((x) => x.id === q.id)!.status).toBe('expired');
	});
});

describe('history stays stable', () => {
	it('a rate change effective 1 January leaves closed December figures intact', () => {
		const site = createSite(b, { name: 'H', address: 'h', lat: 47.205, lng: -1.59 });
		const c = createContract(b, { site_id: site, recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, start_date: '2026-12-01', duration_min: 60, price_cents: 5000 });
		upsertVisit(b, { contract_id: c, date: '2026-12-01', status: 'completed', actual_minutes: 60, actual_meters: 10000, actual_revenue_cents: 5000 });
		const decActual = actualTotals(b, '2026-12-01', '2026-12-01');
		const decPlan = planTotals(b, '2026-12-01', '2026-12-31', null, { today: '2026-12-02' }).totals;
		updateSettings(b, { hourlyValueCents: 3000 }, { effectiveFrom: '2027-01-01', reason: 'Tarif 2027' });
		updateContract(b, c, { price_cents: 5500, effective_from: '2027-01-01', reason: 'Tarif 2027' });
		expect(actualTotals(b, '2026-12-01', '2026-12-01')).toEqual(decActual);
		const after = planTotals(b, '2026-12-01', '2026-12-31', null, { today: '2026-12-02' }).totals;
		expect(after).toEqual(decPlan);
		const jan = plannedVisits(b, '2027-01-05', '2027-01-05').find((v) => v.contract.id === c)!;
		expect(jan.term.price_cents).toBe(5500);
		const janPlan = planTotals(b, '2027-01-05', '2027-01-05').totals;
		expect(janPlan.labourCents).toBeGreaterThan(0);
		// a retroactive correction needs a reason, and is audited
		expect(() => updateContract(b, c, { price_cents: 5200, effective_from: '2026-11-01' })).toThrow(/motif/);
		updateContract(b, c, { price_cents: 5200, effective_from: '2026-12-08', reason: 'Prix négocié oublié' });
		expect(one<{ n: number }>(`SELECT count(*) n FROM audit_log WHERE entity = 'contract' AND entity_id = ? AND reason = 'Prix négocié oublié'`, c)!.n).toBe(1);
		// the closed visit of 1 December keeps its frozen revenue and rates
		expect(actualTotals(b, '2026-12-01', '2026-12-01')).toEqual(decActual);
		run(`DELETE FROM contract WHERE id = ?`, c);
	});
});

describe('missing and free prices', () => {
	it('a missing price is unknown revenue, never zero; a free visit is a confirmed €0', () => {
		const s1 = createSite(b, { name: 'Sans prix', address: 'x', lat: 47.206, lng: -1.585 });
		const s2 = createSite(b, { name: 'Offert', address: 'y', lat: 47.207, lng: -1.586 });
		const before = planTotals(b, '2027-02-01', '2027-02-28').totals;
		const c1 = createContract(b, { site_id: s1, recurrence: { kind: 'weekly', weekdays: [1], intervalWeeks: 1 }, start_date: '2027-02-01', duration_min: 30, price_cents: null });
		const c2 = createContract(b, { site_id: s2, recurrence: { kind: 'once', date: '2027-02-02' }, start_date: '2027-02-02', duration_min: 30, price_cents: 0, price_status: 'free' });
		expect(() => createContract(b, { site_id: s2, recurrence: { kind: 'once', date: '2027-02-03' }, start_date: '2027-02-03', duration_min: 30, price_cents: 0 })).toThrow(/passage offert/);
		const p = planTotals(b, '2027-02-01', '2027-02-28');
		expect(p.totals.revenueCents).toBe(before.revenueCents);
		expect(p.totals.missingPriceVisits).toBe(4);
		expect(p.totals.missingPriceContracts).toBe(1);
		expect(p.totals.freeVisits).toBe(1);
		expect(p.missingPrice[0].site).toBe('Sans prix');
		run(`DELETE FROM contract WHERE id IN (?, ?)`, c1, c2);
	});
});

describe('monthly billing rules', () => {
	it('domain: full, calendar-day and scheduled-visit proration, rounding to the cent', () => {
		const sched = ['2026-12-16', '2026-12-23', '2026-12-30'];
		const full = recogniseMonth({ month: '2026-12', priceCents: 52000, rule: 'full', activeFrom: '2026-12-15', activeTo: null, scheduled: sched, nominal: 5 });
		expect(full.amountCents).toBe(52000);
		const cal = recogniseMonth({ month: '2026-12', priceCents: 52000, rule: 'calendar_days', activeFrom: '2026-12-15', activeTo: null, scheduled: sched, nominal: 5 });
		expect(cal.amountCents).toBe(28516); // 520 × 17/31 = 285.161…
		expect(cal.allocations.reduce((s, a) => s + a.cents, 0)).toBe(28516);
		const sv = recogniseMonth({ month: '2026-12', priceCents: 52000, rule: 'scheduled_visits', activeFrom: '2026-12-15', activeTo: null, scheduled: sched, nominal: 5 });
		expect(sv.amountCents).toBe(31200);
		expect(sv.allocations.map((a) => a.cents)).toEqual([10400, 10400, 10400]);
		const none = recogniseMonth({ month: '2026-08', priceCents: 52000, rule: 'calendar_days', activeFrom: '2026-01-01', activeTo: null, scheduled: [], nominal: 4 });
		expect(none.unattachedCents).toBe(52000);
	});
	it('end to end: mid-month start and stop under each rule, a skip, and exact reconciliation', () => {
		for (const [rule, start, end, expected] of [
			['full', '2027-03-10', '2027-03-24', 52000],
			['calendar_days', '2027-03-10', '2027-03-24', 25161], // 15/31
			['scheduled_visits', '2027-03-10', '2027-03-24', 20800] // 2 scheduled (10 and 24, the 17th skipped) of the 5 Wednesdays of March
		] as const) {
			const site = createSite(b, { name: `M-${rule}`, address: 'm', lat: 47.21 + Math.random() / 100, lng: -1.57 });
			const c = createContract(b, { site_id: site, recurrence: { kind: 'weekly', weekdays: [3], intervalWeeks: 1 }, start_date: start, end_date: end, duration_min: 30, billing_mode: 'monthly', price_cents: 52000, proration: rule });
			setException(b, c, { date: '2027-03-17', kind: 'skip' });
			const rec = monthlyReconciliation(b, '2027-03').find((r) => r.contractId === c)!;
			expect(rec.recognisedCents).toBe(expected);
			expect(rec.allocations.reduce((s, a) => s + (a.allocated ?? 0), 0) + rec.unattachedCents).toBe(expected);
			run(`DELETE FROM contract WHERE id = ?`, c);
		}
	});
});

describe('import duplicates are re-checked in the transaction', () => {
	it('skips a row that matches a site created since the preview, unless re-ticked', () => {
		const rows = [{ customer: 'Syndic Gamma', site: 'Gamma 1', address: '9 rue Test', lat: 47.3, lng: -1.3, geocodeStatus: 'ok', weekdays: [2], duration: 30, startDate: '2027-01-05', endDate: '2027-06-30' }];
		const r1 = commitImport(b, rows as never);
		expect(r1.sites).toBe(1);
		expect(r1.missingPrice).toBe(1);
		const r2 = commitImport(b, rows as never);
		expect(r2.sites).toBe(0);
		expect(r2.skipped[0].duplicateOf?.name).toBe('Gamma 1');
		const r3 = commitImport(b, [{ ...rows[0], allowDuplicate: true }] as never);
		expect(r3.sites).toBe(1);
		const c = one<{ start_date: string; end_date: string }>(`SELECT start_date, end_date FROM contract c JOIN site s ON s.id = c.site_id WHERE s.name = 'Gamma 1' LIMIT 1`)!;
		expect(c).toEqual({ start_date: '2027-01-05', end_date: '2027-06-30' });
	});
});

describe('scenarios keep identity, review conflicts and refuse stale baselines', () => {
	it('a price change in a scenario keeps the contract, its pinned visit and its actuals', () => {
		const cA = one<{ id: number }>(`SELECT id FROM contract WHERE site_id = ? AND scenario_id IS NULL`, sA)!.id;
		upsertVisit(b, { contract_id: cA, date: '2027-04-01', planned_start: 480, locked: true });
		upsertVisit(b, { contract_id: cA, date: '2026-11-05', status: 'completed', actual_minutes: 61 });
		const sc = createScenario(b, 'Revaloriser A');
		modifyInScenario(b, sc, cA, { price_cents: 5800 }, '2027-03-01');
		const pv = scenarioPreview(b, sc, '2027-03-01', '2027-04-30');
		expect(pv.termChanges[0].changes.price_cents).toEqual({ old: 5000, new: 5800 });
		expect(pv.lostPins).toHaveLength(0);
		const r = acceptScenario(b, sc);
		expect(r.termsApplied).toBe(1);
		expect(one(`SELECT 1 FROM visit WHERE contract_id = ? AND date = '2027-04-01' AND locked = 1`, cA)).toBeTruthy();
		expect(one(`SELECT 1 FROM visit WHERE contract_id = ? AND date = '2026-11-05' AND status = 'completed'`, cA)).toBeTruthy();
		expect(plannedVisits(b, '2027-03-04', '2027-03-04').find((v) => v.contract.id === cA)!.term.price_cents).toBe(5800);
		expect(plannedVisits(b, '2027-02-25', '2027-02-25').find((v) => v.contract.id === cA)!.term.price_cents).toBe(5000);
		expect(acceptScenario(b, sc).already).toBe(true);
	});
	it('a new conflict must be acknowledged; a pre-existing one is labelled as such', () => {
		const sc = createScenario(b, 'Trop long');
		const cB = one<{ id: number }>(`SELECT id FROM contract WHERE site_id = ? AND scenario_id IS NULL`, sB)!.id;
		modifyInScenario(b, sc, cB, { duration_min: 700, window_start: 300, window_end: 1100 }, '2027-05-06');
		const pv = scenarioPreview(b, sc, '2027-05-06', '2027-05-13');
		expect(pv.conflicts.length).toBeGreaterThan(0);
		expect(pv.days.find((d) => d.date === '2027-05-06')!.status).toBe('new_or_worsened');
		expect(() => acceptScenario(b, sc, { from: '2027-05-06', to: '2027-05-13' })).toThrow(/conflit/);
		discardScenario(b, sc);
		expect(plannedVisits(b, '2027-05-06', '2027-05-06').find((v) => v.contract.id === cB)!.term.duration_min).toBe(60);
	});
	it('a baseline edited after review refuses acceptance until re-reviewed; double acceptance is a no-op', () => {
		const sc = createScenario(b, 'Sans B');
		const cB = one<{ id: number }>(`SELECT id FROM contract WHERE site_id = ? AND scenario_id IS NULL`, sB)!.id;
		removeFromScenario(b, sc, cB, '2027-06-01');
		const reviewed = scenarioPreview(b, sc).currentVersion;
		// concurrent baseline edit
		setException(b, cB, { date: '2027-05-20', kind: 'skip' });
		expect(planVersion(b)).not.toBe(reviewed);
		expect(() => acceptScenario(b, sc, { reviewedVersion: reviewed })).toThrow(/changé/);
		const again = scenarioPreview(b, sc);
		expect(again.stale).toBe(true);
		const ok = acceptScenario(b, sc, { reviewedVersion: again.currentVersion, idempotencyKey: 'accept-key-0001' });
		const dup = acceptScenario(b, sc, { reviewedVersion: again.currentVersion, idempotencyKey: 'accept-key-0002' });
		expect(ok.ended).toBe(1);
		expect(dup.already).toBe(true);
		expect(all(`SELECT 1 FROM contract WHERE id = ? AND end_date = '2027-05-31'`, cB)).toHaveLength(1);
	});
	it('adding a quote to a scenario then signing promotes the same contract once', async () => {
		const q = await draftQuote('client-key-0007');
		const r = addQuoteToScenario(b, q.id, { scenarioName: 'Prendre N' });
		const s = signQuote(b, q.id, { idempotencyKey: 'sign-attempt-0003' });
		expect(s.contractIds).toEqual(r.contractIds);
		expect(one<{ scenario_id: number | null }>(`SELECT scenario_id FROM contract WHERE id = ?`, r.contractIds[0])!.scenario_id).toBeNull();
	});
});
