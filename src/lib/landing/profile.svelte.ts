// One shared profile choice for the whole landing page. Every showcase derives its data, steps
// and words from it; changing it brings each showcase back to its step 1 (through `epoch`).
// It survives a reload (localStorage, read again by onboarding) and can live in the URL (?profil=).
import { isProfile, type BusinessProfile } from '#lib/domain/profiles.ts';

const KEY = 'prediclean:profil';

class LandingProfile {
	current = $state<BusinessProfile | null>(null);
	/** bumps on every change: showcases reset to step 1 */
	epoch = $state(0);
	/** a building picked in one showcase and reused by the next ones */
	prospect = $state<string | null>(null);

	init() {
		if (typeof window === 'undefined') return;
		const fromUrl = new URL(window.location.href).searchParams.get('profil');
		let stored: string | null = null;
		try {
			stored = localStorage.getItem(KEY);
		} catch {
			/* private mode */
		}
		const p = isProfile(fromUrl) ? fromUrl : isProfile(stored) ? stored : null;
		if (p) this.current = p;
	}

	set(p: BusinessProfile) {
		if (this.current === p) return;
		this.current = p;
		this.prospect = null;
		this.epoch++;
		try {
			localStorage.setItem(KEY, p);
		} catch {
			/* private mode */
		}
		const u = new URL(window.location.href);
		u.searchParams.set('profil', p);
		history.replaceState(history.state, '', u);
	}
}

export const landing = new LandingProfile();
