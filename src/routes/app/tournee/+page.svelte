<script lang="ts">
	import '@event-calendar/core/index.css';
	import { Calendar, TimeGrid, Interaction } from '@event-calendar/core';
	import { page } from '$app/state';
	import { replaceState } from '$app/navigation';
	import { untrack } from 'svelte';
	import RouteMap, { type MapLeg, type MapStop } from '#lib/components/RouteMap.svelte';
	import RoundComposer from '#lib/components/RoundComposer.svelte';
	import { addDays, formatDateFr, minutesToHHMM, startOfWeek, todayParis } from '#lib/domain/dates.ts';
	import { formatKm, formatMinutes, formatSignedMinutes } from '#lib/domain/money.ts';
	import type { DayView } from '#lib/server/roundview.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const today = todayParis();
	const isMobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 860px)').matches;
	let view = $state<'day' | 'week'>(isMobile ? 'day' : 'week');
	let anchor = $state(untrack(() => page.url.searchParams.get('date')) ?? today);
	let selectedDate = $state(untrack(() => anchor));
	let selectedItem = $state<string | null>(null);
	let days = $state.raw<DayView[]>([]);
	let loading = $state(false);
	let error = $state('');
	let preview = $state.raw<null | {
		title: string;
		before: DayView;
		after: DayView;
		targetBefore?: DayView;
		targetAfter?: DayView;
		apply: () => Promise<void>;
		revert?: () => void;
	}>(null);
	let reorder = $state.raw<null | { method: string; evaluated: number; ms: number; savedTravelMin: number; savedMeters: number; original: DayView; improved: DayView; order: { contractId: number; start: number }[] }>(null);
	let legEdit = $state<{ fromKey: string; toKey: string; label: string; minutes: number; km: number } | null>(null);

	// On-the-fly tournée composer (opened directly via button, ?composer=1, or ?addLat=... from the map)
	const initialStopFromUrl = untrack(() => {
		const lat = Number(page.url.searchParams.get('addLat'));
		const lng = Number(page.url.searchParams.get('addLng'));
		const name = page.url.searchParams.get('addName');
		const address = page.url.searchParams.get('addAddress');
		if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) && name) {
			return { label: name, address: address || name, lat, lng, durationMin: 60 };
		}
		return null;
	});
	let composerOpen = $state(untrack(() => page.url.searchParams.get('composer') === '1' || initialStopFromUrl !== null));

	const range = $derived(view === 'week' ? { from: startOfWeek(anchor), to: addDays(startOfWeek(anchor), 6) } : { from: anchor, to: anchor });
	const day = $derived(days.find((d) => d.date === selectedDate) ?? days[0] ?? null);

	// team workspaces: one person's (or crew's) round at a time
	let resource = $state<string>('');
	let resources = $state.raw<{ value: string; label: string }[]>([]);
	$effect(() => {
		if (data.teamSize <= 1) return;
		fetch(`/api/team/day?date=${today}`)
			.then((r) => r.json())
			.then((j) => {
				resources = [
					...j.people.filter((p: { kind: string }) => p.kind !== 'subcontractor').map((p: { id: number; name: string }) => ({ value: `w${p.id}`, label: p.name })),
					...j.crews.map((c: { id: number; name: string }) => ({ value: `c${c.id}`, label: `${c.name} (équipe)` }))
				];
				if (!resource && resources[0]) resource = resources[0].value;
			});
	});
	async function load() {
		loading = true;
		error = '';
		try {
			const res = await fetch(`/api/round?from=${range.from}&to=${range.to}${resource ? `&resource=${resource}` : ''}`);
			if (!res.ok) throw new Error((await res.json()).message);
			days = await res.json();
			if (!days.some((d) => d.date === selectedDate)) selectedDate = days.find((d) => d.date === today)?.date ?? days[0]?.date;
		} catch (e) {
			error = (e as Error).message || 'Chargement impossible';
		} finally {
			loading = false;
		}
	}
	$effect(() => {
		void range.from;
		void range.to;
		void resource;
		untrack(load);
	});

	const iso = (date: string, min: number) => `${date}T${minutesToHHMM(Math.min(min, 23 * 60 + 59))}:00`;
	const toParts = (d: Date) => ({
		date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
		min: d.getHours() * 60 + d.getMinutes()
	});

	const events = $derived.by(() => {
		const ev: Record<string, unknown>[] = [];
		for (const d of days) {
			for (const it of d.items) {
				if (it.kind === 'break') {
					ev.push({ id: `${d.date}|${it.id}`, start: iso(d.date, it.start), end: iso(d.date, it.end), title: it.label, classNames: ['ev-break'], editable: false });
					continue;
				}
				if (it.legIn && it.legIn.minutes > 0) {
					ev.push({
						id: `${d.date}|leg|${it.id}`,
						start: iso(d.date, it.arrive - it.legIn.minutes),
						end: iso(d.date, it.arrive),
						title: `Trajet ${Math.round(it.legIn.minutes)} min${it.legIn.uncertain ? ' (estimé)' : ''}`,
						classNames: ['ev-leg', it.legIn.uncertain ? 'ev-unc' : ''],
						editable: false
					});
				}
				if (selectedItem === `${d.date}|${it.id}`) {
					ev.push({ id: `${d.date}|win|${it.id}`, start: iso(d.date, it.windowStart), end: iso(d.date, it.windowEnd), display: 'background', classNames: ['ev-window'] });
				}
				const conflict = d.conflicts.some((c) => c.stopId === it.id);
				ev.push({
					id: `${d.date}|${it.id}`,
					start: iso(d.date, it.start),
					end: iso(d.date, it.end),
					title: `${it.locked ? '🔒 ' : ''}${it.label}`,
					classNames: ['ev-visit', it.proposed ? 'ev-proposed' : '', it.completed ? 'ev-done' : '', conflict ? 'ev-conflict' : '', selectedItem === `${d.date}|${it.id}` ? 'ev-sel' : ''],
					editable: !it.locked && !it.completed && !it.proposed,
					extendedProps: { date: d.date, itemId: it.id, contractId: it.contractId }
				});
			}
		}
		return ev;
	});

	const options = $derived({
		view: view === 'week' ? 'timeGridWeek' : 'timeGridDay',
		date: anchor,
		firstDay: 1 as const,
		locale: 'fr-FR',
		headerToolbar: { start: '', center: '', end: '' },
		allDaySlot: false,
		slotMinTime: '06:00:00',
		slotMaxTime: '21:00:00',
		scrollTime: '07:00:00',
		slotDuration: '00:30:00',
		height: isMobile ? '640px' : '720px',
		nowIndicator: true,
		eventStartEditable: true,
		eventDurationEditable: false,
		hiddenDays: data.settings.workingDays.length >= 6 ? [] : ([0, 1, 2, 3, 4, 5, 6].filter((d) => !data.settings.workingDays.includes(d === 0 ? 7 : d)) as (0 | 1 | 2 | 3 | 4 | 5 | 6)[]),
		dayHeaderFormat: { weekday: 'short', day: 'numeric', month: 'short' } as Intl.DateTimeFormatOptions,
		slotLabelFormat: { hour: '2-digit', minute: '2-digit', hour12: false } as Intl.DateTimeFormatOptions,
		eventTimeFormat: { hour: '2-digit', minute: '2-digit', hour12: false } as Intl.DateTimeFormatOptions,
		events,
		eventClick: (info: { event: { extendedProps: Record<string, unknown> } }) => {
			const p = info.event.extendedProps;
			if (!p?.itemId) return;
			selectedDate = p.date as string;
			selectedItem = `${p.date}|${p.itemId}`;
		},
		dateClick: (info: { date: Date }) => {
			selectedDate = toParts(info.date).date;
		},
		eventDrop: async (info: { event: { start: Date; extendedProps: Record<string, unknown> }; revert: () => void }) => {
			const p = info.event.extendedProps;
			const to = toParts(info.event.start);
			await previewMove(p.contractId as number, p.date as string, to.date, to.min, false, info.revert);
		}
	});

	async function previewMove(contractId: number, date: string, newDate: string, newStart: number, lock: boolean, revert?: () => void) {
		error = '';
		const res = await fetch('/api/round/preview', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ contractId, date, newDate, newStart, lock })
		});
		const j = await res.json();
		if (!res.ok) {
			error = j.message ?? 'Aperçu impossible';
			revert?.();
			return;
		}
		preview = {
			title: newDate === date ? `Déplacer à ${minutesToHHMM(newStart)} le ${formatDateFr(date)}` : `Déplacer au ${formatDateFr(newDate)} vers ${minutesToHHMM(newStart)}`,
			...j,
			revert,
			apply: async () => {
				await fetch('/api/round/apply', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ kind: 'move', contractId, date, newDate, newStart, lock })
				});
				preview = null;
				await load();
			}
		};
	}

	function cancelPreview() {
		preview?.revert?.();
		preview = null;
		days = [...days]; // re-render events at their saved place
	}

	async function lockToggle(it: DayView['items'][number], d: DayView) {
		await fetch('/api/round/apply', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ kind: it.locked ? 'unlock' : 'lock', contractId: it.contractId, date: d.date, newStart: it.start })
		});
		await load();
	}

	async function runReorder() {
		if (!day) return;
		const res = await fetch(`/api/round/reorder?date=${day.date}`);
		reorder = await res.json();
	}
	async function applyReorder() {
		if (!reorder || !day) return;
		await fetch('/api/round/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'reorder', date: day.date, order: reorder.order }) });
		reorder = null;
		await load();
	}

	async function saveLeg(e: SubmitEvent) {
		e.preventDefault();
		if (!legEdit) return;
		const res = await fetch('/api/travel-override', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ from_key: legEdit.fromKey, to_key: legEdit.toKey, minutes: Number(legEdit.minutes), meters: Math.round(Number(legEdit.km) * 1000) })
		});
		if (!res.ok) {
			error = (await res.json()).message;
			return;
		}
		legEdit = null;
		await load();
	}

	function mapFor(d: DayView | null): { stops: MapStop[]; legs: MapLeg[] } {
		if (!d) return { stops: [], legs: [] };
		const stops: MapStop[] = [{ id: 'home', label: d.home.label, lat: d.home.lat, lng: d.home.lng, order: null, kind: 'home' }];
		const legs: MapLeg[] = [];
		let prev: [number, number] = [d.home.lat, d.home.lng];
		let n = 0;
		for (const it of d.items) {
			if (it.kind !== 'visit' || it.lat === null || it.lng === null) continue;
			n++;
			stops.push({ id: `${d.date}|${it.id}`, label: it.label, lat: it.lat, lng: it.lng, order: n, kind: it.proposed ? 'proposed' : 'visit', time: `${minutesToHHMM(it.start)}–${minutesToHHMM(it.end)}` });
			if (it.legIn && it.legIn.minutes > 0) legs.push({ from: prev, to: [it.lat, it.lng], kind: it.proposed ? 'new' : 'base', uncertain: it.legIn.uncertain, label: `${Math.round(it.legIn.minutes)} min · ${formatKm(it.legIn.meters)}` });
			prev = [it.lat, it.lng];
		}
		if (d.legOut) legs.push({ from: prev, to: [d.end.lat, d.end.lng], kind: 'base', uncertain: d.legOut.uncertain, label: `Retour ${Math.round(d.legOut.minutes)} min` });
		return { stops, legs };
	}
	const md = $derived(mapFor(day));
	const selected = $derived(day?.items.find((i) => `${day.date}|${i.id}` === selectedItem) ?? null);

	function shift(n: number) {
		anchor = addDays(anchor, view === 'week' ? 7 * n : n);
		selectedDate = anchor;
		replaceState(`?date=${anchor}`, {});
	}
	function src(l: { source: string; fetchedAt: string | null; note: string | null }) {
		if (l.source === 'manual') return 'corrigé par vous';
		if (l.source === 'ign') return `IGN${l.fetchedAt ? ', ' + l.fetchedAt.slice(0, 10).split('-').reverse().join('/') : ''}`;
		return l.note ?? 'estimé';
	}
	function summary(d: DayView) {
		return `${formatMinutes(d.travelMin)} de route · ${formatKm(d.meters)} · ${formatMinutes(d.siteMin)} sur place`;
	}
</script>

<svelte:head><title>Ma tournée · Prediclean</title></svelte:head>

<div class="bar">
	<h1>{data.teamSize > 1 ? 'Tournées' : 'Ma tournée'}</h1>
	{#if resources.length}
		<label class="visually-hidden" for="res">Personne ou équipe</label>
		<select id="res" bind:value={resource} style="width:auto">{#each resources as r (r.value)}<option value={r.value}>{r.label}</option>{/each}</select>
		<a class="btn small ghost" href="/app/equipe/affectations">Affectations</a>
	{/if}
	<div class="row nav">
		<button class="btn small primary" onclick={() => (composerOpen = !composerOpen)}>
			{composerOpen ? 'Masquer le constructeur' : '+ Composer une tournée'}
		</button>
		<button class="btn small" onclick={() => shift(-1)} aria-label={view === 'week' ? 'Semaine précédente' : 'Jour précédent'}>‹</button>
		<button class="btn small" onclick={() => { anchor = today; selectedDate = today; }}>Aujourd’hui</button>
		<button class="btn small" onclick={() => shift(1)} aria-label={view === 'week' ? 'Semaine suivante' : 'Jour suivant'}>›</button>
		<span class="period cap">{view === 'week' ? `Semaine du ${formatDateFr(range.from, { day: 'numeric', month: 'long' })}` : formatDateFr(anchor)}</span>
		<div class="seg" role="group" aria-label="Affichage">
			<button class="btn small" aria-pressed={view === 'day'} onclick={() => (view = 'day')}>Jour</button>
			<button class="btn small" aria-pressed={view === 'week'} onclick={() => (view = 'week')}>Semaine</button>
		</div>
	</div>
</div>
{#if error}<p class="notice danger" role="alert">{error}</p>{/if}

{#if composerOpen}
	<RoundComposer
		initialDate={selectedDate || today}
		sites={data.sites}
		fallbackCenter={[data.settings.base?.lat ?? data.settings.regionLat, data.settings.base?.lng ?? data.settings.regionLng]}
		initialStop={initialStopFromUrl}
		workerId={resource.startsWith('w') ? Number(resource.slice(1)) : null}
		onclose={() => (composerOpen = false)}
		oncreated={async (d) => {
			composerOpen = false;
			anchor = d;
			selectedDate = d;
			replaceState(`?date=${d}`, {});
			await load();
		}}
	/>
{/if}

<div class="layout">
	<div class="cal panel" aria-busy={loading}>
		<Calendar plugins={[TimeGrid, Interaction]} options={options as unknown as Record<string, never>} />
		<p class="small muted">Glissez un passage flexible pour le déplacer : un aperçu s’affiche avant tout changement. Les trajets sont en gris, les pauses hachurées.</p>
	</div>

	<aside class="side">
		{#if preview}
			<section class="panel preview" aria-live="polite">
				<h2>Aperçu : {preview.title}</h2>
				<table class="data small">
					<thead><tr><th></th><th class="r">Avant</th><th class="r">Après</th></tr></thead>
					<tbody>
						<tr><td>Route</td><td class="r num">{formatMinutes(preview.before.travelMin)}, {formatKm(preview.before.meters)}</td><td class="r num">{formatMinutes(preview.after.travelMin)}, {formatKm(preview.after.meters)}</td></tr>
						<tr><td>Attente</td><td class="r num">{formatMinutes(preview.before.waitMin)}</td><td class="r num">{formatMinutes(preview.after.waitMin)}</td></tr>
						<tr><td>Retour</td><td class="r num">{minutesToHHMM(preview.before.returnAt)}</td><td class="r num">{minutesToHHMM(preview.after.returnAt)}</td></tr>
						{#if preview.targetAfter && preview.targetBefore}
							<tr><td>Jour d’arrivée : route</td><td class="r num">{formatMinutes(preview.targetBefore.travelMin)}</td><td class="r num">{formatMinutes(preview.targetAfter.travelMin)}</td></tr>
						{/if}
					</tbody>
				</table>
				{#each [...preview.after.conflicts, ...(preview.targetAfter?.conflicts ?? [])] as c, i (i)}<p class="notice danger small">{c.message}</p>{/each}
				<ol class="small">
					{#each (preview.targetAfter ?? preview.after).items.filter((i) => i.kind === 'visit') as it (it.id)}
						<li>{minutesToHHMM(it.start)}–{minutesToHHMM(it.end)} {it.label}</li>
					{/each}
				</ol>
				<div class="row">
					<button class="btn primary" onclick={preview.apply}>Appliquer</button>
					<button class="btn" onclick={cancelPreview}>Annuler</button>
				</div>
			</section>
		{/if}

		{#if day}
			<section class="panel">
				<div class="row"><h2 class="cap">{formatDateFr(day.date)}</h2></div>
				{#if !day.working}<p class="notice warn small">{day.offReason}</p>{/if}
				{#if day.items.some((i) => i.kind === 'visit')}
					<p class="small">Départ {minutesToHHMM(day.depart)}, retour {minutesToHHMM(day.returnAt)} · {summary(day)} · attente {formatMinutes(day.waitMin)} · pauses {formatMinutes(day.breakMin)}</p>
					{#if day.uncertainLegs > 0}<p class="notice warn small">{day.uncertainLegs} trajet(s) estimé(s) : itinéraire en cours de calcul ou indisponible. Ils ne comptent jamais pour zéro minute.</p>{/if}
					{#each day.conflicts as c, i (i)}<p class="notice danger small">{c.message}</p>{/each}
					{#each day.unlocated as u (u.siteId)}<p class="notice warn small"><a href="/app/sites/{u.siteId}">{u.label}</a> n’est pas localisé : il n’apparaît pas dans le trajet.</p>{/each}
				{:else}
					<p class="muted small">Aucun passage ce jour-là. <button class="linklike" onclick={() => (composerOpen = true)}>Composer une tournée pour ce jour →</button></p>
				{/if}
				<RouteMap stops={md.stops} legs={md.legs} center={[day.home.lat, day.home.lng]} selected={selectedItem} height="300px" label="Carte de la journée" onselect={(id) => (selectedItem = id)} />
				<ol class="legs small">
					{#each day.items.filter((i) => i.kind === 'visit') as it (it.id)}
						<li class:sel={selectedItem === `${day.date}|${it.id}`}>
							{#if it.legIn && it.legIn.minutes > 0}
								<span class="leg">
									trajet {Math.round(it.legIn.minutes)} min, {formatKm(it.legIn.meters)} <span class="muted">({src(it.legIn)})</span>
									{#if it.legIn.uncertain}<span class="tag warn">estimé</span>{/if}
									<button class="btn small ghost" onclick={() => (legEdit = { fromKey: it.legIn!.fromKey, toKey: it.legIn!.toKey, label: `${it.legIn!.fromLabel} → ${it.label}`, minutes: Math.round(it.legIn!.minutes), km: Math.round(it.legIn!.meters / 100) / 10 })}>Corriger</button>
								</span>
							{/if}
							<button class="linklike" onclick={() => (selectedItem = `${day.date}|${it.id}`)}><strong>{minutesToHHMM(it.start)}–{minutesToHHMM(it.end)}</strong> {it.label}</button>
							{#if it.waitMin > 0}<span class="muted">attente {Math.round(it.waitMin)} min</span>{/if}
						</li>
					{/each}
					{#if day.legOut}<li><span class="leg">retour {Math.round(day.legOut.minutes)} min, {formatKm(day.legOut.meters)} <span class="muted">({src(day.legOut)})</span></span></li>{/if}
				</ol>
				{#if legEdit}
					<form class="edit" onsubmit={saveLeg}>
						<p class="small"><strong>Corriger le trajet</strong> {legEdit.label} (dans ce sens)</p>
						<div class="row">
							<label class="small">Durée <input type="number" min="1" max="600" bind:value={legEdit.minutes} style="width:6rem" /> min</label>
							<label class="small">Distance <input type="number" min="0" step="0.1" bind:value={legEdit.km} style="width:6rem" /> km</label>
							<button class="btn small primary" type="submit">Enregistrer</button>
							<button class="btn small" type="button" onclick={() => (legEdit = null)}>Annuler</button>
						</div>
					</form>
				{/if}
				{#if day.items.filter((i) => i.kind === 'visit').length > 1}
					<button class="btn small" onclick={runReorder}>Chercher un meilleur ordre</button>
				{/if}
				{#if reorder}
					<div class="edit small">
						{#if reorder.savedTravelMin > 0.5}
							<p>Un autre ordre ferait gagner <strong>{formatMinutes(reorder.savedTravelMin)}</strong> de route ({formatKm(reorder.savedMeters)}). Passages verrouillés et rendez-vous inchangés.</p>
							<ol>{#each reorder.improved.items.filter((i) => i.kind === 'visit') as it (it.id)}<li>{minutesToHHMM(it.start)} {it.label}</li>{/each}</ol>
							<div class="row"><button class="btn small primary" onclick={applyReorder}>Appliquer cet ordre</button><button class="btn small" onclick={() => (reorder = null)}>Garder l’ordre actuel</button></div>
						{:else}
							<p>L’ordre actuel est déjà le meilleur trouvé.</p>
						{/if}
						<p class="muted">{reorder.evaluated} ordres testés ({reorder.method}) en {reorder.ms} ms.</p>
					</div>
				{/if}
			</section>
		{/if}

		{#if selected && day}
			<section class="panel">
				<h2>{selected.label}</h2>
				<p class="small">{selected.customer ?? ''}</p>
				<p class="small">
					Prévu {minutesToHHMM(selected.start)}–{minutesToHHMM(selected.end)} · accès {minutesToHHMM(selected.windowStart)}–{minutesToHHMM(selected.windowEnd)}
					{#if selected.waitMin > 0}· attente {formatSignedMinutes(selected.waitMin)}{/if}
				</p>
				{#if selected.proposed}<p class="tag marker">Passage simulé (scénario)</p>{/if}
				<div class="row">
					{#if !selected.proposed && !selected.completed}
						<button class="btn small" onclick={() => lockToggle(selected!, day!)}>{selected.locked ? 'Déverrouiller' : 'Verrouiller à cette heure'}</button>
					{/if}
					{#if selected.siteId}<a class="btn small" href="/app/sites/{selected.siteId}">Fiche du site</a>{/if}
				</div>
			</section>
		{/if}
	</aside>
</div>

<style>
	.bar {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem 1rem;
		align-items: center;
		margin-bottom: 0.75rem;
	}
	.bar h1 {
		margin: 0;
	}
	.period {
		font-weight: 700;
		min-width: 12rem;
	}
	.seg .btn[aria-pressed='true'] {
		background: var(--ink);
		color: #fff;
		border-color: var(--ink);
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1.6fr) minmax(20rem, 1fr);
		gap: 1rem;
		align-items: start;
	}
	@media (max-width: 1100px) {
		.layout {
			grid-template-columns: 1fr;
		}
	}
	.side {
		display: grid;
		gap: 1rem;
	}
	.side h2 {
		font-size: var(--step-1);
		margin: 0 0 0.4rem;
	}
	.preview {
		border: 2px solid var(--marker);
	}
	.legs {
		padding-left: 1.1rem;
		display: grid;
		gap: 0.35rem;
		margin-top: 0.75rem;
	}
	.legs li.sel {
		background: var(--eau-soft);
	}
	.leg {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		column-gap: 0.35rem;
		color: var(--ink-2);
	}
	.linklike {
		background: none;
		border: 0;
		padding: 0;
		text-align: left;
		cursor: pointer;
		color: var(--ink);
	}
	.edit {
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-s);
		padding: 0.6rem;
		margin: 0.5rem 0;
	}
	.cal :global(.ec-event.ev-visit) {
		background: var(--eau);
		color: #fff;
	}
	.cal :global(.ec-event.ev-proposed) {
		background: var(--marker);
		color: var(--ink);
	}
	.cal :global(.ec-event.ev-done) {
		background: #6f8f8a;
	}
	.cal :global(.ec-event.ev-conflict) {
		box-shadow: inset 0 0 0 3px var(--danger);
	}
	.cal :global(.ec-event.ev-sel) {
		outline: 3px solid var(--focus);
	}
	.cal :global(.ec-event.ev-leg) {
		background: #dfe5e3;
		color: var(--ink-2);
		font-size: 0.72rem;
	}
	.cal :global(.ec-event.ev-unc) {
		background: repeating-linear-gradient(45deg, #fff1d6, #fff1d6 4px, #f7e2b4 4px, #f7e2b4 8px);
		color: var(--warn);
	}
	.cal :global(.ec-event.ev-break) {
		background: repeating-linear-gradient(-45deg, #eef2f0, #eef2f0 5px, #e1e7e5 5px, #e1e7e5 10px);
		color: var(--ink-3);
	}
	.cal :global(.ev-window) {
		background: rgba(26, 95, 208, 0.12) !important;
	}
</style>
