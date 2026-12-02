<script lang="ts">
	import { untrack } from 'svelte';
	import { addDays, formatDateFr, minutesToHHMM, todayParis } from '#lib/domain/dates.ts';

	type V = { contractId: number; site: string; address: string; lat: number | null; lng: number | null; access: string | null; tasks: { label: string }[]; duration: number; status: string; issue: string | null };
	let date = $state(todayParis());
	let day = $state.raw<null | { routes: { crew: boolean; depart: number; returnAt: number; conflicts: string[]; visits: V[] }[] }>(null);
	let err = $state('');
	let issue = $state<{ id: number; text: string; minutes: number | null; outcome: 'completed' | 'partial' | 'missed' } | null>(null);
	async function load() {
		const r = await fetch(`/api/me/day?date=${date}`);
		const j = await r.json();
		if (!r.ok) err = j.message;
		else day = j;
	}
	$effect(() => {
		void date;
		untrack(load);
	});
	async function record(v: V, outcome: 'completed' | 'partial' | 'missed', minutes?: number | null, text?: string) {
		err = '';
		const r = await fetch('/api/me/visit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contractId: v.contractId, date, outcome, minutes: minutes ?? v.duration, issue: text || null }) });
		const j = await r.json();
		if (!r.ok) err = j.message;
		issue = null;
		await load();
	}
	const S: Record<string, string> = { planned: 'à faire', completed: 'réalisé', partial: 'partiel', missed: 'non effectué' };
</script>

<svelte:head><title>Mes passages · Prediclean</title></svelte:head>

<div class="head">
	<button class="btn small" aria-label="Jour précédent" onclick={() => (date = addDays(date, -1))}>‹</button>
	<h1 class="cap">{date === todayParis() ? 'Aujourd’hui' : formatDateFr(date)}</h1>
	<button class="btn small" aria-label="Jour suivant" onclick={() => (date = addDays(date, 1))}>›</button>
</div>
{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
{#if day}
	{#if day.routes.length === 0}<p class="panel">Aucun passage prévu pour vous ce jour-là.</p>{/if}
	{#each day.routes as r, i (i)}
		<p class="small">{r.crew ? 'En équipe, ' : ''}départ {minutesToHHMM(r.depart)}, retour vers {minutesToHHMM(r.returnAt)}.</p>
		{#each r.conflicts as c (c)}<p class="notice warn small">{c}</p>{/each}
		{#each r.visits as v (v.contractId)}
			<section class="panel visit">
				<h2>{v.site} <span class="tag">{S[v.status] ?? v.status}</span></h2>
				<p class="small">{v.address} · {v.duration} min</p>
				{#if v.access}<div class="access"><strong>Accès</strong><p>{v.access}</p></div>{/if}
				{#if v.tasks.length}<ul class="small">{#each v.tasks as t, k (k)}<li>{t.label}</li>{/each}</ul>{/if}
				{#if v.lat !== null}<p><a class="btn small" href="https://www.google.com/maps/dir/?api=1&destination={v.lat},{v.lng}" target="_blank" rel="noopener">Itinéraire</a></p>{/if}
				{#if v.status === 'planned' && date <= todayParis()}
					<div class="acts">
						<button class="btn primary" onclick={() => record(v, 'completed')}>Réalisé</button>
						<button class="btn" onclick={() => (issue = { id: v.contractId, text: '', minutes: Math.round(v.duration / 2), outcome: 'partial' })}>Partiel</button>
						<button class="btn" onclick={() => (issue = { id: v.contractId, text: '', minutes: 0, outcome: 'missed' })}>Non effectué</button>
						<button class="btn ghost" onclick={() => (issue = { id: v.contractId, text: '', minutes: v.duration, outcome: 'completed' })}>Signaler un problème</button>
					</div>
				{/if}
				{#if v.issue}<p class="small notice">Signalé : {v.issue}</p>{/if}
				{#if issue?.id === v.contractId}
					<form onsubmit={(e) => { e.preventDefault(); record(v, issue!.outcome, issue!.minutes, issue!.text); }}>
						{#if issue.outcome !== 'missed'}<div class="field"><label for="im">Temps passé</label><div class="unit-input"><input id="im" type="number" min="0" bind:value={issue.minutes} /><span class="unit">min</span></div></div>{/if}
						<div class="field"><label for="it">Ce qui s’est passé</label><input id="it" type="text" bind:value={issue.text} /></div>
						<div class="row"><button class="btn primary" type="submit">Envoyer</button><button class="btn" type="button" onclick={() => (issue = null)}>Annuler</button></div>
					</form>
				{/if}
			</section>
		{/each}
	{/each}
{/if}

<style>
	.head {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
	.head h1 {
		margin: 0;
	}
	.visit {
		margin-top: 0.8rem;
	}
	.access {
		background: var(--marker-soft);
		padding: 0.5rem 0.7rem;
		border-radius: var(--radius-s);
	}
	.access p {
		margin: 0;
		white-space: pre-wrap;
	}
	.acts {
		display: flex;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.acts .btn {
		min-height: 44px;
	}
</style>
