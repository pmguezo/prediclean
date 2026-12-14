// Scenarios: dated changes on top of the confirmed round (an identified baseline version).
// - additions: contracts with scenario_id
// - removals: scenario_removal rows (a stop date)
// - term changes on existing contracts: scenario_term rows. Accepting writes them as new
//   contract terms on the SAME contract, so exceptions, pinned visits, assignments and
//   recorded actuals are preserved.
// Accepting is explicit, transactional and once only; it refuses a stale baseline that the
// owner has not reviewed, and new or worsened conflicts that the owner has not resolved.
import { all, one, run, tx } from './db/index.ts';
import { ValidationError, ConflictError } from './errors.ts';
import { idempotent } from './quotes.ts';
import { changeTerms, planVersion, validateTerm, termsByContract, termAt, type TermFields } from './terms.ts';
import { getSettings } from './settings.ts';
import { buildDay, plannedVisits, type PlannedVisit } from './round.ts';
import { travelFn } from './geo/travel.ts';
import { simulateDay, type Conflict } from '#lib/domain/schedule.ts';
import { addDays, eachDay, isValidDate, todayParis, type ISODate } from '#lib/domain/dates.ts';

export function listScenarios(b: number) {
	const pv = planVersion(b);
	return all<{ id: number; name: string; status: string; kind: string | null; created_at: string; accepted_at: string | null; added: number; removed: number; changed: number; extras: number; base_version: number | null }>(
		`SELECT s.id, s.name, s.status, s.kind, s.created_at, s.accepted_at, s.base_version,
		   (SELECT count(*) FROM contract c WHERE c.scenario_id = s.id) added,
		   (SELECT count(*) FROM scenario_removal r WHERE r.scenario_id = s.id) removed,
		   (SELECT count(*) FROM scenario_term t WHERE t.scenario_id = s.id) changed,
		   (SELECT count(*) FROM scenario_change x WHERE x.scenario_id = s.id) extras
		 FROM scenario s WHERE s.business_id = ? ORDER BY s.status = 'draft' DESC, s.id DESC`,
		b
	).map((s) => ({ ...s, totalChanges: s.added + s.removed + s.changed + s.extras, stale: s.status === 'draft' && s.base_version !== null && s.base_version !== pv }));
}

export interface ScenarioItemView {
	id: string;
	kind: 'ajout' | 'retrait' | 'modification' | 'expense' | 'hours' | 'alt_job';
	contractId?: number;
	changeId?: number;
	label: string;
	detail: string;
	fromDate: string;
}

/** Human-readable breakdown of every modification inside a scenario (for inspection & per-item removal). */
export function scenarioItems(b: number, scenarioId: number): ScenarioItemView[] {
	const items: ScenarioItemView[] = [];
	const added = all<{ id: number; site_name: string; label: string | null; start_date: string; price_cents: number; billing_mode: string; duration_min: number }>(
		`SELECT c.id, s.name site_name, c.label, c.start_date, c.price_cents, c.billing_mode, c.duration_min
		 FROM contract c JOIN site s ON s.id = c.site_id WHERE c.business_id = ? AND c.scenario_id = ?`,
		b, scenarioId
	);
	for (const a of added) {
		items.push({
			id: `add:${a.id}`,
			kind: 'ajout',
			contractId: a.id,
			label: a.label || a.site_name,
			detail: `${a.duration_min} min${a.price_cents > 0 ? ` · ${(a.price_cents / 100).toLocaleString('fr-FR')} € HT` : ''}`,
			fromDate: a.start_date
		});
	}
	const removed = all<{ contract_id: number; from_date: string | null; site_name: string }>(
		`SELECT r.contract_id, r.from_date, s.name site_name
		 FROM scenario_removal r JOIN contract c ON c.id = r.contract_id JOIN site s ON s.id = c.site_id
		 WHERE r.scenario_id = ? AND c.business_id = ?`,
		scenarioId, b
	);
	for (const r of removed) {
		items.push({
			id: `rem:${r.contract_id}`,
			kind: 'retrait',
			contractId: r.contract_id,
			label: r.site_name,
			detail: 'Contrat arrêté dans ce scénario',
			fromDate: r.from_date ?? todayParis()
		});
	}
	const mods = all<{ contract_id: number; effective_from: string; data: string; reason: string | null; site_name: string }>(
		`SELECT t.contract_id, t.effective_from, t.data, t.reason, s.name site_name
		 FROM scenario_term t JOIN contract c ON c.id = t.contract_id JOIN site s ON s.id = c.site_id
		 WHERE t.scenario_id = ? AND c.business_id = ?`,
		scenarioId, b
	);
	for (const m of mods) {
		const d = JSON.parse(m.data) as Record<string, unknown>;
		const parts: string[] = [];
		if (typeof d.price_cents === 'number') parts.push(`nouveau prix ${(d.price_cents / 100).toLocaleString('fr-FR')} € HT`);
		if (d.recurrence) parts.push('jours déplacés');
		if (d.worker_id) {
			const w = one<{ name: string }>(`SELECT name FROM worker WHERE id = ?`, d.worker_id)?.name;
			parts.push(w ? `confié à ${w}` : 'sous-traité');
		}
		items.push({
			id: `mod:${m.contract_id}:${m.effective_from}`,
			kind: 'modification',
			contractId: m.contract_id,
			label: m.site_name,
			detail: parts.join(', ') || m.reason || 'Conditions modifiées',
			fromDate: m.effective_from
		});
	}
	const changes = all<{ id: number; kind: string; data: string }>(
		`SELECT id, kind, data FROM scenario_change WHERE scenario_id = ? ORDER BY id`,
		scenarioId
	);
	for (const ch of changes) {
		const d = JSON.parse(ch.data) as Record<string, unknown>;
		if (ch.kind === 'expense') {
			items.push({
				id: `chg:${ch.id}`,
				kind: 'expense',
				changeId: ch.id,
				label: String(d.label || 'Dépense'),
				detail: `${((Number(d.amountCents) || 0) / 100).toLocaleString('fr-FR')} € (${d.recurrence === 'monthly' ? 'par mois' : d.recurrence === 'yearly' ? 'par an' : 'ponctuel'})`,
				fromDate: String(d.from || todayParis())
			});
		} else if (ch.kind === 'hours') {
			items.push({
				id: `chg:${ch.id}`,
				kind: 'hours',
				changeId: ch.id,
				label: String(d.label || 'Heures salariées'),
				detail: `+${d.hoursPerWeek} h/sem à ${((Number(d.hourlyCostCents) || 0) / 100).toLocaleString('fr-FR')} €/h`,
				fromDate: String(d.from || todayParis())
			});
		} else if (ch.kind === 'alt_job') {
			items.push({
				id: `chg:${ch.id}`,
				kind: 'alt_job',
				changeId: ch.id,
				label: String(d.label || 'Travail de remplacement'),
				detail: `+${((Number(d.revenueCentsPerMonth) || 0) / 100).toLocaleString('fr-FR')} €/mois (${d.minutesPerMonth ?? 0} min/mois)`,
				fromDate: String(d.from || todayParis())
			});
		}
	}
	return items;
}

export function removeScenarioChange(b: number, scenarioId: number, changeId: number) {
	draft(b, scenarioId);
	const row = one<{ id: number; kind: string; data: string }>(`SELECT id, kind, data FROM scenario_change WHERE id = ? AND scenario_id = ?`, changeId, scenarioId);
	if (!row) throw new ValidationError('Élément introuvable dans ce scénario.');
	tx(() => {
		run(`DELETE FROM scenario_change WHERE id = ? AND scenario_id = ?`, changeId, scenarioId);
		const d = JSON.parse(row.data) as Record<string, unknown>;
		if (row.kind === 'expense' || row.kind === 'hours') {
			run(`DELETE FROM cash_item WHERE business_id = ? AND scenario_id = ? AND label = ?`, b, scenarioId, String(d.label || (row.kind === 'hours' ? 'Heures salariées' : '')));
		}
	});
}

export function createScenario(b: number, name: string, opts: { kind?: string | null; origin?: unknown } = {}) {
	if (!name?.trim()) throw new ValidationError('Nommez le scénario.');
	return run(
		`INSERT INTO scenario (business_id, name, kind, origin, base_version) VALUES (?, ?, ?, ?, ?)`,
		b, name.trim().slice(0, 120), opts.kind ?? null, opts.origin === undefined ? null : JSON.stringify(opts.origin), planVersion(b)
	).lastInsertRowid as number;
}

export function renameScenario(b: number, id: number, name: string) {
	if (!name?.trim()) throw new ValidationError('Nommez le scénario.');
	run(`UPDATE scenario SET name = ? WHERE id = ? AND business_id = ?`, name.trim().slice(0, 120), id, b);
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
	run(`DELETE FROM scenario_term WHERE scenario_id = ? AND contract_id = ?`, scenarioId, contractId);
}

const TERM_KEYS = ['recurrence', 'duration_min', 'window_start', 'window_end', 'fixed_start', 'preferred_start', 'billing_mode', 'price_cents', 'price_status', 'proration', 'supplies_cents', 'parking_cents', 'other_cents', 'worker_id'] as const;

/**
 * Change a confirmed contract's terms from a date, inside the scenario. The contract keeps its
 * identity: on acceptance the change becomes a dated term of the same contract.
 */
export function modifyInScenario(b: number, scenarioId: number, contractId: number, changes: Record<string, unknown>, fromDate: string, reason?: string | null) {
	draft(b, scenarioId);
	if (!isValidDate(fromDate)) throw new ValidationError('Date invalide.');
	return tx(() => {
		const c = one<{ id: number; start_date: string }>(`SELECT id, start_date FROM contract WHERE id = ? AND business_id = ? AND scenario_id IS NULL`, contractId, b);
		if (!c) throw new ValidationError('Contrat confirmé introuvable.');
		const data: Record<string, unknown> = {};
		for (const k of TERM_KEYS) if (k in changes) data[k] = changes[k];
		if (Object.keys(data).length === 0) throw new ValidationError('Aucun changement à simuler.');
		// validate the merged result now, so an impossible change is refused at entry
		const cur = termAt(termsByContract([contractId]).get(contractId), fromDate);
		if (!cur) throw new ValidationError('Contrat sans conditions.');
		const merged = { ...cur, ...data } as Record<string, unknown>;
		if ('price_cents' in data && !('price_status' in data)) merged.price_status = undefined;
		const f = validateTerm(merged as never, { startDate: c.start_date });
		const stored: Partial<TermFields> = {};
		for (const k of Object.keys(data) as (keyof TermFields)[]) (stored as Record<string, unknown>)[k] = f[k];
		if ('price_cents' in data) stored.price_status = f.price_status;
		if (data.recurrence) stored.anchor_date = fromDate;
		run(
			`INSERT INTO scenario_term (scenario_id, contract_id, effective_from, data, reason) VALUES (?, ?, ?, ?, ?)
			 ON CONFLICT(scenario_id, contract_id, effective_from) DO UPDATE SET data = excluded.data, reason = excluded.reason`,
			scenarioId, contractId, fromDate < c.start_date ? c.start_date : fromDate, JSON.stringify(stored), reason ?? null
		);
		return contractId;
	});
}

// ------------------------------------------------------------ preview

export type DayStatus = 'feasible' | 'pre_existing' | 'new_or_worsened';

export interface ConflictView {
	key: string;
	date: ISODate;
	kind: string;
	message: string;
	excessMin: number;
	baselineExcessMin: number;
}

export interface ScenarioPreview {
	scenarioId: number;
	name: string;
	from: ISODate;
	to: ISODate;
	baseVersion: number | null;
	currentVersion: number;
	stale: boolean;
	days: { date: ISODate; status: DayStatus; baselineFeasible: boolean; scenarioFeasible: boolean; travelDeltaMin: number; visitsBefore: number; visitsAfter: number }[];
	conflicts: ConflictView[];
	preexisting: ConflictView[];
	appointments: { added: AppointmentView[]; removed: AppointmentView[]; shifted: (AppointmentView & { fromStart: number })[] };
	termChanges: { contractId: number; site: string; from: ISODate; changes: Record<string, { old: unknown; new: unknown }> }[];
	lostPins: AppointmentView[];
	keptActuals: number;
}

interface AppointmentView {
	contractId: number;
	site: string;
	date: ISODate;
	start: number | null;
	worker: number | null;
}

function conflictKey(date: string, c: Conflict) {
	return `${date}|${c.kind}|${c.stopId ?? ''}`;
}

/** What would change, day by day, over a horizon: appointments, terms, conflicts (classified). */
export function scenarioPreview(b: number, scenarioId: number, from?: ISODate, to?: ISODate): ScenarioPreview {
	const sc = one<{ id: number; name: string; status: string; base_version: number | null }>(`SELECT id, name, status, base_version FROM scenario WHERE id = ? AND business_id = ?`, scenarioId, b);
	if (!sc) throw new ValidationError('Scénario introuvable.');
	const s = getSettings(b);
	const lo = from ?? todayParis();
	const hi = to ?? addDays(lo, 7 * 8 - 1);
	const base = plannedVisits(b, lo, hi, null);
	const scen = plannedVisits(b, lo, hi, scenarioId);
	const travel = travelFn(b);
	const kinds = new Map(all<{ id: number; kind: string }>(`SELECT id, kind FROM worker WHERE business_id = ?`, b).map((w) => [w.id, w.kind]));
	const owner = all<{ id: number }>(`SELECT id FROM worker WHERE business_id = ? AND kind = 'owner' ORDER BY id LIMIT 1`, b)[0]?.id ?? null;
	const byDate = (v: PlannedVisit[]) => {
		const m = new Map<string, PlannedVisit[]>();
		for (const x of v) m.set(x.date, [...(m.get(x.date) ?? []), x]);
		return m;
	};
	const bd = byDate(base);
	const sd = byDate(scen);
	const days: ScenarioPreview['days'] = [];
	const conflicts: ConflictView[] = [];
	const preexisting: ConflictView[] = [];
	const added: AppointmentView[] = [];
	const removed: AppointmentView[] = [];
	const shifted: (AppointmentView & { fromStart: number })[] = [];
	for (const d of eachDay(lo, hi)) {
		const bv = bd.get(d) ?? [];
		const sv = sd.get(d) ?? [];
		if (bv.length === 0 && sv.length === 0) continue;
		// route each person separately; subcontracted visits are not on anyone's round
		const route = (vs: PlannedVisit[], scen: number | null) => {
			const groups = new Map<number | null, PlannedVisit[]>();
			for (const v of vs) {
				const w = v.workerId ?? owner;
				if (w !== null && kinds.get(w) === 'subcontractor') continue;
				groups.set(w, [...(groups.get(w) ?? []), v]);
			}
			const out = { conflicts: [] as Conflict[], items: [] as ReturnType<typeof simulateDay>['items'], travelMin: 0, feasible: true };
			for (const [w, g] of groups) {
				const sc = simulateDay(buildDay(b, d, { settings: s, visits: g, scenarioId: scen, workerId: w }).input, travel);
				out.conflicts.push(...sc.conflicts.map((c) => ({ ...c, stopId: `${w ?? ''}:${c.stopId ?? ''}` })));
				out.items.push(...sc.items);
				out.travelMin += sc.travelMin;
				out.feasible &&= sc.feasible;
			}
			return out;
		};
		const bs = route(bv, null);
		const ss = route(sv, scenarioId);
		const bmap = new Map(bs.conflicts.map((c) => [conflictKey(d, c), c]));
		let worse = false;
		let pre = false;
		for (const c of ss.conflicts) {
			const k = conflictKey(d, c);
			const old = bmap.get(k);
			const view = { key: k, date: d, kind: c.kind, message: c.message, excessMin: c.excessMin, baselineExcessMin: old?.excessMin ?? 0 };
			if (!old || c.excessMin > old.excessMin) {
				worse = true;
				conflicts.push(view);
			} else {
				pre = true;
				preexisting.push(view);
			}
		}
		days.push({
			date: d,
			status: worse ? 'new_or_worsened' : pre ? 'pre_existing' : 'feasible',
			baselineFeasible: bs.feasible,
			scenarioFeasible: ss.feasible,
			travelDeltaMin: ss.travelMin - bs.travelMin,
			visitsBefore: bv.length,
			visitsAfter: sv.length
		});
		const bstart = new Map(bs.items.filter((i) => i.stop.kind === 'visit').map((i) => [i.stop.meta?.contractId as number, i.start]));
		const sstart = new Map(ss.items.filter((i) => i.stop.kind === 'visit').map((i) => [i.stop.meta?.contractId as number, i.start]));
		for (const v of sv) {
			const view = { contractId: v.contract.id, site: v.contract.site_name, date: d, start: sstart.get(v.contract.id) ?? null, worker: v.contract.worker_id };
			if (!bv.some((x) => x.contract.id === v.contract.id)) added.push(view);
			else {
				const before = bstart.get(v.contract.id);
				if (before !== undefined && view.start !== null && Math.abs(before - view.start) >= 1) shifted.push({ ...view, fromStart: before });
			}
		}
		for (const v of bv) if (!sv.some((x) => x.contract.id === v.contract.id)) removed.push({ contractId: v.contract.id, site: v.contract.site_name, date: d, start: bstart.get(v.contract.id) ?? null, worker: v.contract.worker_id });
	}
	// term changes (old/new) and pinned visits that would no longer be generated
	const st = all<{ contract_id: number; effective_from: string; data: string }>(`SELECT contract_id, effective_from, data FROM scenario_term WHERE scenario_id = ?`, scenarioId);
	const terms = termsByContract(st.map((x) => x.contract_id));
	const termChanges = st.map((x) => {
		const cur = termAt(terms.get(x.contract_id), x.effective_from) as unknown as Record<string, unknown>;
		const data = JSON.parse(x.data) as Record<string, unknown>;
		const site = one<{ name: string }>(`SELECT s.name FROM contract c JOIN site s ON s.id = c.site_id WHERE c.id = ?`, x.contract_id)?.name ?? '';
		return {
			contractId: x.contract_id,
			site,
			from: x.effective_from,
			changes: Object.fromEntries(Object.entries(data).filter(([k, v]) => JSON.stringify(cur?.[k]) !== JSON.stringify(v)).map(([k, v]) => [k, { old: cur?.[k], new: v }]))
		};
	});
	const scenKeys = new Set(plannedVisits(b, lo, addDays(hi, 365), scenarioId, { includeCancelled: true }).map((v) => v.key));
	const lostPins = all<{ contract_id: number; date: string; planned_start: number | null; site: string; worker_id: number | null }>(
		`SELECT v.contract_id, v.date, v.planned_start, s.name site, c.worker_id FROM visit v JOIN contract c ON c.id = v.contract_id JOIN site s ON s.id = c.site_id
		 WHERE v.business_id = ? AND v.date >= ? AND v.status = 'planned' AND (v.locked = 1 OR v.planned_start IS NOT NULL) AND c.scenario_id IS NULL`,
		b, lo
	)
		.filter((v) => !scenKeys.has(`${v.contract_id}|${v.date}`))
		.map((v) => ({ contractId: v.contract_id, site: v.site, date: v.date, start: v.planned_start, worker: v.worker_id }));
	const keptActuals = one<{ n: number }>(`SELECT count(*) n FROM visit WHERE business_id = ? AND status IN ('completed','partial','missed')`, b)!.n;
	const cv = planVersion(b);
	return {
		scenarioId,
		name: sc.name,
		from: lo,
		to: hi,
		baseVersion: sc.base_version,
		currentVersion: cv,
		stale: sc.status === 'draft' && sc.base_version !== null && sc.base_version !== cv,
		days,
		conflicts,
		preexisting,
		appointments: { added, removed, shifted },
		termChanges,
		lostPins,
		keptActuals
	};
}

/** The owner has looked at the scenario against the current baseline. */
export function markReviewed(b: number, scenarioId: number) {
	draft(b, scenarioId);
	run(`UPDATE scenario SET base_version = ? WHERE id = ? AND business_id = ?`, planVersion(b), scenarioId, b);
	return { baseVersion: planVersion(b) };
}

export interface AcceptOptions {
	/** plan version the owner reviewed; refused if the baseline has changed since */
	reviewedVersion?: number | null;
	/** conflict keys the owner accepts knowingly (all new or worsened conflicts must be listed) */
	acknowledge?: string[];
	idempotencyKey?: string | null;
	from?: ISODate;
	to?: ISODate;
}

/**
 * Accept: additions become confirmed (moved, not copied), removals end the baseline contracts,
 * term changes become dated terms of the same contracts. Once only.
 */
export function acceptScenario(b: number, scenarioId: number, opts: AcceptOptions = {}) {
	return idempotent(b, opts.idempotencyKey, `accept:${scenarioId}`, () => {
		const s = one<{ status: string; base_version: number | null }>(`SELECT status, base_version FROM scenario WHERE id = ? AND business_id = ?`, scenarioId, b);
		if (!s) throw new ValidationError('Scénario introuvable.');
		if (s.status === 'accepted') return { already: true, promoted: 0, ended: 0, termsApplied: 0 };
		if (s.status !== 'draft') throw new ValidationError('Scénario abandonné.');
		const pv = planVersion(b);
		if (opts.reviewedVersion !== undefined && opts.reviewedVersion !== null && opts.reviewedVersion !== pv)
			throw new ConflictError('La tournée confirmée a changé depuis votre vérification : relisez les différences avant d’accepter.', { currentVersion: pv });
		const preview = scenarioPreview(b, scenarioId, opts.from, opts.to);
		const ack = new Set(opts.acknowledge ?? []);
		const open = preview.conflicts.filter((c) => !ack.has(c.key));
		if (open.length)
			throw new ConflictError(
				`${open.length} conflit(s) nouveau(x) ou aggravé(s) à résoudre avant d’accepter (par ex. ${open[0].message})`,
				{ conflicts: open }
			);
		const removals = all<{ contract_id: number; from_date: string | null }>(`SELECT contract_id, from_date FROM scenario_removal WHERE scenario_id = ?`, scenarioId);
		for (const r of removals) {
			const from = r.from_date ?? todayParis();
			run(
				`UPDATE contract SET end_date = CASE WHEN end_date IS NULL OR end_date >= ? THEN ? ELSE end_date END,
				   status = CASE WHEN start_date >= ? THEN 'ended' ELSE status END WHERE id = ? AND business_id = ? AND scenario_id IS NULL`,
				from, addDays(from, -1), from, r.contract_id, b
			);
			// only untouched future visits go; recorded actuals stay
			run(`DELETE FROM visit WHERE contract_id = ? AND business_id = ? AND date >= ? AND status = 'planned'`, r.contract_id, b, from);
		}
		const sts = all<{ contract_id: number; effective_from: string; data: string; reason: string | null }>(
			`SELECT contract_id, effective_from, data, reason FROM scenario_term WHERE scenario_id = ? ORDER BY effective_from`,
			scenarioId
		);
		for (const t of sts) {
			changeTerms(b, t.contract_id, JSON.parse(t.data), {
				effectiveFrom: t.effective_from,
				reason: t.reason ?? `Scénario accepté`,
				source: 'scenario'
			});
		}
		const promoted = run(`UPDATE contract SET scenario_id = NULL, status = 'confirmed' WHERE scenario_id = ? AND business_id = ?`, scenarioId, b).changes;
		const promotedCash = run(`UPDATE cash_item SET scenario_id = NULL WHERE scenario_id = ? AND business_id = ?`, scenarioId, b).changes;
		run(
			`UPDATE quote SET status = 'accepted', accepted_at = COALESCE(accepted_at, datetime('now')), scenario_id = NULL, updated_at = datetime('now')
			 WHERE business_id = ? AND status != 'accepted' AND id IN (SELECT quote_id FROM contract WHERE business_id = ? AND quote_id IS NOT NULL AND scenario_id IS NULL)
			 AND scenario_id = ?`,
			b, b, scenarioId
		);
		run(`UPDATE quote_revision SET state = 'issued', issued_at = COALESCE(issued_at, datetime('now')) WHERE quote_id IN (SELECT id FROM quote WHERE business_id = ? AND status = 'accepted') AND rev = (SELECT current_rev FROM quote q WHERE q.id = quote_revision.quote_id)`, b);
		run(
			`UPDATE prospect SET status = 'client', updated_at = datetime('now') WHERE business_id = ? AND site_id IN (SELECT site_id FROM contract WHERE business_id = ? AND quote_id IN (SELECT id FROM quote WHERE business_id = ? AND status = 'accepted'))`,
			b, b, b
		);
		run(`UPDATE scenario SET status = 'accepted', accepted_at = datetime('now') WHERE id = ?`, scenarioId);
		run(
			`INSERT INTO audit_log (business_id, entity, entity_id, action, new_value) VALUES (?, 'scenario', ?, 'accepted', ?)`,
			b, scenarioId, JSON.stringify({ promoted, promotedCash, ended: removals.length, termsApplied: sts.length, acknowledged: [...ack] })
		);
		return { already: false, promoted, promotedCash, ended: removals.length, termsApplied: sts.length };
	});
}

/** Discard: scenario contracts and changes go; confirmed data is untouched. */
export function discardScenario(b: number, scenarioId: number) {
	return tx(() => {
		draft(b, scenarioId);
		run(`UPDATE quote SET scenario_id = NULL WHERE scenario_id = ? AND business_id = ?`, scenarioId, b);
		run(`DELETE FROM contract WHERE scenario_id = ? AND business_id = ?`, scenarioId, b);
		run(`DELETE FROM scenario_removal WHERE scenario_id = ?`, scenarioId);
		run(`DELETE FROM scenario_term WHERE scenario_id = ?`, scenarioId);
		run(`UPDATE scenario SET status = 'discarded' WHERE id = ?`, scenarioId);
	});
}
