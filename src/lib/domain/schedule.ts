// Deterministic day-route simulation, insertion evaluation and bounded reordering.
// Times are minutes since local midnight. Travel is direction-specific.

export interface Loc {
	key: string;
	lat: number;
	lng: number;
	label?: string;
}

export type LegSource = 'ign' | 'manual' | 'estimate' | 'test';

export interface Leg {
	minutes: number;
	meters: number;
	source: LegSource;
	/** true when the value is an estimate (provider unavailable, timeout, not yet fetched) */
	uncertain: boolean;
	fetchedAt?: string | null;
	note?: string;
}

export type TravelFn = (from: Loc, to: Loc) => Leg;

export interface Stop {
	id: string;
	kind: 'visit' | 'break';
	label: string;
	loc?: Loc;
	duration: number;
	/** earliest start (access window opens) */
	windowStart: number;
	/** latest end (access window closes) */
	windowEnd: number;
	/** exact start for a pinned appointment / locked visit */
	fixedStart?: number | null;
	/** earliest start the owner chose (a visit moved to a time), without locking it */
	earliestStart?: number | null;
	locked?: boolean;
	/** confirmed = part of the baseline; proposed = simulated prospect */
	status?: 'confirmed' | 'proposed';
	/** previous planned start, to report shifts */
	plannedStart?: number | null;
	meta?: Record<string, unknown>;
}

export interface DayInput {
	date: string;
	startLoc: Loc;
	endLoc: Loc;
	dayStart: number;
	dayEnd: number;
	/** minutes kept free after each visit (transition, unpacking) */
	bufferMin: number;
	stops: Stop[];
	working: boolean;
	offReason?: string;
}

export interface ScheduledStop {
	stop: Stop;
	legIn: Leg | null;
	legFrom: Loc | null;
	arrive: number;
	start: number;
	end: number;
	waitMin: number;
	shiftMin: number | null;
}

export type ConflictKind = 'window' | 'fixed' | 'day_end' | 'day_start' | 'break' | 'day_off' | 'duration';

export interface Conflict {
	kind: ConflictKind;
	stopId?: string;
	/** minutes by which the constraint is violated */
	excessMin: number;
	message: string;
}

export interface DaySchedule {
	date: string;
	feasible: boolean;
	conflicts: Conflict[];
	items: ScheduledStop[];
	legOut: Leg | null;
	depart: number;
	returnAt: number;
	travelMin: number;
	meters: number;
	waitMin: number;
	bufferMin: number;
	siteMin: number;
	breakMin: number;
	committedMin: number;
	uncertainLegs: number;
	legs: { from: Loc; to: Loc; leg: Leg }[];
}

const hhmm = (m: number) => {
	const r = Math.round(m);
	return `${String(Math.floor(r / 60)).padStart(2, '0')}h${String(r % 60).padStart(2, '0')}`;
};

/**
 * Simulate an ordered day. The worker leaves the start location just in time
 * for the first visit (never before dayStart), drives each leg, waits for an
 * access window if early, works, keeps a buffer, and drives home.
 */
export function simulateDay(input: DayInput, travel: TravelFn): DaySchedule {
	const conflicts: Conflict[] = [];
	if (!input.working && input.stops.some((s) => s.kind === 'visit')) {
		conflicts.push({ kind: 'day_off', excessMin: 24 * 60, message: input.offReason ?? 'Jour non travaillé' });
	}
	const items: ScheduledStop[] = [];
	const legs: DaySchedule['legs'] = [];
	let loc: Loc = input.startLoc;
	let t = input.dayStart;
	let travelMin = 0;
	let meters = 0;
	let waitMin = 0;
	let bufferMin = 0;
	let siteMin = 0;
	let breakMin = 0;
	let uncertain = 0;
	let depart: number | null = null;
	let firstLegSeen = false;

	// "Coupure" blocks (unavailable periods between working intervals) only matter between
	// visits: before the first visit they just move the day's start, after the last one they are ignored.
	const isBlock = (s: Stop) => s.kind === 'break' && s.meta?.block === true;
	const firstVisit = input.stops.findIndex((s) => s.kind === 'visit');
	let lastVisit = -1;
	input.stops.forEach((s, i) => {
		if (s.kind === 'visit') lastVisit = i;
	});
	for (let idx = 0; idx < input.stops.length; idx++) {
		const stop = input.stops[idx];
		if (isBlock(stop) && (firstVisit === -1 || idx < firstVisit)) {
			t = Math.max(t, stop.windowEnd);
			continue;
		}
		if (isBlock(stop) && idx > lastVisit) continue;
		let leg: Leg | null = null;
		let from: Loc | null = null;
		if (stop.loc) {
			if (stop.loc.key !== loc.key) {
				leg = travel(loc, stop.loc);
				from = loc;
			} else {
				leg = { minutes: 0, meters: 0, source: 'manual', uncertain: false, note: 'même adresse' };
				from = loc;
			}
		}
		let arrive = t + (leg?.minutes ?? 0);
		if (leg && !firstLegSeen && depart === null) {
			// just-in-time departure for the very first leg
			const earliest = stop.fixedStart ?? stop.windowStart;
			const leave = Math.max(input.dayStart, earliest - leg.minutes);
			if (leave > t) {
				t = leave;
				arrive = t + leg.minutes;
			}
			depart = t;
			firstLegSeen = true;
		}
		if (depart === null && stop.kind === 'visit') depart = t;
		let start = Math.max(arrive, stop.windowStart, stop.earliestStart ?? 0);
		if (stop.fixedStart !== undefined && stop.fixedStart !== null) {
			if (arrive > stop.fixedStart) {
				conflicts.push({
					kind: isBlock(stop) ? 'day_end' : 'fixed',
					stopId: stop.id,
					excessMin: arrive - stop.fixedStart,
					message: isBlock(stop)
						? `Coupure à partir de ${hhmm(stop.fixedStart)} : vous ne seriez de retour qu’à ${hhmm(arrive)}, pendant une période où vous n’êtes pas disponible.`
						: `Arrivée prévue à ${hhmm(arrive)} pour un rendez-vous fixé à ${hhmm(stop.fixedStart)} (${stop.label}).`
				});
			}
			start = Math.max(arrive, stop.fixedStart);
		}
		const end = start + stop.duration;
		if (stop.duration > stop.windowEnd - stop.windowStart) {
			conflicts.push({
				kind: 'duration',
				stopId: stop.id,
				excessMin: stop.duration - (stop.windowEnd - stop.windowStart),
				message: `${stop.label} dure ${stop.duration} min mais le créneau d'accès (${hhmm(stop.windowStart)}–${hhmm(stop.windowEnd)}) est plus court.`
			});
		} else if (end > stop.windowEnd) {
			conflicts.push({
				kind: stop.kind === 'break' ? 'break' : 'window',
				stopId: stop.id,
				excessMin: end - stop.windowEnd,
				message:
					stop.kind === 'break'
						? `La pause (${stop.label}) ne peut plus être prise avant ${hhmm(stop.windowEnd)} : fin à ${hhmm(end)}.`
						: `${stop.label} finirait à ${hhmm(end)}, après la fin du créneau d'accès (${hhmm(stop.windowEnd)}).`
			});
		}
		const wait = start - arrive;
		if (leg) {
			travelMin += leg.minutes;
			meters += leg.meters;
			if (leg.uncertain) uncertain++;
			legs.push({ from: from!, to: stop.loc!, leg });
		}
		// waiting before the first visit isn't counted if we left just in time
		waitMin += wait;
		if (stop.kind === 'visit') siteMin += stop.duration;
		else breakMin += stop.duration;
		items.push({
			stop,
			legIn: leg,
			legFrom: from,
			arrive,
			start,
			end,
			waitMin: wait,
			shiftMin: stop.plannedStart !== undefined && stop.plannedStart !== null ? start - stop.plannedStart : null
		});
		t = end;
		if (stop.kind === 'visit') {
			t += input.bufferMin;
			bufferMin += input.bufferMin;
		}
		loc = stop.loc ?? loc;
	}

	let legOut: Leg | null = null;
	const hasVisits = items.some((i) => i.stop.kind === 'visit');
	if (hasVisits) {
		// the buffer after the last visit is not needed before driving home
		t -= input.bufferMin;
		bufferMin -= input.bufferMin;
		if (loc.key !== input.endLoc.key) {
			legOut = travel(loc, input.endLoc);
			travelMin += legOut.minutes;
			meters += legOut.meters;
			if (legOut.uncertain) uncertain++;
			legs.push({ from: loc, to: input.endLoc, leg: legOut });
			t += legOut.minutes;
		}
	}
	const dep = depart ?? input.dayStart;
	// the first unavailable period after the last visit ends the working interval
	const trailing = input.stops.find((st, i) => i > lastVisit && isBlock(st));
	if (hasVisits && trailing && t > trailing.windowStart) {
		conflicts.push({
			kind: 'day_end',
			stopId: trailing.id,
			excessMin: t - trailing.windowStart,
			message: `Retour prévu à ${hhmm(t)}, après le début de votre coupure (${hhmm(trailing.windowStart)}).`
		});
	} else if (hasVisits && t > input.dayEnd) {
		conflicts.push({
			kind: 'day_end',
			excessMin: t - input.dayEnd,
			message: `Retour prévu à ${hhmm(t)}, après votre fin de journée (${hhmm(input.dayEnd)}).`
		});
	}
	return {
		date: input.date,
		feasible: conflicts.length === 0,
		conflicts,
		items,
		legOut,
		depart: hasVisits ? dep : input.dayStart,
		returnAt: hasVisits ? t : input.dayStart,
		travelMin,
		meters,
		waitMin,
		bufferMin,
		siteMin,
		breakMin,
		committedMin: hasVisits ? t - dep : 0,
		uncertainLegs: uncertain,
		legs
	};
}

export interface InsertionOption {
	position: number;
	schedule: DaySchedule;
	feasible: boolean;
	/** extra driving minutes vs baseline */
	deltaTravelMin: number;
	deltaMeters: number;
	deltaWaitMin: number;
	/** extra time the owner must reserve (return − departure, incl. waiting) */
	deltaCommittedMin: number;
	onSiteMin: number;
	start: number;
	end: number;
	prevLabel: string;
	nextLabel: string;
	/** legs removed from the baseline and legs added */
	displacedLeg: { from: Loc; to: Loc; leg: Leg } | null;
	newLegs: { from: Loc; to: Loc; leg: Leg }[];
	shiftedConfirmed: { id: string; label: string; shiftMin: number }[];
	uncertain: boolean;
	violationMin: number;
	conflicts: Conflict[];
}

function legEq(a: { from: Loc; to: Loc }, b: { from: Loc; to: Loc }) {
	return a.from.key === b.from.key && a.to.key === b.to.key;
}

/** Evaluate inserting `candidate` at every position of the day's ordered stops. */
export function evaluateInsertions(day: DayInput, candidate: Stop, travel: TravelFn): { baseline: DaySchedule; options: InsertionOption[] } {
	const baseline = simulateDay(day, travel);
	const options: InsertionOption[] = [];
	for (let pos = 0; pos <= day.stops.length; pos++) {
		const stops = [...day.stops.slice(0, pos), candidate, ...day.stops.slice(pos)];
		const sched = simulateDay({ ...day, stops }, travel);
		const item = sched.items.find((i) => i.stop.id === candidate.id)!;
		const prevVisit = [...stops.slice(0, pos)].reverse().find((s) => s.kind === 'visit');
		const nextVisit = stops.slice(pos + 1).find((s) => s.kind === 'visit');
		const prevLoc = prevVisit?.loc ?? day.startLoc;
		const nextLoc = nextVisit?.loc ?? day.endLoc;
		const displaced = baseline.legs.find((l) => legEq(l, { from: prevLoc, to: nextLoc })) ?? null;
		const newLegs = sched.legs.filter((l) => l.to.key === candidate.loc?.key || l.from.key === candidate.loc?.key);
		const shifted = sched.items
			.filter((i) => i.stop.status === 'confirmed' && i.stop.kind === 'visit')
			.map((i) => {
				const before = baseline.items.find((b) => b.stop.id === i.stop.id);
				return { id: i.stop.id, label: i.stop.label, shiftMin: before ? i.start - before.start : 0 };
			})
			.filter((s) => s.shiftMin !== 0);
		const violation = sched.conflicts.reduce((s, c) => s + c.excessMin, 0) - baseline.conflicts.reduce((s, c) => s + c.excessMin, 0);
		const newConflicts = sched.conflicts.filter(
			(c) => !baseline.conflicts.some((b) => b.kind === c.kind && b.stopId === c.stopId && b.excessMin >= c.excessMin)
		);
		options.push({
			position: pos,
			schedule: sched,
			feasible: sched.feasible || (newConflicts.length === 0 && violation <= 0),
			deltaTravelMin: sched.travelMin - baseline.travelMin,
			deltaMeters: sched.meters - baseline.meters,
			deltaWaitMin: sched.waitMin - baseline.waitMin,
			deltaCommittedMin: sched.committedMin - baseline.committedMin,
			onSiteMin: candidate.duration,
			start: item.start,
			end: item.end,
			prevLabel: prevVisit?.label ?? 'Départ',
			nextLabel: nextVisit?.label ?? 'Retour',
			displacedLeg: displaced,
			newLegs,
			shiftedConfirmed: shifted,
			uncertain: sched.uncertainLegs > 0,
			violationMin: Math.max(0, violation),
			conflicts: newConflicts
		});
	}
	return { baseline, options };
}

/** Explain why nothing fits: the smallest violation tells the binding constraint. */
export function bindingConstraint(options: InsertionOption[]): Conflict | null {
	const infeasible = options.filter((o) => !o.feasible);
	if (infeasible.length === 0 || infeasible.length < options.length) return null;
	const best = [...infeasible].sort((a, b) => a.violationMin - b.violationMin)[0];
	return best.conflicts.sort((a, b) => b.excessMin - a.excessMin)[0] ?? null;
}

export type RankBy = 'cost' | 'driving' | 'time';

/** Straight-line estimate used for ranking and as a labelled fallback. */
export function estimateLeg(from: Loc, to: Loc): Leg {
	const km = haversineKm(from, to) * 1.35;
	const minutes = Math.max(3, Math.round((km / 32) * 60 + 3));
	return { minutes, meters: Math.round(km * 1000), source: 'estimate', uncertain: true, note: 'estimation à vol d’oiseau' };
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
	const R = 6371;
	const dLat = ((b.lat - a.lat) * Math.PI) / 180;
	const dLng = ((b.lng - a.lng) * Math.PI) / 180;
	const s =
		Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
	return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export interface ReorderResult {
	original: DaySchedule;
	improved: DaySchedule;
	order: Stop[];
	evaluated: number;
	method: string;
	savedTravelMin: number;
	savedMeters: number;
}

/**
 * Bounded reorder of flexible visits. Locked/fixed visits and breaks keep
 * their relative position (anchors). Exhaustive for ≤ 7 flexible stops,
 * otherwise or-opt local search capped at `maxEvaluations`.
 */
export function reorderDay(day: DayInput, travel: TravelFn, maxEvaluations = 5000): ReorderResult {
	const original = simulateDay(day, travel);
	const isAnchor = (s: Stop) => s.kind === 'break' || s.locked || (s.fixedStart !== undefined && s.fixedStart !== null);
	const flexible = day.stops.filter((s) => !isAnchor(s));
	const anchors = day.stops.filter(isAnchor);
	const score = (s: DaySchedule) => (s.feasible ? 0 : 1e6 + s.conflicts.reduce((a, c) => a + c.excessMin, 0) * 1000) + s.travelMin * 10 + s.committedMin;
	let best = { order: day.stops, sched: original, score: score(original) };
	let evaluated = 1;

	// Phase 1: permute flexible stops within their original slots (anchors keep their index).
	const slots = day.stops.map((s, i) => (isAnchor(s) ? -1 : i)).filter((i) => i >= 0);
	const build = (perm: Stop[]): Stop[] => {
		const out = [...day.stops];
		slots.forEach((slot, k) => (out[slot] = perm[k]));
		return out;
	};
	const consider = (order: Stop[]) => {
		const sched = simulateDay({ ...day, stops: order }, travel);
		evaluated++;
		const sc = score(sched);
		if (sc < best.score - 1e-9) best = { order, sched, score: sc };
	};
	let method: string;
	if (flexible.length <= 7) {
		method = 'exhaustif';
		permute(flexible, (p) => {
			if (evaluated < maxEvaluations) consider(build(p));
		});
	} else {
		method = 'or-opt borné';
	}
	// Phase 2: relocate each flexible stop to any position (moves across anchors), until no gain.
	let improved = true;
	while (improved && evaluated < maxEvaluations) {
		improved = false;
		const current = best.order;
		for (let i = 0; i < current.length && evaluated < maxEvaluations; i++) {
			if (isAnchor(current[i])) continue;
			for (let j = 0; j < current.length && evaluated < maxEvaluations; j++) {
				if (i === j) continue;
				const p = [...current];
				const [x] = p.splice(i, 1);
				p.splice(j, 0, x);
				const before = best.score;
				consider(p);
				if (best.score < before) improved = true;
			}
			if (improved) break;
		}
	}
	void anchors;
	return {
		original,
		improved: best.sched,
		order: best.order,
		evaluated,
		method,
		savedTravelMin: original.travelMin - best.sched.travelMin,
		savedMeters: original.meters - best.sched.meters
	};
}

function anchorTime(s: Stop): number {
	return s.fixedStart ?? s.windowStart;
}

function permute<T>(arr: T[], cb: (p: T[]) => void) {
	const a = [...arr];
	const n = a.length;
	const c = new Array(n).fill(0);
	cb([...a]);
	let i = 0;
	while (i < n) {
		if (c[i] < i) {
			if (i % 2 === 0) [a[0], a[i]] = [a[i], a[0]];
			else [a[c[i]], a[i]] = [a[i], a[c[i]]];
			cb([...a]);
			c[i]++;
			i = 0;
		} else {
			c[i] = 0;
			i++;
		}
	}
}

/** Order stops of a day by their planned time (fixed start, else planned, else window start). */
export function sortStops(stops: Stop[]): Stop[] {
	return [...stops].sort((a, b) => {
		const ta = a.fixedStart ?? a.plannedStart ?? a.windowStart;
		const tb = b.fixedStart ?? b.plannedStart ?? b.windowStart;
		return ta - tb || a.id.localeCompare(b.id);
	});
}

/**
 * Deterministic day order: fixed/locked visits, breaks and visits the owner
 * placed explicitly keep their time order; every other flexible visit is
 * inserted where it is feasible and adds the least driving (cheapest insertion),
 * taken in order of access-window opening.
 */
export function orderDay(input: DayInput, travel: TravelFn): Stop[] {
	const isAnchored = (s: Stop) =>
		s.kind === 'break' || (s.fixedStart !== null && s.fixedStart !== undefined) || s.meta?.explicitOrder === true;
	let order = sortStops(input.stops.filter(isAnchored));
	const flexible = input.stops
		.filter((s) => !isAnchored(s))
		.sort((a, b) => a.windowStart - b.windowStart || (a.plannedStart ?? 0) - (b.plannedStart ?? 0) || a.id.localeCompare(b.id));
	for (const f of flexible) {
		let best: { order: Stop[]; key: [number, number, number] } | null = null;
		for (let pos = 0; pos <= order.length; pos++) {
			const cand = [...order.slice(0, pos), f, ...order.slice(pos)];
			const sched = simulateDay({ ...input, stops: cand }, travel);
			const violation = sched.conflicts.filter((c) => c.kind !== 'day_off').reduce((s, c) => s + c.excessMin, 0);
			const key: [number, number, number] = [violation, sched.travelMin, sched.committedMin];
			if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && (key[1] < best.key[1] - 1e-9 || (Math.abs(key[1] - best.key[1]) < 1e-9 && key[2] < best.key[2])))) {
				best = { order: cand, key };
			}
		}
		order = best!.order;
	}
	return order;
}
