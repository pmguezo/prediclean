// "Aujourd'hui" and "Clôturer la journée": what is planned today, quick outcomes, and the
// end-of-day reconciliation of work done, minutes and kilometres (including the journey home),
// purchases, exceptions and handoffs. Each close freezes the rates it used; a later correction
// adds a new version with a reason. Days never closed stay listed as outstanding.
import { all, one, run } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { getSettings, economicSnapshot } from './settings.ts';
import { scheduleDay, plannedVisits } from './round.ts';
import { visitRevenue } from './visits.ts';
import { assumptionResolver, audit } from './terms.ts';
import { idempotent } from './quotes.ts';
import { ownerWorkerId } from './availability.ts';
import { addDays, isValidDate, todayParis, type ISODate } from '#lib/domain/dates.ts';

export type Outcome = 'done' | 'partial' | 'missed';
const STATUS: Record<Outcome, 'completed' | 'partial' | 'missed'> = { done: 'completed', partial: 'partial', missed: 'missed' };

export interface SpecTask {
	label: string;
	every?: string | null;
}

function siteTasks(siteIds: number[]): Map<number, SpecTask[]> {
	const m = new Map<number, SpecTask[]>();
	if (!siteIds.length) return m;
	const rows = all<{ site_id: number; data: string }>(
		`SELECT s.site_id, s.data FROM site_spec s WHERE s.site_id IN (${siteIds.map(() => '?').join(',')})
		 AND s.version = (SELECT max(version) FROM site_spec x WHERE x.site_id = s.site_id)`,
		...siteIds
	);
	for (const r of rows) {
		const d = JSON.parse(r.data) as { tasks?: SpecTask[] };
		m.set(r.site_id, d.tasks ?? []);
	}
	return m;
}

/** The day as the worker lives it: ordered stops, access notes, navigation, tasks, changes, outcomes. */
export function todayView(b: number, date: ISODate = todayParis(), workerId: number | null = null) {
	const d = scheduleDay(b, date, { workerId });
	const siteIds = [...new Set(d.visits.map((v) => v.contract.site_id))];
	const notes = new Map(
		siteIds.length
			? all<{ id: number; access_notes: string | null; address: string }>(`SELECT id, access_notes, address FROM site WHERE id IN (${siteIds.map(() => '?').join(',')})`, ...siteIds).map((s) => [s.id, s])
			: []
	);
	const tasks = siteTasks(siteIds);
	const close = latestClose(b, workerId ?? ownerWorkerId(b), date);
	const stops = d.schedule.items
		.filter((i) => i.stop.kind === 'visit')
		.map((i) => {
			const pv = d.visits.find((v) => `v:${v.key}` === i.stop.id)!;
			const site = notes.get(pv.contract.site_id);
			const status = pv.visit?.status ?? 'planned';
			return {
				contractId: pv.contract.id,
				siteId: pv.contract.site_id,
				label: i.stop.label,
				customer: pv.contract.customer_name,
				address: site?.address ?? pv.contract.site_address,
				lat: i.stop.loc?.lat ?? null,
				lng: i.stop.loc?.lng ?? null,
				arrive: i.arrive,
				start: i.start,
				end: i.end,
				legMinutes: i.legIn?.minutes ?? 0,
				legUncertain: i.legIn?.uncertain ?? false,
				access: site?.access_notes ?? null,
				tasks: tasks.get(pv.contract.site_id) ?? [],
				status,
				moved: pv.moved,
				fixed: i.stop.fixedStart !== null && i.stop.fixedStart !== undefined,
				actualMinutes: pv.visit?.actual_minutes ?? null,
				note: pv.visit?.note ?? null,
				durationMin: pv.term.duration_min
			};
		});
	return {
		date,
		working: d.input.working,
		offReason: d.input.offReason ?? null,
		depart: d.schedule.depart,
		returnAt: d.schedule.returnAt,
		travelMin: d.schedule.travelMin,
		meters: d.schedule.meters,
		returnLeg: d.schedule.legOut ? { minutes: d.schedule.legOut.minutes, meters: d.schedule.legOut.meters, uncertain: d.schedule.legOut.uncertain } : null,
		conflicts: d.schedule.conflicts.map((c) => c.message),
		unlocated: d.unlocated.map((u) => u.contract.site_name),
		stops,
		closed: close ? { version: close.version, closedAt: close.closed_at } : null
	};
}

interface CloseRow {
	id: number;
	version: number;
	closed_at: string;
	worker_minutes: number | null;
	travel_minutes: number | null;
	vehicle_meters: number | null;
	purchases: string;
	handoffs: string | null;
	notes: string | null;
	reason: string | null;
	travel_minutes_basis: string;
	vehicle_meters_basis: string;
}

export function latestClose(b: number, workerId: number | null, date: ISODate): CloseRow | undefined {
	return one<CloseRow>(
		`SELECT * FROM day_close WHERE business_id = ? AND worker_id = ? AND date = ? AND superseded_at IS NULL ORDER BY version DESC LIMIT 1`,
		b, workerId, date
	);
}

/** Past days with planned visits that were never closed nor individually recorded. */
export function outstandingDays(b: number, workerId: number | null = null, days = 60, today = todayParis()) {
	const wid = workerId ?? ownerWorkerId(b);
	const from = addDays(today, -days);
	const to = addDays(today, -1);
	const visits = plannedVisits(b, from, to).filter((v) => (v.visit?.worker_id ?? v.contract.worker_id ?? wid) === wid);
	const closed = new Set(all<{ date: string }>(`SELECT DISTINCT date FROM day_close WHERE business_id = ? AND worker_id = ? AND superseded_at IS NULL AND date BETWEEN ? AND ?`, b, wid, from, to).map((r) => r.date));
	const out = new Map<string, { date: ISODate; open: number; total: number }>();
	for (const v of visits) {
		if (closed.has(v.date)) continue;
		const o = out.get(v.date) ?? { date: v.date, open: 0, total: 0 };
		o.total++;
		if (!v.visit || v.visit.status === 'planned') o.open++;
		out.set(v.date, o);
	}
	return [...out.values()].filter((o) => o.open > 0).sort((a, b2) => b2.date.localeCompare(a.date));
}

export interface CloseVisitInput {
	contractId: number;
	outcome: Outcome;
	/** real minutes on site (default: planned duration for "done", required for "partial") */
	minutes?: number | null;
	revenueCents?: number | null;
	note?: string | null;
	issue?: string | null;
}

export interface CloseDayInput {
	date: ISODate;
	workerId?: number | null;
	visits: CloseVisitInput[];
	/** real driving minutes for the whole day including the journey home (else planned) */
	travelMinutes?: number | null;
	/** real kilometres driven by the vehicle that day including the journey home (else planned) */
	vehicleKm?: number | null;
	purchases?: { label: string; cents: number }[];
	handoffs?: string | null;
	notes?: string | null;
	/** required for a correction of an already closed day */
	reason?: string | null;
	idempotencyKey?: string | null;
}

/** Largest-remainder split of an integer total by weights (exact reconciliation). */
export function splitByWeights(total: number, weights: number[]): number[] {
	const sum = weights.reduce((s, w) => s + w, 0);
	if (weights.length === 0) return [];
	if (sum <= 0) {
		const base = Math.floor(total / weights.length);
		const out = weights.map(() => base);
		out[out.length - 1] += total - base * weights.length;
		return out;
	}
	const raw = weights.map((w) => (total * w) / sum);
	const out = raw.map(Math.floor);
	let rest = total - out.reduce((s, x) => s + x, 0);
	const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, c) => c.f - a.f || a.i - c.i);
	for (const o of order) {
		if (rest <= 0) break;
		out[o.i]++;
		rest--;
	}
	return out;
}

export function closeDay(b: number, input: CloseDayInput, actor: string | null = null) {
	if (!isValidDate(input.date)) throw new ValidationError('Date invalide.');
	if (input.date > todayParis()) throw new ValidationError('On ne peut pas clôturer une journée à venir.');
	const wid = input.workerId ?? ownerWorkerId(b);
	if (wid === null) throw new ValidationError('Intervenant introuvable.');
	return idempotent(b, input.idempotencyKey, `close:${wid}:${input.date}`, () => {
		const prev = latestClose(b, wid, input.date);
		if (prev && !input.reason?.trim()) throw new ValidationError('Cette journée est déjà clôturée : une correction demande un motif.');
		const s = getSettings(b);
		const rates = assumptionResolver(b, economicSnapshot(s))(input.date);
		const day = scheduleDay(b, input.date, { workerId: input.workerId ?? null });
		const byContract = new Map(day.visits.map((v) => [v.contract.id, v]));
		const items = new Map(day.schedule.items.filter((i) => i.stop.kind === 'visit').map((i) => [i.stop.meta?.contractId as number, i]));
		for (const v of input.visits) if (!byContract.has(v.contractId)) throw new ValidationError('Un passage déclaré n’est pas prévu ce jour-là.');
		const missing = day.visits.filter((v) => !input.visits.some((x) => x.contractId === v.contract.id));
		if (missing.length) throw new ValidationError(`Indiquez ce qui a été fait pour chaque passage (${missing.map((m) => m.contract.site_name).join(', ')}).`);
		// planned travel per visited stop: its incoming leg; the journey home is shared by weight
		const visited = input.visits.filter((v) => v.outcome !== 'missed');
		const plannedLeg = visited.map((v) => items.get(v.contractId)?.legIn?.minutes ?? 0);
		const plannedLegM = visited.map((v) => items.get(v.contractId)?.legIn?.meters ?? 0);
		const ret = day.schedule.legOut;
		const travelPlanned = Math.round(day.schedule.travelMin);
		const metersPlanned = Math.round(day.schedule.meters);
		const travelTotal = input.travelMinutes !== null && input.travelMinutes !== undefined ? Math.round(Number(input.travelMinutes)) : travelPlanned;
		const metersTotal = input.vehicleKm !== null && input.vehicleKm !== undefined ? Math.round(Number(input.vehicleKm) * 1000) : metersPlanned;
		if (!(travelTotal >= 0 && travelTotal < 1440) || !(metersTotal >= 0 && metersTotal < 2_000_000)) throw new ValidationError('Trajets ou kilomètres invalides.');
		const tSplit = splitByWeights(visited.length ? travelTotal : 0, plannedLeg.map((m) => m + (ret ? ret.minutes / visited.length : 0)));
		const mSplit = splitByWeights(visited.length ? metersTotal : 0, plannedLegM.map((m) => m + (ret ? ret.meters / visited.length : 0)));
		const purchases = (input.purchases ?? []).map((p) => {
			const c = Math.round(Number(p.cents));
			if (!Number.isFinite(c) || c < 0) throw new ValidationError('Montant d’achat invalide.');
			return { label: String(p.label || 'Achat').slice(0, 120), cents: c };
		});
		let siteMinutes = 0;
		const applied: { contractId: number; outcome: Outcome; minutes: number | null; revenue: number | null }[] = [];
		for (const v of input.visits) {
			const pv = byContract.get(v.contractId)!;
			const planned = pv.term.duration_min;
			let minutes: number | null;
			if (v.outcome === 'missed') minutes = 0;
			else if (v.minutes !== null && v.minutes !== undefined && v.minutes !== ('' as unknown)) {
				minutes = Math.round(Number(v.minutes));
				if (!(minutes >= 0 && minutes <= 720)) throw new ValidationError('Durée réelle invalide.');
			} else if (v.outcome === 'partial') throw new ValidationError(`Passage partiel à ${pv.contract.site_name} : indiquez le temps passé.`);
			else minutes = planned;
			siteMinutes += minutes ?? 0;
			const rev = visitRevenue(b, v.contractId, input.date);
			let revenue: number | null = rev.cents;
			let basis = 'estimated';
			if (v.revenueCents !== null && v.revenueCents !== undefined) {
				revenue = Math.round(Number(v.revenueCents));
				basis = 'actual';
			} else if (v.outcome === 'missed' && pv.term.billing_mode !== 'monthly') revenue = 0;
			else if (pv.term.billing_mode === 'hourly' && pv.term.price_cents !== null && minutes !== null) revenue = Math.round((pv.term.price_cents * minutes) / 60);
			const idx = visited.findIndex((x) => x.contractId === v.contractId);
			// ensure the visit row exists with its frozen estimates
			let row = one<{ id: number; status: string; actual_minutes: number | null }>(`SELECT id, status, actual_minutes FROM visit WHERE contract_id = ? AND date = ?`, v.contractId, input.date);
			if (!row) {
				const id = run(
					`INSERT INTO visit (business_id, contract_id, date, est_minutes, est_travel_min, est_meters, est_supplies_cents, est_revenue_cents, worker_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					b, v.contractId, input.date, planned, items.get(v.contractId)?.legIn?.minutes ?? null, items.get(v.contractId)?.legIn?.meters ?? null,
					pv.term.supplies_cents ?? s.defaultSuppliesCents, rev.cents, wid
				).lastInsertRowid as number;
				row = { id, status: 'planned', actual_minutes: null };
			}
			run(
				`UPDATE visit SET actual_supplies_cents = CASE WHEN ? = 'missed' THEN 0 ELSE actual_supplies_cents END, status = ?, actual_minutes = ?, actual_travel_min = ?, actual_meters = ?, actual_revenue_cents = ?, revenue_basis = ?, note = COALESCE(?, note), outcome_note = ?,
				   rates = ?, rates_source = ?, closed_at = datetime('now'), completed_at = datetime('now'), worker_id = COALESCE(worker_id, ?) WHERE id = ?`,
				STATUS[v.outcome], STATUS[v.outcome], minutes, idx >= 0 ? tSplit[idx] : 0, idx >= 0 ? mSplit[idx] : 0, revenue, basis, v.note ?? null, v.issue ?? null,
				JSON.stringify(rates.data), `hypothèses du ${rates.version?.effective_from ?? 'jour'} figées à la clôture du ${input.date}`, wid, row.id
			);
			if (prev) audit(b, { entity: 'visit', entityId: row.id, action: 'day_close_correction', effectiveDate: input.date, reason: input.reason, old: { status: row.status, minutes: row.actual_minutes }, new: { status: STATUS[v.outcome], minutes }, actor });
			applied.push({ contractId: v.contractId, outcome: v.outcome, minutes, revenue });
		}
		const version = (prev?.version ?? 0) + 1;
		if (prev) run(`UPDATE day_close SET superseded_at = datetime('now') WHERE id = ?`, prev.id);
		const id = run(
			`INSERT INTO day_close (business_id, worker_id, date, version, closed_by, reason, worker_minutes, travel_minutes, travel_minutes_basis, vehicle_meters, vehicle_meters_basis,
			   return_minutes, return_meters, purchases, handoffs, notes, rates, plan)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			b, wid, input.date, version, actor, input.reason ?? null, siteMinutes + travelTotal, travelTotal,
			input.travelMinutes !== null && input.travelMinutes !== undefined ? 'actual' : 'estimated', metersTotal,
			input.vehicleKm !== null && input.vehicleKm !== undefined ? 'actual' : 'estimated', ret ? Math.round(ret.minutes) : 0, ret ? Math.round(ret.meters) : 0,
			JSON.stringify(purchases), input.handoffs?.slice(0, 2000) ?? null, input.notes?.slice(0, 2000) ?? null, JSON.stringify(rates.data),
			JSON.stringify({ travelMin: travelPlanned, meters: metersPlanned, visits: day.visits.length, returnMin: ret?.minutes ?? 0, returnMeters: ret?.meters ?? 0 })
		).lastInsertRowid as number;
		return {
			id,
			version,
			workerMinutes: siteMinutes + travelTotal,
			travelMinutes: travelTotal,
			vehicleMeters: metersTotal,
			plannedTravelMinutes: travelPlanned,
			plannedMeters: metersPlanned,
			purchasesCents: purchases.reduce((t, p) => t + p.cents, 0),
			visits: applied
		};
	});
}

export function closeHistory(b: number, date: ISODate, workerId: number | null = null) {
	const wid = workerId ?? ownerWorkerId(b);
	return all<CloseRow & { superseded_at: string | null; plan: string; return_minutes: number; return_meters: number }>(
		`SELECT * FROM day_close WHERE business_id = ? AND worker_id = ? AND date = ? ORDER BY version DESC`,
		b, wid, date
	).map((r) => ({ ...r, purchases: JSON.parse(r.purchases) as { label: string; cents: number }[], plan: JSON.parse(r.plan) }));
}

/** Purchases recorded at day close over a period (latest versions only), for actual costs. */
export function purchasesBetween(b: number, from: ISODate, to: ISODate): number {
	return all<{ purchases: string }>(`SELECT purchases FROM day_close WHERE business_id = ? AND superseded_at IS NULL AND date BETWEEN ? AND ?`, b, from, to).reduce(
		(t, r) => t + (JSON.parse(r.purchases) as { cents: number }[]).reduce((x, p) => x + p.cents, 0),
		0
	);
}
