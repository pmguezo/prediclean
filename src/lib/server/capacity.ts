// Capacité: hours available, sold on site, travelling, reserved for breaks and admin, unassigned
// demand and genuinely usable gaps — by person and by ISO week.
import { getSettings } from './settings.ts';
import { availabilityFor, buildDay, plannedVisits } from './round.ts';
import { travelFn } from './geo/travel.ts';
import { workersOf } from './ledger.ts';
import { profileDataAt } from './econ.ts';
import { simulateDay } from '#lib/domain/schedule.ts';
import { eachDay, startOfWeek, type ISODate } from '#lib/domain/dates.ts';

export interface CapacityRow {
	workerId: number;
	worker: string;
	kind: string;
	week: ISODate;
	availableMin: number;
	siteMin: number;
	travelMin: number;
	breakMin: number;
	adminMin: number;
	freeMin: number;
	/** free stretches of at least `minGap` minutes inside working intervals, usable for a new job */
	usableGaps: { date: ISODate; start: number; end: number }[];
	usableGapMin: number;
}

export function capacity(b: number, from: ISODate, to: ISODate, opts: { scenarioId?: number | null; minGap?: number } = {}) {
	const s = getSettings(b);
	const minGap = opts.minGap ?? 60;
	const avail = availabilityFor(b, s);
	const workers = [...workersOf(b).values()].filter((w) => w.kind !== 'subcontractor');
	const owner = workers.find((w) => w.kind === 'owner')?.id ?? null;
	const visits = plannedVisits(b, from, to, opts.scenarioId ?? null);
	// with a team, a visit without an assignee is demand nobody has taken yet
	const unassigned = workers.length > 1 ? visits.filter((v) => v.workerId === null) : [];
	const travel = travelFn(b);
	const unbill = (profileDataAt(b, from).unbillableShareBp ?? 0) / 10000;
	const rows = new Map<string, CapacityRow>();
	for (const w of workers) {
		for (const d of eachDay(from, to)) {
			const a = avail(w.id, d);
			const week = startOfWeek(d);
			const k = `${w.id}|${week}`;
			const row = rows.get(k) ?? { workerId: w.id, worker: w.name, kind: w.kind, week, availableMin: 0, siteMin: 0, travelMin: 0, breakMin: 0, adminMin: 0, freeMin: 0, usableGaps: [], usableGapMin: 0 };
			rows.set(k, row);
			if (!a.working) continue;
			const avMin = a.intervals.reduce((t, iv) => t + iv.end - iv.start, 0);
			const brk = a.breaks.reduce((t, x) => t + x.duration, 0);
			row.availableMin += avMin;
			row.breakMin += brk;
			row.adminMin += Math.round((avMin - brk) * unbill);
			const dayVisits = visits.filter((v) => v.date === d && (v.workerId ?? owner) === w.id);
			const ctx = buildDay(b, d, { settings: s, visits: dayVisits, scenarioId: opts.scenarioId ?? null, workerId: w.id });
			const sched = simulateDay(ctx.input, travel);
			row.siteMin += sched.siteMin;
			row.travelMin += sched.travelMin;
			// busy periods: from departure to the end of each visit block, breaks included
			const busy: { start: number; end: number }[] = [];
			let prevEnd: number | null = null;
			for (const it of sched.items) {
				const st = it.legIn ? it.arrive - it.legIn.minutes : it.start;
				busy.push({ start: prevEnd !== null ? Math.min(st, prevEnd) : st, end: it.end });
				prevEnd = it.end;
			}
			if (sched.legOut && prevEnd !== null) busy.push({ start: prevEnd, end: prevEnd + sched.legOut.minutes });
			for (const iv of a.intervals) {
				let cur = iv.start;
				const inside = busy.filter((x) => x.end > iv.start && x.start < iv.end).sort((x, y) => x.start - y.start);
				for (const x of inside) {
					if (x.start - cur >= minGap) row.usableGaps.push({ date: d, start: cur, end: x.start });
					cur = Math.max(cur, x.end);
				}
				if (iv.end - cur >= minGap) row.usableGaps.push({ date: d, start: cur, end: iv.end });
			}
		}
	}
	const list = [...rows.values()].map((r) => {
		r.freeMin = Math.max(0, r.availableMin - r.breakMin - r.adminMin - r.siteMin - r.travelMin);
		r.usableGapMin = r.usableGaps.reduce((t, g) => t + g.end - g.start, 0);
		return r;
	});
	return {
		rows: list,
		unassignedVisits: unassigned.length,
		note: `Temps réservé à l’administratif : ${Math.round(unbill * 100)} % des heures disponibles (profil économique). Un créneau utilisable dure au moins ${minGap} min entre deux engagements, trajets compris.`
	};
}
