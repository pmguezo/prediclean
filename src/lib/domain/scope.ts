// Short service specification ("cahier des charges") per site and an editable duration range
// derived from visible quantities and productivity assumptions. The lot count of a copropriété
// is only a clue: it never determines labour by itself.

export type ScopeKey =
	| 'hall_m2'
	| 'corridor_m2'
	| 'office_m2'
	| 'stairs_flights'
	| 'landings'
	| 'glass_m2'
	| 'lifts'
	| 'bins'
	| 'bin_rooms'
	| 'parking_m2'
	| 'sanitary'
	| 'kitchen'
	| 'setup_min';

export interface ScopeItemDef {
	key: ScopeKey;
	label: string;
	unit: string;
	/** default productivity in minutes per unit (low, high) */
	low: number;
	high: number;
	task: string;
}

export const SCOPE_ITEMS: ScopeItemDef[] = [
	{ key: 'hall_m2', label: 'Hall d’entrée', unit: 'm²', low: 0.25, high: 0.35, task: 'Hall : aspiration, lavage des sols, dépoussiérage des boîtes aux lettres' },
	{ key: 'corridor_m2', label: 'Couloirs et paliers (surface)', unit: 'm²', low: 0.2, high: 0.3, task: 'Couloirs : balayage humide et lavage' },
	{ key: 'office_m2', label: 'Bureaux', unit: 'm²', low: 0.12, high: 0.2, task: 'Bureaux : vidage des corbeilles, dépoussiérage, aspiration' },
	{ key: 'stairs_flights', label: 'Volées d’escalier', unit: 'volées', low: 2, high: 3, task: 'Escaliers : balayage, lavage des marches, essuyage des rampes' },
	{ key: 'landings', label: 'Paliers d’étage', unit: 'paliers', low: 2, high: 3, task: 'Paliers : lavage, portes palières' },
	{ key: 'glass_m2', label: 'Vitrerie accessible (portes, vitres basses)', unit: 'm²', low: 0.8, high: 1.2, task: 'Vitrerie : portes vitrées et vitres basses' },
	{ key: 'lifts', label: 'Ascenseurs', unit: 'cabines', low: 4, high: 6, task: 'Ascenseur : sol, parois, miroir, boutons' },
	{ key: 'bins', label: 'Conteneurs à sortir et rentrer', unit: 'bacs', low: 1, high: 2, task: 'Sortie et rentrée des conteneurs' },
	{ key: 'bin_rooms', label: 'Locaux poubelles', unit: 'locaux', low: 5, high: 8, task: 'Local poubelles : lavage et désinfection' },
	{ key: 'parking_m2', label: 'Parking ou cour', unit: 'm²', low: 0.03, high: 0.05, task: 'Parking / cour : balayage, ramassage des déchets' },
	{ key: 'sanitary', label: 'Sanitaires', unit: 'blocs', low: 5, high: 8, task: 'Sanitaires : nettoyage, désinfection, réapprovisionnement' },
	{ key: 'kitchen', label: 'Coin cuisine', unit: 'coins', low: 8, high: 12, task: 'Coin cuisine : plans de travail, évier, électroménager extérieur' },
	{ key: 'setup_min', label: 'Accès, mise en place, rangement', unit: 'min', low: 1, high: 1, task: '' }
];

export interface PeriodicTask {
	label: string;
	every: string;
	minutes: number;
}

export interface SiteSpec {
	quantities: Partial<Record<ScopeKey, number>>;
	/** generated from quantities, editable */
	tasks: { label: string; every?: string | null }[];
	periodic: PeriodicTask[];
	exclusions: string;
	notes: string;
}

export type Productivity = Partial<Record<ScopeKey, { low: number; high: number }>>;

export interface DurationEstimate {
	low: number;
	high: number;
	typical: number;
	lines: { key: ScopeKey; label: string; qty: number; unit: string; low: number; high: number }[];
	explanation: string;
}

/** Duration range for one regular visit: Σ quantity × minutes per unit (low/high), rounded to 5 min. */
export function estimateDuration(q: SiteSpec['quantities'], prod: Productivity = {}): DurationEstimate {
	const lines: DurationEstimate['lines'] = [];
	for (const def of SCOPE_ITEMS) {
		const qty = Number(q[def.key] ?? 0);
		if (!(qty > 0)) continue;
		const p = prod[def.key] ?? def;
		lines.push({ key: def.key, label: def.label, qty, unit: def.unit, low: qty * p.low, high: qty * p.high });
	}
	const r5 = (x: number) => Math.max(5, Math.round(x / 5) * 5);
	const lo = lines.reduce((s, l) => s + l.low, 0);
	const hi = lines.reduce((s, l) => s + l.high, 0);
	return {
		low: lines.length ? r5(lo) : 0,
		high: lines.length ? r5(hi) : 0,
		typical: lines.length ? r5((lo + hi) / 2) : 0,
		lines,
		explanation: lines.length
			? `Somme des quantités × temps unitaires (hypothèses de productivité modifiables), arrondie à 5 min : ${r5(lo)} à ${r5(hi)} min.`
			: 'Renseignez au moins une surface ou un équipement.'
	};
}

/** Task list generated from the quantities (the owner can edit it afterwards). */
export function tasksFromQuantities(q: SiteSpec['quantities']): SiteSpec['tasks'] {
	return SCOPE_ITEMS.filter((d) => d.task && Number(q[d.key] ?? 0) > 0).map((d) => ({ label: d.task, every: null }));
}

/** Compare the estimate with closed visits: suggest a reviewed duration when they differ. */
export function reviewAgainstActuals(estimate: { low: number; high: number; typical: number }, actualMinutes: number[]) {
	const xs = actualMinutes.filter((x) => x > 0);
	if (xs.length < 3) return null;
	const sorted = [...xs].sort((a, b) => a - b);
	const median = sorted[Math.floor(sorted.length / 2)];
	const outside = median < estimate.low || median > estimate.high;
	return {
		count: xs.length,
		median,
		outside,
		suggestion: outside ? Math.round(median / 5) * 5 : null,
		message: outside
			? `Vos ${xs.length} derniers passages relevés durent ${median} min (médiane), hors de l’estimation ${estimate.low}–${estimate.high} min : revoyez les quantités ou la durée.`
			: `Vos ${xs.length} derniers passages relevés (médiane ${median} min) confirment l’estimation.`
	};
}
