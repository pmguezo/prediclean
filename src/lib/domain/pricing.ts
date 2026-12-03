// Prix minimum conseillé HT: deterministic, explainable price floor.
//
//   coût inclus = temps valorisé (trajet en plus + temps sur place [+ attente payée])
//               + coût véhicule sur les km en plus + fournitures + parking/péages
//               + autres frais + quote-part de frais généraux configurée
//   prix plancher = coût inclus ÷ (1 − marge cible)      (marge sur le prix de vente)
//
// All money in integer cents. Margin in basis points (2000 = 20 %).

import type { Cents } from './money.ts';

export interface PricingAssumptions {
	/** Value of one hour of the owner's (or worker's) time, HT. */
	hourlyValueCents: Cents;
	/** Vehicle running cost per km in cents (may be fractional, e.g. 35.5). */
	vehicleCostPerKmCents: number;
	/** Target margin on sales, basis points. 0 ≤ bp < 10000. */
	targetMarginBp: number;
	/** Optional overhead allowance per hour committed (travel + site [+ waiting]). */
	overheadPerHourCents?: Cents;
	/** Optional overhead allowance per visit. */
	overheadPerVisitCents?: Cents;
	/** When true, waiting time caused by the visit is valued like working time. */
	paidWaiting?: boolean;
	/** Turnover-based charges on the same revenue base (basis points), e.g. micro social contributions. */
	turnoverChargeBp?: number;
	/** v3: named parts of that rate (contributions, CFP, chamber tax, income tax) */
	turnoverParts?: { key: string; label: string; bp: number; detail?: string }[];
	/** v3: unbilled share of worked time and the owner's net goal per hour actually worked */
	unbillableShareBp?: number;
	netHourlyGoalCents?: number | null;
}

export interface VisitIncrement {
	/** Extra driving minutes caused by the visit (new legs − displaced leg). Never unknown here. */
	deltaTravelMin: number;
	/** Extra driving distance in metres. */
	deltaMeters: number;
	/** On-site working minutes. */
	onSiteMin: number;
	/** Extra waiting minutes created by the visit (only valued if paidWaiting). */
	deltaWaitMin?: number;
	suppliesCents: Cents;
	parkingTollsCents?: Cents;
	otherCents?: Cents;
}

export interface CostLine {
	key: 'time_travel' | 'time_site' | 'time_wait' | 'vehicle' | 'supplies' | 'parking' | 'other' | 'overhead';
	label: string;
	cents: Cents;
	detail: string;
}

export interface PriceFloorResult {
	lines: CostLine[];
	valuedTimeCents: Cents;
	vehicleCents: Cents;
	totalCostCents: Cents;
	floorCents: Cents;
	marginBp: number;
	/** markup on cost equivalent to the margin on sales, as a fraction */
	equivalentMarkup: number;
	valuedMinutes: number;
}

export class PricingError extends Error {
	field: string;
	constructor(message: string, field: string) {
		super(message);
		this.field = field;
	}
}

export function validateMarginBp(bp: number): void {
	if (!Number.isFinite(bp) || !Number.isInteger(bp)) throw new PricingError('La marge cible doit être un nombre.', 'targetMarginBp');
	if (bp < 0) throw new PricingError('La marge cible ne peut pas être négative.', 'targetMarginBp');
	if (bp >= 10000)
		throw new PricingError(
			'Une marge de 100 % ou plus est impossible : le prix devrait être infini. Choisissez une marge inférieure à 100 %.',
			'targetMarginBp'
		);
}

function nonNeg(v: number | undefined, field: string, label: string): number {
	const x = v ?? 0;
	if (!Number.isFinite(x)) throw new PricingError(`${label} : valeur invalide.`, field);
	if (x < 0) throw new PricingError(`${label} ne peut pas être négatif.`, field);
	return x;
}

/** Ceil division for non-negative integers, exact (no float error). */
export function ceilDiv(a: number, b: number): number {
	return Math.floor((a + b - 1) / b);
}

/** price floor = cost ÷ (1 − margin), rounded up to the next cent. */
export function floorFromCost(costCents: Cents, marginBp: number): Cents {
	validateMarginBp(marginBp);
	if (costCents <= 0) return 0;
	return ceilDiv(Math.round(costCents) * 10000, 10000 - marginBp);
}

const eur = (c: number) => (c / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';

export function computePriceFloor(a: PricingAssumptions, v: VisitIncrement): PriceFloorResult {
	validateMarginBp(a.targetMarginBp);
	const hourly = nonNeg(a.hourlyValueCents, 'hourlyValueCents', 'La valeur de votre heure');
	const perKm = nonNeg(a.vehicleCostPerKmCents, 'vehicleCostPerKmCents', 'Le coût du véhicule par km');
	const onSite = nonNeg(v.onSiteMin, 'onSiteMin', 'La durée sur place');
	const supplies = nonNeg(v.suppliesCents, 'suppliesCents', 'Les fournitures');
	const parking = nonNeg(v.parkingTollsCents, 'parkingTollsCents', 'Le parking et les péages');
	const other = nonNeg(v.otherCents, 'otherCents', 'Les autres frais');
	if (!Number.isFinite(v.deltaTravelMin)) throw new PricingError('Trajet inconnu : impossible de calculer un prix sûr.', 'deltaTravelMin');
	// A visit can shorten the round (negative detour). We keep the real number:
	// a shorter round is a genuine saving, but the cost lines never go below zero overall.
	const travel = v.deltaTravelMin;
	const meters = v.deltaMeters;
	const wait = a.paidWaiting ? Math.max(0, v.deltaWaitMin ?? 0) : 0;

	const lines: CostLine[] = [];
	const travelCents = Math.round((hourly * travel) / 60);
	const siteCents = Math.round((hourly * onSite) / 60);
	lines.push({
		key: 'time_travel',
		label: 'Votre temps de trajet en plus',
		cents: travelCents,
		detail: `${Math.round(travel)} min × ${eur(hourly)}/h`
	});
	lines.push({
		key: 'time_site',
		label: 'Votre temps sur place',
		cents: siteCents,
		detail: `${Math.round(onSite)} min × ${eur(hourly)}/h`
	});
	let waitCents = 0;
	if (a.paidWaiting && wait > 0) {
		waitCents = Math.round((hourly * wait) / 60);
		lines.push({ key: 'time_wait', label: 'Attente payée', cents: waitCents, detail: `${Math.round(wait)} min × ${eur(hourly)}/h` });
	}
	const vehicleCents = Math.round((perKm * meters) / 1000);
	lines.push({
		key: 'vehicle',
		label: 'Véhicule sur les km en plus',
		cents: vehicleCents,
		detail: `${(meters / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km × ${eur(perKm)}/km`
	});
	lines.push({ key: 'supplies', label: 'Fournitures', cents: Math.round(supplies), detail: 'produits et consommables' });
	if (parking > 0) lines.push({ key: 'parking', label: 'Parking et péages', cents: Math.round(parking), detail: '' });
	if (other > 0) lines.push({ key: 'other', label: 'Autres frais', cents: Math.round(other), detail: '' });

	const valuedMinutes = travel + onSite + wait;
	let overhead = 0;
	const ohH = nonNeg(a.overheadPerHourCents, 'overheadPerHourCents', 'Les frais généraux par heure');
	const ohV = nonNeg(a.overheadPerVisitCents, 'overheadPerVisitCents', 'Les frais généraux par passage');
	if (ohH > 0 || ohV > 0) {
		overhead = Math.round((ohH * Math.max(0, valuedMinutes)) / 60) + Math.round(ohV);
		const parts = [];
		if (ohH > 0) parts.push(`${eur(ohH)}/h`);
		if (ohV > 0) parts.push(`${eur(ohV)}/passage`);
		lines.push({ key: 'overhead', label: 'Frais généraux', cents: overhead, detail: parts.join(' + ') });
	}

	const total = Math.max(0, lines.reduce((s, l) => s + l.cents, 0));
	const r = Math.max(0, Math.round(a.turnoverChargeBp ?? 0));
	if (r + a.targetMarginBp >= 10000)
		throw new PricingError('Charges proportionnelles et marge atteignent 100 % du prix : aucun prix ne couvre le coût.', 'turnoverChargeBp');
	const floorCents = r === 0 ? floorFromCost(total, a.targetMarginBp) : total <= 0 ? 0 : ceilDiv(Math.round(total) * 10000, 10000 - r - a.targetMarginBp);
	const m = a.targetMarginBp / 10000;
	return {
		lines,
		valuedTimeCents: travelCents + siteCents + waitCents,
		vehicleCents,
		totalCostCents: total,
		floorCents,
		marginBp: a.targetMarginBp,
		equivalentMarkup: m === 0 ? 0 : m / (1 - m),
		valuedMinutes
	};
}

export type BillingMode = 'per_visit' | 'hourly' | 'monthly';

export interface PriceCheck {
	/** Revenue per visit implied by the selling price. */
	revenuePerVisitCents: Cents;
	contributionCents: Cents;
	/** contribution per additional worker-hour (null when no extra hours) */
	contributionPerHourCents: Cents | null;
	belowFloor: boolean;
	/** floor expressed in the selling unit (per visit / per hour / per month) */
	floorInUnitCents: Cents;
	/** realised margin on sales at this price */
	marginAtPrice: number | null;
}

/**
 * Compare a selling price with the floor.
 * - per_visit: price is per visit
 * - hourly: price per on-site hour; revenue per visit = price × on-site hours
 * - monthly: fixed monthly price; revenue per visit = price ÷ visits per month (volume assumption)
 */
export function checkPrice(
	floor: PriceFloorResult,
	mode: BillingMode,
	priceCents: Cents,
	ctx: { onSiteMin: number; visitsPerMonth?: number; extraMinutes: number }
): PriceCheck {
	let revenue: number;
	let floorInUnit: number;
	if (mode === 'per_visit') {
		revenue = priceCents;
		floorInUnit = floor.floorCents;
	} else if (mode === 'hourly') {
		if (ctx.onSiteMin <= 0) throw new PricingError('Durée sur place nécessaire pour un prix horaire.', 'onSiteMin');
		revenue = Math.round((priceCents * ctx.onSiteMin) / 60);
		floorInUnit = ceilDiv(floor.floorCents * 60, Math.round(ctx.onSiteMin));
	} else {
		const vpm = ctx.visitsPerMonth ?? 0;
		if (!(vpm > 0)) throw new PricingError('Nombre de passages par mois nécessaire pour un forfait mensuel.', 'visitsPerMonth');
		revenue = Math.round(priceCents / vpm);
		floorInUnit = Math.ceil(floor.floorCents * vpm);
	}
	const contribution = revenue - floor.totalCostCents;
	const hours = ctx.extraMinutes / 60;
	return {
		revenuePerVisitCents: revenue,
		contributionCents: contribution,
		contributionPerHourCents: hours > 0 ? Math.round(contribution / hours) : null,
		belowFloor: priceCents < floorInUnit,
		floorInUnitCents: floorInUnit,
		marginAtPrice: revenue > 0 ? contribution / revenue : null
	};
}

/** Vehicle cost per km from owner-specified components (cents/km each). */
export interface VehicleComponents {
	fuelPerKmCents: number;
	maintenancePerKmCents: number;
	tyresPerKmCents: number;
	depreciationPerKmCents: number;
	insurancePerKmCents: number;
	otherPerKmCents: number;
}

export function vehicleCostPerKm(c: VehicleComponents): number {
	return (
		(c.fuelPerKmCents || 0) +
		(c.maintenancePerKmCents || 0) +
		(c.tyresPerKmCents || 0) +
		(c.depreciationPerKmCents || 0) +
		(c.insurancePerKmCents || 0) +
		(c.otherPerKmCents || 0)
	);
}

/** Average visits per month for a weekly-type pattern: occurrences per year ÷ 12. */
export function averageVisitsPerMonth(visitsPerYear: number): number {
	return visitsPerYear / 12;
}

/**
 * Fixed-monthly allocation rule: the monthly price is recognised once per
 * contract-month and split equally across that month's scheduled visits;
 * leftover cents go to the last visit, so the visit amounts always sum to
 * the monthly price exactly.
 */
export function allocateMonthly(priceCents: Cents, visitCount: number): Cents[] {
	if (visitCount <= 0) return [];
	const base = Math.floor(priceCents / visitCount);
	const out = Array.from({ length: visitCount }, () => base);
	out[visitCount - 1] += priceCents - base * visitCount;
	return out;
}
