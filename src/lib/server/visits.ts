import { one, run } from './db/index.ts';
import { ValidationError, getSettings } from './settings.ts';
import { contractById, plannedVisits, scheduleDay } from './round.ts';
import { allocateMonthly } from '#lib/domain/pricing.ts';
import { endOfMonth, isValidDate, startOfMonth } from '#lib/domain/dates.ts';

/** Revenue HT attributed to one visit. Monthly: price split across that month's visits (see allocateMonthly). */
export function visitRevenue(businessId: number, contractId: number, date: string, scenarioId: number | null = null): number {
	const c = contractById(businessId, contractId);
	if (!c) return 0;
	if (c.billing_mode === 'per_visit') return c.price_cents;
	if (c.billing_mode === 'hourly') return Math.round((c.price_cents * c.duration_min) / 60);
	const month = plannedVisits(businessId, startOfMonth(date), endOfMonth(date), scenarioId).filter((v) => v.contract.id === contractId);
	const idx = month.findIndex((v) => v.date === date);
	if (idx < 0) return 0;
	return allocateMonthly(c.price_cents, month.length)[idx];
}

export interface VisitPatch {
	contract_id: number;
	date: string;
	planned_start?: number | null;
	locked?: boolean;
	status?: 'planned' | 'completed' | 'cancelled';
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
		run(
			`UPDATE visit SET est_minutes = ?, est_travel_min = ?, est_meters = ?, est_supplies_cents = ?, est_revenue_cents = ? WHERE id = ?`,
			c.duration_min, item?.legIn?.minutes ?? null, item?.legIn?.meters ?? null, c.supplies_cents ?? s.defaultSuppliesCents,
			visitRevenue(b, p.contract_id, p.date), existing.id
		);
	}
	const sets: string[] = [];
	const vals: unknown[] = [];
	const set = (col: string, v: unknown) => {
		sets.push(`${col} = ?`);
		vals.push(v);
	};
	if ('planned_start' in p) set('planned_start', p.planned_start === null ? null : nn(p.planned_start, 'Heure'));
	if ('locked' in p) set('locked', p.locked ? 1 : 0);
	if (p.status) {
		if (!['planned', 'completed', 'cancelled'].includes(p.status)) throw new ValidationError('Statut inconnu.');
		set('status', p.status);
		set('completed_at', p.status === 'completed' ? new Date().toISOString() : null);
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
