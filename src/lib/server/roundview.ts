// Serializable day schedules for the calendar + map.
import { buildDay, plannedVisits, type PlannedVisit } from './round.ts';
import { getSettings } from './settings.ts';
import { travelFn } from './geo/travel.ts';
import { orderDay, reorderDay, simulateDay, type DaySchedule, type Stop } from '#lib/domain/schedule.ts';
import { eachDay, type ISODate } from '#lib/domain/dates.ts';
import { ValidationError } from './settings.ts';

export interface DayView {
	date: ISODate;
	working: boolean;
	offReason: string | null;
	feasible: boolean;
	conflicts: { kind: string; message: string; stopId: string | null }[];
	depart: number;
	returnAt: number;
	travelMin: number;
	meters: number;
	waitMin: number;
	siteMin: number;
	breakMin: number;
	committedMin: number;
	uncertainLegs: number;
	home: { lat: number; lng: number; label: string };
	end: { lat: number; lng: number; label: string };
	items: {
		id: string;
		kind: 'visit' | 'break';
		label: string;
		customer: string | null;
		contractId: number | null;
		siteId: number | null;
		lat: number | null;
		lng: number | null;
		arrive: number;
		start: number;
		end: number;
		waitMin: number;
		windowStart: number;
		windowEnd: number;
		fixed: boolean;
		locked: boolean;
		proposed: boolean;
		moved: boolean;
		completed: boolean;
		legIn: { minutes: number; meters: number; source: string; uncertain: boolean; fetchedAt: string | null; note: string | null; fromKey: string; toKey: string; fromLabel: string } | null;
	}[];
	legOut: { minutes: number; meters: number; source: string; uncertain: boolean; fetchedAt: string | null; note: string | null; fromKey: string; toKey: string } | null;
	unlocated: { label: string; siteId: number }[];
}

export function toDayView(sched: DaySchedule, input: ReturnType<typeof buildDay>['input'], visits: PlannedVisit[], unlocated: PlannedVisit[]): DayView {
	const vmap = new Map(visits.map((v) => [`v:${v.key}`, v]));
	const lastVisitLoc = [...sched.items].reverse().find((i) => i.stop.kind === 'visit')?.stop.loc;
	return {
		date: sched.date,
		working: input.working,
		offReason: input.offReason ?? null,
		feasible: sched.feasible,
		conflicts: sched.conflicts.map((c) => ({ kind: c.kind, message: c.message, stopId: c.stopId ?? null })),
		depart: sched.depart,
		returnAt: sched.returnAt,
		travelMin: sched.travelMin,
		meters: sched.meters,
		waitMin: sched.waitMin,
		siteMin: sched.siteMin,
		breakMin: sched.breakMin,
		committedMin: sched.committedMin,
		uncertainLegs: sched.uncertainLegs,
		home: { lat: input.startLoc.lat, lng: input.startLoc.lng, label: input.startLoc.label ?? 'Départ' },
		end: { lat: input.endLoc.lat, lng: input.endLoc.lng, label: input.endLoc.label ?? 'Retour' },
		items: sched.items.map((i) => {
			const pv = vmap.get(i.stop.id);
			return {
				id: i.stop.id,
				kind: i.stop.kind,
				label: i.stop.label,
				customer: (i.stop.meta?.customer as string | null) ?? null,
				contractId: (i.stop.meta?.contractId as number) ?? null,
				siteId: (i.stop.meta?.siteId as number) ?? null,
				lat: i.stop.loc?.lat ?? null,
				lng: i.stop.loc?.lng ?? null,
				arrive: i.arrive,
				start: i.start,
				end: i.end,
				waitMin: i.waitMin,
				windowStart: i.stop.windowStart,
				windowEnd: i.stop.windowEnd,
				fixed: i.stop.fixedStart !== null && i.stop.fixedStart !== undefined,
				locked: !!i.stop.locked,
				proposed: i.stop.status === 'proposed',
				moved: !!pv?.moved,
				completed: pv?.visit?.status === 'completed',
				legIn: i.legIn
					? {
							minutes: i.legIn.minutes,
							meters: i.legIn.meters,
							source: i.legIn.source,
							uncertain: i.legIn.uncertain,
							fetchedAt: i.legIn.fetchedAt ?? null,
							note: i.legIn.note ?? null,
							fromKey: i.legFrom?.key ?? '',
							toKey: i.stop.loc?.key ?? '',
							fromLabel: i.legFrom?.label ?? ''
						}
					: null
			};
		}),
		legOut: sched.legOut
			? {
					minutes: sched.legOut.minutes,
					meters: sched.legOut.meters,
					source: sched.legOut.source,
					uncertain: sched.legOut.uncertain,
					fetchedAt: sched.legOut.fetchedAt ?? null,
					note: sched.legOut.note ?? null,
					fromKey: lastVisitLoc?.key ?? '',
					toKey: input.endLoc.key
				}
			: null,
		unlocated: unlocated.map((u) => ({ label: u.contract.site_name, siteId: u.contract.site_id }))
	};
}

export function roundView(b: number, from: ISODate, to: ISODate, scenarioId: number | null = null): DayView[] {
	const s = getSettings(b);
	const all = plannedVisits(b, from, to, scenarioId);
	const travel = travelFn(b);
	return eachDay(from, to).map((d) => {
		const ctx = buildDay(b, d, { settings: s, visits: all.filter((v) => v.date === d) });
		return toDayView(simulateDay(ctx.input, travel), ctx.input, ctx.visits, ctx.unlocated);
	});
}

/** Preview moving one visit (same day: new planned start; other day: new date). Nothing is saved. */
export function previewMove(b: number, p: { contractId: number; date: ISODate; newDate: ISODate; newStart: number; lock?: boolean }) {
	const s = getSettings(b);
	const travel = travelFn(b);
	const src = buildDay(b, p.date, { settings: s });
	const moving = src.visits.find((v) => v.contract.id === p.contractId);
	if (!moving) throw new ValidationError('Passage introuvable ce jour-là.');
	const id = `v:${moving.key}`;
	const stop = src.input.stops.find((x) => x.id === id);
	if (!stop) throw new ValidationError('Ce site n’est pas localisé.');
	if (stop.locked && !p.lock) throw new ValidationError('Ce passage est à heure fixe ou verrouillé : déverrouillez-le avant de le déplacer.');
	const moved: Stop = { ...stop, plannedStart: p.newStart, earliestStart: p.lock ? null : p.newStart, fixedStart: p.lock ? p.newStart : null, locked: !!p.lock, meta: { ...stop.meta, explicitOrder: true } };
	if (p.newDate === p.date) {
		const before = simulateDay(src.input, travel);
		const stops = orderDay({ ...src.input, stops: src.input.stops.map((x) => (x.id === id ? moved : x)) }, travel);
		const after = simulateDay({ ...src.input, stops }, travel);
		return {
			sameDay: true,
			before: toDayView(before, src.input, src.visits, src.unlocated),
			after: toDayView(after, { ...src.input, stops }, src.visits, src.unlocated)
		};
	}
	const dst = buildDay(b, p.newDate, { settings: s });
	const srcStops = orderDay({ ...src.input, stops: src.input.stops.filter((x) => x.id !== id) }, travel);
	const dstStops = orderDay({ ...dst.input, stops: [...dst.input.stops, moved] }, travel);
	return {
		sameDay: false,
		before: toDayView(simulateDay(src.input, travel), src.input, src.visits, src.unlocated),
		after: toDayView(simulateDay({ ...src.input, stops: srcStops }, travel), { ...src.input, stops: srcStops }, src.visits, src.unlocated),
		targetBefore: toDayView(simulateDay(dst.input, travel), dst.input, dst.visits, dst.unlocated),
		targetAfter: toDayView(simulateDay({ ...dst.input, stops: dstStops }, travel), { ...dst.input, stops: dstStops }, [...dst.visits, moving], dst.unlocated)
	};
}

/** Benchmark a bounded reorder of flexible visits against the current order. */
export function reorderPreview(b: number, date: ISODate) {
	const s = getSettings(b);
	const travel = travelFn(b);
	const ctx = buildDay(b, date, { settings: s });
	const t0 = performance.now();
	const r = reorderDay(ctx.input, travel);
	const ms = performance.now() - t0;
	return {
		method: r.method,
		evaluated: r.evaluated,
		ms: Math.round(ms * 10) / 10,
		savedTravelMin: r.savedTravelMin,
		savedMeters: r.savedMeters,
		original: toDayView(r.original, ctx.input, ctx.visits, ctx.unlocated),
		improved: toDayView(r.improved, { ...ctx.input, stops: r.order }, ctx.visits, ctx.unlocated),
		order: r.improved.items.filter((i) => i.stop.kind === 'visit').map((i) => ({ contractId: i.stop.meta?.contractId as number, start: i.start }))
	};
}
