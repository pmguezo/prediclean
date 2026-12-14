// On-the-fly round builder ("Composer une tournée"): preview a draft list of stops on a day
// (with live travel times, map legs, conflicts and optional route optimization) and commit the
// whole round in one atomic transaction without filling separate client/site/contract forms.
import { one, tx } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { getSettings } from './settings.ts';
import { buildDay } from './round.ts';
import { createContract, createSite } from './records.ts';
import { ensureLegs, makeLoc, travelFn } from './geo/travel.ts';
import { orderDay, simulateDay, type Stop } from '#lib/domain/schedule.ts';
import { isoWeekday, isValidDate, type ISODate } from '#lib/domain/dates.ts';
import type { Recurrence } from '#lib/domain/recurrence.ts';

export interface DraftStopInput {
	key: string;
	siteId?: number | null;
	label: string;
	address: string;
	lat: number;
	lng: number;
	durationMin: number;
	windowStart?: number | null;
	windowEnd?: number | null;
	fixedStart?: number | null;
	priceCents?: number | null;
	billingMode?: 'per_visit' | 'hourly' | 'monthly';
}

export interface DraftPreviewResult {
	date: ISODate;
	home: { label: string; lat: number; lng: number };
	end: { label: string; lat: number; lng: number };
	depart: number;
	returnAt: number;
	travelMin: number;
	meters: number;
	siteMin: number;
	waitMin: number;
	breakMin: number;
	uncertainLegs: number;
	feasible: boolean;
	conflicts: { stopId?: string; message: string; excessMin: number }[];
	items: {
		key: string;
		kind: 'visit' | 'break';
		draft: boolean;
		label: string;
		lat: number | null;
		lng: number | null;
		start: number;
		end: number;
		duration: number;
		waitMin: number;
		legIn: { minutes: number; meters: number; uncertain: boolean } | null;
	}[];
	legOut: { minutes: number; meters: number; uncertain: boolean } | null;
	optimizedKeys: string[] | null;
	savedTravelMin: number;
}

function toDraftStops(stops: DraftStopInput[], dayStart: number, dayEnd: number): Stop[] {
	return stops.map((s, i) => {
		const dur = Math.max(5, Math.min(720, Math.round(Number(s.durationMin) || 60)));
		const ws = s.windowStart != null ? Math.max(0, Math.min(1440, Math.round(s.windowStart))) : dayStart;
		const we = s.windowEnd != null ? Math.max(ws + dur, Math.min(1440, Math.round(s.windowEnd))) : dayEnd;
		const fixed = s.fixedStart != null ? Math.max(0, Math.min(1440, Math.round(s.fixedStart))) : null;
		return {
			id: `draft:${s.key}`,
			kind: 'visit',
			label: s.label.trim() || s.address.trim() || `Arrêt ${i + 1}`,
			loc: makeLoc(s.lat, s.lng, s.label || s.address),
			duration: dur,
			windowStart: ws,
			windowEnd: we,
			fixedStart: fixed,
			locked: fixed !== null,
			// Give increasing plannedStart hints so manual order is preserved when not optimizing
			plannedStart: fixed ?? dayStart + i,
			status: 'proposed',
			meta: { draftKey: s.key, explicitOrder: true }
		};
	});
}

function validateStops(stops: DraftStopInput[]): DraftStopInput[] {
	if (!Array.isArray(stops) || stops.length === 0) throw new ValidationError('Ajoutez au moins un arrêt à votre tournée.');
	if (stops.length > 25) throw new ValidationError('25 arrêts maximum par tournée composée.');
	return stops.map((s, i) => {
		if (typeof s.lat !== 'number' || typeof s.lng !== 'number' || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) {
			throw new ValidationError(`Position manquante pour l’arrêt ${i + 1}.`);
		}
		return {
			...s,
			key: String(s.key || `s${i + 1}`),
			label: String(s.label || s.address || `Arrêt ${i + 1}`).trim().slice(0, 160),
			address: String(s.address || s.label || '').trim().slice(0, 300),
			durationMin: Math.max(5, Math.min(720, Math.round(Number(s.durationMin) || 60)))
		};
	});
}

export async function previewDraftRound(
	b: number,
	input: { date: ISODate; stops: DraftStopInput[]; includeExisting?: boolean; optimize?: boolean; workerId?: number | null }
): Promise<DraftPreviewResult> {
	if (!isValidDate(input.date)) throw new ValidationError('Date invalide.');
	const stops = validateStops(input.stops);
	const settings = getSettings(b);
	const ctx = buildDay(b, input.date, { settings, workerId: input.workerId ?? null });
	const baseStops = input.includeExisting ? ctx.input.stops : ctx.input.stops.filter((s) => s.kind === 'break');
	const draftStops = toDraftStops(stops, ctx.input.dayStart, ctx.input.dayEnd);

	// Warm up road legs within a tight interactive budget (respects PROVIDERS_OFFLINE=1)
	const locs = [ctx.input.startLoc, ...baseStops.filter((s) => s.loc).map((s) => s.loc!), ...draftStops.map((s) => s.loc!), ctx.input.endLoc];
	const pairs: { from: typeof locs[number]; to: typeof locs[number] }[] = [];
	for (let i = 0; i < locs.length - 1; i++) {
		pairs.push({ from: locs[i], to: locs[i + 1] });
	}
	if (input.optimize && draftStops.length <= 10) {
		for (const a of draftStops) {
			for (const c of draftStops) {
				if (a.id !== c.id) pairs.push({ from: a.loc!, to: c.loc! });
			}
			pairs.push({ from: ctx.input.startLoc, to: a.loc! });
			pairs.push({ from: a.loc!, to: ctx.input.endLoc });
		}
	}
	await ensureLegs(b, pairs, 24, 4500);

	const travel = travelFn(b);
	const manualInput = {
		...ctx.input,
		stops: [...baseStops, ...draftStops]
	};
	const manualSched = simulateDay(manualInput, travel);

	let activeSched = manualSched;
	let optimizedKeys: string[] | null = null;
	let savedTravelMin = 0;

	if (stops.length > 1) {
		const freeDrafts = draftStops.map((s) => ({ ...s, plannedStart: s.fixedStart, meta: { ...s.meta, explicitOrder: false } }));
		const optOrder = orderDay({ ...ctx.input, stops: [...baseStops, ...freeDrafts] }, travel);
		const optSched = simulateDay({ ...ctx.input, stops: optOrder }, travel);
		const diff = manualSched.travelMin - optSched.travelMin;
		if (diff > 0.5 && optSched.conflicts.length <= manualSched.conflicts.length) {
			optimizedKeys = optOrder
				.filter((s) => s.meta?.draftKey)
				.map((s) => String(s.meta!.draftKey));
			savedTravelMin = Math.round(diff * 10) / 10;
			if (input.optimize) activeSched = optSched;
		}
	}

	return {
		date: input.date,
		home: { label: ctx.input.startLoc.label ?? 'Départ', lat: ctx.input.startLoc.lat, lng: ctx.input.startLoc.lng },
		end: { label: ctx.input.endLoc.label ?? 'Retour', lat: ctx.input.endLoc.lat, lng: ctx.input.endLoc.lng },
		depart: activeSched.depart,
		returnAt: activeSched.returnAt,
		travelMin: activeSched.travelMin,
		meters: activeSched.meters,
		siteMin: activeSched.siteMin,
		waitMin: activeSched.waitMin,
		breakMin: activeSched.breakMin,
		uncertainLegs: activeSched.uncertainLegs,
		feasible: activeSched.feasible,
		conflicts: activeSched.conflicts.map((c) => ({ stopId: c.stopId, message: c.message, excessMin: c.excessMin })),
		items: activeSched.items.map((it) => ({
			key: String(it.stop.meta?.draftKey ?? it.stop.id),
			kind: it.stop.kind,
			draft: Boolean(it.stop.meta?.draftKey),
			label: it.stop.label,
			lat: it.stop.loc?.lat ?? null,
			lng: it.stop.loc?.lng ?? null,
			start: it.start,
			end: it.end,
			duration: it.stop.duration,
			waitMin: it.waitMin,
			legIn: it.legIn ? { minutes: it.legIn.minutes, meters: it.legIn.meters, uncertain: it.legIn.uncertain } : null
		})),
		legOut: activeSched.legOut ? { minutes: activeSched.legOut.minutes, meters: activeSched.legOut.meters, uncertain: activeSched.legOut.uncertain } : null,
		optimizedKeys,
		savedTravelMin
	};
}

export async function composeRound(
	b: number,
	input: {
		date: ISODate;
		recurrence: 'once' | 'weekly' | 'biweekly';
		weekdays?: number[];
		stops: DraftStopInput[];
		workerId?: number | null;
	}
) {
	if (!isValidDate(input.date)) throw new ValidationError('Date invalide.');
	const stops = validateStops(input.stops);
	const settings = getSettings(b);
	// Run preview first to obtain exact start times in the user's chosen order
	const preview = await previewDraftRound(b, { date: input.date, stops, includeExisting: true, optimize: false, workerId: input.workerId ?? null });
	const startByKey = new Map(preview.items.filter((i) => i.draft).map((i) => [i.key, i.start]));

	const weekday = isoWeekday(input.date);
	const days = input.weekdays?.length ? [...new Set(input.weekdays.map(Number).filter((d) => d >= 1 && d <= 7))].sort() : [weekday];
	const rec: Recurrence =
		input.recurrence === 'once'
			? { kind: 'once', date: input.date }
			: { kind: 'weekly', weekdays: days, intervalWeeks: input.recurrence === 'biweekly' ? 2 : 1 };

	return tx(() => {
		let createdSites = 0;
		const contractIds: number[] = [];
		for (const s of stops) {
			let siteId = s.siteId ?? null;
			if (siteId) {
				const ok = one(`SELECT 1 FROM site WHERE id = ? AND business_id = ?`, siteId, b);
				if (!ok) siteId = null;
			}
			if (!siteId) {
				siteId = createSite(b, {
					name: s.label,
					address: s.address || s.label,
					lat: s.lat,
					lng: s.lng,
					geocode_status: 'ok',
					source: 'tournee_rapide'
				});
				createdSites++;
			}
			const plannedStart = startByKey.get(s.key) ?? null;
			const hasPrice = s.priceCents !== null && s.priceCents !== undefined && s.priceCents > 0;
			const cid = createContract(b, {
				site_id: siteId,
				label: s.label,
				recurrence: rec,
				start_date: input.date,
				duration_min: s.durationMin,
				window_start: s.windowStart ?? settings.dayStart,
				window_end: s.windowEnd ?? settings.dayEnd,
				fixed_start: s.fixedStart ?? null,
				preferred_start: plannedStart,
				billing_mode: s.billingMode ?? 'per_visit',
				price_cents: hasPrice ? s.priceCents! : null,
				price_status: hasPrice ? 'set' : 'missing',
				supplies_cents: settings.defaultSuppliesCents,
				worker_id: input.workerId ?? null,
				term_source: 'tournee_rapide'
			});
			contractIds.push(cid);
		}
		return { date: input.date, createdSites, contractIds };
	});
}
