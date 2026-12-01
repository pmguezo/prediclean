<script lang="ts">
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();
	let q = $state('');
	let showArchived = $state(false);
	const KIND: Record<string, string> = { syndic: 'Syndic', entreprise: 'Entreprise', autre: 'Autre' };
	const GEO: Record<string, [string, string]> = {
		ok: ['', ''],
		manual: ['eau', 'Point corrigé'],
		ambiguous: ['warn', 'Adresse à vérifier'],
		failed: ['danger', 'Adresse non localisée'],
		pending: ['warn', 'Adresse non localisée']
	};
	const filtered = $derived(
		data.customers
			.map((c) => ({ ...c, sites: data.sites.filter((s) => s.customer_id === c.id && (showArchived || !s.archived_at)) }))
			.filter((c) => !q || (c.name + ' ' + c.sites.map((s) => s.name + ' ' + s.address).join(' ')).toLowerCase().includes(q.toLowerCase()))
	);
	const orphans = $derived(data.sites.filter((s) => s.customer_id === null && (showArchived || !s.archived_at)));
</script>

<svelte:head><title>Clients et sites · Prediclean</title></svelte:head>

<div class="head row">
	<h1>Clients et sites</h1>
	<a class="btn primary" href="/app/clients/nouveau">Ajouter un client et son site</a>
	<a class="btn" href="/app/import">Importer un tableau</a>
</div>

<div class="row filters">
	<div class="field"><label for="q" class="visually-hidden">Rechercher</label><input id="q" type="search" placeholder="Rechercher un client, un site, une adresse" bind:value={q} /></div>
	<label class="small"><input type="checkbox" bind:checked={showArchived} /> Afficher les sites archivés</label>
</div>

{#if data.customers.length === 0 && data.sites.length === 0}
	<p class="panel">Aucun client pour l’instant. Ajoutez votre premier client et le site où vous intervenez.</p>
{/if}

<ul class="list">
	{#each filtered as c (c.id)}
		<li class="panel">
			<div class="row">
				<h2>{c.name}</h2>
				<span class="tag">{KIND[c.kind] ?? c.kind}</span>
				{#if c.do_not_contact}<span class="tag danger">Ne pas démarcher</span>{/if}
				<a class="small" href="/app/clients/nouveau?client={c.id}">Ajouter un site</a>
			</div>
			<p class="small muted">{[c.address, c.email, c.phone].filter(Boolean).join(' · ') || 'Coordonnées non renseignées'}</p>
			{#if c.sites.length === 0}
				<p class="small muted">Aucun site.</p>
			{:else}
				<ul class="sites">
					{#each c.sites as s (s.id)}
						<li>
							<a href="/app/sites/{s.id}">{s.name}</a> <span class="small muted">{s.address}</span>
							{#if GEO[s.geocode_status]?.[1]}<span class="tag {GEO[s.geocode_status][0]}">{GEO[s.geocode_status][1]}</span>{/if}
							{#if s.archived_at}<span class="tag">Archivé</span>{:else if s.contracts === 0}<span class="tag">Sans passage prévu</span>{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</li>
	{/each}
	{#if orphans.length > 0}
		<li class="panel">
			<h2>Sites sans client</h2>
			<ul class="sites">
				{#each orphans as s (s.id)}<li><a href="/app/sites/{s.id}">{s.name}</a> <span class="small muted">{s.address}</span></li>{/each}
			</ul>
		</li>
	{/if}
</ul>

<style>
	.head {
		justify-content: space-between;
		margin-bottom: 0.5rem;
	}
	.head h1 {
		margin: 0;
		margin-right: auto;
	}
	.filters .field {
		flex: 1 1 18rem;
		margin: 0;
	}
	.list {
		list-style: none;
		padding: 0;
		display: grid;
		gap: 0.75rem;
	}
	.list h2 {
		font-size: var(--step-1);
		margin: 0;
	}
	.sites {
		margin: 0.25rem 0 0;
		padding-left: 1.1rem;
	}
	.sites li {
		margin-bottom: 0.3rem;
	}
</style>
