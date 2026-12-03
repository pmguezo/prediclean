// Example workspaces, one per profile, seeded from the shared fixtures. They never share records
// with the tester's real workspace (different business_id everywhere).
import { ensureExampleWorkspace, seedExample } from './examples.ts';
import { EXAMPLES } from '#lib/fixtures/examples.ts';
import { todayParis } from '#lib/domain/dates.ts';

export const DEMO_PREFIX = 'Exemple';

/** renfort: an owner who works on site and hands part of the work over (v2 « Essayer l’exemple »). */
export function ensureDemoWorkspace(userId: string): number {
	return ensureExampleWorkspace(userId, 'renfort');
}

/** equipe: the 20-person company. */
export function ensureTeamDemoWorkspace(userId: string): number {
	return ensureExampleWorkspace(userId, 'equipe');
}

/** solo: a micro-entrepreneur who does every visit personally. */
export function ensureSoloDemoWorkspace(userId: string): number {
	return ensureExampleWorkspace(userId, 'solo');
}

/** Dev helper: the renfort example's round in an existing business. */
export function seedDemoRound(b: number, today = todayParis()) {
	seedExample(b, EXAMPLES.renfort, { today });
}
