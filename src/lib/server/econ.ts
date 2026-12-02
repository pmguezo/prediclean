// The owner's economic profile: dated, sourced, editable. Quick setup or detailed mode.
// Stored inside the dated assumption versions, so every figure keeps the values of its date.
import { getSettings, updateSettings, economicSnapshot } from './settings.ts';
import { assumptionResolver, recordAssumptions, type EconomicAssumptions } from './terms.ts';
import { ValidationError } from './errors.ts';
import { fixedPerHour, type EconProfile } from '#lib/domain/economics.ts';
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
	return { ...PROFILE_DEFAULTS, ...a } as ProfileData & EconomicAssumptions;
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
		ownerCompInPayroll: !!d.ownerCompInPayroll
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
