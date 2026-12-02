import { one, run } from './db/index.ts';
import { ValidationError, getSettings } from './settings.ts';
import { contractById, plannedVisits, scheduleDay } from './round.ts';
import { endOfMonth, isValidDate, startOfMonth } from '#lib/domain/dates.ts';
import { recogniseRevenue, visitsForRevenue } from './revenue.ts';
import { assumptionResolver, type PriceStatus } from './terms.ts';
import { economicSnapshot } from './settings.ts';

/** Revenue HT attributed to one visit under the contract terms (null when the price is to be defined). */
export function visitRevenue(businessId: number, contractId: number, date: string, scenarioId: number | null = null): { cents: number | null; status: PriceStatus } {
	const { all: visits } = visitsForRevenue(businessId, date, date, scenarioId);
	const { perVisit } = recogniseRevenue(businessId, visits, startOfMonth(date), endOfMonth(date), scenarioId);
	const r = perVisit.get(`${contractId}|${date}`);
	return r ? { cents: r.cents, status: r.status } : { cents: null, status: 'missing' };
}

export type VisitStatus = 'planned' | 'completed' | 'partial' | 'missed' | 'cancelled';
export const CLOSED_STATUSES: VisitStatus[] = ['completed', 'partial', 'missed'];

export interface VisitPatch {
	contract_id: number;
	date: string;
	planned_start?: number | null;
	/** earliest start chosen by the owner when moving a visit (not locked) */
	earliest_start?: number | null;
	locked?: boolean;
	status?: VisitStatus;
	actual_minutes?: number | null;
	actual_travel_min?: number | null;
	actual_meters?: number | null;
	actual_supplies_cents?: number | null;
	actual_other_cents?: number | null;
	actual_revenue_cents?: number | null;
	note?: string | null;
}

const nn = (v: unknown, label: string) => {
	if (v === null || v === undefined || v === '') return null;
	const n = Number(v);
	if (!Number.isFinite(n) || n < 0) throw new ValidationError(`${label} : valeur invalide.`);
	return Math.round(n);
};

export function upsertVisit(b: number, p: VisitPatch) {
	if (!isValidDate(p.date)) throw new ValidationError('Date invalide.');
	const c = contractById(b, p.contract_id);
	if (!c) throw new ValidationError('Contrat introuvable.');
	let existing = one<{ id: number; est_minutes: number | null }>(`SELECT id, est_minutes FROM visit WHERE contract_id = ? AND date = ?`, p.contract_id, p.date);
	if (!existing) {
		const id = run(`INSERT INTO visit (business_id, contract_id, date) VALUES (?, ?, ?)`, b, p.contract_id, p.date).lastInsertRowid as number;
		existing = { id, est_minutes: null };
	}
	// freeze the original estimates the first time the visit is touched
	if (existing.est_minutes === null) {
		const s = getSettings(b);
		const day = scheduleDay(b, p.date, { settings: s });
		const item = day.schedule.items.find((i) => i.stop.meta?.contractId === p.contract_id);
		const pv = day.visits.find((v) => v.contract.id === p.contract_id);
		const term = pv?.term;
		const rev = visitRevenue(b, p.contract_id, p.date);
		run(
			`UPDATE visit SET est_minutes = ?, est_travel_min = ?, est_meters = ?, est_supplies_cents = ?, est_revenue_cents = ? WHERE id = ?`,
			term?.duration_min ?? c.duration_min, item?.legIn?.minutes ?? null, item?.legIn?.meters ?? null, term?.supplies_cents ?? c.supplies_cents ?? s.defaultSuppliesCents,
			rev.cents, existing.id
		);
	}
	const sets: string[] = [];
	const vals: unknown[] = [];
	const set = (col: string, v: unknown) => {
		sets.push(`${col} = ?`);
		vals.push(v);
	};
	if ('planned_start' in p) set('planned_start', p.planned_start === null ? null : nn(p.planned_start, 'Heure'));
	if ('earliest_start' in p) set('earliest_start', p.earliest_start === null ? null : nn(p.earliest_start, 'Heure'));
	if ('locked' in p) set('locked', p.locked ? 1 : 0);
	if (p.status) {
		if (!['planned', 'completed', 'partial', 'missed', 'cancelled'].includes(p.status)) throw new ValidationError('Statut inconnu.');
		set('status', p.status);
		const closing = CLOSED_STATUSES.includes(p.status);
		set('completed_at', closing ? new Date().toISOString() : null);
		set('closed_at', closing ? new Date().toISOString() : null);
		if (closing) {
			// freeze the rates in effect on the visit date: a later change never rewrites this actual
			const rates = assumptionResolver(b, economicSnapshot(getSettings(b)))(p.date);
			set('rates', JSON.stringify(rates.data));
			set('rates_source', `hypothèses du ${rates.version?.effective_from ?? 'jour'} figées à la clôture`);
			set('revenue_basis', p.actual_revenue_cents !== undefined && p.actual_revenue_cents !== null ? 'actual' : 'estimated');
		}
	}
	if ('actual_minutes' in p) set('actual_minutes', nn(p.actual_minutes, 'Temps réel'));
	if ('actual_travel_min' in p) set('actual_travel_min', nn(p.actual_travel_min, 'Trajet réel'));
	if ('actual_meters' in p) set('actual_meters', nn(p.actual_meters, 'Kilomètres réels'));
	if ('actual_supplies_cents' in p) set('actual_supplies_cents', nn(p.actual_supplies_cents, 'Fournitures réelles'));
	if ('actual_other_cents' in p) set('actual_other_cents', nn(p.actual_other_cents, 'Autres frais réels'));
	if ('actual_revenue_cents' in p) set('actual_revenue_cents', nn(p.actual_revenue_cents, 'Recette réelle'));
	if ('note' in p) set('note', p.note ? String(p.note).slice(0, 1000) : null);
	if (sets.length) run(`UPDATE visit SET ${sets.join(', ')} WHERE id = ? AND business_id = ?`, ...vals, existing.id, b);
	return one(`SELECT * FROM visit WHERE id = ?`, existing.id);
}
