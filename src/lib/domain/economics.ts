// One calculation engine for quotes, routes, the portfolio, scenarios and exports.
// All amounts in integer cents, minutes as numbers. Management estimates, not accounting.
//
// Vocabulary (labels shown in the app):
//   CA (revenue HT, earned)
//   − charges proportionnelles au CA (turnover-based charges, rate r on the same base)
//   − coûts directs attribuables (supplies, parking, vehicle use, employee time, subcontract)
//   = « Ce que rapporte le chantier avant frais fixes »
//   − quote-part de frais fixes (allocated under a stated rule)
//   = « Ce qui reste pour rémunérer mon temps »  (÷ owner hours = €/h, undefined at 0 h)
//   − owner hours × target hourly compensation (unless already in loaded payroll)
//   = « Écart à mon objectif de rémunération »

import type { Cents } from './money.ts';

export interface EconProfile {
	/** what an hour of the owner's time should earn (target compensation), HT */
	ownerTargetHourlyCents: Cents;
	/** turnover-based charges (e.g. micro social contributions), basis points of revenue HT */
	turnoverChargeBp: number;
	/** optional commercial reserve on the selling price, basis points */
	reserveBp: number;
	/** vehicle running cost per km (cents, may be fractional) */
	vehiclePerKmCents: number;
	/** fixed-cost allocation: per owner hour and per visit */
	fixedPerOwnerHourCents: Cents;
	fixedPerVisitCents: Cents;
	/** owner compensation is already in loaded payroll costs: never deduct it again */
	ownerCompInPayroll?: boolean;
}

export interface Labour {
	/** worker minutes on this job (travel + on site) */
	minutes: number;
	/** loaded hourly cost of that worker (employee) */
	hourlyCostCents: Cents;
	/** true when these minutes are already paid (contracted hours with spare capacity) */
	alreadyPaid?: boolean;
}

export interface JobInput {
	/** earned revenue HT; null = price to be defined */
	revenueCents: Cents | null;
	/** owner minutes mobilised: travel, on site, selected admin/coordination */
	ownerMinutes: number;
	employees?: Labour[];
	subcontractCents?: Cents;
	suppliesCents?: Cents;
	otherCents?: Cents;
	/** vehicle kilometres, in metres */
	vehicleMeters?: number;
	/** fixed-cost share if allocated elsewhere (overrides the profile's per-hour/per-visit rule) */
	fixedShareCents?: Cents;
	visits?: number;
}

export type CostClass = 'estimated' | 'actual' | 'allocated';

export interface EconLine {
	key: string;
	label: string;
	cents: Cents;
	kind: 'revenue' | 'proportional' | 'direct' | 'fixed' | 'owner';
	detail: string;
}

export interface JobEconomics {
	revenueCents: Cents | null;
	turnoverChargesCents: Cents;
	directCents: Cents;
	/** « Ce que rapporte le chantier avant frais fixes » */
	beforeFixedCents: Cents | null;
	fixedShareCents: Cents;
	/** « Ce qui reste pour rémunérer mon temps » */
	forOwnerTimeCents: Cents | null;
	ownerMinutes: number;
	/** €/h of owner time; null when hours are zero or revenue unknown */
	perOwnerHourCents: Cents | null;
	ownerTargetCents: Cents;
	/** « Écart à mon objectif de rémunération » */
	gapToTargetCents: Cents | null;
	/** labour: full-cost view and newly incurred cash */
	labourFullCents: Cents;
	labourCashCents: Cents;
	vehicleCents: Cents;
	lines: EconLine[];
}

const eur = (c: number) => (c / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const hm = (m: number) => {
	const r = Math.round(m);
	return r < 60 ? `${r} min` : `${Math.floor(r / 60)} h ${String(r % 60).padStart(2, '0')}`;
};

export function jobEconomics(p: EconProfile, j: JobInput): JobEconomics {
	const lines: EconLine[] = [];
	const rev = j.revenueCents;
	if (rev !== null) lines.push({ key: 'revenue', label: 'Chiffre d’affaires HT', cents: rev, kind: 'revenue', detail: '' });
	const charges = rev === null ? 0 : Math.round((rev * p.turnoverChargeBp) / 10000);
	if (p.turnoverChargeBp > 0) lines.push({ key: 'charges', label: 'Charges proportionnelles au CA', cents: charges, kind: 'proportional', detail: `${(p.turnoverChargeBp / 100).toLocaleString('fr-FR')} % du CA HT` });
	let labourFull = 0;
	let labourCash = 0;
	for (const e of j.employees ?? []) {
		const c = Math.round((e.hourlyCostCents * e.minutes) / 60);
		labourFull += c;
		if (!e.alreadyPaid) labourCash += c;
	}
	if (labourFull) lines.push({ key: 'labour', label: 'Temps salarié (coût chargé)', cents: labourFull, kind: 'direct', detail: labourCash < labourFull ? `dont ${eur(labourCash)} de nouvelle dépense (heures déjà payées : ${eur(labourFull - labourCash)})` : '' });
	const vehicle = Math.round((p.vehiclePerKmCents * (j.vehicleMeters ?? 0)) / 1000);
	if (vehicle) lines.push({ key: 'vehicle', label: 'Véhicule', cents: vehicle, kind: 'direct', detail: `${((j.vehicleMeters ?? 0) / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km × ${eur(p.vehiclePerKmCents)}/km` });
	const sub = j.subcontractCents ?? 0;
	if (sub) lines.push({ key: 'subcontract', label: 'Sous-traitance', cents: sub, kind: 'direct', detail: '' });
	const supplies = j.suppliesCents ?? 0;
	if (supplies) lines.push({ key: 'supplies', label: 'Fournitures', cents: supplies, kind: 'direct', detail: '' });
	const other = j.otherCents ?? 0;
	if (other) lines.push({ key: 'other', label: 'Parking et autres frais', cents: other, kind: 'direct', detail: '' });
	const direct = labourFull + vehicle + sub + supplies + other;
	const fixed =
		j.fixedShareCents ?? Math.round((p.fixedPerOwnerHourCents * j.ownerMinutes) / 60) + p.fixedPerVisitCents * (j.visits ?? 1);
	if (fixed) lines.push({ key: 'fixed', label: 'Quote-part de frais fixes', cents: fixed, kind: 'fixed', detail: j.fixedShareCents !== undefined ? 'part répartie' : `${eur(p.fixedPerOwnerHourCents)}/h de votre temps + ${eur(p.fixedPerVisitCents)}/passage` });
	const beforeFixed = rev === null ? null : rev - charges - direct;
	const forOwner = beforeFixed === null ? null : beforeFixed - fixed;
	const target = p.ownerCompInPayroll ? 0 : Math.round((p.ownerTargetHourlyCents * j.ownerMinutes) / 60);
	lines.push({ key: 'owner', label: 'Votre temps à votre objectif', cents: target, kind: 'owner', detail: p.ownerCompInPayroll ? 'déjà compté dans la masse salariale' : `${hm(j.ownerMinutes)} × ${eur(p.ownerTargetHourlyCents)}/h` });
	return {
		revenueCents: rev,
		turnoverChargesCents: charges,
		directCents: direct,
		beforeFixedCents: beforeFixed,
		fixedShareCents: fixed,
		forOwnerTimeCents: forOwner,
		ownerMinutes: j.ownerMinutes,
		perOwnerHourCents: forOwner === null || j.ownerMinutes <= 0 ? null : Math.round((forOwner * 60) / j.ownerMinutes),
		ownerTargetCents: target,
		gapToTargetCents: forOwner === null ? null : forOwner - target,
		labourFullCents: labourFull,
		labourCashCents: labourCash,
		vehicleCents: vehicle,
		lines
	};
}

export class EconError extends Error {}

/**
 * Simple model: cost C independent of the selling price, rate r on the same revenue base and an
 * optional target margin m on that base → HT target = C ÷ (1 − r − m), rounded up to the cent.
 */
export function targetPrice(costCents: Cents, rBp: number, mBp: number): Cents {
	const den = 10000 - rBp - mBp;
	if (!Number.isFinite(den) || rBp < 0 || mBp < 0) throw new EconError('Taux invalide.');
	if (den <= 0) throw new EconError('Charges proportionnelles et réserve atteignent ou dépassent 100 % du prix : aucun prix ne peut couvrir le coût.');
	if (costCents <= 0) return 0;
	return Math.floor((Math.round(costCents) * 10000 + den - 1) / den);
}

export interface ThreePrices {
	/** « Coût supplémentaire à couvrir » for this slot and execution method */
	incremental: { outlaysCents: Cents; ownerMinutes: number; employeeMinutes: number; employeeCashCents: Cents; priceCents: Cents; detail: string };
	/** « Prix qui rémunère mon travail » at the owner's hourly objective and cost allocation */
	work: { costCents: Cents; priceCents: Cents; reservePriceCents: Cents; detail: string };
	/** full cost view (attributed labour even when already paid) */
	fullCostCents: Cents;
}

/** The three prices of a job (per visit). The proposed price is evaluated separately with jobEconomics. */
export function threePrices(p: EconProfile, j: JobInput): ThreePrices {
	const e = jobEconomics(p, { ...j, revenueCents: 0 });
	const outlays = e.directCents - (e.labourFullCents - e.labourCashCents);
	const employeeMinutes = (j.employees ?? []).reduce((s, x) => s + x.minutes, 0);
	const incrementalPrice = targetPrice(outlays, p.turnoverChargeBp, 0);
	const workCost = e.directCents + e.fixedShareCents + e.ownerTargetCents;
	return {
		incremental: {
			outlaysCents: outlays,
			ownerMinutes: j.ownerMinutes,
			employeeMinutes,
			employeeCashCents: e.labourCashCents,
			priceCents: incrementalPrice,
			detail: `Dépenses nouvelles ${eur(outlays)}${p.turnoverChargeBp ? ` ÷ (1 − ${(p.turnoverChargeBp / 100).toLocaleString('fr-FR')} %)` : ''}, plus ${hm(j.ownerMinutes)} de votre temps${employeeMinutes ? ` et ${hm(employeeMinutes)} salariées` : ''}.`
		},
		work: {
			costCents: workCost,
			priceCents: targetPrice(workCost, p.turnoverChargeBp, 0),
			reservePriceCents: targetPrice(workCost, p.turnoverChargeBp, p.reserveBp),
			detail: `(coûts directs ${eur(e.directCents)} + frais fixes ${eur(e.fixedShareCents)} + votre temps ${eur(e.ownerTargetCents)}) ÷ (1 − charges${p.reserveBp ? ' − réserve' : ''})`
		},
		fullCostCents: e.directCents + e.fixedShareCents
	};
}

export interface OwnerVsSubInput {
	revenueCents: Cents;
	own: { ownerMinutes: number; directCents: Cents };
	sub: { priceCents: Cents; coordinationMinutes: number; otherDirectCents?: Cents };
	fixedShareCents: Cents;
	occurrences?: number;
}

/** Owner does the visit vs a subcontractor: per visit, per occurrence set, and the switching price. */
export function ownerVsSubcontract(p: EconProfile, x: OwnerVsSubInput) {
	const own = jobEconomics(p, { revenueCents: x.revenueCents, ownerMinutes: x.own.ownerMinutes, otherCents: x.own.directCents, fixedShareCents: x.fixedShareCents });
	const sub = jobEconomics(p, { revenueCents: x.revenueCents, ownerMinutes: x.sub.coordinationMinutes, subcontractCents: x.sub.priceCents, otherCents: x.sub.otherDirectCents ?? 0, fixedShareCents: x.fixedShareCents });
	const n = x.occurrences ?? 1;
	// residual_own = R − r·R − D_own − F − T·m_own ; residual_sub(P) = R − r·R − P − D_sub − F − T·m_sub
	const switching = x.own.directCents - (x.sub.otherDirectCents ?? 0) + (p.ownerCompInPayroll ? 0 : Math.round((p.ownerTargetHourlyCents * (x.own.ownerMinutes - x.sub.coordinationMinutes)) / 60));
	return {
		perVisit: {
			own: { afterDirect: own.revenueCents! - own.turnoverChargesCents - own.directCents, forOwnerTime: own.forOwnerTimeCents!, ownerTime: own.ownerTargetCents, residual: own.gapToTargetCents! },
			sub: { afterDirect: sub.revenueCents! - sub.turnoverChargesCents - sub.directCents, forOwnerTime: sub.forOwnerTimeCents!, ownerTime: sub.ownerTargetCents, residual: sub.gapToTargetCents! },
			releasedMinutes: x.own.ownerMinutes - x.sub.coordinationMinutes
		},
		total: {
			earned: x.revenueCents * n,
			ownResidual: own.gapToTargetCents! * n,
			subResidual: sub.gapToTargetCents! * n,
			releasedMinutes: (x.own.ownerMinutes - x.sub.coordinationMinutes) * n
		},
		/** subcontract price at which both options leave the same residual */
		switchingPriceCents: switching,
		givesUpCents: own.gapToTargetCents! - sub.gapToTargetCents!
	};
}

/** Vary one input and find where a result crosses a threshold (linear search over a range). */
export function sensitivity(fn: (v: number) => number, from: number, to: number, steps = 20, threshold = 0) {
	const points: { input: number; result: number }[] = [];
	for (let i = 0; i <= steps; i++) {
		const v = from + ((to - from) * i) / steps;
		points.push({ input: v, result: fn(v) });
	}
	let crossing: number | null = null;
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1];
		const b = points[i];
		if ((a.result - threshold) * (b.result - threshold) <= 0 && a.result !== b.result) {
			crossing = a.input + ((threshold - a.result) * (b.input - a.input)) / (b.result - a.result);
			break;
		}
	}
	return { points, crossing };
}

/** Fixed costs per owner hour from an annual budget and the hours that can actually be billed. */
export function fixedPerHour(annualFixedCents: Cents, weeksWorked: number, hoursPerWeek: number, unbillableShareBp: number): Cents | null {
	const billable = weeksWorked * hoursPerWeek * (1 - unbillableShareBp / 10000);
	if (!(billable > 0)) return null;
	return Math.round(annualFixedCents / billable);
}
