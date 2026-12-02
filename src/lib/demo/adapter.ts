// Demo adapter for the public landing page: the SAME domain engines as the app (schedule,
// pricing, economics, templates) run in the visitor's browser on bundled fictional data with
// precomputed example routes. No authenticated API, no provider call, nothing is ever sent.
import { evaluateInsertions, simulateDay, type DayInput, type Leg, type Loc, type Stop } from '#lib/domain/schedule.ts';
import { computePriceFloor } from '#lib/domain/pricing.ts';
import { jobEconomics, ownerVsSubcontract, threePrices, type EconProfile } from '#lib/domain/economics.ts';
import { fillTemplate } from '#lib/domain/templates.ts';

export const DEMO_NOTE = 'Exemple entièrement fictif : immeubles, syndic et tournée inventés, trajets précalculés pour la démonstration.';

const P = (key: string, lat: number, lng: number, label: string): Loc => ({ key, lat, lng, label });

export const HOME = P('home', 47.2268, -1.5752, 'Départ (exemple)');
export const ROUND: { id: string; loc: Loc; duration: number; fixed?: number; price: number }[] = [
	{ id: 'tilleuls', loc: P('tilleuls', 47.2269, -1.5853, 'Résidence Les Tilleuls (exemple)'), duration: 60, fixed: 480, price: 5200 },
	{ id: 'erdre', loc: P('erdre', 47.2471, -1.5478, 'Bureaux Erdre (exemple)'), duration: 90, price: 6000 },
	{ id: 'verdi', loc: P('verdi', 47.2236, -1.5592, 'Le Clos Verdi (exemple)'), duration: 45, price: 4000 }
];

export interface DemoCopro {
	id: string;
	name: string;
	address: string;
	lots: number;
	loc: Loc;
	duration: number;
	syndic: string;
}

export const SYNDIC = { name: 'Cabinet Exemple Loire (fictif)', address: '5 place Fictive, 44000 Nantes', email: 'contact@exemple.invalid', outside: true };

export const COPROS: DemoCopro[] = [
	{ id: 'felix', name: 'Copropriété Saint-Félix (exemple)', address: 'Rue de Saint-Félix (fictif), Nantes', lots: 24, loc: P('felix', 47.2316, -1.5491, 'Copropriété Saint-Félix (exemple)'), duration: 60, syndic: SYNDIC.name },
	{ id: 'magnolias', name: 'Les Magnolias (exemple)', address: 'Allée des Magnolias (fictif), Nantes', lots: 38, loc: P('magnolias', 47.2289, -1.5689, 'Les Magnolias (exemple)'), duration: 75, syndic: SYNDIC.name },
	{ id: 'quai', name: 'Le Quai Fleuri (exemple)', address: 'Quai Fleuri (fictif), Nantes', lots: 16, loc: P('quai', 47.2195, -1.5402, 'Le Quai Fleuri (exemple)'), duration: 45, syndic: SYNDIC.name }
];

/** Precomputed example legs: road-like distance (×1.32) at 27 km/h plus 3 min, deterministic. */
export function demoLeg(a: Loc, b: Loc): Leg {
	const R = 6371;
	const dLat = ((b.lat - a.lat) * Math.PI) / 180;
	const dLng = ((b.lng - a.lng) * Math.PI) / 180;
	const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
	const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(s))) * 1.32;
	return { minutes: Math.round((km / 27) * 60 + 3), meters: Math.round(km * 1000), source: 'test', uncertain: false, note: 'trajet précalculé de l’exemple' };
}

export const PROFILE: EconProfile = { ownerTargetHourlyCents: 2400, turnoverChargeBp: 0, reserveBp: 2000, vehiclePerKmCents: 40, fixedPerOwnerHourCents: 0, fixedPerVisitCents: 0 };
const SUPPLIES = 600;

export function thursday(): DayInput {
	return {
		date: '2027-01-14',
		startLoc: HOME,
		endLoc: HOME,
		dayStart: 420,
		dayEnd: 1110,
		bufferMin: 5,
		working: true,
		stops: ([
			...ROUND.map((r): Stop => ({ id: r.id, kind: 'visit', label: r.loc.label!, loc: r.loc, duration: r.duration, windowStart: 420, windowEnd: 1080, fixedStart: r.fixed ?? null, locked: !!r.fixed, status: 'confirmed', plannedStart: r.fixed ?? null })),
			{ id: 'lunch', kind: 'break' as const, label: 'Déjeuner', duration: 45, windowStart: 720, windowEnd: 840, plannedStart: 720 }
		] as Stop[]).sort((a, b) => (a.plannedStart ?? a.windowStart) - (b.plannedStart ?? b.windowStart))
	};
}

export interface SlotResult {
	start: number;
	deltaTravelMin: number;
	deltaMeters: number;
	prevLabel: string;
	nextLabel: string;
	floorCents: number;
	prices: ReturnType<typeof threePrices>;
	day: ReturnType<typeof simulateDay>;
	baseline: ReturnType<typeof simulateDay>;
}

/** The real insertion engine on the demo Thursday: best feasible slot and its prices. */
export function simulateSlot(c: DemoCopro, durationMin = c.duration): SlotResult | null {
	const cand: Stop = { id: 'cand', kind: 'visit', label: c.name, loc: c.loc, duration: durationMin, windowStart: 420, windowEnd: 1080, status: 'proposed' };
	const r = evaluateInsertions(thursday(), cand, demoLeg);
	const best = r.options.filter((o) => o.feasible).sort((a, b) => a.deltaTravelMin - b.deltaTravelMin)[0];
	if (!best) return null;
	const floor = computePriceFloor(
		{ hourlyValueCents: PROFILE.ownerTargetHourlyCents, vehicleCostPerKmCents: PROFILE.vehiclePerKmCents, targetMarginBp: PROFILE.reserveBp },
		{ deltaTravelMin: best.deltaTravelMin, deltaMeters: best.deltaMeters, onSiteMin: durationMin, suppliesCents: SUPPLIES }
	);
	const prices = threePrices(PROFILE, { revenueCents: null, ownerMinutes: Math.max(0, best.deltaTravelMin) + durationMin, vehicleMeters: Math.max(0, best.deltaMeters), suppliesCents: SUPPLIES });
	return { start: best.start, deltaTravelMin: best.deltaTravelMin, deltaMeters: best.deltaMeters, prevLabel: best.prevLabel, nextLabel: best.nextLabel, floorCents: floor.floorCents, prices, day: best.schedule, baseline: r.baseline };
}

/** The month with and without the new site (4 Thursdays), shared economics engine. */
export function monthOutcome(slot: SlotResult, priceCents: number, durationMin: number) {
	const base = slot.baseline;
	const baseRevenue = ROUND.reduce((t, r) => t + r.price, 0) * 4;
	const baseJob = jobEconomics(PROFILE, { revenueCents: baseRevenue, ownerMinutes: (base.travelMin + base.siteMin) * 4, vehicleMeters: base.meters * 4, suppliesCents: SUPPLIES * ROUND.length * 4, visits: ROUND.length * 4 });
	const withJob = jobEconomics(PROFILE, {
		revenueCents: baseRevenue + priceCents * 4,
		ownerMinutes: (slot.day.travelMin + slot.day.siteMin) * 4,
		vehicleMeters: slot.day.meters * 4,
		suppliesCents: SUPPLIES * (ROUND.length + 1) * 4,
		visits: (ROUND.length + 1) * 4
	});
	void durationMin;
	return {
		before: { revenue: baseRevenue, hours: baseJob.ownerMinutes / 60, perHour: baseJob.perOwnerHourCents, gap: baseJob.gapToTargetCents ?? 0 },
		after: { revenue: withJob.revenueCents ?? 0, hours: withJob.ownerMinutes / 60, perHour: withJob.perOwnerHourCents, gap: withJob.gapToTargetCents ?? 0 }
	};
}

export const EMAIL_TEMPLATE = {
	subject: 'Entretien des parties communes – {{immeuble}}',
	body: `Bonjour,

Je suis agent d’entretien indépendant à Nantes. {{passage_proche}}

Je peux assurer le ménage des parties communes de {{immeuble}} ({{lots}} lots) le {{jour}} {{creneau}}, pour {{prix}}.

Je vous propose un rendez-vous sur place pour établir le cahier des charges.

Bien cordialement,
Camille (exemple)

Si vous ne souhaitez plus recevoir de message de ma part, répondez simplement « non merci ».`
};

export function draftFor(c: DemoCopro, slot: SlotResult | null, priceCents: number | null) {
	const days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi'];
	return {
		subject: fillTemplate(EMAIL_TEMPLATE.subject, { immeuble: c.name }).text,
		body: fillTemplate(EMAIL_TEMPLATE.body, {
			immeuble: c.name,
			lots: String(c.lots),
			jour: slot ? days[3] : null,
			creneau: slot ? (slot.start < 720 ? 'matin' : 'après-midi') : null,
			prix: priceCents ? `${(priceCents / 100).toLocaleString('fr-FR')} € HT par passage` : null,
			// only because it is true in this example: the round passes nearby on Thursdays
			passage_proche: slot ? 'Je passe déjà chaque jeudi dans votre quartier.' : null
		}).text
	};
}

// ------------------------------------------------------------ story 2: a Thursday absence

export const TEAM = {
	absent: 'Yanis (exemple)',
	colleague: 'Lina (exemple)',
	partner: 'Propreté Partenaire (exemple)',
	visits: [
		{ id: 'erdre2', label: 'Bureaux Erdre (exemple)', loc: ROUND[1].loc, duration: 90, revenue: 6000 },
		{ id: 'verdi2', label: 'Le Clos Verdi (exemple)', loc: ROUND[2].loc, duration: 45, revenue: 4000 }
	],
	colleagueHourlyCents: 2050,
	partnerRateCents: 4800,
	coordinationMin: 10
};

/** Two replacement options with their economic trade-off (same engines as the app). */
export function absenceOptions() {
	// option A: the colleague adds both visits to her Thursday (already paid 4 h, the rest is extra)
	const day: DayInput = { ...thursday(), stops: TEAM.visits.map((v): Stop => ({ id: v.id, kind: 'visit', label: v.label, loc: v.loc, duration: v.duration, windowStart: 480, windowEnd: 1080, status: 'confirmed' })) };
	const a = simulateDay(day, demoLeg);
	const minutes = a.travelMin + a.siteMin;
	const revenue = TEAM.visits.reduce((t, v) => t + v.revenue, 0);
	const optA = jobEconomics({ ...PROFILE, reserveBp: 0 }, { revenueCents: revenue, ownerMinutes: 0, employees: [{ minutes, hourlyCostCents: TEAM.colleagueHourlyCents }], vehicleMeters: a.meters, suppliesCents: SUPPLIES * 2 });
	// option B: offer both visits to the partner (accepted = mission; pending = provisional capacity)
	const optB = jobEconomics({ ...PROFILE, reserveBp: 0 }, { revenueCents: revenue, ownerMinutes: TEAM.coordinationMin * 2, subcontractCents: TEAM.partnerRateCents * 2 });
	const switching = ownerVsSubcontract({ ...PROFILE, reserveBp: 0 }, {
		revenueCents: revenue / 2,
		own: { ownerMinutes: 0, directCents: Math.round((optA.labourFullCents + optA.vehicleCents) / 2) + SUPPLIES },
		sub: { priceCents: TEAM.partnerRateCents, coordinationMinutes: TEAM.coordinationMin },
		fixedShareCents: 0
	}).switchingPriceCents;
	return {
		a: { label: `${TEAM.colleague} reprend les deux passages`, minutes, travelMin: a.travelMin, returnAt: a.returnAt, labourCents: optA.labourFullCents, vehicleCents: optA.vehicleCents, remains: optA.forOwnerTimeCents ?? 0, feasible: a.feasible },
		b: { label: `${TEAM.partner} les fait`, partnerCents: TEAM.partnerRateCents * 2, coordinationMin: TEAM.coordinationMin * 2, remains: optB.forOwnerTimeCents ?? 0 },
		switchingCents: switching,
		revenue
	};
}
