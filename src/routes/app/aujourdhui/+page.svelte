<script lang="ts">
	import { invalidateAll, goto } from '$app/navigation';
	import { addDays, formatDateFr, minutesToHHMM } from '#lib/domain/dates.ts';
	import { formatKm, formatMinutes } from '#lib/domain/money.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const day = $derived(data.day);
	let busy = $state<string | null>(null);
	let err = $state('');
	let partialFor = $state<number | null>(null);
	let partialMin = $state(30);
	let partialNote = $state('');

	function nowMinutes() {
		const p = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
		return Number(p.find((x) => x.type === 'hour')!.value) * 60 + Number(p.find((x) => x.type === 'minute')!.value);
	}
	const isToday = $derived(day.date === data.today);
	const open = $derived(day.stops.filter((s) => s.status === 'planned'));
	const next = $derived(isToday ? (open.find((s) => s.end >= nowMinutes()) ?? open[0] ?? null) : (open[0] ?? null));
	const done = $derived(day.stops.length - open.length);

	async function record(contractId: number, status: 'completed' | 'partial' | 'missed' | 'planned', minutes?: number, note?: string) {
		busy = `${contractId}`;
		err = '';
		const res = await fetch('/api/visits', {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ contract_id: contractId, date: day.date, status, ...(minutes !== undefined ? { actual_minutes: minutes } : {}), ...(note ? { note } : {}) })
		});
		busy = null;
		if (!res.ok) {
			err = (await res.json().catch(() => ({}))).message ?? 'Enregistrement impossible';
			return;
		}
		partialFor = null;
		partialNote = '';
		await invalidateAll();
	}
	const maps = (s: { lat: number | null; lng: number | null; address: string }) =>
		s.lat !== null && s.lng !== null
			? { google: `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`, waze: `https://waze.com/ul?ll=${s.lat},${s.lng}&navigate=yes`, geo: `geo:${s.lat},${s.lng}?q=${encodeURIComponent(s.address)}` }
			: null;
	const STATUS: Record<string, [string, string]> = { planned: ['à faire', ''], completed: ['réalisé', 'ok'], partial: ['partiel', 'warn'], missed: ['non effectué', 'danger'] };
</script>

<svelte:head><title>Aujourd’hui · Prediclean</title></svelte:head>

<div class="head">
	<button class="btn small" aria-label="Jour précédent" onclick={() => goto(`?date=${addDays(day.date, -1)}`)}>‹</button>
	<h1 class="cap">{isToday ? 'Aujourd’hui' : formatDateFr(day.date)}</h1>
	<button class="btn small" aria-label="Jour suivant" onclick={() => goto(`?date=${addDays(day.date, 1)}`)}>›</button>
	{#if !isToday}<a class="btn small ghost" href="/app/aujourdhui">Revenir à aujourd’hui</a>{/if}
</div>

{#if err}<p class="notice danger" role="alert">{err}</p>{/if}

{#if data.outstanding.length && isToday}
	<p class="notice warn small">
		{data.outstanding.length} journée(s) passée(s) pas encore clôturée(s) :
		{#each data.outstanding.slice(0, 4) as o, i (o.date)}{i ? ', ' : ''}<a href="/app/cloture?date={o.date}">{formatDateFr(o.date, { weekday: 'short', day: 'numeric', month: 'short' })}</a> ({o.open}){/each}{data.outstanding.length > 4 ? '…' : ''}
	</p>
{/if}

{#if !day.working && day.stops.length === 0}
	<p class="panel">{day.offReason ?? 'Pas de travail prévu.'}{#if data.nextDay}{' '}Prochains passages : <a href="/app/aujourdhui?date={data.nextDay}">{formatDateFr(data.nextDay)}</a>.{/if}</p>
{:else if day.stops.length === 0}
	<p class="panel">Aucun passage prévu ce jour-là.{#if data.nextDay}{' '}Prochains passages : <a href="/app/aujourdhui?date={data.nextDay}">{formatDateFr(data.nextDay)}</a>.{/if}</p>
{:else}
	<p class="summary">
		{day.stops.length} passage(s) · départ {minutesToHHMM(day.depart)} · retour {minutesToHHMM(day.returnAt)} · {formatMinutes(day.travelMin)} de route · {formatKm(day.meters)}
		{#if day.closed}<span class="tag ok">clôturée (v{day.closed.version})</span>{/if}
	</p>
	{#each day.conflicts as c (c)}<p class="notice warn small">{c}</p>{/each}

	{#if next}
		{@const m = maps(next)}
		<section class="next panel" aria-labelledby="next-h">
			<p class="kicker">Prochain passage</p>
			<h2 id="next-h">{next.label}</h2>
			<p class="when"><strong>{minutesToHHMM(next.start)}–{minutesToHHMM(next.end)}</strong>{next.fixed ? ' (heure fixe)' : ''} · {next.address}</p>
			{#if next.legMinutes > 0}<p class="small muted">{Math.round(next.legMinutes)} min de route{next.legUncertain ? ' (estimé)' : ''}</p>{/if}
			{#if next.access}<div class="access"><strong>Accès</strong><p>{next.access}</p></div>{/if}
			{#if next.tasks.length}
				<ul class="tasks">{#each next.tasks as t, i (i)}<li>{t.label}{t.every ? ` (${t.every})` : ''}</li>{/each}</ul>
			{/if}
			{#if m}
				<div class="nav">
					<a class="btn" href={m.google} target="_blank" rel="noopener">Google Maps</a>
					<a class="btn" href={m.waze} target="_blank" rel="noopener">Waze</a>
					<a class="btn ghost" href={m.geo}>Autre appli</a>
				</div>
			{/if}
			<div class="outcome" role="group" aria-label="Ce qui a été fait">
				<button class="btn primary" disabled={busy !== null} onclick={() => record(next.contractId, 'completed', next.durationMin)}>Réalisé</button>
				<button class="btn" disabled={busy !== null} onclick={() => (partialFor = next.contractId)}>Partiel</button>
				<button class="btn danger" disabled={busy !== null} onclick={() => record(next.contractId, 'missed', 0)}>Non effectué</button>
			</div>
		</section>
	{/if}

	{#if partialFor !== null}
		<form class="panel partial" onsubmit={(e) => { e.preventDefault(); record(partialFor!, 'partial', Number(partialMin), partialNote); }}>
			<h3>Passage partiel</h3>
			<div class="field"><label for="pm">Temps passé</label><div class="unit-input"><input id="pm" type="number" min="0" max="720" bind:value={partialMin} /><span class="unit">min</span></div></div>
			<div class="field"><label for="pn">Ce qui n’a pas été fait, ou le problème</label><input id="pn" type="text" bind:value={partialNote} /></div>
			<div class="row"><button class="btn primary" type="submit">Enregistrer</button><button class="btn" type="button" onclick={() => (partialFor = null)}>Annuler</button></div>
		</form>
	{/if}

	<h2 class="list-h">La journée ({done}/{day.stops.length} relevés)</h2>
	<ol class="stops">
		{#each day.stops as s (s.contractId)}
			<li class:done={s.status !== 'planned'}>
				<span class="t num">{minutesToHHMM(s.start)}</span>
				<span class="l">
					<a href="/app/sites/{s.siteId}">{s.label}</a>
					{#if s.moved}<span class="tag warn">déplacé</span>{/if}
					<span class="tag {STATUS[s.status]?.[1]}">{STATUS[s.status]?.[0] ?? s.status}</span>
					{#if s.note}<br /><span class="small muted">{s.note}</span>{/if}
				</span>
				{#if s.status === 'planned'}
					<span class="q">
						<button class="btn small" disabled={busy !== null} aria-label="Réalisé : {s.label}" onclick={() => record(s.contractId, 'completed', s.durationMin)}>✓</button>
						<button class="btn small" disabled={busy !== null} aria-label="Partiel : {s.label}" onclick={() => (partialFor = s.contractId)}>½</button>
						<button class="btn small" disabled={busy !== null} aria-label="Non effectué : {s.label}" onclick={() => record(s.contractId, 'missed', 0)}>✕</button>
					</span>
				{:else if !day.closed}
					<button class="btn small ghost" onclick={() => record(s.contractId, 'planned')}>annuler</button>
				{/if}
			</li>
		{/each}
	</ol>
	{#if day.returnLeg}<p class="small muted">Retour : {Math.round(day.returnLeg.minutes)} min, {formatKm(day.returnLeg.meters)}{day.returnLeg.uncertain ? ' (estimé)' : ''}.</p>{/if}
	{#if day.unlocated.length}<p class="small notice warn">Sans position : {day.unlocated.join(', ')}.</p>{/if}

	<a class="btn primary big close" href="/app/cloture?date={day.date}">{day.closed ? 'Corriger la clôture' : 'Clôturer la journée'}</a>
{/if}

<style>
	.head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.head h1 {
		margin: 0;
	}
	.summary {
		color: var(--ink-2);
	}
	.next {
		border-left: 6px solid var(--eau);
	}
	.kicker {
		text-transform: uppercase;
		letter-spacing: 0.06em;
		font-size: var(--step--1);
		color: var(--eau-strong);
		font-weight: 700;
		margin: 0;
	}
	.next h2 {
		margin: 0.1rem 0 0.2rem;
	}
	.access {
		background: var(--marker-soft);
		border-radius: var(--radius-s);
		padding: 0.5rem 0.7rem;
		margin: 0.5rem 0;
	}
	.access p {
		margin: 0;
		white-space: pre-wrap;
	}
	.tasks {
		margin: 0.4rem 0;
		padding-left: 1.2rem;
	}
	.nav,
	.outcome {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.6rem;
	}
	.outcome .btn {
		flex: 1 1 7rem;
		min-height: 48px;
	}
	.partial {
		margin-top: 0.75rem;
	}
	.list-h {
		margin-top: 1.2rem;
	}
	.stops {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.stops li {
		display: grid;
		grid-template-columns: 3.5rem 1fr auto;
		gap: 0.5rem;
		align-items: center;
		padding: 0.55rem 0;
		border-bottom: 1px solid var(--line);
	}
	.stops li.done .l a {
		color: var(--ink-3);
	}
	.q {
		display: flex;
		gap: 0.25rem;
	}
	.q .btn {
		min-width: 44px;
		min-height: 44px;
	}
	.close {
		display: block;
		text-align: center;
		margin-top: 1.25rem;
	}
</style>
