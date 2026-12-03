import { describe, it, expect, beforeEach } from 'vitest';
import { freshDb } from './testkit.ts';
import { all, one, run } from './db/index.ts';
import { ensureExampleWorkspace } from './examples.ts';
import { currentProfile } from './profile.ts';
import { profileDataAt } from './econ.ts';
import { EXAMPLES } from '#lib/fixtures/examples.ts';
import { PROFILE_IDS } from '#lib/domain/profiles.ts';

describe('example workspaces come from the shared fixtures', () => {
	beforeEach(() => {
		freshDb();
		run(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u1', 'T', 't@exemple.invalid', 1, datetime('now'), datetime('now'))`);
	});

	for (const p of PROFILE_IDS) {
		it(`${p}: one workspace, its profile, the fixture's sites and contracts, a tax status`, () => {
			const b = ensureExampleWorkspace('u1', p, '2026-12-03');
			expect(ensureExampleWorkspace('u1', p, '2026-12-03')).toBe(b);
			const ex = EXAMPLES[p];
			expect(currentProfile(b)).toBe(p);
			expect(one<{ n: number }>(`SELECT count(*) n FROM site WHERE business_id = ?`, b)!.n).toBe(ex.sites.length + ex.prospects.length);
			expect(one<{ n: number }>(`SELECT count(*) n FROM contract WHERE business_id = ?`, b)!.n).toBe(ex.contracts.length);
			expect(all(`SELECT id FROM worker WHERE business_id = ? AND is_owner = 0`, b)).toHaveLength(ex.people.length);
			expect(profileDataAt(b, '2026-12-03').tax?.regime).toBe(ex.tax.regime);
			// nothing that looks like a real contact
			const emails = all<{ email: string | null }>(`SELECT email FROM customer WHERE business_id = ? AND email IS NOT NULL`, b);
			expect(emails.every((e) => e.email!.endsWith('.invalid'))).toBe(true);
		});
	}

	it('solo: the year already happened (past visits recorded), and the example can be reset', async () => {
		const { deleteBusiness } = await import('./workspace.ts');
		const { revenusYear } = await import('./revenus.ts');
		const b = ensureExampleWorkspace('u1', 'solo', '2026-12-03');
		expect(one<{ n: number }>(`SELECT count(*) n FROM visit WHERE business_id = ? AND status = 'completed'`, b)!.n).toBeGreaterThan(200);
		const y = revenusYear(b, '2026-12-03');
		expect(y.months.slice(0, 10).every((m) => m.revenueCents > 0)).toBe(true);
		deleteBusiness(b);
		const b2 = ensureExampleWorkspace('u1', 'solo', '2026-12-03');
		expect(one<{ n: number }>(`SELECT count(*) n FROM visit WHERE business_id = ?`, b2)!.n).toBeGreaterThan(200);
		expect(all(`SELECT id FROM business WHERE is_demo = 3`)).toHaveLength(1);
	});
});

import { caseFor, REF_DATE, bestSlot, quoteOutcome } from '#lib/landing/cases.ts';
import { econProfileAt } from './econ.ts';
import { jobEconomics } from '#lib/domain/economics.ts';
describe('landing cases and seeded workspaces give the same answer', () => {
	beforeEach(() => {
		freshDb();
		run(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u1', 'T', 't@exemple.invalid', 1, datetime('now'), datetime('now'))`);
	});
	for (const p of PROFILE_IDS) {
		it(`${p}: same economic profile, same job result`, () => {
			const b = ensureExampleWorkspace('u1', p, '2026-12-03');
			const server = econProfileAt(b, REF_DATE);
			const c = caseFor(p);
			for (const k of ['ownerTargetHourlyCents', 'turnoverChargeBp', 'vehiclePerKmCents', 'fixedPerOwnerHourCents', 'unbilledShareBp'] as const) expect([k, c.econ[k]]).toEqual([k, server[k]]);
			expect(c.econ.turnoverParts).toEqual(server.turnoverParts);
			const job = { revenueCents: 5500, ownerMinutes: 75, vehicleMeters: 4200, suppliesCents: 500 };
			expect(jobEconomics(c.econ, job)).toEqual(jobEconomics({ ...server, reserveBp: c.econ.reserveBp, ownerCompInPayroll: c.econ.ownerCompInPayroll }, job));
			const pr = c.prospects[0];
			const slot = bestSlot(c, { loc: pr.loc, label: pr.name }, 60);
			expect(slot).not.toBeNull();
			expect(quoteOutcome(c, slot!, 60, 5500).floorCents).toBeGreaterThan(0);
		});
	}
});
