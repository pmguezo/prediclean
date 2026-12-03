// The three business profiles. One source for labels, the modules each profile shows and the
// wording that changes with it, shared by the landing page, onboarding and the connected app.
// Hiding a module is presentation only: server-side role checks never depend on the profile.

export type BusinessProfile = 'solo' | 'renfort' | 'equipe';
export const PROFILE_IDS: BusinessProfile[] = ['solo', 'renfort', 'equipe'];

export interface ProfileInfo {
	id: BusinessProfile;
	/** full label, as agreed with the owner (the median dot is intended) */
	label: string;
	/** short form for tight places; the full label stays one tap away */
	short: string;
	/** one plain line on who it is */
	who: string;
}

export const PROFILES: Record<BusinessProfile, ProfileInfo> = {
	solo: {
		id: 'solo',
		label: 'Microentrepreneur·e assurant seul·e ses tournées et chantiers',
		short: 'Seul·e',
		who: 'Vous faites vous-même tous vos passages.'
	},
	renfort: {
		id: 'renfort',
		label: 'Microentreprise ou EURL faisant appel à la sous-traitance ou à l’emploi ponctuel',
		short: 'Avec renfort',
		who: 'Vous êtes sur le terrain et confiez une partie du travail à des partenaires ou à des renforts ponctuels.'
	},
	equipe: {
		id: 'equipe',
		label: 'Entreprise de nettoyage employant plusieurs salariés',
		short: 'Avec salariés',
		who: 'Vous employez des salariés, organisés en équipes avec leurs véhicules.'
	}
};

export function isProfile(x: unknown): x is BusinessProfile {
	return x === 'solo' || x === 'renfort' || x === 'equipe';
}

/** Modules that a profile can hide. Everything else is shown to every profile. */
export type Module = 'team' | 'assignments';

export interface ModuleInfo {
	id: Module;
	label: string;
	/** pages that belong to the module (a page belongs to the longest matching prefix) */
	paths: string[];
}

export const MODULES: Record<Module, ModuleInfo> = {
	team: { id: 'team', label: 'Équipe, rôles, absences et remplacements', paths: ['/app/equipe'] },
	assignments: { id: 'assignments', label: 'Affectations et offres aux partenaires', paths: ['/app/equipe/affectations'] }
};

const HIDDEN: Record<BusinessProfile, Module[]> = {
	solo: ['team', 'assignments'],
	renfort: [],
	equipe: []
};

export function hiddenModules(p: BusinessProfile): ModuleInfo[] {
	return HIDDEN[p].map((m) => MODULES[m]);
}

/** The module a page belongs to (longest prefix wins), or null when every profile has it. */
export function moduleForPath(pathname: string): Module | null {
	let best: { m: Module; len: number } | null = null;
	for (const m of Object.values(MODULES)) {
		for (const p of m.paths) {
			if ((pathname === p || pathname.startsWith(p + '/')) && (!best || p.length > best.len)) best = { m: m.id, len: p.length };
		}
	}
	return best?.m ?? null;
}

export function isHidden(p: BusinessProfile, pathname: string): ModuleInfo | null {
	const m = moduleForPath(pathname);
	return m && HIDDEN[p].includes(m) ? MODULES[m] : null;
}

/** Words that change with the profile (« ma tournée » versus « les tournées »). */
export function wording(p: BusinessProfile) {
	const solo = p === 'solo';
	return {
		round: solo ? 'ma tournée' : p === 'renfort' ? 'ma tournée et celles de mes renforts' : 'les tournées',
		weekNav: solo ? 'Ma semaine et ma tournée' : 'Semaine et tournées',
		nearRound: solo ? 'près de ma tournée' : 'près d’une tournée',
		teamNav: p === 'renfort' ? 'Partenaires et renforts' : 'Équipe',
		assignmentsNav: p === 'renfort' ? 'Confier un passage' : 'Affectations et offres',
		moneyNav: solo ? 'Mes revenus' : p === 'renfort' ? 'Ce qui me reste' : 'Résultats',
		billingNav: solo ? 'Facturer mes clients' : 'Facturation et carnets',
		/** solo screens never say « marge » */
		margin: solo ? 'ce qui vous reste' : 'marge'
	};
}

/** What a profile change adds, hides and needs (labels only; data decisions are made on the server). */
export function profileDelta(from: BusinessProfile, to: BusinessProfile) {
	const hidesNow = new Set(HIDDEN[to]);
	const hidBefore = new Set(HIDDEN[from]);
	const adds = [...hidBefore].filter((m) => !hidesNow.has(m)).map((m) => MODULES[m].label);
	const hides = [...hidesNow].filter((m) => !hidBefore.has(m)).map((m) => MODULES[m].label);
	const extra: Record<BusinessProfile, { adds: string[]; needs: string[] }> = {
		solo: {
			adds: ['« Mes revenus » : ce qui vous reste net, après cotisations et impôt', 'Les devis disent ce que le chantier vous laisse net de l’heure'],
			needs: ['Votre statut fiscal (versement libératoire ou non, ACRE, CFE) pour calculer votre net']
		},
		renfort: {
			adds: ['« Le faire moi-même ou le confier » sur chaque devis', 'Partenaires et renforts ponctuels, offres de passages', 'Ce qui vous reste une fois les autres payés'],
			needs: ['Au moins un partenaire ou un renfort ponctuel, et comment vous le payez']
		},
		equipe: {
			adds: ['Planning par personne et par équipe', 'Masse salariale chargée et résultat par équipe'],
			needs: ['Vos salariés (ajout un par un ou import d’un tableau)', 'Vos hypothèses de masse salariale : coût horaire chargé, heures payées']
		}
	};
	return { adds: [...adds, ...extra[to].adds], hides, needs: extra[to].needs };
}
