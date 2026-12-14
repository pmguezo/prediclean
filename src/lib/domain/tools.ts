// Modular toolkit ("boîte à outils"): users activate only the tools they need.
// Presentation and navigation only — never security. Direct URLs always stay reachable
// with a one-click prompt to enable the tool; disabling a tool never deletes any data.

export type ToolId = 'tournee' | 'prospection' | 'devis' | 'suivi' | 'scenarios';

export const TOOL_IDS: ToolId[] = ['tournee', 'prospection', 'devis', 'suivi', 'scenarios'];

/** Calm starting toolkit proposed to new accounts (adjustable in one click at any time). */
export const DEFAULT_NEW_TOOLS: ToolId[] = ['tournee', 'prospection', 'devis'];

export interface ToolInfo {
	id: ToolId;
	label: string;
	short: string;
	description: string;
	cta: string;
	href: string;
	/** URL prefixes belonging to this tool (longest prefix wins). */
	paths: string[];
	/** Quick-start bundle suggestion for onboarding. */
	recommended: boolean;
}

export const TOOLS: Record<ToolId, ToolInfo> = {
	tournee: {
		id: 'tournee',
		label: 'Tournée & planning',
		short: 'Tournée',
		description: 'Composer votre tournée à la volée, voir vos trajets sur la carte, suivre votre journée et gérer vos clients.',
		cta: 'Ouvrir ma tournée',
		href: '/app/tournee',
		paths: ['/app/aujourdhui', '/app/cloture', '/app/tournee', '/app/planning', '/app/clients', '/app/sites', '/app/import'],
		recommended: true
	},
	prospection: {
		id: 'prospection',
		label: 'Carte & prospection',
		short: 'Carte',
		description: 'Repérer les copropriétés (avec syndic pro), bureaux et décideurs autour de vous, trouver leurs coordonnées et suivre vos contacts.',
		cta: 'Chercher sur la carte',
		href: '/app/carte',
		paths: ['/app/carte', '/app/prospects', '/app/modeles'],
		recommended: true
	},
	devis: {
		id: 'devis',
		label: 'Devis & prix minimum',
		short: 'Devis',
		description: 'Trouver le meilleur créneau pour un chantier, calculer un prix minimum rentable et générer vos devis PDF.',
		cta: 'Simuler un devis',
		href: '/app/simuler',
		paths: ['/app/simuler', '/app/devis'],
		recommended: true
	},
	suivi: {
		id: 'suivi',
		label: 'Revenus, facturation & trésorerie',
		short: 'Revenus',
		description: 'Estimer ce qu’il vous reste net, suivre vos factures, carnets de passage, encaissements et la rentabilité de vos contrats.',
		cta: 'Voir mes revenus',
		href: '/app/pilotage',
		paths: ['/app/pilotage', '/app/pilotage/tresorerie', '/app/pilotage/portefeuille', '/app/pilotage/facturation', '/app/pilotage/hypotheses', '/app/previsions'],
		recommended: false
	},
	scenarios: {
		id: 'scenarios',
		label: 'Scénarios « Et si… ? »',
		short: 'Scénarios',
		description: 'Tester une décision avant de l’appliquer : revaloriser un contrat, déplacer un jour, prendre un chantier ou perdre un client.',
		cta: 'Tester une décision',
		href: '/app/pilotage/scenarios',
		paths: ['/app/pilotage/scenarios'],
		recommended: false
	}
};

export function isToolId(x: unknown): x is ToolId {
	return typeof x === 'string' && (TOOL_IDS as string[]).includes(x);
}

/**
 * Parse `settings.enabled_tools`.
 * NULL means legacy/unconfigured workspace → all tools enabled (no surprise regressions on upgrade).
 */
export function parseEnabledTools(raw: string | null | undefined): ToolId[] {
	if (!raw) return [...TOOL_IDS];
	try {
		const arr = JSON.parse(raw);
		if (!Array.isArray(arr)) return [...TOOL_IDS];
		const clean = [...new Set(arr.filter(isToolId))];
		return clean.length > 0 ? clean : [...DEFAULT_NEW_TOOLS];
	} catch {
		return [...TOOL_IDS];
	}
}

/** Which tool owns a given `/app/...` pathname (longest matching prefix wins), or null for core pages. */
export function toolForPath(pathname: string): ToolId | null {
	let best: { id: ToolId; len: number } | null = null;
	for (const tool of Object.values(TOOLS)) {
		for (const p of tool.paths) {
			if ((pathname === p || pathname.startsWith(p + '/')) && (!best || p.length > best.len)) {
				best = { id: tool.id, len: p.length };
			}
		}
	}
	return best?.id ?? null;
}

export function isToolEnabled(enabled: ToolId[], tool: ToolId): boolean {
	return enabled.includes(tool);
}
