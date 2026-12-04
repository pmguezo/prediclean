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
import {
	CFE_RULES,
	INCOME_TAX_SCALE,
	MICRO_ABATEMENT,
	MICRO_ACRE,
	MICRO_CEILING_SERVICES,
	MICRO_CFP,
	MICRO_CHAMBER,
	MICRO_SOCIAL_BIC_SERVICES,
	MICRO_VL,
	VAT_FRANCHISE_THRESHOLDS,
	valueAt
} from './legal.ts';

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
	/** optional split of turnoverChargeBp into named parts (contributions, CFP, tax…); they sum to it */
	turnoverParts?: TurnoverPart[];
	/** share of worked hours that cannot be billed (admin, prospecting): counted in « € par heure travaillée » */
	unbilledShareBp?: number;
}

export interface TurnoverPart {
	key: string;
	label: string;
	bp: number;
	detail?: string;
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
	/** same, per hour actually worked: the job's hours plus their share of unbilled time */
	perWorkedHourCents: Cents | null;
	workedMinutes: number;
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
const pct = (bp: number) => `${(bp / 100).toLocaleString('fr-FR', { maximumFractionDigits: 3 })} %`;
/** Owner minutes plus their share of unbilled time (admin, prospecting, quotes). */
export function workedMinutes(p: Pick<EconProfile, 'unbilledShareBp'>, ownerMinutes: number) {
	const u = Math.max(0, Math.min(9000, p.unbilledShareBp ?? 0));
	return ownerMinutes / (1 - u / 10000);
}
/** Split a rounded total into parts proportional to their rates; the parts always sum to the total. */
export function splitParts(totalCents: Cents, parts: { bp: number }[]): Cents[] {
	const sum = parts.reduce((t, x) => t + x.bp, 0);
	if (sum <= 0) return parts.map(() => 0);
	const out = parts.map((x) => Math.round((totalCents * x.bp) / sum));
	const diff = totalCents - out.reduce((t, x) => t + x, 0);
	if (out.length) out[out.length - 1] += diff;
	return out;
}
const hm = (m: number) => {
	const r = Math.round(m);
	return r < 60 ? `${r} min` : `${Math.floor(r / 60)} h ${String(r % 60).padStart(2, '0')}`;
};

export function jobEconomics(p: EconProfile, j: JobInput): JobEconomics {
	const lines: EconLine[] = [];
	const rev = j.revenueCents;
	if (rev !== null) lines.push({ key: 'revenue', label: 'Chiffre d’affaires HT', cents: rev, kind: 'revenue', detail: '' });
	const charges = rev === null ? 0 : Math.round((rev * p.turnoverChargeBp) / 10000);
	if (p.turnoverParts?.length) {
		for (const [i, part] of splitParts(charges, p.turnoverParts).entries())
			lines.push({ key: `charges:${p.turnoverParts[i].key}`, label: p.turnoverParts[i].label, cents: part, kind: 'proportional', detail: p.turnoverParts[i].detail ?? `${pct(p.turnoverParts[i].bp)} du CA` });
	} else if (p.turnoverChargeBp > 0) lines.push({ key: 'charges', label: 'Charges proportionnelles au CA', cents: charges, kind: 'proportional', detail: `${(p.turnoverChargeBp / 100).toLocaleString('fr-FR')} % du CA HT` });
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
	lines.push({ key: 'owner', label: 'Votre temps, au taux visé', cents: target, kind: 'owner', detail: p.ownerCompInPayroll ? 'déjà compté dans la masse salariale' : `${hm(j.ownerMinutes)} × ${eur(p.ownerTargetHourlyCents)}/h` });
	return {
		revenueCents: rev,
		turnoverChargesCents: charges,
		directCents: direct,
		beforeFixedCents: beforeFixed,
		fixedShareCents: fixed,
		forOwnerTimeCents: forOwner,
		ownerMinutes: j.ownerMinutes,
		perOwnerHourCents: forOwner === null || j.ownerMinutes <= 0 ? null : Math.round((forOwner * 60) / j.ownerMinutes),
		workedMinutes: workedMinutes(p, j.ownerMinutes),
		perWorkedHourCents: forOwner === null || j.ownerMinutes <= 0 ? null : Math.round((forOwner * 60) / workedMinutes(p, j.ownerMinutes)),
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

// =============================================================================================
// Net earnings (v3): « combien je vais vraiment gagner ». The micro-entrepreneur's contributions,
// CFP, chamber tax and income tax are all proportional to turnover, so they become named parts of
// the same turnover rate that every figure above already uses: quotes, rounds, the portfolio,
// scenarios and exports keep giving one answer. Fixed yearly amounts (CFE, insurance, other) go
// through the fixed-cost share. Management estimates, never a tax statement.


export interface TaxSetup {
	/** micro: sourced micro calculation; societe: EURL/SASU…, owner rates entered (« à valider avec votre comptable ») */
	regime: 'micro' | 'societe';
	registration: 'artisan' | 'commercant';
	versementLiberatoire: boolean;
	acre: boolean;
	/** start of activity (ACRE period, CFE and chamber-tax first-year rules) */
	activityStart: string | null;
	/** standard regime: the household's rate on the extra income (entered or estimated) */
	householdRateBp: number | null;
	cfeAnnualCents: number;
	insuranceAnnualCents: number;
	otherFixedAnnualCents: number;
	/** the user's own values, shown as theirs */
	overrides: { socialBp?: number | null; cfpBp?: number | null; chamberBp?: number | null; vlBp?: number | null };
	/** societe: owner's contributions and tax on what remains for them, as rates */
	ownerContribBp?: number | null;
	ownerTaxBp?: number | null;
	/** what the owner wants left per hour actually worked, after everything */
	netHourlyGoalCents?: number | null;
}

export const DEFAULT_TAX_SETUP: TaxSetup = {
	regime: 'micro',
	registration: 'artisan',
	versementLiberatoire: false,
	acre: false,
	activityStart: null,
	householdRateBp: null,
	cfeAnnualCents: 0,
	insuranceAnnualCents: 0,
	otherFixedAnnualCents: 0,
	overrides: {},
	ownerContribBp: null,
	ownerTaxBp: null,
	netHourlyGoalCents: null
};

/** Last day of the ACRE period: end of the 3rd calendar quarter after the start of activity. */
export function acreEnd(start: string): string {
	const [y, m] = start.split('-').map(Number);
	const q = Math.floor((m - 1) / 3); // 0..3
	const endQ = q + 3; // the 3rd following quarter
	const year = y + Math.floor(endQ / 4);
	const lastMonth = (endQ % 4) * 3 + 3;
	const last = new Date(Date.UTC(year, lastMonth, 0)).getUTCDate();
	return `${year}-${String(lastMonth).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
}

export interface MicroRates {
	parts: TurnoverPart[];
	totalBp: number;
	notes: string[];
	/** values that come from the user rather than from the sourced table */
	own: string[];
}

/** Turnover-proportional parts in force on a date for a micro-entrepreneur (BIC services). */
export function microRatesAt(t: TaxSetup, date: string): MicroRates {
	const parts: TurnoverPart[] = [];
	const notes: string[] = [];
	const own: string[] = [];
	if (t.regime !== 'micro') return { parts, totalBp: 0, notes, own };
	const firstYear = !!t.activityStart && t.activityStart.slice(0, 4) === date.slice(0, 4);
	let social = valueAt(MICRO_SOCIAL_BIC_SERVICES.value, date);
	let socialDetail = `${pct(social)} du chiffre d’affaires encaissé`;
	if (t.acre && t.activityStart && date <= acreEnd(t.activityStart) && date >= t.activityStart) {
		const red = valueAt(MICRO_ACRE.value, t.activityStart).reductionBp;
		social = Math.round(social * (1 - red / 10000) * 100) / 100;
		socialDetail = `${pct(social)} avec l’ACRE jusqu’au ${t.activityStart && acreEnd(t.activityStart).split('-').reverse().join('/')}`;
	}
	if (t.overrides.socialBp != null) {
		social = t.overrides.socialBp;
		socialDetail = `${pct(social)}, votre taux`;
		own.push('cotisations sociales');
	}
	parts.push({ key: 'social', label: 'Cotisations sociales', bp: social, detail: socialDetail });
	const cfp = t.overrides.cfpBp ?? (t.registration === 'artisan' ? MICRO_CFP.value.artisanBp : MICRO_CFP.value.commercantBp);
	if (t.overrides.cfpBp != null) own.push('formation professionnelle');
	parts.push({ key: 'cfp', label: 'Formation professionnelle (CFP)', bp: cfp, detail: `${pct(cfp)}${t.overrides.cfpBp != null ? ', votre taux' : t.registration === 'artisan' ? ' (artisan)' : ' (commerçant)'}` });
	const chamber = t.overrides.chamberBp ?? (firstYear ? 0 : t.registration === 'artisan' ? MICRO_CHAMBER.value.artisanBp : MICRO_CHAMBER.value.commercantBp);
	if (t.overrides.chamberBp != null) own.push('taxe pour frais de chambre');
	if (chamber > 0) parts.push({ key: 'chamber', label: t.registration === 'artisan' ? 'Taxe pour frais de chambre de métiers' : 'Taxe pour frais de chambre de commerce', bp: chamber, detail: `${pct(chamber)}${t.overrides.chamberBp != null ? ', votre taux' : ''}` });
	else if (firstYear) notes.push('Pas de taxe pour frais de chambre la première année d’activité.');
	if (t.versementLiberatoire) {
		const vl = t.overrides.vlBp ?? MICRO_VL.value.rateBp;
		if (t.overrides.vlBp != null) own.push('versement libératoire');
		parts.push({ key: 'tax', label: 'Impôt sur le revenu (versement libératoire)', bp: vl, detail: `${pct(vl)} du chiffre d’affaires, payé avec les cotisations` });
	} else if (t.householdRateBp != null) {
		const ab = MICRO_ABATEMENT.value.rateBp;
		const bp = Math.round(t.householdRateBp * (1 - ab / 10000) * 100) / 100;
		parts.push({ key: 'tax', label: 'Impôt sur le revenu (estimation)', bp, detail: `taux du foyer ${pct(t.householdRateBp)} sur ${pct(10000 - ab)} du CA (abattement forfaitaire) : estimation, dépend du foyer` });
	} else notes.push('Impôt sur le revenu non compté : indiquez le taux de votre foyer ou le versement libératoire.');
	const total = Math.round(parts.reduce((s, x) => s + x.bp, 0) * 100) / 100;
	return { parts, totalBp: total, notes, own };
}

/** Yearly fixed amounts in force for a year (CFE exempt the year of creation). */
export function yearlyFixed(t: TaxSetup, year: number) {
	const created = t.activityStart ? Number(t.activityStart.slice(0, 4)) : null;
	const cfe = created === year ? 0 : created === year - 1 ? Math.round(t.cfeAnnualCents / 2) : t.cfeAnnualCents;
	return {
		cfeCents: cfe,
		cfeNote: created === year ? 'CFE : exonérée l’année de création.' : created === year - 1 ? 'CFE : base réduite de moitié la deuxième année (estimation : la moitié du montant saisi).' : null,
		insuranceCents: t.insuranceAnnualCents,
		otherCents: t.otherFixedAnnualCents,
		totalCents: cfe + t.insuranceAnnualCents + t.otherFixedAnnualCents,
		source: CFE_RULES.source
	};
}

export interface NetPathInput {
	/** the turnover the path starts from (earned or received, HT) */
	revenueCents: Cents;
	rates: MicroRates;
	/** months covered (1 for a month, 12 for a year) */
	months: number;
	fixed: ReturnType<typeof yearlyFixed>;
	/** professional expenses of the period */
	vehicleCents: Cents;
	suppliesCents: Cents;
	otherDirectCents: Cents;
	/** paid to others (partners, occasional help, payroll) */
	othersCents?: Cents;
	/** hours actually worked by the owner in the period (minutes), unbilled share included */
	workedMinutes: number;
	/** turnover-proportional amount already computed elsewhere (ledger rounds per visit) */
	chargesCents?: Cents;
}

export interface NetLine {
	key: string;
	label: string;
	cents: Cents;
	detail?: string;
	sign: 1 | -1 | 0;
}

/**
 * From turnover to pocket, line by line: contributions, CFP, chamber tax, income tax, CFE,
 * insurance and other fixed costs, professional expenses, what goes to others, then
 * « ce qui reste pour moi » and its value per hour actually worked.
 */
export function netPath(x: NetPathInput) {
	const lines: NetLine[] = [{ key: 'revenue', label: 'Chiffre d’affaires', cents: x.revenueCents, sign: 0 }];
	const charges = x.chargesCents ?? Math.round((x.revenueCents * x.rates.totalBp) / 10000);
	splitParts(charges, x.rates.parts).forEach((c, i) => lines.push({ key: x.rates.parts[i].key, label: x.rates.parts[i].label, cents: c, detail: x.rates.parts[i].detail, sign: -1 }));
	const share = (annual: number) => Math.round((annual * x.months) / 12);
	if (x.fixed.cfeCents || x.fixed.cfeNote) lines.push({ key: 'cfe', label: 'CFE', cents: share(x.fixed.cfeCents), detail: x.fixed.cfeNote ?? `${eur(x.fixed.cfeCents)} par an`, sign: -1 });
	if (x.fixed.insuranceCents) lines.push({ key: 'insurance', label: 'Assurance', cents: share(x.fixed.insuranceCents), detail: `${eur(x.fixed.insuranceCents)} par an`, sign: -1 });
	if (x.vehicleCents) lines.push({ key: 'vehicle', label: 'Véhicule', cents: x.vehicleCents, sign: -1 });
	if (x.suppliesCents) lines.push({ key: 'supplies', label: 'Fournitures', cents: x.suppliesCents, sign: -1 });
	const other = x.otherDirectCents + share(x.fixed.otherCents);
	if (other) lines.push({ key: 'other', label: 'Autres frais (parking, téléphone, comptabilité…)', cents: other, sign: -1 });
	if (x.othersCents) lines.push({ key: 'others', label: 'Payé aux partenaires et renforts', cents: x.othersCents, sign: -1 });
	const out = lines.filter((l) => l.sign === -1).reduce((t, l) => t + l.cents, 0);
	const remains = x.revenueCents - out;
	lines.push({ key: 'remains', label: 'Ce qui reste pour moi', cents: remains, sign: 0 });
	return { lines, chargesCents: charges, remainsCents: remains, perWorkedHourCents: x.workedMinutes > 0 ? Math.round((remains * 60) / x.workedMinutes) : null, notes: x.rates.notes };
}

/** Price that leaves `netPerWorkedHour` after everything: P = (costs + goal × billable-hour equivalent) ÷ (1 − rates). */
export function netFloorPrice(p: EconProfile, j: JobInput, netPerWorkedHourCents: Cents): Cents {
	const e = jobEconomics({ ...p, ownerTargetHourlyCents: 0 }, { ...j, revenueCents: 0 });
	const goal = Math.round((netPerWorkedHourCents * workedMinutes(p, j.ownerMinutes)) / 60);
	return targetPrice(e.directCents + e.fixedShareCents + goal, p.turnoverChargeBp, 0);
}

/** Tax on a taxable income for a number of parts (scale per part, no cap or décote). */
export function incomeTax(taxableCents: Cents, parts: number, date: string): Cents {
	const scale = valueAt(INCOME_TAX_SCALE.value, date);
	const per = taxableCents / parts;
	let tax = 0;
	let lower = 0;
	for (const b of scale) {
		const upper = b.upToCents ?? Infinity;
		if (per > lower) tax += ((Math.min(per, upper) - lower) * b.rateBp) / 10000;
		lower = upper;
	}
	return Math.round(tax * parts);
}

/**
 * Help a standard-regime micro-entrepreneur estimate the household rate on the extra income with
 * three answers: parts, the household's other taxable income, the expected micro turnover.
 */
export function estimateHouseholdRate(q: { parts: number; otherTaxableCents: Cents; microTurnoverCents: Cents; date: string }) {
	const ab = Math.max(Math.round((q.microTurnoverCents * MICRO_ABATEMENT.value.rateBp) / 10000), MICRO_ABATEMENT.value.minimumCents);
	const microTaxable = Math.max(0, q.microTurnoverCents - ab);
	const without = incomeTax(q.otherTaxableCents, q.parts, q.date);
	const withMicro = incomeTax(q.otherTaxableCents + microTaxable, q.parts, q.date);
	const extra = withMicro - without;
	return { microTaxableCents: microTaxable, extraTaxCents: extra, rateBp: microTaxable > 0 ? Math.round((extra * 10000) / microTaxable) : 0, withoutCents: without, withCents: withMicro };
}

export interface ThresholdAlert {
	key: 'vat_base' | 'vat_major' | 'micro_ceiling';
	level: 'near' | 'crossed';
	thresholdCents: Cents;
	message: string;
}

/** Projected yearly turnover against the VAT franchise thresholds and the micro ceiling. */
export function thresholdAlerts(projectedYearCents: Cents, date: string, vatRegime: 'franchise' | 'assujetti' = 'franchise'): ThresholdAlert[] {
	const out: ThresholdAlert[] = [];
	const near = 0.9;
	const { servicesCents: base, servicesMajoreCents: major } = VAT_FRANCHISE_THRESHOLDS.value;
	if (vatRegime === 'franchise') {
		if (projectedYearCents > major)
			out.push({ key: 'vat_major', level: 'crossed', thresholdCents: major, message: `Votre chiffre d’affaires prévu (${eur(projectedYearCents)}) dépasse ${eur(major)} : la TVA serait due dès le jour du dépassement. Vos prix aux syndics deviendraient TTC (+20 %), et vous pourriez récupérer la TVA sur vos achats.` });
		else if (projectedYearCents > base)
			out.push({ key: 'vat_base', level: 'crossed', thresholdCents: base, message: `Votre chiffre d’affaires prévu (${eur(projectedYearCents)}) dépasse ${eur(base)} : la TVA s’appliquerait à partir du 1er janvier suivant (prix TTC aux syndics, TVA récupérable sur vos achats). Au-delà de ${eur(major)}, ce serait immédiat.` });
		else if (projectedYearCents > base * near)
			out.push({ key: 'vat_base', level: 'near', thresholdCents: base, message: `Votre chiffre d’affaires prévu (${eur(projectedYearCents)}) approche du seuil de franchise de TVA (${eur(base)}). Au-delà, vos prix aux syndics deviendraient TTC.` });
	}
	const ceiling = valueAt(MICRO_CEILING_SERVICES.value, date);
	if (projectedYearCents > ceiling)
		out.push({ key: 'micro_ceiling', level: 'crossed', thresholdCents: ceiling, message: `Au-delà de ${eur(ceiling)} deux années de suite, vous quitteriez le régime micro au 1er janvier suivant (régime réel : comptabilité complète, cotisations sur le bénéfice).` });
	else if (projectedYearCents > ceiling * near)
		out.push({ key: 'micro_ceiling', level: 'near', thresholdCents: ceiling, message: `Votre chiffre d’affaires prévu approche du plafond micro (${eur(ceiling)}).` });
	return out;
}
