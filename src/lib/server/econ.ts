// The owner's economic profile: dated, sourced, editable. Quick setup or detailed mode.
// Stored inside the dated assumption versions, so every figure keeps the values of its date.
import { getSettings, updateSettings, economicSnapshot } from './settings.ts';
import { assumptionResolver, recordAssumptions, type EconomicAssumptions } from './terms.ts';
import { ValidationError } from './errors.ts';
import { DEFAULT_TAX_SETUP, fixedPerHour, microRatesAt, type EconProfile, type TaxSetup, type TurnoverPart } from '#lib/domain/economics.ts';
import { MICRO_SOCIAL_RATES } from '#lib/domain/legal.ts';
import { todayParis, type ISODate } from '#lib/domain/dates.ts';

export interface ProfileData {
	/** target compensation for an hour of the owner's time (also the legacy "valeur de mon heure") */
	hourlyValueCents: number;
	/** how the hourly value was obtained and what it includes */
	hourlyBasis: 'entered' | 'derived';
	hourlyIncludes: string;
	/** turnover-based charges, with their source */
	turnoverChargeBp: number;
	turnoverChargeSource: string;
	/** optional commercial reserve on the selling price (advanced) */
	targetMarginBp: number;
	/** fixed costs and the hours that can really be billed */
	fixedAnnualCents: number;
	weeksWorked: number;
	hoursPerWeek: number;
	unbillableShareBp: number;
	overheadPerHourCents: number;
	overheadPerVisitCents: number;
	/** compensation already in payroll costs (owner salaried by the company) */
	ownerCompInPayroll: boolean;
	/** cash timing defaults */
	paymentDelayDays: number;
	chargesPaidMonthly: boolean;
	/** v3: tax status (micro calculation or company estimate); null = v2 single turnover rate */
	tax?: TaxSetup | null;
	/** v3: named parts of the turnover rate, computed for the date from `tax` */
	turnoverParts?: TurnoverPart[];
	taxNotes?: string[];
}

export const PROFILE_DEFAULTS: Omit<ProfileData, 'hourlyValueCents' | 'targetMarginBp' | 'overheadPerHourCents' | 'overheadPerVisitCents'> = {
	hourlyBasis: 'entered',
	hourlyIncludes: 'valeur saisie',
	turnoverChargeBp: 0,
	turnoverChargeSource: 'non renseigné',
	fixedAnnualCents: 0,
	weeksWorked: 45,
	hoursPerWeek: 35,
	unbillableShareBp: 2000,
	ownerCompInPayroll: false,
	paymentDelayDays: 30,
	chargesPaidMonthly: true
};

export function profileDataAt(b: number, date: ISODate = todayParis()): ProfileData & EconomicAssumptions {
	const s = getSettings(b);
	const a = assumptionResolver(b, economicSnapshot(s))(date).data;
	const d = { ...PROFILE_DEFAULTS, ...a } as ProfileData & EconomicAssumptions;
	// the micro calculation replaces the single rate, recomputed for the date (ACRE ends, 1 January changes)
	const tax = d.tax ? { ...DEFAULT_TAX_SETUP, ...d.tax } : null;
	if (tax && tax.regime === 'micro') {
		const r = microRatesAt(tax, date);
		d.turnoverChargeBp = r.totalBp;
		d.turnoverParts = r.parts;
		d.taxNotes = r.notes;
		d.turnoverChargeSource = r.own.length ? `calcul micro-entrepreneur selon les sources officielles ; vos taux : ${r.own.join(', ')}` : 'calcul micro-entrepreneur selon les sources officielles (Urssaf, impots.gouv, service-public)';
	}
	d.tax = tax;
	return d;
}

export function econProfileAt(b: number, date: ISODate = todayParis()): EconProfile {
	const d = profileDataAt(b, date);
	return {
		ownerTargetHourlyCents: d.hourlyValueCents,
		turnoverChargeBp: d.turnoverChargeBp ?? 0,
		reserveBp: d.targetMarginBp,
		vehiclePerKmCents: d.vehicleCostPerKmCents,
		fixedPerOwnerHourCents: d.overheadPerHourCents,
		fixedPerVisitCents: d.overheadPerVisitCents,
		ownerCompInPayroll: !!d.ownerCompInPayroll,
		turnoverParts: d.turnoverParts,
		unbilledShareBp: d.unbillableShareBp
	};
}

export interface QuickSetup {
	/** what you want to earn per month, after the business's own costs (net of charges) */
	monthlyTargetCents?: number | null;
	hourlyValueCents?: number | null;
	weeksWorked: number;
	hoursPerWeek: number;
	unbillableShareBp: number;
	fixedAnnualCents: number;
	turnoverChargeBp: number;
	turnoverChargeSource?: string;
	ownerCompInPayroll?: boolean;
	targetMarginBp?: number;
	paymentDelayDays?: number;
}

/**
 * Derive the hourly value and the fixed cost per hour without double counting: holidays are taken
 * out through weeks worked, unbilled time through the unbillable share, fixed costs are spread over
 * billable hours only, and turnover-based charges stay a separate rate (never folded into the hour).
 */
export function deriveProfile(q: QuickSetup) {
	const weeks = Number(q.weeksWorked);
	const hours = Number(q.hoursPerWeek);
	const unbill = Math.round(Number(q.unbillableShareBp));
	if (!(weeks > 0 && weeks <= 52)) throw new ValidationError('Semaines travaillées : entre 1 et 52.');
	if (!(hours > 0 && hours <= 70)) throw new ValidationError('Heures par semaine : entre 1 et 70.');
	if (!(unbill >= 0 && unbill < 9000)) throw new ValidationError('Part non facturable invalide.');
	if (!(q.turnoverChargeBp >= 0 && q.turnoverChargeBp < 9000)) throw new ValidationError('Taux de charges invalide.');
	const billableHours = weeks * hours * (1 - unbill / 10000);
	let hourly: number;
	let basis: ProfileData['hourlyBasis'];
	let includes: string;
	if (q.hourlyValueCents !== null && q.hourlyValueCents !== undefined) {
		hourly = Math.round(Number(q.hourlyValueCents));
		basis = 'entered';
		includes = 'valeur saisie directement (votre rémunération par heure facturable)';
	} else {
		const monthly = Math.round(Number(q.monthlyTargetCents ?? 0));
		if (!(monthly > 0)) throw new ValidationError('Indiquez ce que vous voulez gagner par mois, ou directement la valeur de votre heure.');
		hourly = Math.round((monthly * 12) / billableHours);
		basis = 'derived';
		includes = `${(monthly / 100).toLocaleString('fr-FR')} € par mois × 12 ÷ ${Math.round(billableHours)} heures facturables par an (congés et temps non facturable déjà retirés ; charges sur le CA comptées à part)`;
	}
	const ohHour = fixedPerHour(Math.round(Number(q.fixedAnnualCents)), weeks, hours, unbill) ?? 0;
	return { hourly, basis, includes, billableHours: Math.round(billableHours), overheadPerHourCents: ohHour };
}

export function saveProfile(b: number, q: QuickSetup, opts: { effectiveFrom?: ISODate; reason?: string | null; actor?: string | null } = {}) {
	const d = deriveProfile(q);
	const from = opts.effectiveFrom ?? todayParis();
	// settings carry the "current" view; dated versions carry history
	updateSettings(b, { hourlyValueCents: d.hourly, overheadPerHourCents: d.overheadPerHourCents, ...(q.targetMarginBp !== undefined ? { targetMarginBp: q.targetMarginBp } : {}) }, { effectiveFrom: from, reason: opts.reason ?? 'Profil économique', actor: opts.actor });
	const cur = profileDataAt(b, from);
	const data = {
		...cur,
		hourlyValueCents: d.hourly,
		hourlyBasis: d.basis,
		hourlyIncludes: d.includes,
		turnoverChargeBp: Math.round(q.turnoverChargeBp),
		turnoverChargeSource: q.turnoverChargeSource ?? (q.turnoverChargeBp === MICRO_SOCIAL_RATES.value.bicServicesBp ? `${MICRO_SOCIAL_RATES.source} (${MICRO_SOCIAL_RATES.checked})` : 'saisi par vous'),
		fixedAnnualCents: Math.round(q.fixedAnnualCents),
		weeksWorked: q.weeksWorked,
		hoursPerWeek: q.hoursPerWeek,
		unbillableShareBp: Math.round(q.unbillableShareBp),
		overheadPerHourCents: d.overheadPerHourCents,
		ownerCompInPayroll: !!q.ownerCompInPayroll,
		paymentDelayDays: Math.max(0, Math.min(180, Math.round(Number(q.paymentDelayDays ?? cur.paymentDelayDays ?? 30)))),
		...(q.targetMarginBp !== undefined ? { targetMarginBp: q.targetMarginBp } : {})
	};
	recordAssumptions(b, data as EconomicAssumptions, from, { source: 'profil', reason: opts.reason ?? 'Profil économique', actor: opts.actor });
	return { ...d, profile: profileDataAt(b, from) };
}

/**
 * Save the tax status (dated). Fixed yearly amounts (CFE, insurance, other) become the fixed-cost
 * budget spread over billable hours; a net hourly goal becomes the hourly value per billable hour.
 */
export function saveTaxSetup(b: number, t: Partial<TaxSetup>, opts: { effectiveFrom?: ISODate; reason?: string | null; actor?: string | null } = {}) {
	const from = opts.effectiveFrom ?? todayParis();
	const cur = profileDataAt(b, from);
	const tax = validateTax({ ...DEFAULT_TAX_SETUP, ...(cur.tax ?? {}), ...t });
	const fixedAnnual = tax.cfeAnnualCents + tax.insuranceAnnualCents + tax.otherFixedAnnualCents;
	const u = cur.unbillableShareBp ?? 2000;
	const hourly = tax.netHourlyGoalCents ? Math.round(tax.netHourlyGoalCents / (1 - u / 10000)) : cur.hourlyValueCents;
	const rates = tax.regime === 'micro' ? microRatesAt(tax, from) : null;
	saveProfile(
		b,
		{
			hourlyValueCents: hourly,
			weeksWorked: cur.weeksWorked,
			hoursPerWeek: cur.hoursPerWeek,
			unbillableShareBp: u,
			fixedAnnualCents: fixedAnnual,
			turnoverChargeBp: rates ? rates.totalBp : (cur.tax?.regime === 'micro' ? 0 : cur.turnoverChargeBp),
			turnoverChargeSource: rates ? 'calcul micro-entrepreneur selon les sources officielles' : cur.turnoverChargeSource,
			ownerCompInPayroll: cur.ownerCompInPayroll,
			targetMarginBp: cur.targetMarginBp,
			paymentDelayDays: cur.paymentDelayDays
		},
		{ effectiveFrom: from, reason: opts.reason ?? 'Statut et impôts', actor: opts.actor }
	);
	const after = profileDataAt(b, from);
	recordAssumptions(b, { ...after, tax, hourlyBasis: tax.netHourlyGoalCents ? 'derived' : after.hourlyBasis, hourlyIncludes: tax.netHourlyGoalCents ? `objectif net ${(tax.netHourlyGoalCents / 100).toLocaleString('fr-FR')} € par heure travaillée, ramené à l’heure facturable (${u / 100} % de temps non facturé)` : after.hourlyIncludes } as EconomicAssumptions, from, { source: 'statut', reason: opts.reason ?? 'Statut et impôts', actor: opts.actor });
	return profileDataAt(b, from);
}

function validateTax(t: TaxSetup): TaxSetup {
	const money = (v: unknown, label: string) => {
		const n = Math.round(Number(v ?? 0));
		if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw new ValidationError(`${label} : montant invalide.`);
		return n;
	};
	const rate = (v: unknown, label: string) => {
		if (v === null || v === undefined || v === '') return null;
		const n = Number(v);
		if (!Number.isFinite(n) || n < 0 || n >= 9000) throw new ValidationError(`${label} : taux invalide.`);
		return Math.round(n * 100) / 100;
	};
	if (!['micro', 'societe'].includes(t.regime)) throw new ValidationError('Régime inconnu.');
	if (!['artisan', 'commercant'].includes(t.registration)) throw new ValidationError('Immatriculation inconnue.');
	if (t.activityStart && !/^\d{4}-\d{2}-\d{2}$/.test(t.activityStart)) throw new ValidationError('Date de début d’activité invalide.');
	return {
		regime: t.regime,
		registration: t.registration,
		versementLiberatoire: !!t.versementLiberatoire,
		acre: !!t.acre,
		activityStart: t.activityStart || null,
		householdRateBp: rate(t.householdRateBp, 'Taux du foyer'),
		cfeAnnualCents: money(t.cfeAnnualCents, 'CFE'),
		insuranceAnnualCents: money(t.insuranceAnnualCents, 'Assurance'),
		otherFixedAnnualCents: money(t.otherFixedAnnualCents, 'Autres frais fixes'),
		overrides: {
			socialBp: rate(t.overrides?.socialBp, 'Cotisations'),
			cfpBp: rate(t.overrides?.cfpBp, 'CFP'),
			chamberBp: rate(t.overrides?.chamberBp, 'Taxe pour frais de chambre'),
			vlBp: rate(t.overrides?.vlBp, 'Versement libératoire')
		},
		ownerContribBp: rate(t.ownerContribBp, 'Cotisations du dirigeant'),
		ownerTaxBp: rate(t.ownerTaxBp, 'Impôt du dirigeant'),
		netHourlyGoalCents: t.netHourlyGoalCents ? money(t.netHourlyGoalCents, 'Objectif net') : null
	};
}
