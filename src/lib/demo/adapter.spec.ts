import { describe, expect, it } from 'vitest';
import { COPROS, absenceOptions, draftFor, monthOutcome, simulateSlot } from './adapter.ts';

describe('landing demo adapter (fictional data, same engines)', () => {
	it('finds a Thursday slot for each example building with three prices', () => {
		for (const c of COPROS) {
			const s = simulateSlot(c)!;
			expect(s).not.toBeNull();
			expect(s.floorCents).toBeGreaterThan(0);
			expect(s.prices.work.reservePriceCents).toBe(s.floorCents);
			const m = monthOutcome(s, s.floorCents + 500, c.duration);
			expect(m.after.revenue - m.before.revenue).toBe((s.floorCents + 500) * 4);
		}
	});
	it('the draft mentions a nearby round only when the slot exists, and never sends anything', () => {
		const d = draftFor(COPROS[0], simulateSlot(COPROS[0]), 5500);
		expect(d.body).toMatch(/Je passe déjà chaque jeudi/);
		expect(draftFor(COPROS[0], null, null).body).toMatch(/\{\{passage_proche\}\}/);
	});
	it('the absence story gives two options and a switching price', () => {
		const o = absenceOptions();
		expect(o.a.minutes).toBeGreaterThan(135);
		expect(o.b.partnerCents).toBe(9600);
		expect(o.switchingCents).toBeGreaterThan(0);
	});
});
