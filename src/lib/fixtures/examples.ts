// The three example businesses, one per profile. Single source for the seeded example workspaces
// (after login) and the landing-page showcases (in the browser), so they cannot drift apart.
// Everything here is fictional: names end with « (exemple) » or « (fictif) », addresses are
// imaginary street names on real neighbourhood coordinates, e-mails use the .invalid domain.
import type { BusinessProfile } from '#lib/domain/profiles.ts';
import type { TaxSetup } from '#lib/domain/economics.ts';

export interface ExPlace {
	label: string;
	lat: number;
	lng: number;
}

export interface ExBuyer {
	key: string;
	name: string;
	kind: 'syndic' | 'entreprise';
	address: string;
	lat: number;
	lng: number;
	email: string | null;
}

export interface ExSite {
	key: string;
	buyer: string;
	name: string;
	address: string;
	lat: number;
	lng: number;
	lots?: number;
}

export interface ExContract {
	site: string;
	label?: string;
	recurrence: { kind: 'weekly'; weekdays: number[]; intervalWeeks: number } | { kind: 'monthly_nth'; nth: number; weekday: number };
	duration: number;
	windowStart: number;
	windowEnd: number;
	fixedStart?: number;
	preferredStart?: number;
	billing: 'per_visit' | 'monthly';
	priceCents: number;
	suppliesCents?: number;
	proration?: 'full' | 'calendar_days';
	/** who does it: a person key, a crew key, or the owner when absent */
	person?: string;
	crew?: string;
}

export interface ExPerson {
	key: string;
	name: string;
	kind: 'employee' | 'subcontractor';
	occasional?: boolean;
	hourlyCostCents?: number;
	paidHoursWeek?: number;
	canDrive?: boolean;
	visitRateCents?: number;
	coordinationMin?: number;
	/** weekdays and hours available (minutes since midnight) */
	days?: number[];
	start?: number;
	end?: number;
	/** home base (drawn by the generator for the company) */
	home?: [number, number];
	skills?: string[];
	/** split shift (early morning and evening) */
	split?: boolean;
}

export interface ExCrew {
	key: string;
	name: string;
	members: string[];
	driver: string;
	vehicle: string;
}

export interface ExampleBusiness {
	profile: BusinessProfile;
	/** workspace name, and the owner as a person */
	name: string;
	owner: string;
	/** is_demo code of the seeded workspace */
	demoCode: 1 | 2 | 3;
	home: ExPlace;
	workingDays: number[];
	dayStart: number;
	dayEnd: number;
	hourlyValueCents: number;
	targetMarginBp: number;
	defaultSuppliesCents: number;
	vehiclePerKmCents: number;
	unbillableShareBp: number;
	tax: Partial<TaxSetup>;
	buyers: ExBuyer[];
	sites: ExSite[];
	contracts: ExContract[];
	people: ExPerson[];
	crews: ExCrew[];
	/** buildings to prospect (no contract yet) */
	prospects: ExSite[];
	/** message signature on the landing page */
	signature: string;
	intro: string;
}

// ------------------------------------------------------------------------------------- solo

const SOLO: ExampleBusiness = {
	profile: 'solo',
	name: 'Nadia, entretien de parties communes (exemple)',
	owner: 'Nadia (exemple)',
	demoCode: 3,
	home: { label: 'Domicile (exemple) – Nantes, Saint-Jacques', lat: 47.2027, lng: -1.5497 },
	workingDays: [1, 2, 3, 4, 5],
	dayStart: 390,
	dayEnd: 1080,
	hourlyValueCents: 2000,
	targetMarginBp: 1000,
	defaultSuppliesCents: 500,
	vehiclePerKmCents: 38,
	unbillableShareBp: 2000,
	tax: { regime: 'micro', registration: 'artisan', versementLiberatoire: true, acre: false, activityStart: '2023-04-03', cfeAnnualCents: 42_000, insuranceAnnualCents: 38_000, otherFixedAnnualCents: 60_000, netHourlyGoalCents: 1600 },
	buyers: [
		{ key: 'sud', name: 'Cabinet Exemple Sud-Loire (fictif)', kind: 'syndic', address: '3 place Imaginaire, 44200 Nantes', lat: 47.2071, lng: -1.5512, email: 'contact@exemple.invalid' },
		{ key: 'gare', name: 'Société Exemple Services (fictive)', kind: 'entreprise', address: '8 rue Inventée, 44200 Nantes', lat: 47.2118, lng: -1.5423, email: null }
	],
	sites: [
		{ key: 'acacias', buyer: 'sud', name: 'Résidence Les Acacias (exemple)', address: 'Rue Fictive des Acacias, 44200 Nantes', lat: 47.2052, lng: -1.5534, lots: 22 },
		{ key: 'belvedere', buyer: 'sud', name: 'Copropriété Le Belvédère (exemple)', address: 'Allée Imaginaire du Belvédère, 44200 Nantes', lat: 47.201, lng: -1.5601, lots: 30 },
		{ key: 'garesud', buyer: 'gare', name: 'Bureaux Gare Sud (exemple)', address: '8 rue Inventée, 44200 Nantes', lat: 47.2118, lng: -1.5423 },
		{ key: 'mauves', buyer: 'sud', name: 'Résidence Les Mauves (exemple)', address: 'Quai Fictif des Mauves, 44200 Nantes', lat: 47.2085, lng: -1.528, lots: 40 },
		{ key: 'vignes', buyer: 'sud', name: 'Le Clos des Vignes (exemple)', address: 'Rue Imaginaire des Vignes, 44400 Rezé', lat: 47.195, lng: -1.545, lots: 16 }
	],
	contracts: [
		{ site: 'acacias', recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, duration: 60, windowStart: 480, windowEnd: 720, preferredStart: 480, billing: 'per_visit', priceCents: 4800 },
		{ site: 'belvedere', recurrence: { kind: 'weekly', weekdays: [2, 5], intervalWeeks: 1 }, duration: 45, windowStart: 540, windowEnd: 1020, billing: 'per_visit', priceCents: 3800 },
		{ site: 'garesud', label: 'Bureaux, tôt le matin', recurrence: { kind: 'weekly', weekdays: [1, 3, 5], intervalWeeks: 1 }, duration: 60, windowStart: 390, windowEnd: 510, fixedStart: 390, billing: 'monthly', priceCents: 48_000, suppliesCents: 400 },
		{ site: 'mauves', recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, duration: 90, windowStart: 480, windowEnd: 1020, billing: 'per_visit', priceCents: 7000 },
		{ site: 'vignes', recurrence: { kind: 'weekly', weekdays: [3], intervalWeeks: 1 }, duration: 60, windowStart: 540, windowEnd: 1020, billing: 'per_visit', priceCents: 5000 },
		{ site: 'vignes', label: 'Sortie des conteneurs', recurrence: { kind: 'weekly', weekdays: [1], intervalWeeks: 1 }, duration: 15, windowStart: 420, windowEnd: 450, fixedStart: 420, billing: 'per_visit', priceCents: 1200, suppliesCents: 0 }
	],
	people: [],
	crews: [],
	prospects: [
		{ key: 'hortensias', buyer: 'sud', name: 'Les Hortensias (exemple)', address: 'Rue Fictive des Hortensias, 44200 Nantes', lat: 47.203, lng: -1.5575, lots: 24 },
		{ key: 'pirmil', buyer: 'sud', name: 'Le Square Pirmil (exemple)', address: 'Square Imaginaire, 44200 Nantes', lat: 47.2005, lng: -1.548, lots: 32 },
		{ key: 'sevre', buyer: 'sud', name: 'Résidence Sèvre (exemple)', address: 'Rue Inventée de la Sèvre, 44400 Rezé', lat: 47.1975, lng: -1.535, lots: 18 }
	],
	signature: 'Nadia (exemple)',
	intro: 'Nadia fait seule l’entretien de cinq immeubles et de bureaux au sud de Nantes.'
};

// ---------------------------------------------------------------------------------- renfort
// The v2 « Essayer l’exemple » workspace (Camille), unchanged figures.

const RENFORT: ExampleBusiness = {
	profile: 'renfort',
	name: 'Tournée d’exemple',
	owner: 'Camille (exemple)',
	demoCode: 1,
	home: { label: 'Domicile (exemple) – Nantes, Hauts-Pavés', lat: 47.2268, lng: -1.5752 },
	workingDays: [1, 2, 3, 4, 5],
	dayStart: 420,
	dayEnd: 1110,
	hourlyValueCents: 2400,
	targetMarginBp: 2000,
	defaultSuppliesCents: 600,
	vehiclePerKmCents: 40,
	unbillableShareBp: 2000,
	tax: { regime: 'micro', registration: 'artisan', versementLiberatoire: false, householdRateBp: 1100, activityStart: '2021-09-01', cfeAnnualCents: 52_000, insuranceAnnualCents: 45_000, otherFixedAnnualCents: 90_000 },
	buyers: [
		{ key: 'cabinet', name: 'Cabinet Exemple Gestion (fictif)', kind: 'syndic', address: '2 rue Fictive, 44000 Nantes', lat: 47.2141, lng: -1.5566, email: 'contact@exemple.invalid' },
		{ key: 'conseil', name: 'Société Exemple Conseil (fictive)', kind: 'entreprise', address: '10 allée Imaginaire, 44300 Nantes', lat: 47.2471, lng: -1.5478, email: null },
		{ key: 'loire', name: 'Syndic Exemple Loire (fictif)', kind: 'syndic', address: '5 place Fictive, 44000 Nantes', lat: 47.2172, lng: -1.5536, email: null },
		{ key: 'atlantique', name: 'Syndic Exemple Atlantique (fictif)', kind: 'syndic', address: '5 place Fictive, 44000 Nantes', lat: 47.2172, lng: -1.5536, email: 'bonjour@exemple.invalid' }
	],
	sites: [
		{ key: 'tilleuls', buyer: 'cabinet', name: 'Résidence Les Tilleuls (exemple)', address: 'Boulevard des Anglais, 44100 Nantes', lat: 47.2269, lng: -1.5853, lots: 28 },
		{ key: 'verdi', buyer: 'cabinet', name: 'Le Clos Verdi (exemple)', address: 'Rue Paul Bellamy, 44000 Nantes', lat: 47.2236, lng: -1.5592, lots: 18 },
		{ key: 'erdre', buyer: 'conseil', name: 'Bureaux Erdre (exemple)', address: 'Rue de la Bavière, 44300 Nantes', lat: 47.2471, lng: -1.5478 },
		{ key: 'portboyer', buyer: 'cabinet', name: 'Résidence Port-Boyer (exemple)', address: 'Rue du Port-Boyer, 44300 Nantes', lat: 47.2399, lng: -1.5355, lots: 36 },
		{ key: 'ormeaux', buyer: 'loire', name: 'Résidence Les Ormeaux (exemple)', address: 'Rue Fictive des Ormeaux, 44000 Nantes', lat: 47.2205, lng: -1.5645, lots: 30 },
		{ key: 'grandensemble', buyer: 'loire', name: 'Grand ensemble Erdre (exemple)', address: 'Quai Imaginaire, 44000 Nantes', lat: 47.2295, lng: -1.5505, lots: 120 }
	],
	contracts: [
		{ site: 'tilleuls', recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, duration: 60, windowStart: 480, windowEnd: 600, fixedStart: 480, billing: 'per_visit', priceCents: 5200 },
		{ site: 'erdre', recurrence: { kind: 'weekly', weekdays: [2, 4], intervalWeeks: 1 }, duration: 90, windowStart: 600, windowEnd: 780, preferredStart: 630, billing: 'monthly', priceCents: 52_000, suppliesCents: 800 },
		{ site: 'verdi', recurrence: { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, duration: 45, windowStart: 840, windowEnd: 1020, preferredStart: 840, billing: 'per_visit', priceCents: 4000 },
		{ site: 'portboyer', recurrence: { kind: 'weekly', weekdays: [1], intervalWeeks: 1 }, duration: 90, windowStart: 540, windowEnd: 720, preferredStart: 540, billing: 'per_visit', priceCents: 6500 },
		{ site: 'ormeaux', label: 'Parties communes', recurrence: { kind: 'weekly', weekdays: [2, 5], intervalWeeks: 1 }, duration: 75, windowStart: 480, windowEnd: 900, billing: 'per_visit', priceCents: 6200 },
		{ site: 'ormeaux', label: 'Sortie des conteneurs', recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, duration: 15, windowStart: 420, windowEnd: 450, fixedStart: 420, billing: 'per_visit', priceCents: 1200, suppliesCents: 0 },
		{ site: 'ormeaux', label: 'Nettoyage approfondi', recurrence: { kind: 'monthly_nth', nth: 1, weekday: 3 }, duration: 150, windowStart: 480, windowEnd: 1080, billing: 'per_visit', priceCents: 18_000 },
		{ site: 'grandensemble', label: 'Entretien en binôme', recurrence: { kind: 'weekly', weekdays: [3, 4], intervalWeeks: 1 }, duration: 120, windowStart: 480, windowEnd: 780, billing: 'monthly', priceCents: 98_000, proration: 'calendar_days', crew: 'binome' }
	],
	people: [
		{ key: 'lina', name: 'Lina (exemple)', kind: 'employee', occasional: true, hourlyCostCents: 2050, paidHoursWeek: 24, canDrive: true, days: [2, 3, 4, 5], start: 420, end: 780 },
		{ key: 'yanis', name: 'Yanis (exemple)', kind: 'employee', occasional: true, hourlyCostCents: 1980, paidHoursWeek: 24, canDrive: false, days: [2, 3, 4, 5], start: 420, end: 780 },
		{ key: 'partenaire', name: 'Propreté Partenaire (exemple)', kind: 'subcontractor', visitRateCents: 4800, coordinationMin: 10 }
	],
	crews: [{ key: 'binome', name: 'Lina et Yanis', members: ['lina', 'yanis'], driver: 'lina', vehicle: 'Utilitaire (exemple)' }],
	prospects: [
		{ key: 'felix', buyer: 'atlantique', name: 'Copropriété Saint-Félix (exemple)', address: 'Rue de Saint-Félix, 44300 Nantes', lat: 47.2316, lng: -1.5491, lots: 24 },
		{ key: 'magnolias', buyer: 'atlantique', name: 'Les Magnolias (exemple)', address: 'Allée des Magnolias (fictif), Nantes', lat: 47.2289, lng: -1.5689, lots: 38 },
		{ key: 'quai', buyer: 'atlantique', name: 'Le Quai Fleuri (exemple)', address: 'Quai Fleuri (fictif), Nantes', lat: 47.2195, lng: -1.5402, lots: 16 }
	],
	signature: 'Camille (exemple)',
	intro: 'Camille fait elle-même la plupart de ses passages et confie le reste à deux renforts ponctuels et à un partenaire.'
};

// ----------------------------------------------------------------------------------- equipe
// A 20-person company generated from a fixed seed (same generator as the seeded workspace).

function rng(seed: number) {
	let x = seed;
	return () => (x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
}
const STREETS = ['rue des Lilas', 'avenue des Platanes', 'boulevard du Lac', 'rue de la Forge', 'allée des Cèdres', 'quai des Brumes', 'rue du Moulin', 'place des Tilleuls'];

/** Deterministic 20-person company: 17 employees, 2 partners, 4 crews, `sites` sites. */
export function companyFixture(sites = 160): ExampleBusiness {
	const rnd = rng(2026);
	const people: ExPerson[] = [];
	for (let i = 1; i <= 17; i++) {
		const hourly = 1950 + Math.round(rnd() * 400);
		// drawn in this order (cost, then home) so the sequence matches the seeded workspace
		const home: [number, number] = [47.17 + rnd() * 0.1, -1.63 + rnd() * 0.16];
		people.push({ key: `a${i}`, name: `Agent ${String(i).padStart(2, '0')} (exemple)`, kind: 'employee', hourlyCostCents: hourly, paidHoursWeek: [24, 28, 30, 35][i % 4], canDrive: i % 3 !== 0, days: [1, 2, 3, 4, 5], start: 420, end: 960, home, split: i % 4 === 0, skills: i % 5 === 0 ? ['vitrerie'] : i % 7 === 0 ? ['monobrosse'] : [] });
	}
	for (const n of ['Partenaire Nord (exemple)', 'Partenaire Sud (exemple)']) people.push({ key: n.includes('Nord') ? 'pn' : 'ps', name: n, kind: 'subcontractor', visitRateCents: 4200 + Math.round(rnd() * 1500), coordinationMin: 10 });
	const crews: ExCrew[] = [0, 1, 2, 3].map((c) => ({ key: `e${c + 1}`, name: `Équipe ${c + 1}`, members: [`a${c * 2 + 1}`, `a${c * 2 + 2}`], driver: `a${c * 2 + 1}`, vehicle: `Utilitaire ${c + 1} (exemple)` }));
	const buyers: ExBuyer[] = Array.from({ length: 24 }, (_, i) => ({ key: `c${i + 1}`, name: `${i % 3 ? 'Syndic' : 'Société'} Exemple ${i + 1} (fictif)`, kind: i % 3 ? 'syndic' : 'entreprise', address: 'Nantes (fictif)', lat: 47.215, lng: -1.56, email: null }));
	const solo = people.slice(8, 17).map((p) => p.key);
	const siteList: ExSite[] = [];
	const contracts: ExContract[] = [];
	for (let i = 0; i < sites; i++) {
		const key = `s${i + 1}`;
		siteList.push({ key, buyer: buyers[i % buyers.length].key, name: `Site ${String(i + 1).padStart(3, '0')} (exemple)`, address: `${1 + (i % 90)} ${STREETS[i % STREETS.length]} (fictif), Nantes`, lat: 47.17 + rnd() * 0.1, lng: -1.64 + rnd() * 0.17 });
		const wd = (i % 5) + 1;
		const twice = i % 6 === 0;
		const monthly = i % 5 === 0;
		const price = monthly ? 35000 + Math.round(rnd() * 60000) : 4500 + Math.round(rnd() * 4000);
		const crew = i % 8 === 0 ? crews[i % crews.length].key : undefined;
		const person = crew ? undefined : i % 23 === 0 ? undefined : solo[i % solo.length];
		contracts.push({
			site: key,
			recurrence: i % 17 === 0 ? { kind: 'monthly_nth', weekday: wd, nth: 1 } : { kind: 'weekly', weekdays: twice ? [wd, ((wd + 1) % 5) + 1] : [wd], intervalWeeks: i % 9 === 0 ? 2 : 1 },
			duration: i % 8 === 0 ? 60 : [45, 60, 75, 90, 120][i % 5],
			windowStart: 420,
			windowEnd: i % 8 === 0 ? 960 : i % 4 === 0 ? 600 : 1020,
			billing: monthly ? 'monthly' : 'per_visit',
			priceCents: price,
			crew,
			person
		});
	}
	return {
		profile: 'equipe',
		name: 'Entreprise exemple (20 personnes)',
		owner: 'Dirigeant (exemple)',
		demoCode: 2,
		home: { label: 'Dépôt (exemple)', lat: 47.215, lng: -1.56 },
		workingDays: [1, 2, 3, 4, 5],
		dayStart: 420,
		dayEnd: 1080,
		hourlyValueCents: 3200,
		targetMarginBp: 1000,
		defaultSuppliesCents: 500,
		vehiclePerKmCents: 45,
		unbillableShareBp: 2000,
		tax: { regime: 'societe', ownerContribBp: 4500, ownerTaxBp: 1100, cfeAnnualCents: 180_000, insuranceAnnualCents: 240_000, otherFixedAnnualCents: 600_000 },
		buyers,
		sites: siteList,
		contracts,
		people,
		crews,
		prospects: [
			{ key: 'p1', buyer: 'c2', name: 'Résidence du Parc (exemple)', address: 'Rue Fictive du Parc, Nantes', lat: 47.226, lng: -1.571, lots: 64 },
			{ key: 'p2', buyer: 'c3', name: 'Les Jardins de l’Erdre (exemple)', address: 'Allée Imaginaire, Nantes', lat: 47.236, lng: -1.552, lots: 85 },
			{ key: 'p3', buyer: 'c1', name: 'Plateau de bureaux Île de Nantes (exemple)', address: 'Quai Inventé, Nantes', lat: 47.206, lng: -1.556 }
		],
		signature: 'Le service commercial (exemple)',
		intro: 'Une entreprise de 20 personnes : 17 agents, 4 équipes en utilitaire et 2 partenaires, 160 sites.'
	};
}

let company: ExampleBusiness | null = null;
export const EXAMPLES: Record<BusinessProfile, ExampleBusiness> = {
	solo: SOLO,
	renfort: RENFORT,
	get equipe() {
		return (company ??= companyFixture());
	}
};

export function exampleFor(p: BusinessProfile): ExampleBusiness {
	return EXAMPLES[p];
}
