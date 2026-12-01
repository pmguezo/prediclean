// Scenarios: a named set of additions and removals on top of the confirmed round.
import { all, one, run, tx } from './db/index.ts';
import { ValidationError } from './settings.ts';
import { addDays, isValidDate, todayParis } from '#lib/domain/dates.ts';

export function listScenarios(b: number) {
	return all<{ id: number; name: string; status: string; created_at: string; accepted_at: string | null; added: number; removed: number }>(
		`SELECT s.id, s.name, s.status, s.created_at, s.accepted_at,
		   (SELECT count(*) FROM contract c WHERE c.scenario_id = s.id) added,
		   (SELECT count(*) FROM scenario_removal r WHERE r.scenario_id = s.id) removed
		 FROM scenario s WHERE s.business_id = ? ORDER BY s.status = 'draft' DESC, s.id DESC`,
		b
	);
}

export function createScenario(b: number, name: string) {
	if (!name?.trim()) throw new ValidationError('Nommez le scénario.');
	return run(`INSERT INTO scenario (business_id, name) VALUES (?, ?)`, b, name.trim().slice(0, 120)).lastInsertRowid as number;
}

function draft(b: number, id: number) {
	const s = one<{ status: string }>(`SELECT status FROM scenario WHERE id = ? AND business_id = ?`, id, b);
	if (!s) throw new ValidationError('Scénario introuvable.');
	if (s.status !== 'draft') throw new ValidationError('Ce scénario est déjà accepté ou abandonné : il ne peut plus changer.');
}

export function removeFromScenario(b: number, scenarioId: number, contractId: number, fromDate?: string | null) {
	draft(b, scenarioId);
	const c = one<{ scenario_id: number | null }>(`SELECT scenario_id FROM contract WHERE id = ? AND business_id = ?`, contractId, b);
	if (!c) throw new ValidationError('Contrat introuvable.');
	if (c.scenario_id === scenarioId) {
		run(`DELETE FROM contract WHERE id = ? AND scenario_id = ?`, contractId, scenarioId);
		return;
	}
	if (c.scenario_id !== null) throw new ValidationError('Ce contrat appartient à un autre scénario.');
	if (fromDate && !isValidDate(fromDate)) throw new ValidationError('Date invalide.');
	run(
		`INSERT INTO scenario_removal (scenario_id, contract_id, from_date) VALUES (?, ?, ?) ON CONFLICT(scenario_id, contract_id) DO UPDATE SET from_date = excluded.from_date`,
		scenarioId, contractId, fromDate || todayParis()
	);
}

export function restoreInScenario(b: number, scenarioId: number, contractId: number) {
	draft(b, scenarioId);
	run(`DELETE FROM scenario_removal WHERE scenario_id = ? AND contract_id = ?`, scenarioId, contractId);
}

/** Copy a confirmed contract into the scenario with changes (recurrence, price…) replacing it from a date. */
export function modifyInScenario(b: number, scenarioId: number, contractId: number, changes: Record<string, unknown>, fromDate: string) {
	draft(b, scenarioId);
	if (!isValidDate(fromDate)) throw new ValidationError('Date invalide.');
	return tx(() => {
		const c = one<Record<string, unknown>>(`SELECT * FROM contract WHERE id = ? AND business_id = ? AND scenario_id IS NULL`, contractId, b);
		if (!c) throw new ValidationError('Contrat confirmé introuvable.');
		removeFromScenario(b, scenarioId, contractId, fromDate);
		const merged = { ...c, ...changes };
		const id = run(
			`INSERT INTO contract (business_id, site_id, worker_id, scenario_id, status, label, recurrence, start_date, end_date, duration_min, window_start, window_end, fixed_start, preferred_start, billing_mode, price_cents, supplies_cents, parking_cents, other_cents)
			 VALUES (?, ?, ?, ?, 'proposed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			b, merged.site_id, merged.worker_id, scenarioId, merged.label, typeof merged.recurrence === 'string' ? merged.recurrence : JSON.stringify(merged.recurrence),
			fromDate, merged.end_date, merged.duration_min, merged.window_start, merged.window_end, merged.fixed_start, merged.preferred_start, merged.billing_mode,
			merged.price_cents, merged.supplies_cents, merged.parking_cents, merged.other_cents
		).lastInsertRowid as number;
		return id;
	});
}

/**
 * Accept: scenario contracts become confirmed (moved, not copied, so nothing can be
 * counted twice), removals end the baseline contracts. A second accept is refused.
 */
export function acceptScenario(b: number, scenarioId: number) {
	return tx(() => {
		const s = one<{ status: string }>(`SELECT status FROM scenario WHERE id = ? AND business_id = ?`, scenarioId, b);
		if (!s) throw new ValidationError('Scénario introuvable.');
		if (s.status === 'accepted') return { already: true, promoted: 0, ended: 0 };
		if (s.status !== 'draft') throw new ValidationError('Scénario abandonné.');
		const removals = all<{ contract_id: number; from_date: string | null }>(`SELECT contract_id, from_date FROM scenario_removal WHERE scenario_id = ?`, scenarioId);
		for (const r of removals) {
			const from = r.from_date ?? todayParis();
			run(
				`UPDATE contract SET end_date = CASE WHEN end_date IS NULL OR end_date >= ? THEN ? ELSE end_date END,
				   status = CASE WHEN start_date >= ? THEN 'ended' ELSE status END WHERE id = ? AND business_id = ? AND scenario_id IS NULL`,
				from, addDays(from, -1), from, r.contract_id, b
			);
			run(`DELETE FROM visit WHERE contract_id = ? AND business_id = ? AND date >= ? AND status = 'planned'`, r.contract_id, b, from);
		}
		const promoted = run(`UPDATE contract SET scenario_id = NULL, status = 'confirmed' WHERE scenario_id = ? AND business_id = ?`, scenarioId, b).changes;
		run(`UPDATE prospect SET status = 'client', updated_at = datetime('now') WHERE business_id = ? AND site_id IN (SELECT site_id FROM contract WHERE business_id = ? AND quote_id IN (SELECT id FROM quote WHERE scenario_id = ?))`, b, b, scenarioId);
		run(`UPDATE scenario SET status = 'accepted', accepted_at = datetime('now') WHERE id = ?`, scenarioId);
		return { already: false, promoted, ended: removals.length };
	});
}

export function discardScenario(b: number, scenarioId: number) {
	return tx(() => {
		draft(b, scenarioId);
		run(`DELETE FROM contract WHERE scenario_id = ? AND business_id = ?`, scenarioId, b);
		run(`UPDATE scenario SET status = 'discarded' WHERE id = ?`, scenarioId);
	});
}
