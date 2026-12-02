// Milestone B — a recurring multi-line offer (twice weekly + bin duty + monthly deep clean),
// the site specification estimate and its review against closed visits.
import { beforeAll, describe, expect, it } from 'vitest';
import { freshDb, newBusiness, overrides } from './testkit.ts';
import { all, run } from './db/index.ts';
import { createContract, createSite } from './records.ts';
import { checkRecurring, simulate } from './simulate.ts';
import { openQuote, saveDraft, signQuote } from './quotes.ts';
import { plannedVisits } from './round.ts';
import { getSpec, saveSpec } from './specs.ts';
import { estimateDuration } from '#lib/domain/scope.ts';

const HOME = { lat: 47.2, lng: -1.6 };
const A = { lat: 47.21, lng: -1.58 };
const N = { lat: 47.215, lng: -1.565 };
let b = 0, sN = 0;

beforeAll(() => {
	freshDb();
	b = newBusiness();
	overrides(b, [[HOME, A, 10, 6], [A, N, 8, 5], [HOME, N, 14, 9]]);
	const sA = createSite(b, { name: 'A', address: 'a', ...A });
	sN = createSite(b, { name: 'Résidence N', address: 'n', ...N });
	createContract(b, { site_id: sA, recurrence: { kind: 'weekly', weekdays: [1, 4], intervalWeeks: 1 }, start_date: '2026-11-02', duration_min: 60, window_start: 480, window_end: 720, price_cents: 5000 });
});

describe('recurring multi-line offer', () => {
	it('verifies each line over real dates and signs one contract per line', async () => {
		const sim = await simulate(b, { siteId: sN, durationMin: 45, windowStart: 420, windowEnd: 1140, from: '2027-01-04', to: '2027-01-04' });
		const main = await checkRecurring(b, { siteId: sN, durationMin: 45, windowStart: 420, windowEnd: 1140, from: '2027-01-04', to: '2027-01-04', recurrence: { kind: 'weekly', weekdays: [1, 4], intervalWeeks: 1 }, startDate: '2027-01-04', horizonWeeks: 8 });
		const bins = await checkRecurring(b, { siteId: sN, durationMin: 15, windowStart: 450, windowEnd: 495, fixedStart: 450, from: '2027-01-04', to: '2027-01-04', recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, startDate: '2027-01-04', horizonWeeks: 8 });
		const deep = await checkRecurring(b, { siteId: sN, durationMin: 120, windowStart: 420, windowEnd: 1140, from: '2027-01-04', to: '2027-01-04', recurrence: { kind: 'monthly_nth', nth: 1, weekday: 3 }, startDate: '2027-01-04', horizonWeeks: 26 });
		expect(main.occurrences).toHaveLength(16);
		expect(main.token).toBeTruthy();
		expect(deep.occurrences.length).toBeGreaterThanOrEqual(6);
		expect(deep.expensive).not.toBeNull();
		const q = openQuote(b, 'client-key-week-0001', { title: 'Résidence N', target: { siteId: sN } });
		const saved = saveDraft(b, q.id, {
			lines: [
				{ key: 'main', recurrence: { kind: 'weekly', weekdays: [1, 4], intervalWeeks: 1 }, start_date: '2027-01-04', duration_min: 45, window_start: 420, window_end: 1140, price_cents: 4500, token: main.token },
				{ key: 'bins', label: 'Sortie des conteneurs', recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, start_date: '2027-01-04', duration_min: 15, window_start: 450, window_end: 495, fixed_start: 450, price_cents: 1200, supplies_cents: 0, token: bins.token },
				{ key: 'deep', label: 'Nettoyage approfondi', recurrence: { kind: 'monthly_nth', nth: 1, weekday: 3 }, start_date: '2027-01-04', duration_min: 120, window_start: 420, window_end: 1140, price_cents: 15000, token: deep.token }
			]
		});
		expect(saved.revision.lines.map((l) => l.floor?.floorCents ?? null).every((f) => f !== null && f > 0)).toBe(true);
		void sim;
		const r = signQuote(b, q.id, { idempotencyKey: 'sign-week-0001' });
		expect(r.contractIds).toHaveLength(3);
		const jan = plannedVisits(b, '2027-01-04', '2027-01-31').filter((v) => v.contract.site_id === sN);
		// 8 main (Mon+Thu over 4 weeks), 4 bins (Tuesdays), 1 deep (first Wednesday)
		expect(jan.filter((v) => v.contract.quote_line === 'main')).toHaveLength(8);
		expect(jan.filter((v) => v.contract.quote_line === 'bins')).toHaveLength(4);
		expect(jan.filter((v) => v.contract.quote_line === 'deep').map((v) => v.date)).toEqual(['2027-01-06']);
	});
});

describe('site specification', () => {
	it('derives a duration range from quantities and generates tasks', () => {
		const e = estimateDuration({ hall_m2: 40, stairs_flights: 8, lifts: 1, bin_rooms: 1, setup_min: 5 });
		// low 10 + 16 + 4 + 5 + 5 = 40 → 40 ; high 14 + 24 + 6 + 8 + 5 = 57 → 55
		expect([e.low, e.high]).toEqual([40, 55]);
		const s = saveSpec(b, sN, { quantities: { hall_m2: 40, stairs_flights: 8, lifts: 1, bin_rooms: 1, setup_min: 5 } });
		expect(s.version).toBe(1);
		expect(s.spec.tasks.length).toBe(4);
	});
	it('suggests a review when closed visits fall outside the estimate', () => {
		const c = all<{ id: number }>(`SELECT id FROM contract WHERE site_id = ? AND quote_line = 'main'`, sN)[0].id;
		for (const d of ['2027-01-04', '2027-01-07', '2027-01-11']) run(`INSERT INTO visit (business_id, contract_id, date, status, actual_minutes) VALUES (?, ?, ?, 'completed', 75)`, b, c, d);
		const g = getSpec(b, sN);
		expect(g.review?.outside).toBe(true);
		expect(g.review?.suggestion).toBe(75);
	});
});

describe('documents', () => {
	it('produces a devis PDF only from an issued revision, and a cahier des charges', async () => {
		const { quotePdf, specPdf } = await import('./pdf.ts');
		const { markSent, openQuote: open, saveDraft: save } = await import('./quotes.ts');
		const q = open(b, 'client-key-week-0002', { title: 'Résidence N', target: { siteId: sN } });
		save(b, q.id, { lines: [{ recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, start_date: '2027-02-04', duration_min: 45, price_cents: 4500 }] });
		await expect(quotePdf(b, q.id)).rejects.toThrow(/émise/);
		markSent(b, q.id, '2027-03-01');
		const d = await quotePdf(b, q.id);
		expect(d.pdf.subarray(0, 5).toString()).toBe('%PDF-');
		expect(d.pdf.length).toBeGreaterThan(1500);
		const c = await specPdf(b, q.id);
		expect(c.pdf.subarray(0, 5).toString()).toBe('%PDF-');
	});
});
