import { describe, it, expect, beforeEach } from 'vitest';
import { freshDb, newBusiness } from './testkit.ts';
import { all, one, run } from './db/index.ts';
import { applySwitch, currentProfile, planSwitch, profileAt, profileState, setInitialProfile } from './profile.ts';
import { createContract, createCustomer, createSite } from './records.ts';
import { plannedVisits } from './round.ts';
import { addDays, todayParis } from '#lib/domain/dates.ts';
import { isHidden, moduleForPath } from '#lib/domain/profiles.ts';

function companyWithThree() {
	const b = newBusiness('Société');
	const people = ['A', 'B', 'C'].map((n) => Number(run(`INSERT INTO worker (business_id, name, is_owner, kind, hourly_cost_cents) VALUES (?, ?, 0, 'employee', 2000)`, b, `Salarié ${n}`).lastInsertRowid));
	const cust = createCustomer(b, { name: 'Syndic test', kind: 'syndic' });
	const site = createSite(b, { customer_id: cust, name: 'Résidence', address: 'x', lat: 47.21, lng: -1.55 });
	const start = addDays(todayParis(), -7);
	const contracts = people.map((w) => {
		const c = createContract(b, { site_id: site, recurrence: { kind: 'weekly', weekdays: [1, 2, 3, 4, 5], intervalWeeks: 1 }, start_date: start, duration_min: 60, window_start: 480, window_end: 1080, price_cents: 5000 });
		run(`UPDATE contract_term SET worker_id = ? WHERE contract_id = ?`, w, c);
		run(`UPDATE contract SET worker_id = ? WHERE id = ?`, w, c);
		return c;
	});
	setInitialProfile(b, 'equipe', { source: 'onboarding' });
	return { b, people, contracts };
}

describe('profiles', () => {
	beforeEach(() => freshDb());

	it('maps pages to modules and hides team pages for a solo only', () => {
		expect(moduleForPath('/app/equipe/affectations')).toBe('assignments');
		expect(moduleForPath('/app/equipe')).toBe('team');
		expect(moduleForPath('/app/devis')).toBeNull();
		expect(isHidden('solo', '/app/equipe')?.id).toBe('team');
		expect(isHidden('renfort', '/app/equipe')).toBeNull();
	});

	it('starts unset and records the first choice for the whole history', () => {
		const b = newBusiness();
		expect(profileState(b).status).toBe('unset');
		setInitialProfile(b, 'solo', { source: 'onboarding' });
		expect(profileState(b)).toMatchObject({ profile: 'solo', status: 'confirmed' });
		expect(profileAt(b, '2020-01-01')).toBe('solo');
	});

	it('equipe → solo: archive 3 people and reassign their future visits to the owner, nothing deleted', () => {
		const { b, people } = companyWithThree();
		const from = addDays(todayParis(), 1);
		const plan = planSwitch(b, 'solo', from);
		expect(plan.items.filter((i) => i.kind === 'person')).toHaveLength(3);
		expect(plan.items.every((i) => i.default === 'archive_reassign')).toBe(true);
		expect(plan.orphansWithDefaults).toBe(0);
		expect(plan.hides.length).toBeGreaterThan(0);
		const before = plannedVisits(b, todayParis(), todayParis()).map((v) => v.workerId);
		applySwitch(b, 'solo', [], { effectiveFrom: from });
		expect(currentProfile(b)).toBe('solo');
		expect(profileAt(b, todayParis())).toBe('equipe');
		expect(profileAt(b, from)).toBe('solo');
		// nothing deleted, people archived
		expect(all(`SELECT id FROM worker WHERE business_id = ? AND kind = 'employee'`, b)).toHaveLength(3);
		expect(all(`SELECT id FROM worker WHERE business_id = ? AND active = 1 AND kind = 'employee'`, b)).toHaveLength(0);
		// the past keeps its assignee, the future goes to the owner
		const owner = one<{ id: number }>(`SELECT id FROM worker WHERE business_id = ? AND is_owner = 1`, b)!.id;
		expect(plannedVisits(b, todayParis(), todayParis()).map((v) => v.workerId)).toEqual(before);
		const future = plannedVisits(b, from, addDays(from, 13));
		expect(future.length).toBeGreaterThan(0);
		expect(future.every((v) => v.workerId === owner)).toBe(true);
		void people;
	});

	it('refuses a switch that leaves future visits with nobody unless confirmed', () => {
		const { b } = companyWithThree();
		const from = addDays(todayParis(), 1);
		const plan = planSwitch(b, 'solo', from);
		const choices = plan.items.map((i) => ({ key: i.key, action: 'archive_unassigned' as const }));
		expect(() => applySwitch(b, 'solo', choices, { effectiveFrom: from })).toThrow(/sans personne/);
		expect(currentProfile(b)).toBe('equipe');
		applySwitch(b, 'solo', choices, { effectiveFrom: from, acceptOrphans: true });
		expect(currentProfile(b)).toBe('solo');
	});

	it('switching back restores the people and gives them their visits back', () => {
		const { b, people } = companyWithThree();
		const d1 = addDays(todayParis(), 1);
		applySwitch(b, 'solo', [], { effectiveFrom: d1 });
		const d2 = addDays(todayParis(), 8);
		const plan = planSwitch(b, 'equipe', d2);
		const restore = plan.items.find((i) => i.kind === 'restore');
		expect(restore?.default).toBe('restore');
		applySwitch(b, 'equipe', [], { effectiveFrom: d2 });
		expect(all(`SELECT id FROM worker WHERE business_id = ? AND active = 1 AND kind = 'employee'`, b)).toHaveLength(3);
		const later = plannedVisits(b, d2, addDays(d2, 6));
		expect(new Set(later.map((v) => v.workerId))).toEqual(new Set(people));
	});

	it('equipe → renfort keeps employees as occasional help by default', () => {
		const { b } = companyWithThree();
		const plan = planSwitch(b, 'renfort');
		expect(plan.items.every((i) => i.default === 'occasional')).toBe(true);
		applySwitch(b, 'renfort', []);
		expect(all(`SELECT id FROM worker WHERE business_id = ? AND occasional = 1`, b)).toHaveLength(3);
	});

	it('solo → equipe asks for a first person', () => {
		const b = newBusiness();
		setInitialProfile(b, 'solo', { source: 'onboarding' });
		const plan = planSwitch(b, 'equipe');
		expect(plan.items.some((i) => i.key === 'need:people')).toBe(true);
		expect(plan.needs.join(' ')).toMatch(/salariés/);
	});
});

import { markStep, onboardingState } from './onboarding.ts';
describe('onboarding', () => {
	beforeEach(() => freshDb());
	it('asks the profile first, then only what that profile needs; skipped steps stay « à compléter »', () => {
		const b = newBusiness();
		run(`UPDATE settings SET onboarded = 0 WHERE business_id = ?`, b);
		expect(onboardingState(b).next).toBe('profil');
		expect(() => markStep(b, 'profil', 'skip')).toThrow();
		setInitialProfile(b, 'renfort', { source: 'onboarding' });
		markStep(b, 'profil', 'done');
		expect(onboardingState(b).steps.map((s) => s.id)).toEqual(['profil', 'journee', 'statut', 'objectif', 'renfort']);
		markStep(b, 'journee', 'done');
		markStep(b, 'statut', 'skip');
		markStep(b, 'objectif', 'done');
		const st = markStep(b, 'renfort', 'skip');
		expect(st.onboarded).toBe(true);
		expect(st.todo.map((t) => t.id)).toEqual(['statut', 'renfort']);
		expect(markStep(b, 'statut', 'done').todo.map((t) => t.id)).toEqual(['renfort']);
	});
});
