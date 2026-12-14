// Onboarding: short, resumable, profile-specific. Progress lives in settings.onboarding_todo
// ({ done, skipped }); a skipped step stays on the « à compléter » list until it is done.
// The business is set up (settings.onboarded) once every step is done or skipped.
import { one, run } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { addPerson } from './team.ts';
import { profileDataAt, saveProfile, saveTaxSetup } from './econ.ts';
import { profileState } from './profile.ts';
import type { BusinessProfile } from '#lib/domain/profiles.ts';

export type StepId = 'profil' | 'journee' | 'statut' | 'objectif' | 'renfort' | 'personnes' | 'equipes' | 'masse';

export const STEP_LABELS: Record<StepId, string> = {
	profil: 'Votre activité',
	journee: 'Votre point de départ et vos horaires',
	statut: 'Votre statut, vos cotisations et votre impôt',
	objectif: 'Ce que vous voulez gagner',
	renfort: 'Votre premier partenaire ou renfort',
	personnes: 'Vos salariés',
	equipes: 'Vos équipes et véhicules',
	masse: 'Masse salariale et forme de l’entreprise'
};

export function stepsFor(p: BusinessProfile | null): StepId[] {
	if (p === 'equipe') return ['profil', 'journee', 'personnes', 'equipes', 'masse'];
	if (p === 'renfort') return ['profil', 'journee', 'statut', 'objectif', 'renfort'];
	return ['profil', 'journee', 'statut', 'objectif'];
}

interface Progress {
	done: StepId[];
	skipped: StepId[];
}

function read(b: number): Progress {
	const r = one<{ onboarding_todo: string }>(`SELECT onboarding_todo FROM settings WHERE business_id = ?`, b);
	try {
		const x = JSON.parse(r?.onboarding_todo ?? '{}');
		if (Array.isArray(x)) return { done: [], skipped: x };
		return { done: x.done ?? [], skipped: x.skipped ?? [] };
	} catch {
		return { done: [], skipped: [] };
	}
}

export function onboardingState(b: number) {
	const ps = profileState(b);
	const steps = stepsFor(ps.status === 'unset' ? null : ps.profile);
	const pr = read(b);
	if (ps.status !== 'unset' && !pr.done.includes('profil')) pr.done.push('profil');
	const next = steps.find((s) => !pr.done.includes(s) && !pr.skipped.includes(s)) ?? null;
	const onboarded = !!one<{ onboarded: number }>(`SELECT onboarded FROM settings WHERE business_id = ?`, b)?.onboarded;
	return {
		steps: steps.map((id) => ({ id, label: STEP_LABELS[id], done: pr.done.includes(id), skipped: pr.skipped.includes(id) && !pr.done.includes(id) })),
		next,
		todo: steps.filter((s) => pr.skipped.includes(s) && !pr.done.includes(s)).map((id) => ({ id, label: STEP_LABELS[id] })),
		onboarded
	};
}

export function markStep(b: number, step: StepId, action: 'done' | 'skip') {
	const ps = profileState(b);
	const steps = stepsFor(ps.status === 'unset' ? null : ps.profile);
	if (!steps.includes(step)) throw new ValidationError('Étape inconnue pour ce profil.');
	if (step === 'profil' && action === 'skip') throw new ValidationError('Le choix de l’activité ne peut pas être passé : tout le reste en dépend.');
	const pr = read(b);
	if (action === 'done') {
		if (!pr.done.includes(step)) pr.done.push(step);
		pr.skipped = pr.skipped.filter((s) => s !== step);
	} else if (!pr.skipped.includes(step) && !pr.done.includes(step)) pr.skipped.push(step);
	run(`UPDATE settings SET onboarding_todo = ? WHERE business_id = ?`, JSON.stringify(pr), b);
	const st = onboardingState(b);
	if (!st.next && !st.onboarded) run(`UPDATE settings SET onboarded = 1 WHERE business_id = ?`, b);
	return onboardingState(b);
}

/** Skip all remaining optional steps and let the owner enter their workspace immediately. */
export function finishOnboardingNow(b: number) {
	const ps = profileState(b);
	if (ps.status === 'unset') throw new ValidationError('Choisissez d’abord votre activité.');
	const steps = stepsFor(ps.profile);
	const pr = read(b);
	if (!pr.done.includes('profil')) pr.done.push('profil');
	for (const s of steps) {
		if (!pr.done.includes(s) && !pr.skipped.includes(s)) pr.skipped.push(s);
	}
	run(`UPDATE settings SET onboarding_todo = ?, onboarded = 1 WHERE business_id = ?`, JSON.stringify(pr), b);
	return onboardingState(b);
}

/** « Ce que vous voulez gagner »: a monthly net goal over the hours you plan to work. */
export function saveIncomeGoal(b: number, g: { monthlyNetCents: number; weeksWorked: number; hoursPerWeek: number }) {
	const monthly = Math.round(Number(g.monthlyNetCents));
	const weeks = Number(g.weeksWorked);
	const hours = Number(g.hoursPerWeek);
	if (!(monthly > 0)) throw new ValidationError('Indiquez ce que vous voulez qu’il vous reste par mois.');
	if (!(weeks >= 1 && weeks <= 52 && hours >= 1 && hours <= 70)) throw new ValidationError('Semaines ou heures invalides.');
	const cur = profileDataAt(b);
	saveProfile(b, { hourlyValueCents: cur.hourlyValueCents, weeksWorked: weeks, hoursPerWeek: hours, unbillableShareBp: cur.unbillableShareBp, fixedAnnualCents: cur.fixedAnnualCents, turnoverChargeBp: cur.turnoverChargeBp, targetMarginBp: cur.targetMarginBp, paymentDelayDays: cur.paymentDelayDays }, { reason: 'Objectif de revenu' });
	const perWorkedHour = Math.round((monthly * 12) / (weeks * hours));
	saveTaxSetup(b, { netHourlyGoalCents: perWorkedHour }, { reason: 'Objectif de revenu' });
	return { netHourlyGoalCents: perWorkedHour };
}

/** Pasted lines « Nom ; coût horaire chargé ; heures par semaine » (tab, comma or semicolon). */
export function importPeople(b: number, text: string) {
	const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 200);
	const added: string[] = [];
	const errors: string[] = [];
	for (const [i, l] of lines.entries()) {
		const [name, cost, hours] = l.split(/\t|;|,(?=\s*\d)/).map((x) => x.trim());
		if (i === 0 && /nom/i.test(name) && !/\d/.test(l)) continue; // header
		const c = cost ? Math.round(Number(cost.replace(/\s|€/g, '').replace(',', '.')) * 100) : null;
		const h = hours ? Number(hours.replace(',', '.')) : null;
		try {
			addPerson(b, { name, kind: 'employee', hourly_cost_cents: Number.isFinite(c) ? c : null, paid_hours_week: Number.isFinite(h) ? h : null });
			added.push(name);
		} catch (e) {
			errors.push(`Ligne ${i + 1} : ${(e as Error).message}`);
		}
	}
	return { added, errors };
}
