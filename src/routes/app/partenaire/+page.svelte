<script lang="ts">
	import { untrack } from 'svelte';
	import { formatDateFr } from '#lib/domain/dates.ts';
	import { formatEur } from '#lib/domain/money.ts';

	type O = { id: number; date: string; site: string; address: string; duration: number; priceCents: number | null; status: string; message: string | null; access: string | null };
	let offers = $state.raw<O[]>([]);
	let err = $state('');
	let msg = $state('');
	async function load() {
		offers = await (await fetch('/api/me/offers')).json();
	}
	$effect(() => {
		untrack(load);
	});
	async function answer(o: O, accept: boolean) {
		err = '';
		msg = '';
		const r = await fetch('/api/me/offers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: o.id, accept }) });
		const j = await r.json();
		if (!r.ok) err = j.message;
		else msg = accept ? 'Mission acceptée.' : 'Offre refusée.';
		await load();
	}
</script>

<svelte:head><title>Mes offres et missions · Prediclean</title></svelte:head>
<h1>Mes offres et missions</h1>
{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}
{#if offers.length === 0}<p class="panel">Aucune offre pour l’instant.</p>{/if}
{#each offers as o (o.id)}
	<section class="panel o">
		<h2>{formatDateFr(o.date)} — {o.site}</h2>
		<p class="small">{o.address} · {o.duration} min{o.priceCents ? ` · ${formatEur(o.priceCents)} HT` : ''}</p>
		{#if o.message}<p class="small">{o.message}</p>{/if}
		{#if o.status === 'pending'}
			<div class="row"><button class="btn primary" onclick={() => answer(o, true)}>Accepter</button><button class="btn" onclick={() => answer(o, false)}>Refuser</button></div>
		{:else}
			<p><span class="tag">{o.status === 'accepted' ? 'acceptée' : o.status === 'declined' ? 'refusée' : o.status === 'withdrawn' ? 'retirée par le donneur d’ordre' : 'prise par un autre partenaire'}</span></p>
			{#if o.access}<p class="small"><strong>Accès :</strong> {o.access}</p>{/if}
		{/if}
	</section>
{/each}
<style>
	.o {
		margin-top: 0.8rem;
	}
</style>
