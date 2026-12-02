// Working patterns ("Disponibilités"): per person, effective-dated weekday grids with several
// intervals per day (split shifts), break windows, one-off overrides, absences and leave.
import { all, one, run, tx } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { getSettings, type BreakRule, type Settings } from './settings.ts';
import { audit } from './terms.ts';
import { isoWeekday, isValidDate, todayParis, type ISODate } from '#lib/domain/dates.ts';

export interface Interval {
	start: number;
	end: number;
}

export interface DayAvailability {
	working: boolean;
	reason?: string;
	intervals: Interval[];
	breaks: BreakRule[];
	start: { label: string; lat: number; lng: number };
	end: { label: string; lat: number; lng: number };
	source: 'rule' | 'override' | 'settings';
}

interface RuleRow {
	worker_id: number;
	effective_from: string;
	weekday: number;
	intervals: string;
	breaks: string;
}

interface WorkerRow {
	id: number;
	name: string;
	is_owner: number;
	base_label: string | null;
	base_lat: number | null;
	base_lng: number | null;
	end_label: string | null;
	end_lat: number | null;
	end_lng: number | null;
}

export function ownerWorkerId(b: number): number | null {
	return one<{ id: number }>(`SELECT id FROM worker WHERE business_id = ? AND is_owner = 1 ORDER BY id LIMIT 1`, b)?.id ?? null;
}

/** Normalise intervals: sorted, non-overlapping, inside the day, at least 15 minutes each. */
export function validateIntervals(list: unknown, label = 'Horaires'): Interval[] {
	if (!Array.isArray(list)) throw new ValidationError(`${label} invalides.`);
	const out = list
		.map((x) => ({ start: Math.round(Number((x as Interval).start)), end: Math.round(Number((x as Interval).end)) }))
		.sort((a, b) => a.start - b.start);
	for (let i = 0; i < out.length; i++) {
		const x = out[i];
		if (!(x.start >= 0 && x.end <= 1440 && x.end - x.start >= 15)) throw new ValidationError(`${label} : chaque plage doit durer au moins 15 minutes dans la journée.`);
		if (i > 0 && x.start < out[i - 1].end) throw new ValidationError(`${label} : deux plages se chevauchent.`);
	}
	if (out.length > 6) throw new ValidationError(`${label} : 6 plages au plus par jour.`);
	return out;
}

function validateBreaks(list: unknown): BreakRule[] {
	if (!Array.isArray(list)) return [];
	return list.map((b, i) => {
		const x = b as BreakRule;
		const start = Math.round(Number(x.start));
		const end = Math.round(Number(x.end));
		const duration = Math.round(Number(x.duration));
		if (!(start >= 0 && end <= 1440 && duration >= 0 && end >= start + duration)) throw new ValidationError(`Pause ${i + 1} : la fenêtre est plus courte que la pause.`);
		return { label: String(x.label || 'Pause').slice(0, 60), start, end, duration };
	});
}

/**
 * Resolver for one computation: everything is loaded once, then each (worker, date) is O(rules).
 * Order: one-off override → absence/leave → weekly rule in effect → legacy settings.
 */
export function availabilityResolver(b: number, settings?: Settings) {
	const s = settings ?? getSettings(b);
	const rules = all<RuleRow>(`SELECT worker_id, effective_from, weekday, intervals, breaks FROM availability_rule WHERE business_id = ? ORDER BY effective_from`, b);
	const overrides = new Map(
		all<{ worker_id: number; date: string; intervals: string; reason: string | null }>(`SELECT worker_id, date, intervals, reason FROM availability_override WHERE business_id = ?`, b).map((o) => [
			`${o.worker_id}|${o.date}`,
			o
		])
	);
	const absences = all<{ worker_id: number | null; start_date: string; end_date: string; label: string }>(
		`SELECT worker_id, start_date, end_date, label FROM unavailability WHERE business_id = ?`,
		b
	);
	const workers = new Map(all<WorkerRow>(`SELECT id, name, is_owner, base_label, base_lat, base_lng, end_label, end_lat, end_lng FROM worker WHERE business_id = ?`, b).map((w) => [w.id, w]));
	const owner = [...workers.values()].find((w) => w.is_owner)?.id ?? null;
	const byWorker = new Map<number, RuleRow[]>();
	for (const r of rules) byWorker.set(r.worker_id, [...(byWorker.get(r.worker_id) ?? []), r]);
	const fallbackBase = s.base ?? { label: 'Départ', lat: s.regionLat, lng: s.regionLng };
	const fallbackEnd = s.end ?? fallbackBase;
	return (workerId: number | null, date: ISODate): DayAvailability => {
		const wid = workerId ?? owner;
		const w = wid !== null ? workers.get(wid) : undefined;
		const start = w?.base_lat != null && w.base_lng != null ? { label: w.base_label ?? 'Départ', lat: w.base_lat, lng: w.base_lng } : fallbackBase;
		const end =
			w?.end_lat != null && w.end_lng != null ? { label: w.end_label ?? 'Retour', lat: w.end_lat, lng: w.end_lng } : w?.base_lat != null && w.base_lng != null ? start : fallbackEnd;
		const wd = isoWeekday(date);
		// weekly rule in effect: the latest effective_from <= date that defines this weekday
		let intervals: Interval[] | null = null;
		let breaks: BreakRule[] = s.breaks;
		let source: DayAvailability['source'] = 'settings';
		const wr = wid !== null ? byWorker.get(wid) : undefined;
		if (wr?.length) {
			let eff: string | null = null;
			for (const r of wr) if (r.effective_from <= date) eff = r.effective_from;
			if (eff === null) eff = wr[0].effective_from;
			const set = wr.filter((r) => r.effective_from === eff);
			const r = set.find((x) => x.weekday === wd);
			intervals = r ? JSON.parse(r.intervals) : [];
			breaks = r ? JSON.parse(r.breaks) : [];
			source = 'rule';
		} else {
			intervals = s.workingDays.includes(wd) ? [{ start: s.dayStart, end: s.dayEnd }] : [];
		}
		const ov = wid !== null ? overrides.get(`${wid}|${date}`) : undefined;
		if (ov) {
			const iv = JSON.parse(ov.intervals) as Interval[];
			if (iv.length === 0) return { working: false, reason: `Indisponible : ${ov.reason ?? 'exception du jour'}`, intervals: [], breaks: [], start, end, source: 'override' };
			intervals = iv;
			source = 'override';
		}
		const abs = absences.find((a) => (a.worker_id === null || a.worker_id === wid) && a.start_date <= date && a.end_date >= date);
		if (abs) return { working: false, reason: `Indisponible : ${abs.label}`, intervals: [], breaks: [], start, end, source };
		if (!intervals || intervals.length === 0) return { working: false, reason: source === 'settings' ? 'Jour non travaillé dans vos réglages' : 'Jour non travaillé (disponibilités)', intervals: [], breaks: [], start, end, source };
		return { working: true, intervals, breaks, start, end, source };
	};
}

export interface WeekPattern {
	weekday: number;
	intervals: Interval[];
	breaks?: BreakRule[];
}

/** Replace a person's weekly pattern from a date (earlier weeks keep their pattern). */
export function setWeeklyPattern(b: number, workerId: number, effectiveFrom: ISODate, days: WeekPattern[], actor: string | null = null) {
	if (!isValidDate(effectiveFrom)) throw new ValidationError('Date d’effet invalide.');
	if (!one(`SELECT 1 FROM worker WHERE id = ? AND business_id = ?`, workerId, b)) throw new ValidationError('Intervenant introuvable.');
	const clean = [1, 2, 3, 4, 5, 6, 7].map((wd) => {
		const d = days.find((x) => Number(x.weekday) === wd);
		return { weekday: wd, intervals: d ? validateIntervals(d.intervals) : [], breaks: d ? validateBreaks(d.breaks ?? []) : [] };
	});
	if (clean.every((d) => d.intervals.length === 0)) throw new ValidationError('Choisissez au moins un jour travaillé.');
	return tx(() => {
		run(`DELETE FROM availability_rule WHERE worker_id = ? AND effective_from = ?`, workerId, effectiveFrom);
		for (const d of clean) {
			run(
				`INSERT INTO availability_rule (business_id, worker_id, effective_from, weekday, intervals, breaks) VALUES (?, ?, ?, ?, ?, ?)`,
				b, workerId, effectiveFrom, d.weekday, JSON.stringify(d.intervals), JSON.stringify(d.breaks)
			);
		}
		// keep the legacy settings in step for the owner (used where no rule exists)
		const ownerId = ownerWorkerId(b);
		if (ownerId === workerId && effectiveFrom <= todayParis()) {
			const working = clean.filter((d) => d.intervals.length);
			run(
				`UPDATE settings SET working_days = ?, day_start = ?, day_end = ?, breaks = ? WHERE business_id = ?`,
				JSON.stringify(working.map((d) => d.weekday)),
				Math.min(...working.map((d) => d.intervals[0].start)),
				Math.max(...working.map((d) => d.intervals[d.intervals.length - 1].end)),
				JSON.stringify(working[0].breaks),
				b
			);
		}
		audit(b, { entity: 'availability', entityId: workerId, action: 'pattern', effectiveDate: effectiveFrom, new: clean, actor });
		return { ok: true };
	});
}

export function setOverride(b: number, workerId: number, date: ISODate, intervals: Interval[], reason: string | null) {
	if (!isValidDate(date)) throw new ValidationError('Date invalide.');
	if (!one(`SELECT 1 FROM worker WHERE id = ? AND business_id = ?`, workerId, b)) throw new ValidationError('Intervenant introuvable.');
	const iv = intervals.length ? validateIntervals(intervals) : [];
	run(
		`INSERT INTO availability_override (business_id, worker_id, date, intervals, reason) VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(worker_id, date) DO UPDATE SET intervals = excluded.intervals, reason = excluded.reason`,
		b, workerId, date, JSON.stringify(iv), reason?.slice(0, 120) ?? null
	);
}

export function clearOverride(b: number, workerId: number, date: ISODate) {
	run(`DELETE FROM availability_override WHERE business_id = ? AND worker_id = ? AND date = ?`, b, workerId, date);
}

export function patternOf(b: number, workerId: number) {
	const rules = all<RuleRow & { id: number }>(`SELECT id, worker_id, effective_from, weekday, intervals, breaks FROM availability_rule WHERE business_id = ? AND worker_id = ? ORDER BY effective_from, weekday`, b, workerId);
	const versions = [...new Set(rules.map((r) => r.effective_from))];
	return versions.map((v) => ({
		effectiveFrom: v,
		days: rules.filter((r) => r.effective_from === v).map((r) => ({ weekday: r.weekday, intervals: JSON.parse(r.intervals) as Interval[], breaks: JSON.parse(r.breaks) as BreakRule[] }))
	}));
}

// ------------------------------------------------------------ preview of the work affected

export interface AvailabilityChange {
	workerId: number;
	pattern?: { effectiveFrom: ISODate; days: WeekPattern[] } | null;
	override?: { date: ISODate; intervals: Interval[]; reason: string | null } | null;
	absence?: { start: ISODate; end: ISODate; label: string } | null;
}

export interface AffectedVisit {
	contractId: number;
	site: string;
	date: ISODate;
	reason: string;
	/** a proposed next working date for a move */
	suggestedDate: ISODate | null;
}

class Rollback extends Error {
	value: unknown;
	constructor(value: unknown) {
		super('rollback');
		this.value = value;
	}
}

function applyChange(b: number, c: AvailabilityChange, actor: string | null) {
	if (c.pattern) setWeeklyPattern(b, c.workerId, c.pattern.effectiveFrom, c.pattern.days, actor);
	if (c.override) setOverride(b, c.workerId, c.override.date, c.override.intervals, c.override.reason);
	if (c.absence) {
		if (!isValidDate(c.absence.start) || !isValidDate(c.absence.end) || c.absence.end < c.absence.start) throw new ValidationError('Période d’absence invalide.');
		run(`INSERT INTO unavailability (business_id, worker_id, start_date, end_date, label) VALUES (?, ?, ?, ?, ?)`, b, c.workerId, c.absence.start, c.absence.end, (c.absence.label || 'Absence').slice(0, 60));
	}
}

/**
 * The visits that a change would leave on a day off or in conflict, over a horizon. Computed by
 * applying the change inside a transaction that is always rolled back: nothing is saved.
 */
export async function previewAvailability(b: number, c: AvailabilityChange, from: ISODate, to: ISODate): Promise<{ affected: AffectedVisit[]; daysChecked: number }> {
	const { scheduleDay, plannedVisits } = await import('./round.ts');
	const { travelFn } = await import('./geo/travel.ts');
	const { eachDay, addDays } = await import('#lib/domain/dates.ts');
	const affectedOn = (): Map<string, AffectedVisit> => {
		const out = new Map<string, AffectedVisit>();
		const travel = travelFn(b);
		const visits = plannedVisits(b, from, to);
		const dates = [...new Set(visits.map((v) => v.date))];
		for (const d of dates) {
			const day = scheduleDay(b, d, { travel });
			const ids = new Set(day.schedule.conflicts.map((x) => x.stopId));
			for (const it of day.schedule.items) {
				if (it.stop.kind !== 'visit') continue;
				const cid = it.stop.meta?.contractId as number;
				const off = !day.input.working;
				const conf = day.schedule.conflicts.find((x) => x.stopId === it.stop.id) ?? (ids.has(undefined) ? day.schedule.conflicts.find((x) => !x.stopId) : undefined);
				if (off || conf) out.set(`${cid}|${d}`, { contractId: cid, site: it.stop.label, date: d, reason: off ? (day.input.offReason ?? 'Jour non travaillé') : conf!.message, suggestedDate: null });
			}
		}
		return out;
	};
	const before = affectedOn();
	let after: Map<string, AffectedVisit>;
	try {
		tx(() => {
			applyChange(b, c, null);
			const res = affectedOn();
			// suggest the next working day (within two weeks) for each affected visit
			const avail = availabilityResolver(b);
			for (const a of res.values()) {
				for (let i = 1; i <= 14; i++) {
					const d = addDays(a.date, i);
					if (avail(c.workerId, d).working) {
						a.suggestedDate = d;
						break;
					}
				}
			}
			throw new Rollback(res);
		});
		throw new Error('unreachable');
	} catch (e) {
		if (!(e instanceof Rollback)) throw e;
		after = e.value as Map<string, AffectedVisit>;
	}
	void eachDay;
	return { affected: [...after.values()].filter((a) => !before.has(`${a.contractId}|${a.date}`)), daysChecked: 0 };
}

export type AffectedAction = { contractId: number; date: ISODate; action: 'skip' | 'move' | 'keep'; newDate?: ISODate | null };

/** Save the change and the owner's decision for each affected visit, in one transaction. */
export function applyAvailability(b: number, c: AvailabilityChange, actions: AffectedAction[], actor: string | null = null) {
	return tx(() => {
		applyChange(b, c, actor);
		for (const a of actions) {
			if (!one(`SELECT 1 FROM contract WHERE id = ? AND business_id = ?`, a.contractId, b)) throw new ValidationError('Contrat introuvable.');
			if (a.action === 'skip')
				run(
					`INSERT INTO contract_exception (contract_id, date, kind, note) VALUES (?, ?, 'skip', ?) ON CONFLICT(contract_id, date) DO UPDATE SET kind = 'skip', new_date = NULL, note = excluded.note`,
					a.contractId, a.date, 'Indisponibilité'
				);
			else if (a.action === 'move') {
				if (!a.newDate || !isValidDate(a.newDate)) throw new ValidationError('Nouvelle date manquante.');
				run(
					`INSERT INTO contract_exception (contract_id, date, kind, new_date, note) VALUES (?, ?, 'move', ?, ?) ON CONFLICT(contract_id, date) DO UPDATE SET kind = 'move', new_date = excluded.new_date, note = excluded.note`,
					a.contractId, a.date, a.newDate, 'Déplacé (indisponibilité)'
				);
			}
		}
		return { ok: true, skipped: actions.filter((a) => a.action === 'skip').length, moved: actions.filter((a) => a.action === 'move').length };
	});
}
