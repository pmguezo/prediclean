<script lang="ts">
	import { untrack } from 'svelte';
	import MoneyInput from './MoneyInput.svelte';
	import { computePriceFloor, checkPrice, PricingError, type BillingMode } from '#lib/domain/pricing.ts';
	import { formatEur, formatEurShort, formatKm, formatMinutes, formatSignedMinutes, formatPct } from '#lib/domain/money.ts';
	import { formatDateFr, minutesToHHMM, partOfDay, WEEKDAY_LABELS } from '#lib/domain/dates.ts';
	import { occurrencesPerYear } from '#lib/domain/recurrence.ts';
	import { jobEconomics, threePrices, netFloorPrice, ownerVsSubcontract, EconError } from '#lib/domain/economics.ts';
	import { page } from '$app/state';
	import type { OptionView, SimResult, LegView, RecurringCheck } from '#lib/server/simulate.ts';

	let {
		option,
		sim,
		request,
		target,
		scenarios,
		onresimulate,
		onapplied,
		existingQuote = null
	}: {
		option: OptionView;
		sim: SimResult;
		request: Record<string, unknown>;
		target: { siteId: number | null; prospectId: number | null; label: string; address: string; lat: number; lng: number; buyer: string | null; needsSite: boolean };
		scenarios: { id: number; name: string }[];
		onresimulate: () => void;
		onapplied: (r: { contractId: number | null; quoteId: number; scenarioId?: number | null; mode: string }) => void;
		existingQuote?: { id: number; ref: string | null; rev: number; status: string } | null;
	} = $props();

	// the business profile changes the words and the money view, never the engine
	const profile = $derived((page.data.profile as 'solo' | 'renfort' | 'equipe' | undefined) ?? 'solo');
	const solo = $derived(profile === 'solo');
	const reserveWord = $derived(solo ? 'Réserve pour imprévus' : 'Marge visée');
	type Person = { id: number; name: string; kind: string; hourly_cost_cents: number | null; visit_rate_cents: number | null; coordination_min: number; active: number; occasional?: number };
	let people = $state.raw<Person[]>([]);
	let partnerId = $state<number | null>(null);
	$effect(() => {
		if (profile === 'solo') return;
		fetch('/api/team')
			.then((r) => (r.ok ? r.json() : null))
			.then((j) => {
				if (!j) return;
				people = (j.people as Person[]).filter((p) => p.active && p.kind !== 'owner');
				partnerId = people.find((p) => p.kind === 'subcontractor' && p.visit_rate_cents)?.id ?? null;
			});
	});

	// editable assumptions — start from the simulation's values
	const a0 = untrack(() => sim.assumptions);
	let hourly = $state<number | null>(a0.hourlyValueCents);
	let perKmText = $state(String(a0.vehicleCostPerKmCents / 100).replace('.', ','));
	let marginPct = $state(a0.targetMarginBp / 100);
	let supplies = $state<number | null>(untrack(() => sim.suppliesCents));
	let parking = $state<number | null>(untrack(() => sim.parkingCents));
	let other = $state<number | null>(untrack(() => sim.otherCents));
	let ohHour = $state<number | null>(a0.overheadPerHourCents ?? 0);
	let ohVisit = $state<number | null>(a0.overheadPerVisitCents ?? 0);
	let paidWaiting = $state(!!a0.paidWaiting);
	let mode = $state<BillingMode>('per_visit');
	let price = $state<number | null>(null);
	let frequency = $state<'weekly' | 'once'>('weekly');
	let intervalWeeks = $state(1);
	// the main line can come back on several weekdays (e.g. Monday and Thursday)
	let mainDays = $state<number[]>(untrack(() => [option.weekday]));
	const multiDay = $derived(frequency === 'weekly' && (mainDays.length > 1 || intervalWeeks > 1));
	// additional lines of the same offer: bin duty, monthly deep clean, another weekly pattern
	type Extra = {
		key: string;
		kind: 'bins' | 'deep' | 'weekly';
		label: string;
		weekdays: number[];
		intervalWeeks: number;
		nth: number;
		nthWeekday: number;
		fixed: number | null;
		duration: number;
		mode: BillingMode;
		price: number | null;
		free: boolean;
		check: RecurringCheck | null;
		loading: boolean;
		error: string;
	};
	let extras = $state<Extra[]>([]);
	let horizonExtra = $state(13);
	function addExtra(kind: Extra['kind']) {
		const n = extras.length + 2;
		extras = [
			...extras,
			kind === 'bins'
				? { key: `l${n}`, kind, label: 'Sortie et rentrée des conteneurs', weekdays: [option.weekday], intervalWeeks: 1, nth: 1, nthWeekday: option.weekday, fixed: 7 * 60, duration: 15, mode: 'per_visit', price: null, free: false, check: null, loading: false, error: '' }
				: kind === 'deep'
					? { key: `l${n}`, kind, label: 'Nettoyage approfondi mensuel', weekdays: [], intervalWeeks: 1, nth: 1, nthWeekday: option.weekday, fixed: null, duration: 120, mode: 'per_visit', price: null, free: false, check: null, loading: false, error: '' }
					: { key: `l${n}`, kind, label: 'Passage supplémentaire', weekdays: [option.weekday], intervalWeeks: 2, nth: 1, nthWeekday: option.weekday, fixed: null, duration: option.onSiteMin, mode: 'per_visit', price: null, free: false, check: null, loading: false, error: '' }
		];
	}
	function extraRecurrence(x: Extra) {
		return x.kind === 'deep' ? { kind: 'monthly_nth', nth: x.nth, weekday: x.nthWeekday } : { kind: 'weekly', weekdays: x.weekdays, intervalWeeks: x.intervalWeeks };
	}
	async function checkExtra(i: number) {
		const x = extras[i];
		x.loading = true;
		x.error = '';
		try {
			const res = await fetch('/api/simulate/recurring', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					...request,
					durationMin: x.duration,
					fixedStart: x.fixed,
					windowStart: x.fixed ?? request.windowStart,
					windowEnd: x.fixed !== null ? Math.min(1440, x.fixed + x.duration + 30) : request.windowEnd,
					recurrence: extraRecurrence(x),
					startDate: option.date,
					horizonWeeks: x.kind === 'deep' ? Math.max(26, horizonExtra) : horizonExtra,
					assumptions: currentAssumptions(),
					suppliesCents: x.kind === 'bins' ? 0 : supplies,
					parkingCents: 0,
					otherCents: 0
				})
			});
			const j = await res.json();
			if (!res.ok) x.error = j.message ?? 'Vérification impossible';
			else x.check = j;
		} finally {
			x.loading = false;
		}
	}
	const perMonth = (rec: object, start: string) => occurrencesPerYear(rec as never, start) / 12;
	const monthlyTotal = $derived.by(() => {
		let total = 0;
		let unknown = 0;
		const mainRec = frequency === 'once' ? null : { kind: 'weekly', weekdays: mainDays, intervalWeeks };
		const add = (m: BillingMode, p: number | null, f: boolean, rec: object | null, dur: number) => {
			if (f) return;
			if (p === null) return unknown++;
			if (!rec) return;
			const vpm = perMonth(rec, option.date);
			total += m === 'monthly' ? p : m === 'hourly' ? Math.round((p * dur) / 60) * vpm : p * vpm;
		};
		add(mode, price, free, mainRec, option.onSiteMin);
		for (const x of extras) add(x.mode, x.price, x.free, extraRecurrence(x), x.duration);
		return { cents: Math.round(total), unknown };
	});
	let untilDate = $state('');
	let horizon = $state(8);
	let recurring = $state<RecurringCheck | null>(null);
	let recurringLoading = $state(false);
	let customerName = $state(untrack(() => target.buyer ?? ''));
	let scenarioChoice = $state<string>(untrack(() => (scenarios[0] ? String(scenarios[0].id) : 'new')));
	let scenarioName = $state('');
	let busy = $state(false);
	let message = $state('');
	let errorMsg = $state('');
	let editing = $state<string | null>(null);
	let editMin = $state(0);
	let editKm = $state(0);
	let supNotes = $state('');
	let supLines = $state<{ name: string; unit: string | null; qtyPerMonth: number | null; unitPriceCents: number | null; assumption: string }[] | null>(null);
	let supMsg = $state('');
	let supBusy = $state(false);
	const supPerVisit = $derived.by(() => {
		if (!supLines) return null;
		const known = supLines.filter((l) => l.unitPriceCents !== null && l.qtyPerMonth !== null);
		const monthly = known.reduce((t, l) => t + (l.qtyPerMonth ?? 0) * (l.unitPriceCents ?? 0), 0);
		const vpm = frequency === 'once' ? 1 : visitsPerMonth;
		return { cents: Math.ceil(monthly / Math.max(1, vpm)), unknown: supLines.length - known.length };
	});
	async function suggestSupplies() {
		supBusy = true;
		supMsg = '';
		supLines = null;
		try {
			const res = await fetch('/api/ai/supplies', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ siteType: 'parties communes ou bureaux', lots: null, durationMin: option.onSiteMin, visitsPerMonth: frequency === 'once' ? 1 : visitsPerMonth, notes: supNotes })
			});
			const j = await res.json();
			if (!res.ok) supMsg = j.unavailable ?? j.message ?? 'Assistance indisponible';
			else supLines = j.lines;
		} catch {
			supMsg = 'Assistance indisponible : saisissez vos fournitures à la main.';
		} finally {
			supBusy = false;
		}
	}

	const perKm = $derived(Number(perKmText.replace(',', '.')) * 100);
	const result = $derived.by(() => {
		try {
			const r = computePriceFloor(
				{
					hourlyValueCents: hourly ?? 0,
					vehicleCostPerKmCents: Number.isFinite(perKm) ? perKm : NaN,
					targetMarginBp: Math.round(Number(marginPct) * 100),
					overheadPerHourCents: ohHour ?? 0,
					overheadPerVisitCents: ohVisit ?? 0,
					paidWaiting
				},
				{
					deltaTravelMin: option.deltaTravelMin,
					deltaMeters: option.deltaMeters,
					onSiteMin: option.onSiteMin,
					deltaWaitMin: option.deltaWaitMin,
					suppliesCents: supplies ?? 0,
					parkingTollsCents: parking ?? 0,
					otherCents: other ?? 0
				}
			);
			return { ok: true as const, r };
		} catch (e) {
			return { ok: false as const, message: e instanceof PricingError ? e.message : 'Hypothèse invalide' };
		}
	});
	const visitsPerYear = $derived(frequency === 'once' ? 1 : Math.round((52 * mainDays.length) / Math.max(1, intervalWeeks)));
	const visitsPerMonth = $derived(visitsPerYear / 12);
	const check = $derived.by(() => {
		if (!result.ok || price === null) return null;
		try {
			return checkPrice(result.r, mode, price, {
				onSiteMin: option.onSiteMin,
				visitsPerMonth: frequency === 'once' ? 1 : visitsPerMonth,
				extraMinutes: Math.max(0, option.deltaTravelMin) + option.onSiteMin + (paidWaiting ? Math.max(0, option.deltaWaitMin) : 0)
			});
		} catch (e) {
			return { error: (e as Error).message };
		}
	});
	const floorInUnit = $derived.by(() => {
		if (!result.ok) return null;
		if (mode === 'per_visit') return result.r.floorCents;
		if (mode === 'hourly') return Math.ceil((result.r.floorCents * 60) / option.onSiteMin);
		return Math.ceil(result.r.floorCents * (frequency === 'once' ? 1 : visitsPerMonth));
	});
	const unitLabel = $derived(mode === 'per_visit' ? 'HT par passage' : mode === 'hourly' ? 'HT de l’heure sur place' : 'HT par mois');
	const weekday = $derived(WEEKDAY_LABELS[option.weekday - 1]);
	const sentence = $derived.by(() => {
		if (!result.ok) return '';
		const when = `${weekday} ${partOfDay(option.start)}`;
		const travel =
			option.deltaTravelMin > 0.5
				? `Cela ajoute ${Math.round(option.deltaTravelMin)} minutes de route à ma tournée.`
				: option.deltaTravelMin < -0.5
					? `Cela raccourcit même ma tournée de ${Math.round(-option.deltaTravelMin)} minutes.`
					: 'Cela ne rallonge pas ma route.';
		return `Je peux venir ${when}. ${travel} Avec ma valeur horaire, mes fournitures ${solo ? 'et une réserve pour les imprévus' : 'et la marge que je vise'}, mon minimum est de ${formatEurShort(floorInUnit ?? result.r.floorCents)} ${unitLabel}.`;
	});

	function legLine(l: LegView) {
		return `${l.fromLabel || 'Départ'} → ${l.toLabel || 'Retour'}`;
	}
	function legSource(l: LegView) {
		if (l.source === 'manual') return 'corrigé par vous';
		if (l.source === 'ign') return `itinéraire IGN${l.fetchedAt ? ' du ' + l.fetchedAt.slice(0, 10).split('-').reverse().join('/') : ''}`;
		return l.note ?? 'estimation';
	}
	function startEdit(l: LegView) {
		editing = `${l.fromKey}>${l.toKey}`;
		editMin = Math.round(l.minutes);
		editKm = Math.round(l.meters / 100) / 10;
	}
	async function saveLeg(l: LegView) {
		errorMsg = '';
		const res = await fetch('/api/travel-override', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ from_key: l.fromKey, to_key: l.toKey, minutes: Number(editMin), meters: Math.round(Number(editKm) * 1000) })
		});
		if (!res.ok) {
			errorMsg = (await res.json().catch(() => ({}))).message ?? 'Correction refusée';
			return;
		}
		editing = null;
		onresimulate();
	}
	async function resetLeg(l: LegView) {
		await fetch(`/api/travel-override?from=${encodeURIComponent(l.fromKey)}&to=${encodeURIComponent(l.toKey)}`, { method: 'DELETE' });
		onresimulate();
	}

	async function testRecurring() {
		recurringLoading = true;
		recurring = null;
		try {
			const res = await fetch('/api/simulate/recurring', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					...request,
					fixedStart: request.fixedStart ?? null,
					recurrence: { kind: 'weekly', weekdays: mainDays, intervalWeeks },
					startDate: option.date,
					horizonWeeks: horizon,
					assumptions: currentAssumptions(),
					suppliesCents: supplies,
					parkingCents: parking,
					otherCents: other
				})
			});
			const j = await res.json();
			if (!res.ok) errorMsg = j.message ?? 'Test impossible';
			else recurring = j;
		} finally {
			recurringLoading = false;
		}
	}

	function currentAssumptions() {
		return {
			hourlyValueCents: hourly ?? 0,
			vehicleCostPerKmCents: perKm,
			targetMarginBp: Math.round(Number(marginPct) * 100),
			overheadPerHourCents: ohHour ?? 0,
			overheadPerVisitCents: ohVisit ?? 0,
			paidWaiting
		};
	}

	// the three useful prices of this slot (shared economics engine)
	const econ = $derived.by(() => {
		try {
			const prof = {
				ownerTargetHourlyCents: hourly ?? 0,
				turnoverChargeBp: (sim.assumptions as { turnoverChargeBp?: number }).turnoverChargeBp ?? 0,
				reserveBp: Math.round(Number(marginPct) * 100),
				vehiclePerKmCents: Number.isFinite(perKm) ? perKm : 0,
				fixedPerOwnerHourCents: ohHour ?? 0,
				fixedPerVisitCents: ohVisit ?? 0,
				turnoverParts: (sim.assumptions as { turnoverParts?: { key: string; label: string; bp: number; detail?: string }[] }).turnoverParts,
				unbilledShareBp: (sim.assumptions as { unbillableShareBp?: number }).unbillableShareBp ?? 0
			};
			const job = {
				revenueCents: null,
				ownerMinutes: Math.max(0, option.deltaTravelMin) + option.onSiteMin + (paidWaiting ? Math.max(0, option.deltaWaitMin) : 0),
				vehicleMeters: Math.max(0, option.deltaMeters),
				suppliesCents: supplies ?? 0,
				otherCents: (parking ?? 0) + (other ?? 0)
			};
			const tp = threePrices(prof, job);
			const st = sim.standalone;
			const standalone = st ? threePrices(prof, { ...job, ownerMinutes: st.minutes + option.onSiteMin, vehicleMeters: st.meters }) : null;
			const perVisitPrice = check && !('error' in check) ? check.revenuePerVisitCents : null;
			const at = perVisitPrice !== null ? jobEconomics(prof, { ...job, revenueCents: perVisitPrice }) : null;
			// net view: goal per hour actually worked (entered, or the hourly value brought back to worked hours)
			const goal = (sim.assumptions as { netHourlyGoalCents?: number | null }).netHourlyGoalCents ?? Math.round((hourly ?? 0) * (1 - (prof.unbilledShareBp ?? 0) / 10000));
			const netFloor = netFloorPrice(prof, job, goal);
			const perMonth = frequency === 'once' ? 1 : visitsPerMonth;
			// renfort: do it myself or hand it over (same engine as Scénarios)
			const partner = people.find((p) => p.id === partnerId) ?? null;
			const handOver =
				partner && perVisitPrice !== null
					? ownerVsSubcontract(prof, {
							revenueCents: perVisitPrice,
							own: { ownerMinutes: job.ownerMinutes, directCents: Math.round((prof.vehiclePerKmCents * job.vehicleMeters) / 1000) + job.suppliesCents + job.otherCents },
							sub: { priceCents: partner.visit_rate_cents ?? 0, coordinationMinutes: partner.coordination_min ?? 10 },
							fixedShareCents: 0
						})
					: null;
			// equipe: crew time at the average loaded payroll cost
			const staff = people.filter((p) => p.kind === 'employee' && p.hourly_cost_cents);
			const avgCost = staff.length ? Math.round(staff.reduce((t, p) => t + (p.hourly_cost_cents ?? 0), 0) / staff.length) : null;
			const crew = avgCost !== null ? jobEconomics({ ...prof, ownerCompInPayroll: true }, { ...job, revenueCents: perVisitPrice, ownerMinutes: 0, employees: [{ minutes: job.ownerMinutes, hourlyCostCents: avgCost }] }) : null;
			return { ok: true as const, tp, at, prof, standalone, st, goal, netFloor, perMonth, partner, handOver, avgCost, crew };
		} catch (e) {
			return { ok: false as const, message: e instanceof EconError ? e.message : 'Hypothèses incohérentes' };
		}
	});

	// scope of the site, shown beside the price while editing
	let scope = $state.raw<null | { low: number; high: number; tasks: number; periodic: number }>(null);
	$effect(() => {
		const id = target.siteId;
		if (!id) return;
		fetch(`/api/sites/${id}/spec`)
			.then((r) => (r.ok ? r.json() : null))
			.then((j) => {
				if (j && (j.estimate.lines.length || j.spec.tasks.length)) scope = { low: j.estimate.low, high: j.estimate.high, tasks: j.spec.tasks.length, periodic: j.spec.periodic.length };
			})
			.catch(() => {});
	});

	// ---- persistent quote: created at the first UI action, then saved as a draft revision
	const clientKey = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `q-${Date.now()}-${Math.random().toString(36).slice(2)}`;
	let quote = $state<{ id: number; ref: string | null; rev: number; status: string; revision: { state: string; floorCents: number | null; lines: { floor: { floorCents: number } | null; floorNote: string | null }[] } } | null>(
		untrack(() => (existingQuote ? { id: existingQuote.id, ref: existingQuote.ref, rev: existingQuote.rev, status: existingQuote.status, revision: { state: 'draft', floorCents: null, lines: [] } } : null))
	);
	let free = $state(false);
	let proration = $state<'full' | 'calendar_days' | 'scheduled_visits'>('full');
	let validUntil = $state('');
	let saveState = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
	const pendingKeys: Record<string, string> = {};
	const keyFor = (action: string) => (pendingKeys[action] ??= crypto.randomUUID());

	function line() {
		const fixedStart = (request.fixedStart as number | null) ?? null;
		return {
			key: 'main',
			recurrence: frequency === 'once' ? { kind: 'once', date: option.date } : { kind: 'weekly', weekdays: mainDays, intervalWeeks },
			start_date: option.date,
			end_date: frequency === 'once' ? option.date : untilDate || null,
			duration_min: option.onSiteMin,
			window_start: request.windowStart,
			window_end: request.windowEnd,
			fixed_start: fixedStart,
			preferred_start: option.start,
			billing_mode: mode,
			price_cents: free ? 0 : price,
			price_status: free ? 'free' : price === null ? 'missing' : 'set',
			proration,
			supplies_cents: supplies,
			parking_cents: parking ?? 0,
			other_cents: other ?? 0,
			worker_id: (multiDay && recurring?.workerId) || option.workerId || null,
			token: multiDay && recurring?.token ? recurring.token : option.token
		};
	}
	function extraLines() {
		return extras.map((x) => ({
			key: x.key,
			label: x.label,
			recurrence: extraRecurrence(x),
			start_date: option.date,
			end_date: untilDate || null,
			duration_min: x.duration,
			window_start: x.fixed ?? request.windowStart,
			window_end: x.fixed !== null ? Math.min(1440, x.fixed + x.duration + 30) : request.windowEnd,
			fixed_start: x.fixed,
			preferred_start: x.check?.typicalStart ?? null,
			billing_mode: x.mode,
			price_cents: x.free ? 0 : x.price,
			price_status: x.free ? 'free' : x.price === null ? 'missing' : 'set',
			proration: 'full',
			supplies_cents: x.kind === 'bins' ? 0 : supplies,
			parking_cents: 0,
			other_cents: 0,
			worker_id: x.check?.workerId ?? option.workerId ?? null,
			token: x.check?.token ?? null
		}));
	}

	async function call(url: string, method: string, payload: unknown, key?: string) {
		const res = await fetch(url, {
			method,
			headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
			body: JSON.stringify(payload)
		});
		const j = await res.json().catch(() => ({}));
		if (!res.ok) throw new Error(j.message ?? 'Enregistrement impossible');
		return j;
	}

	async function ensureQuote() {
		if (quote) return quote;
		const q = await call('/api/quotes', 'POST', {
			action: 'open',
			clientKey,
			title: target.label,
			target: { siteId: target.siteId, prospectId: target.prospectId, lat: target.lat, lng: target.lng, label: target.label, address: target.address },
			customer: target.needsSite && customerName ? { name: customerName, kind: 'syndic' } : null
		});
		quote = q;
		return q;
	}

	async function saveDraft() {
		const q = await ensureQuote();
		if (quote?.status === 'accepted') return;
		saveState = 'saving';
		try {
			quote = await call(`/api/quotes/${q.id}`, 'PUT', {
				title: target.label,
				target: { siteId: target.siteId, prospectId: target.prospectId, lat: target.lat, lng: target.lng, label: target.label, address: target.address },
				customer: target.needsSite && customerName ? { name: customerName, kind: 'syndic' } : null,
				lines: [line(), ...extraLines()],
				assumptions: currentAssumptions(),
				inputs: { sentence, recurring, frequency, intervalWeeks },
				valid_until: validUntil || null
			});
			saveState = 'saved';
		} catch (e) {
			saveState = 'error';
			throw e;
		}
	}

	// autosave once the quote exists (debounced): the draft is always reopenable
	let timer: ReturnType<typeof setTimeout> | null = null;
	const quoteId = $derived(quote?.id ?? null);
	$effect(() => {
		void [price, free, mode, frequency, intervalWeeks, untilDate, proration, supplies, parking, other, hourly, perKmText, marginPct, ohHour, ohVisit, paidWaiting, customerName, JSON.stringify(extras.map((x) => [x.price, x.free, x.mode, x.duration, x.fixed, x.weekdays, x.nth, x.nthWeekday, x.intervalWeeks, x.label, !!x.check])), mainDays.join(), recurring?.token];
		if (!quoteId || untrack(() => quote?.status) === 'accepted') return;
		if (timer) clearTimeout(timer);
		timer = setTimeout(() => saveDraft().catch(() => {}), 900);
	});

	async function apply(kind: 'draft' | 'sent' | 'scenario' | 'confirm') {
		if (!result.ok || busy) return;
		errorMsg = '';
		if (quote?.status === 'accepted') {
			message = 'Ce devis est déjà signé et dans votre tournée : aucun doublon n’a été créé.';
			return;
		}
		message = '';
		if ((kind === 'confirm' || kind === 'sent') && price === null && !free) {
			errorMsg = 'Indiquez le prix convenu (ou cochez « passage offert ») avant de continuer. Un brouillon peut rester sans prix.';
			return;
		}
		if (kind === 'confirm' && !confirm('Ajouter ce chantier à votre tournée confirmée ? Il comptera dans vos prévisions.')) return;
		busy = true;
		try {
			if (timer) clearTimeout(timer);
			await saveDraft();
			const q = quote!;
			if (kind === 'sent') {
				quote = await call(`/api/quotes/${q.id}`, 'POST', { action: 'sent', validUntil: validUntil || null });
				message = `Devis ${q.ref} marqué comme envoyé : cette version est figée. Une modification créera une nouvelle version.`;
				onapplied({ contractId: null, quoteId: q.id, mode: kind });
				return;
			}
			if (kind === 'draft') {
				message = `Devis ${q.ref} enregistré (brouillon, version ${quote!.rev}). Retrouvez-le dans Devis.`;
				onapplied({ contractId: null, quoteId: q.id, mode: kind });
				return;
			}
			const action = kind === 'confirm' ? 'sign' : 'scenario';
			const r = await call(
				`/api/quotes/${q.id}`,
				'POST',
				{
					action,
					rev: quote!.rev,
					scenarioId: kind === 'scenario' && scenarioChoice !== 'new' ? Number(scenarioChoice) : null,
					scenarioName: kind === 'scenario' && scenarioChoice === 'new' ? scenarioName || `Prendre ${target.label}` : null
				},
				keyFor(action)
			);
			delete pendingKeys[action];
			quote = r.quote;
			message =
				kind === 'scenario'
					? 'Ajouté au scénario. Votre tournée confirmée ne change pas tant que vous n’acceptez pas le scénario.'
					: r.already
						? 'Ce devis était déjà signé : aucun doublon n’a été créé.'
						: 'Chantier ajouté à votre tournée confirmée.';
			onapplied({ contractId: r.contractIds?.[0] ?? null, quoteId: q.id, scenarioId: r.scenarioId ?? null, mode: kind });
		} catch (e) {
			// the idempotency key is kept: a retry of the same action cannot duplicate anything
			errorMsg = (e as Error).message || 'Connexion perdue : réessayez, rien ne sera créé en double.';
		} finally {
			busy = false;
		}
	}
</script>

<section class="quote" aria-labelledby="quote-title">
	<h2 id="quote-title" class="visually-hidden">Devis pour {target.label}</h2>
	{#if result.ok}
		<blockquote class="sentence" aria-live="polite">{sentence}</blockquote>
		<div class="key">
			<div class="big">
				<span class="label">Prix minimum conseillé</span>
				<strong class="num">{formatEur(floorInUnit ?? result.r.floorCents)}</strong>
				<span class="unit">{unitLabel}</span>
			</div>
			<dl class="facts">
				<div><dt>Trajet en plus</dt><dd class="num">{formatSignedMinutes(option.deltaTravelMin)} · {option.deltaMeters >= 0 ? '+' : '−'}{formatKm(Math.abs(option.deltaMeters))}</dd></div>
				<div><dt>Temps à réserver en plus</dt><dd class="num">{formatSignedMinutes(option.deltaCommittedMin)}</dd></div>
				<div><dt>Sur place</dt><dd class="num">{formatMinutes(option.onSiteMin)}</dd></div>
				<div><dt>Attente ajoutée</dt><dd class="num">{formatSignedMinutes(option.deltaWaitMin)}</dd></div>
			</dl>
		</div>
		{#if option.uncertain}
			<p class="notice warn small">Au moins un trajet de cette journée est une estimation (itinéraire pas encore calculé ou fournisseur indisponible). Le prix peut changer ; corrigez le trajet si vous le connaissez.</p>
		{/if}
	{:else}
		<p class="notice danger" role="alert">{result.message}</p>
	{/if}

	<details class="assume">
		<summary>Détail du trajet (avant / après) et correction manuelle</summary>
		<table class="data small" style="margin-top:0.5rem">
			<thead><tr><th>Trajet</th><th class="r">Durée</th><th class="r">Distance</th><th>Source</th><th></th></tr></thead>
			<tbody>
				{#if option.displaced}
					{@const l = option.displaced}
					<tr class="displaced">
						<td>Remplacé : {legLine(l)}</td>
						<td class="r num">−{Math.round(l.minutes)} min</td>
						<td class="r num">−{formatKm(l.meters)}</td>
						<td>{legSource(l)}</td>
						<td><button class="btn small ghost" onclick={() => startEdit(l)}>Corriger</button></td>
					</tr>
					{#if editing === `${l.fromKey}>${l.toKey}`}{@render editor(l)}{/if}
				{/if}
				{#each option.newLegs as l (l.fromKey + l.toKey)}
					<tr class="added">
						<td>Ajouté : {legLine(l)}</td>
						<td class="r num">+{Math.round(l.minutes)} min</td>
						<td class="r num">+{formatKm(l.meters)}</td>
						<td>{legSource(l)} {#if l.uncertain}<span class="tag warn">estimé</span>{/if}</td>
						<td>
							<button class="btn small ghost" onclick={() => startEdit(l)}>Corriger</button>
							{#if l.source === 'manual'}<button class="btn small ghost" onclick={() => resetLeg(l)}>Rétablir</button>{/if}
						</td>
					</tr>
					{#if editing === `${l.fromKey}>${l.toKey}`}{@render editor(l)}{/if}
				{/each}
				<tr class="total">
					<td>Différence</td>
					<td class="r num">{formatSignedMinutes(option.deltaTravelMin)}</td>
					<td class="r num">{option.deltaMeters >= 0 ? '+' : '−'}{formatKm(Math.abs(option.deltaMeters))}</td>
					<td colspan="2"></td>
				</tr>
			</tbody>
		</table>
		<p class="small muted">
			Journée avant : {formatMinutes(option.baseline.travelMin)} de route, {formatKm(option.baseline.meters)}, retour {minutesToHHMM(option.baseline.returnAt)}. Après :
			{formatMinutes(option.proposed.travelMin)}, {formatKm(option.proposed.meters)}, retour {minutesToHHMM(option.proposed.returnAt)}.
		</p>
	</details>
	{#if option.shiftedConfirmed.length > 0}
		<p class="small notice">
			Ce créneau décalerait des passages déjà confirmés (dans leur créneau d’accès) :
			{option.shiftedConfirmed.map((s) => `${s.label} (${formatSignedMinutes(s.shiftMin)})`).join(', ')}. Rien ne bouge tant que vous ne confirmez pas.
		</p>
	{/if}
	{#if errorMsg}<p class="notice danger small" role="alert">{errorMsg}</p>{/if}

	<details class="assume">
		<summary>Comment ce prix minimum est calculé ({result.ok ? formatEur(result.r.floorCents) : 'détail'})</summary>
		{#if result.ok}
			<table class="data" style="margin-top:0.5rem">
				<tbody>
					{#each result.r.lines as l (l.key)}
						<tr><td>{l.label}<br /><span class="small muted">{l.detail}</span></td><td class="r num">{formatEur(l.cents)}</td></tr>
					{/each}
					<tr class="total"><td>Coût total</td><td class="r num">{formatEur(result.r.totalCostCents)}</td></tr>
					<tr><td>{reserveWord} : {formatPct(result.r.marginBp / 10000)} du prix<br /><span class="small muted">coût ÷ (1 − {formatPct(result.r.marginBp / 10000)}), arrondi au centime supérieur</span></td><td class="r num">{formatEur(result.r.floorCents - result.r.totalCostCents)}</td></tr>
					<tr class="total"><td>Prix minimum par passage</td><td class="r num">{formatEur(result.r.floorCents)}</td></tr>
				</tbody>
			</table>
			<p class="small muted">
				La valeur de votre temps ({formatEur(result.r.valuedTimeCents)} ici) est un coût économique : ce n’est pas une dépense, mais c’est ce que vous gagneriez en
				travaillant ailleurs pendant ce temps.
			</p>
		{/if}
	</details>

	<details class="assume">
		<summary>Modifier les hypothèses de ce devis</summary>
		<div class="grid-2">
			<MoneyInput id="q-hourly" label="Valeur de votre heure" unit="€ HT / h" bind:cents={hourly} />
			<div class="field">
				<label for="q-km">Coût véhicule par km</label>
				<div class="unit-input"><input id="q-km" type="text" inputmode="decimal" bind:value={perKmText} /><span class="unit">€ / km</span></div>
			</div>
			<div class="field">
				<label for="q-margin">{solo ? 'Réserve pour imprévus' : 'Marge cible'}</label>
				<div class="unit-input"><input id="q-margin" type="number" min="0" max="99" step="0.5" bind:value={marginPct} /><span class="unit">%</span></div>
			</div>
			<MoneyInput id="q-sup" label="Fournitures par passage" unit="€ HT" bind:cents={supplies} />
			<MoneyInput id="q-park" label="Parking, péages" unit="€" bind:cents={parking} />
			<MoneyInput id="q-other" label="Autres frais" unit="€" bind:cents={other} />
			<MoneyInput id="q-ohh" label="Frais généraux par heure" unit="€ / h" bind:cents={ohHour} />
			<MoneyInput id="q-ohv" label="Frais généraux par passage" unit="€" bind:cents={ohVisit} />
		</div>
		<label class="check"><input type="checkbox" bind:checked={paidWaiting} /> Compter le temps d’attente ajouté comme du temps de travail</label>
		<p class="small muted">Ces changements valent pour ce devis seulement. Pour les garder, modifiez vos réglages.</p>
	</details>

	<details class="assume">
		<summary>Estimer les fournitures avec mon catalogue (assistance IA)</summary>
		<div class="field"><label for="q-supn">Précisions (surfaces, sols, sanitaires…)</label><input id="q-supn" type="text" bind:value={supNotes} /></div>
		<button class="btn small" onclick={suggestSupplies} disabled={supBusy}>{supBusy ? 'Estimation…' : 'Proposer des quantités'}</button>
		{#if supMsg}<p class="small" role="status">{supMsg}</p>{/if}
		{#if supLines}
			<table class="data small">
				<thead><tr><th>Produit</th><th class="r">Qté / mois</th><th class="r">Prix unitaire</th><th>Hypothèse</th></tr></thead>
				<tbody>
					{#each supLines as l, i (i)}
						<tr>
							<td>{l.name}{l.unit ? ` (${l.unit})` : ''}</td>
							<td class="r"><input type="number" min="0" step="0.1" bind:value={l.qtyPerMonth} style="width:5rem" aria-label="Quantité par mois" /></td>
							<td class="r num">{l.unitPriceCents !== null ? formatEur(l.unitPriceCents) : 'inconnu'}</td>
							<td>{l.assumption}</td>
						</tr>
					{/each}
				</tbody>
			</table>
			{#if supPerVisit}
				<p class="small">Soit {formatEur(supPerVisit.cents)} par passage avec les prix connus.{#if supPerVisit.unknown} {supPerVisit.unknown} produit(s) sans prix dans votre catalogue ne sont pas comptés : complétez le catalogue ou ajoutez-les à la main.{/if}</p>
				<button class="btn small primary" onclick={() => (supplies = supPerVisit!.cents)}>Utiliser ce montant</button>
			{/if}
		{/if}
	</details>

	<div class="scope small">
		<strong>Prestation :</strong>
		{#if scope}{scope.tasks} tâche(s) par passage{scope.periodic ? `, ${scope.periodic} périodique(s)` : ''} ; durée estimée {scope.low}–{scope.high} min, simulée à {option.onSiteMin} min{option.onSiteMin < scope.low || option.onSiteMin > scope.high ? ' (hors estimation : vérifiez)' : ''}.
		{:else}pas encore de cahier des charges pour ce site{#if target.siteId}{' '}: <a href="/app/sites/{target.siteId}">le décrire</a>{/if}.{/if}
		<strong>Réalisé par :</strong> {profile === 'equipe' ? 'votre équipe' : 'vous'}.
	</div>

	{#if econ.ok && solo}
		<div class="net" aria-live="polite">
			<h3>Ce que ce chantier vous laisse</h3>
			{#if econ.at}
				<p class="netline">
					Ce chantier vous laisse <strong class="num">{formatEur(Math.round((econ.at.forOwnerTimeCents ?? 0) * econ.perMonth))} net par mois</strong>, soit
					<strong class="num">{econ.at.perWorkedHourCents === null ? '–' : formatEur(econ.at.perWorkedHourCents)} par heure travaillée</strong>, après cotisations et impôt.
				</p>
				<details>
					<summary class="small">Le détail, par passage</summary>
					<table class="data small">
						<tbody>
							{#each econ.at.lines.filter((l) => l.kind !== 'owner') as l (l.key)}
								<tr><td>{l.label}{#if l.detail}<br /><span class="muted">{l.detail}</span>{/if}</td><td class="r num">{l.kind === 'revenue' ? '' : '− '}{formatEur(l.cents)}</td></tr>
							{/each}
							<tr class="total"><td>Ce qui vous reste</td><td class="r num">{formatEur(econ.at.forOwnerTimeCents ?? 0)}</td></tr>
							<tr><td>Heures travaillées (trajet, sur place et part de temps non facturé)</td><td class="r num">{formatMinutes(Math.round(econ.at.workedMinutes))}</td></tr>
						</tbody>
					</table>
				</details>
			{:else}
				<p class="small">Saisissez votre prix ci-dessous : vous verrez ce qu’il vous laisse net, par mois et par heure travaillée.</p>
			{/if}
			<p class="netline">
				Pour qu’il vous reste <strong>{formatEur(econ.goal)} net de l’heure</strong>, il faut annoncer au moins <strong class="num">{formatEur(econ.netFloor)} HT</strong> par passage.
			</p>
			{#if !econ.prof.turnoverParts?.length}<p class="small notice warn">Votre statut fiscal n’est pas renseigné : impôt et cotisations détaillés ne sont pas comptés. <a href="/app/pilotage/hypotheses">Le renseigner</a></p>{/if}
			<p class="small muted">Estimation de gestion, pas un calcul fiscal.</p>
		</div>
	{/if}
	{#if econ.ok && profile === 'renfort'}
		<div class="net" aria-live="polite">
			<h3>Le faire moi-même ou le confier</h3>
			{#if people.some((p) => p.kind === 'subcontractor')}
				<div class="field">
					<label for="q-partner">Partenaire</label>
					<select id="q-partner" bind:value={partnerId}>
						{#each people.filter((p) => p.kind === 'subcontractor') as p (p.id)}<option value={p.id}>{p.name}{p.visit_rate_cents ? ` · ${formatEur(p.visit_rate_cents)} / passage` : ' · prix non renseigné'}</option>{/each}
					</select>
				</div>
				{#if econ.handOver && econ.partner}
					<div class="two">
						<div><span class="lbl">Je le fais</span><strong class="num">{formatEur(econ.handOver.perVisit.own.forOwnerTime)}</strong><span class="small">par passage pour {formatMinutes(econ.handOver.perVisit.releasedMinutes + (econ.partner.coordination_min ?? 10))} de votre temps</span></div>
						<div><span class="lbl">Je le confie à {econ.partner.name}</span><strong class="num">{formatEur(econ.handOver.perVisit.sub.forOwnerTime)}</strong><span class="small">par passage, {formatMinutes(econ.partner.coordination_min ?? 10)} de coordination ; vous libérez {formatMinutes(econ.handOver.perVisit.releasedMinutes)}</span></div>
					</div>
					<p class="small">Au-dessus de {formatEur(econ.handOver.switchingPriceCents)} par passage payé au partenaire, le faire vous-même rapporte plus (à valeur de votre temps égale).</p>
					<p class="small muted">En micro-entreprise, vos cotisations portent sur les {formatEur(econ.at?.revenueCents ?? 0)} facturés, y compris la part reversée au partenaire.</p>
				{:else}
					<p class="small">Saisissez votre prix ci-dessous pour comparer.</p>
				{/if}
			{:else}
				<p class="small">Ajoutez un partenaire dans <a href="/app/equipe">Partenaires et renforts</a> pour comparer.</p>
			{/if}
		</div>
	{/if}
	{#if econ.ok && profile === 'equipe'}
		<div class="net" aria-live="polite">
			<h3>Temps d’équipe et masse salariale</h3>
			{#if econ.avgCost !== null}
				<p>
					{formatMinutes(Math.round(Math.max(0, option.deltaTravelMin) + option.onSiteMin))} de travail par passage au coût chargé moyen de {formatEur(econ.avgCost)} / h, soit
					<strong>{formatEur(econ.crew?.labourFullCents ?? 0)}</strong> de masse salariale.
					{#if econ.crew && econ.at}Marge du passage au prix proposé : <strong>{formatEur(econ.crew.forOwnerTimeCents ?? 0)}</strong>.{/if}
				</p>
			{:else}
				<p class="small">Renseignez le coût horaire chargé de vos salariés dans <a href="/app/equipe">Équipe</a>.</p>
			{/if}
		</div>
	{/if}

	<h3>{solo ? 'Trois prix repères' : 'Trois prix pour décider'}</h3>
	{#if econ.ok}
		<div class="three">
			<div class="p">
				<span class="lbl">Coût supplémentaire à couvrir</span>
				<strong class="num">{formatEur(econ.tp.incremental.priceCents)}</strong>
				<span class="small">{formatEur(econ.tp.incremental.outlaysCents)} de dépenses nouvelles (véhicule, fournitures, frais) + {formatMinutes(econ.tp.incremental.ownerMinutes)} de votre temps. En dessous, ce passage vous coûte de l’argent.</span>
			</div>
			<div class="p">
				<span class="lbl">Prix qui rémunère mon travail</span>
				<strong class="num">{formatEur(econ.tp.work.priceCents)}</strong>
				<span class="small">votre temps à {formatEur(econ.prof.ownerTargetHourlyCents)}/h, frais fixes et charges compris{#if econ.prof.reserveBp}, {formatEur(econ.tp.work.reservePriceCents)} avec votre réserve de {formatPct(econ.prof.reserveBp / 10000)}{/if}. Par mois : {formatEur(Math.round(econ.tp.work.reservePriceCents * (frequency === 'once' ? 1 : visitsPerMonth)))}.</span>
			</div>
			<div class="p">
				<span class="lbl">Prix proposé au client</span>
				{#if econ.at}
					<strong class="num">{formatEur(econ.at.revenueCents ?? 0)}</strong>
					<span class="small">
						Reste pour votre temps {formatEur(econ.at.forOwnerTimeCents ?? 0)}, soit {econ.at.perOwnerHourCents === null ? '–' : `${formatEur(econ.at.perOwnerHourCents)}/h`} ;
						écart à votre objectif {econ.at.gapToTargetCents !== null && econ.at.gapToTargetCents >= 0 ? '+' : ''}{formatEur(econ.at.gapToTargetCents ?? 0)}.
					</span>
				{:else}
					<span class="small">Saisissez votre prix ci-dessous.</span>
				{/if}
			</div>
		</div>
		{#if econ.standalone && econ.st}
			<p class="small">
				<strong>Sur cette tournée</strong> : {formatSignedMinutes(option.deltaTravelMin)} de route, prix qui rémunère votre travail {formatEur(econ.tp.work.reservePriceCents)}.
				<strong>En aller-retour dédié</strong> : {formatMinutes(econ.st.minutes)} de route{econ.st.uncertain ? ' (estimé)' : ''}, {formatEur(econ.standalone.work.reservePriceCents)}.
				L’écart ({formatEur(econ.standalone.work.reservePriceCents - econ.tp.work.reservePriceCents)}) est ce que vous perdriez si les chantiers voisins de votre tournée s’arrêtaient.
			</p>
		{/if}
	{:else}
		<p class="notice danger small">{econ.message}</p>
	{/if}

	<h3>Votre prix</h3>
	<fieldset class="modes">
		<legend class="visually-hidden">Mode de facturation</legend>
		<label><input type="radio" bind:group={mode} value="per_visit" /> Par passage</label>
		<label><input type="radio" bind:group={mode} value="hourly" /> À l’heure</label>
		<label><input type="radio" bind:group={mode} value="monthly" /> Forfait mensuel</label>
	</fieldset>
	<div class="grid-2">
		<div>
			<MoneyInput id="q-price" label="Prix proposé" unit={mode === 'per_visit' ? '€ HT / passage' : mode === 'hourly' ? '€ HT / h' : '€ HT / mois'} bind:cents={price} allowEmpty onfocus={() => ensureQuote().catch(() => {})} />
			<label class="check small"><input type="checkbox" bind:checked={free} /> Passage offert (0 €)</label>
			{#if price === null && !free}<p class="small muted">Sans prix, le devis reste un brouillon « prix à définir » : il compte dans vos prévisions comme un manque, jamais comme 0 €.</p>{/if}
		</div>
		<div class="field">
			<label for="q-freq">Fréquence</label>
			<select id="q-freq" bind:value={frequency}>
				<option value="weekly">Chaque semaine (ou toutes les N semaines)</option>
				<option value="once">Une seule fois, le {formatDateFr(option.date, { day: 'numeric', month: 'long' })}</option>
			</select>
		</div>
		{#if frequency === 'weekly'}
			<fieldset class="mdays">
				<legend class="small">Jours de passage</legend>
				{#each WEEKDAY_LABELS as d, i (d)}
					<label class="chip"><input type="checkbox" value={i + 1} bind:group={mainDays} disabled={i + 1 === option.weekday} /> {d.slice(0, 3)}</label>
				{/each}
				{#if multiDay}<p class="small muted">Plusieurs jours ou un rythme espacé : vérifiez les dates ci-dessous, le prix minimum du devis utilisera la moyenne vérifiée.</p>{/if}
			</fieldset>
			<div class="field">
				<label for="q-until">Jusqu’au (facultatif)</label>
				<input id="q-until" type="date" min={option.date} bind:value={untilDate} />
			</div>
			<div class="field">
				<label for="q-iv">Toutes les</label>
				<div class="unit-input"><input id="q-iv" type="number" min="1" max="8" bind:value={intervalWeeks} /><span class="unit">semaine(s)</span></div>
			</div>
		{/if}
	</div>
	{#if mode === 'monthly'}
		<div class="field">
			<label for="q-pro">Mois incomplets (début, fin, absences)</label>
			<select id="q-pro" bind:value={proration}>
				<option value="full">Forfait complet : montant entier pour chaque mois comptant au moins un passage</option>
				<option value="calendar_days">Prorata des jours du mois couverts par le contrat</option>
				<option value="scheduled_visits">Prorata des passages prévus par rapport au mois complet</option>
			</select>
		</div>
	{/if}
	{#if mode === 'monthly' && frequency === 'weekly'}
		<p class="small muted">
			Volume retenu : {visitsPerYear} passages par an, soit {visitsPerMonth.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} par mois en moyenne. Un mois à 5 {weekday}s
			coûte plus qu’un mois à 4 : le forfait est réparti à parts égales entre les passages du mois.
		</p>
	{/if}
	{#if check && 'error' in check}
		<p class="notice danger small">{check.error}</p>
	{:else if check}
		<div class="verdict" class:below={check.belowFloor}>
			{#if check.belowFloor}
				<strong>Ce prix est sous votre minimum</strong> ({formatEur(check.floorInUnitCents)} {unitLabel}).
			{:else}
				<strong>Ce prix couvre votre minimum.</strong>
			{/if}
			<span>
				Il vous reste {formatEur(check.contributionCents)} par passage une fois le coût total couvert{#if check.contributionPerHourCents !== null}, soit
					{formatEur(check.contributionPerHourCents)} par heure engagée en plus{/if}.
				{#if check.marginAtPrice !== null && !solo}Marge réelle : {formatPct(check.marginAtPrice)}.{/if}
			</span>
		</div>
	{/if}

	{#if frequency === 'weekly'}
		<details class="assume">
			<summary>Vérifier ce passage semaine après semaine</summary>
			<div class="row">
				<div class="field"><label for="q-h">Sur</label><div class="unit-input"><input id="q-h" type="number" min="1" max="26" bind:value={horizon} /><span class="unit">semaines</span></div></div>
				<button class="btn" onclick={testRecurring} disabled={recurringLoading}>{recurringLoading ? 'Vérification…' : 'Vérifier les dates'}</button>
			</div>
			{#if recurring}
				<p>
					{recurring.feasibleCount} passage(s) possible(s) sur {recurring.occurrences.length}.
					{#if recurring.maxFloorCents !== null}Prix minimum : {formatEur(recurring.avgFloorCents ?? 0)} en moyenne, {formatEur(recurring.maxFloorCents)} au plus.{/if}
				</p>
				{#if recurring.exceptions.length > 0}
					<p class="notice warn small"><strong>Dates à traiter à part :</strong></p>
					<ul class="small">
						{#each recurring.exceptions as e (e.date)}<li>{formatDateFr(e.date)} : {e.reason}</li>{/each}
					</ul>
				{/if}
				<details>
					<summary class="small">Détail par date</summary>
					<table class="data small">
						<thead><tr><th>Date</th><th>Heure</th><th class="r">Trajet en plus</th><th class="r">Minimum</th></tr></thead>
						<tbody>
							{#each recurring.occurrences as o (o.date)}
								<tr>
									<td>{o.date}</td>
									<td>{o.start !== null ? minutesToHHMM(o.start) : '–'}</td>
									<td class="r num">{o.deltaTravelMin !== null ? formatSignedMinutes(o.deltaTravelMin) : '–'} {#if o.uncertain}<span class="tag warn">estimé</span>{/if}</td>
									<td class="r num">{o.floorCents !== null ? formatEur(o.floorCents) : (o.reason ?? '')}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</details>
			{/if}
		</details>
	{/if}

	<h3>Autres prestations du même devis</h3>
	<p class="small muted">Sortie des poubelles à heure fixe, nettoyage approfondi mensuel, passage un jour sur deux… Chaque ligne est vérifiée sur les dates réelles de votre tournée.</p>
	<div class="row">
		<button class="btn small" onclick={() => addExtra('bins')}>+ Sortie des poubelles</button>
		<button class="btn small" onclick={() => addExtra('deep')}>+ Nettoyage mensuel</button>
		<button class="btn small" onclick={() => addExtra('weekly')}>+ Autre passage régulier</button>
		<label class="small" for="q-hx">Vérifier sur</label>
		<div class="unit-input hx"><input id="q-hx" type="number" min="4" max="52" bind:value={horizonExtra} /><span class="unit">semaines</span></div>
	</div>
	{#each extras as x, i (x.key)}
		<div class="extra">
			<div class="row">
				<input type="text" aria-label="Libellé de la prestation" bind:value={x.label} />
				<button class="btn small ghost" onclick={() => (extras = extras.filter((_, k) => k !== i))}>retirer</button>
			</div>
			<div class="row">
				{#if x.kind === 'deep'}
					<label class="small" for="x-nth-{i}">Le</label>
					<select id="x-nth-{i}" bind:value={x.nth}><option value={1}>premier</option><option value={2}>deuxième</option><option value={3}>troisième</option><option value={4}>quatrième</option><option value={-1}>dernier</option></select>
					<select aria-label="Jour" bind:value={x.nthWeekday}>{#each WEEKDAY_LABELS as d, k (d)}<option value={k + 1}>{d}</option>{/each}</select>
					<span class="small">du mois</span>
				{:else}
					{#each WEEKDAY_LABELS as d, k (d)}<label class="chip"><input type="checkbox" value={k + 1} bind:group={x.weekdays} /> {d.slice(0, 3)}</label>{/each}
					<label class="small" for="x-iv-{i}">toutes les</label>
					<input id="x-iv-{i}" class="tiny" type="number" min="1" max="8" bind:value={x.intervalWeeks} /><span class="small">sem.</span>
				{/if}
			</div>
			<div class="row">
				<label class="small" for="x-d-{i}">Durée</label><input id="x-d-{i}" class="tiny" type="number" min="5" max="720" bind:value={x.duration} /><span class="small">min</span>
				<label class="small"><input type="checkbox" checked={x.fixed !== null} onchange={(e) => (x.fixed = (e.target as HTMLInputElement).checked ? 420 : null)} /> heure fixe</label>
				{#if x.fixed !== null}<input class="tiny" type="time" aria-label="Heure fixe" value={minutesToHHMM(x.fixed)} onchange={(e) => { const [h, m] = (e.target as HTMLInputElement).value.split(':').map(Number); x.fixed = h * 60 + m; }} />{/if}
				<button class="btn small" disabled={x.loading} onclick={() => checkExtra(i)}>{x.loading ? 'Vérification…' : 'Vérifier les dates'}</button>
			</div>
			{#if x.error}<p class="small notice danger">{x.error}</p>{/if}
			{#if x.check}
				<p class="small">
					{x.check.feasibleCount}/{x.check.occurrences.length} dates possibles sur {x.check.horizonWeeks} semaines.
					{#if x.check.avgFloorCents !== null}Minimum : {formatEur(x.check.avgFloorCents)} pour un passage typique{#if x.check.expensive}, {formatEur(x.check.expensive.floorCents)} pour le plus cher ({formatDateFr(x.check.expensive.date)}){/if}.{/if}
					{#if x.check.exceptions.length}<br /><strong>Dates impossibles :</strong> {x.check.exceptions.map((e) => `${formatDateFr(e.date, { day: 'numeric', month: 'short' })} (${e.reason})`).join(', ')}{/if}
				</p>
			{/if}
			<div class="row">
				<select aria-label="Facturation de la ligne" bind:value={x.mode}><option value="per_visit">par passage</option><option value="hourly">à l’heure</option><option value="monthly">par mois</option></select>
				<MoneyInput id="x-p-{i}" label="Prix HT" bind:cents={x.price} allowEmpty />
				<label class="small"><input type="checkbox" bind:checked={x.free} /> offert</label>
			</div>
		</div>
	{/each}
	{#if extras.length || multiDay}
		<p class="total-month">
			Total estimé : <strong>{formatEur(monthlyTotal.cents)} HT par mois</strong> (≈ {formatEur(monthlyTotal.cents * 12)} par an)
			{#if monthlyTotal.unknown}<span class="small muted"> · {monthlyTotal.unknown} ligne(s) sans prix non comptée(s)</span>{/if}
		</p>
	{/if}

	<h3>Et maintenant ?</h3>
	{#if target.needsSite}
		<div class="field">
			<label for="q-cust">Client qui décide (facultatif)</label>
			<input id="q-cust" type="text" bind:value={customerName} placeholder="Ex. le syndic de l’immeuble" />
		</div>
	{/if}
	{#if quote}
		<p class="small" role="status">
			Devis <strong>{quote.ref}</strong>, version {quote.rev}{quote.status === 'sent' ? ' (envoyée, figée)' : ''} ·
			{saveState === 'saving' ? 'enregistrement…' : saveState === 'saved' ? 'brouillon enregistré' : saveState === 'error' ? 'échec de l’enregistrement, réessayez' : 'brouillon'}
			{#if quote.revision?.floorCents != null}· plancher recalculé par le serveur : {formatEur(quote.revision.floorCents)}{/if}
			· <a href="/app/devis/{quote.id}">ouvrir le devis</a>
		</p>
	{/if}
	<div class="next">
		<button class="btn" onclick={() => apply('draft')} disabled={busy || !result.ok}>Enregistrer le devis</button>
		<span class="sent">
			<label class="small" for="q-valid">Valable jusqu’au</label>
			<input id="q-valid" type="date" bind:value={validUntil} />
			<button class="btn" onclick={() => apply('sent')} disabled={busy || !result.ok}>Je l’ai envoyé</button>
		</span>
		<div class="scen">
			<label for="q-scen" class="visually-hidden">Scénario</label>
			<select id="q-scen" bind:value={scenarioChoice}>
				{#each scenarios as s (s.id)}<option value={String(s.id)}>{s.name}</option>{/each}
				<option value="new">Nouveau scénario…</option>
			</select>
			{#if scenarioChoice === 'new'}<input type="text" aria-label="Nom du scénario" placeholder="Nom du scénario" bind:value={scenarioName} />{/if}
			<button class="btn marker" onclick={() => apply('scenario')} disabled={busy || !result.ok}>Ajouter au scénario</button>
		</div>
		<button class="btn primary" onclick={() => apply('confirm')} disabled={busy || !result.ok}>Je l’ai signé : ajouter à ma tournée</button>
	</div>
	{#if message}<p class="notice ok" role="status">{message}</p>{/if}
</section>

{#snippet editor(l: LegView)}
	<tr class="editor">
		<td colspan="5">
			<div class="row">
				<span class="small">{legLine(l)} (dans ce sens)</span>
				<label class="small">Durée <input type="number" min="1" max="600" bind:value={editMin} style="width:6rem" /> min</label>
				<label class="small">Distance <input type="number" min="0" step="0.1" bind:value={editKm} style="width:6rem" /> km</label>
				<button class="btn small primary" onclick={() => saveLeg(l)}>Enregistrer</button>
				<button class="btn small" onclick={() => (editing = null)}>Annuler</button>
			</div>
		</td>
	</tr>
{/snippet}

<style>
	.quote {
		display: grid;
		gap: 0.25rem;
	}
	.sentence {
		margin: 0 0 0.75rem;
		padding: 0.9rem 1rem;
		font-size: var(--step-1);
		line-height: 1.45;
		font-weight: 600;
		background: var(--marker-soft);
		border-left: 6px solid var(--marker);
		border-radius: 0 var(--radius-m) var(--radius-m) 0;
	}
	.key {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem 2rem;
		align-items: center;
		margin-bottom: 0.5rem;
	}
	.big {
		display: grid;
	}
	.big .label {
		font-weight: 650;
		color: var(--ink-2);
	}
	.big strong {
		font-size: var(--step-4);
		line-height: 1.05;
		letter-spacing: -0.02em;
	}
	.big .unit {
		color: var(--ink-2);
	}
	.facts {
		display: grid;
		grid-template-columns: repeat(2, minmax(9rem, auto));
		gap: 0.3rem 1.5rem;
		margin: 0;
	}
	.facts dt {
		font-size: var(--step--1);
		color: var(--ink-3);
	}
	.facts dd {
		margin: 0;
		font-weight: 700;
	}
	h3 {
		margin-top: 1.1rem;
	}
	tr.displaced td:first-child {
		border-left: 4px dotted var(--danger);
	}
	tr.added td:first-child {
		border-left: 4px dashed var(--marker);
	}
	tr.total td {
		font-weight: 750;
	}
	tr.editor td {
		background: var(--surface-2);
	}
	.assume {
		margin-top: 0.75rem;
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: 0.6rem 0.8rem;
		background: var(--surface);
	}
	.assume summary {
		cursor: pointer;
		font-weight: 650;
	}
	.modes {
		border: 0;
		padding: 0;
		margin: 0 0 0.75rem;
		display: flex;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.modes label,
	.check {
		font-weight: 500;
		display: flex;
		gap: 0.4rem;
		align-items: center;
	}
	.verdict {
		padding: 0.75rem 0.9rem;
		border-radius: var(--radius-m);
		background: var(--ok-soft);
		border: 1px solid #bcdcbd;
		display: grid;
		gap: 0.2rem;
	}
	.verdict.below {
		background: var(--danger-soft);
		border-color: #efc2be;
	}
	.next {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		align-items: center;
	}
	.net {
		border: 1px solid var(--eau);
		background: var(--eau-soft);
		border-radius: var(--radius-m);
		padding: 0.6rem 0.9rem;
		margin: 0.8rem 0;
	}
	.net h3 {
		margin-top: 0.2rem;
	}
	.netline {
		font-size: var(--step-1);
	}
	.two {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
		gap: 0.6rem;
	}
	.two > div {
		display: grid;
		gap: 0.15rem;
		background: var(--surface);
		border-radius: var(--radius-s);
		padding: 0.5rem 0.7rem;
	}
	.two .lbl {
		font-weight: 700;
		color: var(--ink-2);
	}
	.three {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
		gap: 0.6rem;
	}
	.three .p {
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: 0.6rem 0.7rem;
		display: grid;
		gap: 0.2rem;
		align-content: start;
	}
	.three .lbl {
		font-weight: 650;
		color: var(--ink-2);
		font-size: var(--step--1);
	}
	.three strong {
		font-size: var(--step-2);
	}
	.scope {
		border-left: 4px solid var(--eau);
		padding: 0.4rem 0.7rem;
		background: var(--surface-2);
		margin-top: 1rem;
	}
	.mdays {
		border: 0;
		padding: 0;
		margin: 0 0 0.6rem;
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 0.6rem;
		grid-column: 1 / -1;
	}
	.chip {
		display: inline-flex;
		gap: 0.25rem;
		align-items: center;
		font-weight: 500;
		text-transform: capitalize;
	}
	.extra {
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-m);
		padding: 0.6rem;
		margin: 0.5rem 0;
		display: grid;
		gap: 0.4rem;
	}
	.extra input[type='text'] {
		flex: 1 1 14rem;
	}
	.extra select {
		width: auto;
	}
	.tiny {
		width: 5rem !important;
	}
	.hx {
		width: 9rem;
	}
	.total-month {
		background: var(--eau-soft);
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius-m);
	}
	.sent {
		display: inline-flex;
		gap: 0.4rem;
		align-items: center;
		flex-wrap: wrap;
	}
	.sent input {
		width: auto;
	}
	.scen {
		display: flex;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.scen select,
	.scen input {
		width: auto;
	}
</style>
