// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		interface Locals {
			user: { id: string; email: string; name: string } | null;
			sessionId: string | null;
			businessId: number | null;
			isDemo: boolean;
			realBusinessId: number | null;
			demoBusinessId: number | null;
			/** role in the current workspace: owner, planner, employee, subcontractor */
			role: 'owner' | 'planner' | 'employee' | 'subcontractor';
			/** the person (worker row) this user is, in the current workspace */
			workerId: number | null;
			/** profile of the current workspace (presentation and defaults only, never security) */
			profile: import('#lib/domain/profiles.ts').BusinessProfile;
			profileStatus: 'unset' | 'proposed' | 'confirmed';
		}
		interface Error {
			message: string;
		}
	}
}

export {};
