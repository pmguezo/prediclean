// "Simuler un devis": where can a new visit fit, what does it add, what is the floor.
import { getSettings, pricingSnapshot, type Settings } from './settings.ts';
import { buildDay, workerDays } from './round.ts';
import { ensureLegs, makeLoc, travelFn } from './geo/travel.ts';
import { one } from './db/index.ts';
import { signPayload } from './sign.ts';
import { profileDataAt } from './econ.ts';
import { planVersion } from './terms.ts';
import { ValidationError } from './settings.ts';
import { bindingConstraint, evaluateInsertions, type InsertionOption, type Leg, type Loc, type Stop } from '#lib/domain/schedule.ts';
import { computePriceFloor, type PricingAssumptions } from '#lib/domain/pricing.ts';
import { generateOccurrences, type Recurrence } from '#lib/domain/recurrence.ts';
import { addDays, eachDay, isoWeekday, isValidDate, type ISODate } from '#lib/domain/dates.ts';

export interface SimRequest {
	siteId?: number | null;
	target?: { lat: number; lng: number; label: string } | null;
	durationMin: number;
	windowStart: number;
	windowEnd: number;
	fixedStart?: number | null;
	from: ISODate;
	to: ISODate;
	weekdays?: number[] | null;
	scenarioId?: number | null;
	suppliesCents?: number | null;
	parkingCents?: number;
	otherCents?: number;
	rankBy?: 'cost' | 'driving' | 'time';
	routeBudget?: number;
	/** override assumptions (what-if from the quote panel) */
	assumptions?: Partial<PricingAssumptions> | null;
}

export interface LegView {
	fromKey: string;
	toKey: string;
	fromLabel: string;
	toLabel: string;
	fromLat: number;
	fromLng: number;
	toLat: number;
	toLng: number;
	minutes: number;
	meters: number;
	source: Leg['source'];
	uncertain: boolean;
	fetchedAt: string | null;
	note: string | null;
}

export interface StopView {
	id: string;
	label: string;
	kind: 'visit' | 'break';
	lat: number | null;
	lng: number | null;
	start: number;
	end: number;
	arrive: number;
	waitMin: number;
	proposed: boolean;
	locked: boolean;
}

/** Route figures of one simulated option, signed by the server (see sign.ts). */
export interface OptionFacts {
	b: number;
	targetKey: string;
	date: ISODate;
	position: number;
	start: number;
	deltaTravelMin: number;
	deltaMeters: number;
	deltaWaitMin: number;
	deltaCommittedMin: number;
	onSiteMin: number;
	uncertain: boolean;
	planVersion: number;
	issuedAt: string;
}

export interface OptionView {
	id: string;
	/** the person whose round this option uses (team workspaces) */
	workerId: number | null;
	workerName: string;
	/** signed OptionFacts, handed back when the quote is saved */
	token: string;
	date: ISODate;
	weekday: number;
	position: number;
	feasible: boolean;
	start: number;
	end: number;
	prevLabel: string;
	nextLabel: string;
	deltaTravelMin: number;
	deltaMeters: number;
	deltaWaitMin: number;
	deltaCommittedMin: number;
	onSiteMin: number;
	displaced: LegView | null;
	newLegs: LegView[];
	shiftedConfirmed: { id: string; label: string; shiftMin: number }[];
	uncertain: boolean;
	conflicts: string[];
	baseline: { travelMin: number; meters: number; committedMin: number; depart: number; returnAt: number; stops: StopView[]; legs: LegView[] };
	proposed: { travelMin: number; meters: number; committedMin: number; waitMin: number; depart: number; returnAt: number; stops: StopView[]; legs: LegView[] };
	floor: ReturnType<typeof computePriceFloor>;
}

export interface SimResult {
	options: OptionView[];
	considered: number;
	noFit: { message: string; date: ISODate | null }[];
	skippedDays: { date: ISODate; reason: string }[];
	provider: { fetched: number; failed: number; skipped: number; messages: string[] };
	assumptions: PricingAssumptions & { defaultSuppliesCents: number };
	target: { lat: number; lng: number; label: string; key: string };
	suppliesCents: number;
	parkingCents: number;
	otherCents: number;
	/** the same job as a standalone trip from the day's start and back (no round to share) */
	standalone: { minutes: number; meters: number; uncertain: boolean } | null;
}

function legView(l: { from: Loc; to: Loc; leg: Leg }): LegView {
	return {
		fromKey: l.from.key,
		toKey: l.to.key,
		fromLabel: l.from.label ?? '',
		toLabel: l.to.label ?? '',
		fromLat: l.from.lat,
		fromLng: l.from.lng,
		toLat: l.to.lat,
		toLng: l.to.lng,
		minutes: l.leg.minutes,
		meters: l.leg.meters,
		source: l.leg.source,
		uncertain: l.leg.uncertain,
		fetchedAt: l.leg.fetchedAt ?? null,
		note: l.leg.note ?? null
	};
}

function stopsView(items: { stop: Stop; start: number; end: number; arrive: number; waitMin: number }[]): StopView[] {
	return items.map((i) => ({
		id: i.stop.id,
		label: i.stop.label,
		kind: i.stop.kind,
		lat: i.stop.loc?.lat ?? null,
		lng: i.stop.loc?.lng ?? null,
		start: i.start,
		end: i.end,
		arrive: i.arrive,
		waitMin: i.waitMin,
		proposed: i.stop.status === 'proposed',
		locked: !!i.stop.locked
	}));
}

export function assumptionsFrom(s: Settings, o?: Partial<PricingAssumptions> | null): PricingAssumptions {
	const pd = profileDataAt(s.businessId);
	return {
		turnoverParts: pd.turnoverParts,
		unbillableShareBp: pd.unbillableShareBp,
		netHourlyGoalCents: pd.tax?.netHourlyGoalCents ?? null,
		hourlyValueCents: o?.hourlyValueCents ?? s.hourlyValueCents,
		vehicleCostPerKmCents: o?.vehicleCostPerKmCents ?? s.vehicleCostPerKmCents,
		targetMarginBp: o?.targetMarginBp ?? s.targetMarginBp,
		overheadPerHourCents: o?.overheadPerHourCents ?? s.overheadPerHourCents,
		overheadPerVisitCents: o?.overheadPerVisitCents ?? s.overheadPerVisitCents,
		paidWaiting: o?.paidWaiting ?? s.paidWaiting,
		turnoverChargeBp: o?.turnoverChargeBp ?? (pd.turnoverChargeBp ?? 0)
	};
}

export function resolveTarget(b: number, req: Pick<SimRequest, 'siteId' | 'target'>) {
	if (req.siteId) {
		const site = one<{ name: string; lat: number | null; lng: number | null }>(`SELECT name, lat, lng FROM site WHERE id = ? AND business_id = ?`, req.siteId, b);
		if (!site) throw new ValidationError('Site introuvable.');
		if (site.lat === null || site.lng === null) throw new ValidationError('Ce site n’est pas localisé : placez-le sur la carte depuis sa fiche.');
		return makeLoc(site.lat, site.lng, site.name);
	}
	if (req.target && Number.isFinite(req.target.lat) && Number.isFinite(req.target.lng)) return makeLoc(req.target.lat, req.target.lng, req.target.label || 'Nouveau chantier');
	throw new ValidationError('Choisissez un site ou une adresse.');
}

function rankValue(o: InsertionOption & { floorCents: number }, by: SimRequest['rankBy']) {
	if (by === 'driving') return o.deltaTravelMin * 1000 + o.deltaCommittedMin;
	if (by === 'time') return o.deltaCommittedMin * 1000 + o.deltaTravelMin;
	return o.floorCents * 1000 + o.deltaCommittedMin;
}

export async function simulate(b: number, req: SimRequest): Promise<SimResult> {
	const s = getSettings(b);
	if (!isValidDate(req.from) || !isValidDate(req.to) || req.to < req.from) throw new ValidationError('Période invalide.');
	if (addDays(req.from, 62) < req.to) throw new ValidationError('Choisissez une période de 9 semaines au plus.');
	const duration = Math.round(Number(req.durationMin));
	if (!(duration >= 5 && duration <= 720)) throw new ValidationError('Durée sur place invalide.');
	const ws = Math.round(Number(req.windowStart));
	const we = Math.round(Number(req.windowEnd));
	if (!(we > ws)) throw new ValidationError("Créneau d'accès invalide.");
	const target = resolveTarget(b, req);
	const cand: Stop = {
		id: 'candidate',
		kind: 'visit',
		label: target.label ?? 'Nouveau chantier',
		loc: target,
		duration,
		windowStart: ws,
		windowEnd: we,
		fixedStart: req.fixedStart ?? null,
		locked: req.fixedStart !== null && req.fixedStart !== undefined,
		status: 'proposed'
	};
	const a = assumptionsFrom(s, req.assumptions);
	const supplies = req.suppliesCents ?? s.defaultSuppliesCents;
	const parking = Math.max(0, Math.round(Number(req.parkingCents ?? 0)));
	const other = Math.max(0, Math.round(Number(req.otherCents ?? 0)));
	const floorFor = (o: InsertionOption) =>
		computePriceFloor(a, {
			deltaTravelMin: o.deltaTravelMin,
			deltaMeters: o.deltaMeters,
			onSiteMin: duration,
			deltaWaitMin: o.deltaWaitMin,
			suppliesCents: supplies,
			parkingTollsCents: parking,
			otherCents: other
		});

	const pv = planVersion(b);
	const skippedDays: SimResult['skippedDays'] = [];
	const days = eachDay(req.from, req.to).filter((d) => !req.weekdays?.length || req.weekdays.includes(isoWeekday(d)));
	const travel = travelFn(b);
	const evaluate = () =>
		days.flatMap((d) => {
			const wds = workerDays(b, d, { scenarioId: req.scenarioId ?? null, settings: s });
			const working = wds.filter((w) => w.ctx.input.working);
			if (working.length === 0) {
				skippedDays.push({ date: d, reason: wds[0]?.ctx.input.offReason ?? 'Jour non travaillé' });
				return [];
			}
			return working.map((w) => ({ date: d, workerId: w.workerId, workerName: w.name, ...evaluateInsertions(w.ctx.input, cand, travel) }));
		});

	// Phase 1: rank every gap with cached routes and labelled estimates (no network).
	let evals = evaluate();
	const flat1 = evals.flatMap((e) => e.options.map((o) => ({ ...o, date: e.date, workerId: e.workerId, floorCents: floorFor(o).floorCents })));
	const feasible1 = flat1.filter((o) => o.feasible).sort((x, y) => rankValue(x, req.rankBy) - rankValue(y, req.rankBy));
	const shortlist = (feasible1.length ? feasible1 : [...flat1].sort((x, y) => x.violationMin - y.violationMin)).slice(0, 5);

	// Phase 2: fetch real road legs for the shortlisted insertions only (bounded).
	const pairs = shortlist.flatMap((o) => {
		const day = evals.find((e) => e.date === o.date && e.workerId === o.workerId)!;
		return [...o.schedule.legs, ...day.baseline.legs].map((l) => ({ from: l.from, to: l.to }));
	});
	const fetchRes = await ensureLegs(b, pairs, req.routeBudget ?? 16, 7000);
	if (fetchRes.fetched > 0) {
		skippedDays.length = 0;
		evals = evaluate();
	}

	const flat = evals.flatMap((e) => e.options.map((o) => ({ ...o, date: e.date, workerId: e.workerId, workerName: e.workerName, baselineSched: e.baseline, floorCents: floorFor(o).floorCents })));
	const feasible = flat.filter((o) => o.feasible).sort((x, y) => rankValue(x, req.rankBy) - rankValue(y, req.rankBy));
	// keep the best option per day first, then the other gaps, to offer distinct days
	const seenDays = new Set<string>();
	const bestPerDay = feasible.filter((o) => (seenDays.has(o.date) ? false : (seenDays.add(o.date), true)));
	const ordered = [...bestPerDay, ...feasible.filter((o) => !bestPerDay.includes(o))];
	const top = ordered.slice(0, 6);

	const noFit: SimResult['noFit'] = [];
	if (feasible.length === 0) {
		for (const e of evals) {
			const c = bindingConstraint(e.options);
			if (c) noFit.push({ message: c.message, date: e.date });
		}
		if (evals.length === 0) noFit.push({ message: 'Aucun jour travaillé dans la période choisie.', date: null });
	}

	const messages: string[] = [];
	if (fetchRes.failed.length > 0)
		messages.push(
			`${fetchRes.failed.length} itinéraire(s) n’ont pas pu être calculés (${fetchRes.failed[0].error}). Ils sont remplacés par une estimation à vol d’oiseau, marquée « estimé ».`
		);
	if (fetchRes.skipped > 0) messages.push(`${fetchRes.skipped} trajet(s) seront calculés en arrière-plan ; relancez la simulation dans un instant pour les affiner.`);

	return {
		options: top.map((o) => ({
			id: `${o.date}#${o.workerId ?? ''}#${o.position}`,
			workerId: o.workerId,
			workerName: o.workerName,
			token: signPayload({
				b, targetKey: target.key, date: o.date, position: o.position, start: o.start, deltaTravelMin: o.deltaTravelMin, deltaMeters: o.deltaMeters,
				deltaWaitMin: o.deltaWaitMin, deltaCommittedMin: o.deltaCommittedMin, onSiteMin: o.onSiteMin, uncertain: o.uncertain, planVersion: pv, issuedAt: new Date().toISOString()
			} satisfies OptionFacts),
			date: o.date,
			weekday: isoWeekday(o.date),
			position: o.position,
			feasible: o.feasible,
			start: o.start,
			end: o.end,
			prevLabel: o.prevLabel,
			nextLabel: o.nextLabel,
			deltaTravelMin: o.deltaTravelMin,
			deltaMeters: o.deltaMeters,
			deltaWaitMin: o.deltaWaitMin,
			deltaCommittedMin: o.deltaCommittedMin,
			onSiteMin: o.onSiteMin,
			displaced: o.displacedLeg ? legView(o.displacedLeg) : null,
			newLegs: o.newLegs.map(legView),
			shiftedConfirmed: o.shiftedConfirmed,
			uncertain: o.uncertain,
			conflicts: o.conflicts.map((c) => c.message),
			baseline: {
				travelMin: o.baselineSched.travelMin,
				meters: o.baselineSched.meters,
				committedMin: o.baselineSched.committedMin,
				depart: o.baselineSched.depart,
				returnAt: o.baselineSched.returnAt,
				stops: stopsView(o.baselineSched.items),
				legs: o.baselineSched.legs.map(legView)
			},
			proposed: {
				travelMin: o.schedule.travelMin,
				meters: o.schedule.meters,
				committedMin: o.schedule.committedMin,
				waitMin: o.schedule.waitMin,
				depart: o.schedule.depart,
				returnAt: o.schedule.returnAt,
				stops: stopsView(o.schedule.items),
				legs: o.schedule.legs.map(legView)
			},
			floor: floorFor(o)
		})),
		considered: flat.length,
		noFit,
		skippedDays,
		provider: { fetched: fetchRes.fetched, failed: fetchRes.failed.length, skipped: fetchRes.skipped, messages },
		assumptions: { ...a, defaultSuppliesCents: s.defaultSuppliesCents },
		target: { lat: target.lat, lng: target.lng, label: target.label ?? '', key: target.key },
		suppliesCents: supplies,
		parkingCents: parking,
		otherCents: other,
		standalone: (() => {
			const ctx = evals[0] ? buildDay(b, evals[0].date, { scenarioId: req.scenarioId ?? null, settings: s }) : null;
			if (!ctx) return null;
			const go = travel(ctx.input.startLoc, target);
			const back = travel(target, ctx.input.endLoc);
			return { minutes: go.minutes + back.minutes, meters: go.meters + back.meters, uncertain: go.uncertain || back.uncertain };
		})()
	};
}

export interface RecurringCheck {
	occurrences: {
		date: ISODate;
		feasible: boolean;
		start: number | null;
		deltaTravelMin: number | null;
		deltaMeters: number | null;
		floorCents: number | null;
		uncertain: boolean;
		reason: string | null;
	}[];
	feasibleCount: number;
	exceptions: { date: ISODate; reason: string }[];
	avgFloorCents: number | null;
	maxFloorCents: number | null;
	avgDeltaTravelMin: number | null;
	avgDeltaMeters: number | null;
	/** the person whose round takes the recurring work best (team workspaces) */
	workerId: number | null;
	workerName: string;
	/** typical (mean) occurrence and the most expensive one */
	typicalStart: number | null;
	expensive: { date: ISODate; floorCents: number; deltaTravelMin: number } | null;
	/** signed facts of the typical occurrence, handed back when the quote line is saved */
	token: string | null;
	horizonWeeks: number;
}

/** Test a recurring pattern over a horizon: best feasible insertion on each occurrence date. */
export async function checkRecurring(b: number, req: SimRequest & { recurrence: Recurrence; startDate: ISODate; horizonWeeks: number }): Promise<RecurringCheck> {
	const s = getSettings(b);
	const target = resolveTarget(b, req);
	const weeks = Math.max(1, Math.min(52, Math.round(Number(req.horizonWeeks) || 8)));
	const end = addDays(req.startDate, weeks * 7 - 1);
	const occ = generateOccurrences(req.recurrence, { startDate: req.startDate }, req.startDate, end);
	const cand: Stop = {
		id: 'candidate', kind: 'visit', label: target.label ?? 'Nouveau chantier', loc: target, duration: Math.round(req.durationMin),
		windowStart: req.windowStart, windowEnd: req.windowEnd, fixedStart: req.fixedStart ?? null, status: 'proposed'
	};
	const a = assumptionsFrom(s, req.assumptions);
	const supplies = req.suppliesCents ?? s.defaultSuppliesCents;
	const travel = travelFn(b);
	// fetch the legs of the first occurrences now; later ones come from the background queue
	const firstDays = occ.slice(0, 3).map((o) => o.date);
	const pairs = firstDays.flatMap((d) => {
		const ctx = buildDay(b, d, { scenarioId: req.scenarioId ?? null, settings: s });
		return evaluateInsertions(ctx.input, cand, travel).options.flatMap((o) => o.schedule.legs.map((l) => ({ from: l.from, to: l.to })));
	});
	await ensureLegs(b, pairs, req.routeBudget ?? 12, 7000);
	// evaluate each person who works individual rounds; keep the one with most feasible dates, then lowest floors
	const perWorker = new Map<string, { workerId: number | null; name: string; out: RecurringCheck['occurrences'] }>();
	for (const o of occ) {
		for (const w of workerDays(b, o.date, { scenarioId: req.scenarioId ?? null, settings: s })) {
			const k = String(w.workerId);
			const bucket = perWorker.get(k) ?? { workerId: w.workerId, name: w.name, out: [] };
			perWorker.set(k, bucket);
			const ctx = w.ctx;
			if (!ctx.input.working) {
				bucket.out.push({ date: o.date, feasible: false, start: null, deltaTravelMin: null, deltaMeters: null, floorCents: null, uncertain: false, reason: ctx.input.offReason ?? 'Jour non travaillé' });
				continue;
			}
			const r = evaluateInsertions(ctx.input, cand, travel);
			const best = r.options.filter((x) => x.feasible).sort((x, y) => x.deltaCommittedMin - y.deltaCommittedMin || x.deltaTravelMin - y.deltaTravelMin)[0];
			if (!best) {
				const c = bindingConstraint(r.options);
				bucket.out.push({ date: o.date, feasible: false, start: null, deltaTravelMin: null, deltaMeters: null, floorCents: null, uncertain: false, reason: c?.message ?? 'Aucun créneau possible' });
				continue;
			}
			const f = computePriceFloor(a, {
				deltaTravelMin: best.deltaTravelMin, deltaMeters: best.deltaMeters, onSiteMin: cand.duration, deltaWaitMin: best.deltaWaitMin,
				suppliesCents: supplies, parkingTollsCents: req.parkingCents ?? 0, otherCents: req.otherCents ?? 0
			});
			bucket.out.push({ date: o.date, feasible: true, start: best.start, deltaTravelMin: best.deltaTravelMin, deltaMeters: best.deltaMeters, floorCents: f.floorCents, uncertain: best.uncertain, reason: null });
		}
	}
	const score = (x: { out: RecurringCheck['occurrences'] }) => {
		const okx = x.out.filter((y) => y.feasible);
		return [okx.length, -(okx.reduce((t, y) => t + (y.floorCents ?? 0), 0) / Math.max(1, okx.length))];
	};
	const chosen = [...perWorker.values()].sort((x, y) => score(y)[0] - score(x)[0] || score(y)[1] - score(x)[1])[0] ?? { workerId: null, name: '', out: [] };
	const out = chosen.out;
	const ok = out.filter((x) => x.feasible);
	const avg = (f: (x: (typeof ok)[number]) => number) => (ok.length ? ok.reduce((s2, x) => s2 + f(x), 0) / ok.length : null);
	const expensive = ok.length ? ok.reduce((m, x) => (x.floorCents! > m.floorCents! ? x : m)) : null;
	const starts = ok.map((x) => x.start!).sort((a2, b2) => a2 - b2);
	const typicalStart = starts.length ? starts[Math.floor(starts.length / 2)] : null;
	const token = ok.length
		? signPayload({
				b, targetKey: target.key, date: req.startDate, position: -1, start: typicalStart!, deltaTravelMin: Math.round(avg((x) => x.deltaTravelMin!)! * 10) / 10,
				deltaMeters: Math.round(avg((x) => x.deltaMeters!)!), deltaWaitMin: 0, deltaCommittedMin: 0, onSiteMin: cand.duration, uncertain: ok.some((x) => x.uncertain),
				planVersion: planVersion(b), issuedAt: new Date().toISOString()
			} satisfies OptionFacts)
		: null;
	return {
		workerId: chosen.workerId,
		workerName: chosen.name,
		typicalStart,
		expensive: expensive ? { date: expensive.date, floorCents: expensive.floorCents!, deltaTravelMin: expensive.deltaTravelMin! } : null,
		token,
		horizonWeeks: weeks,
		occurrences: out,
		feasibleCount: ok.length,
		exceptions: out.filter((x) => !x.feasible).map((x) => ({ date: x.date, reason: x.reason ?? '' })),
		avgFloorCents: ok.length ? Math.ceil(avg((x) => x.floorCents!)!) : null,
		maxFloorCents: ok.length ? Math.max(...ok.map((x) => x.floorCents!)) : null,
		avgDeltaTravelMin: avg((x) => x.deltaTravelMin!),
		avgDeltaMeters: avg((x) => x.deltaMeters!)
	};
}

export { pricingSnapshot };
