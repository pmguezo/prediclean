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
		}
		interface Error {
			message: string;
		}
	}
}

export {};
