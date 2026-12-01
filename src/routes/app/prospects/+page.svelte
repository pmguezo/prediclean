<script lang="ts">
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();
	const STATUS: Record<string, string> = { nouveau: 'Nouveau', a_contacter: 'À contacter', contacte: 'Contacté', interesse: 'Intéressé', refus: 'Refus', client: 'Client', ecarte: 'Écarté' };
	let filter = $state('');
	const list = $derived(data.prospects.filter((p) => !filter || p.status === filter));
</script>

<svelte:head><title>Prospects · Prediclean</title></svelte:head>
<h1>Prospects</h1>
<div class="row">
	<label for="f" class="small">Statut</label>
	<select id="f" bind:value={filter} style="width:auto"><option value="">Tous ({data.prospects.length})</option>{#each Object.entries(STATUS) as [v, l] (v)}<option value={v}>{l}</option>{/each}</select>
	<a class="btn" href="/app/carte">Trouver d’autres chantiers</a>
</div>
{#if list.length === 0}
	<p class="panel" style="margin-top:1rem">Aucun prospect. Ouvrez la carte, cherchez dans une zone et enregistrez les immeubles ou bureaux intéressants.</p>
{:else}
	<table class="data panel" style="margin-top:1rem">
		<thead><tr><th>Prospect</th><th>Statut</th><th>Dernier contact</th><th></th></tr></thead>
		<tbody>
			{#each list as p (p.id)}
				<tr>
					<td><a href="/app/prospects/{p.id}">{p.title}</a><br /><span class="small muted">{p.address ?? (p.lat === null ? 'fiche source retirée du registre' : '')}</span>{#if p.do_not_contact}<br /><span class="tag danger">Ne pas démarcher</span>{/if}</td>
					<td><span class="tag">{STATUS[p.status] ?? p.status}</span></td>
					<td class="small">{p.last_contact_at?.slice(0, 10) ?? '–'}</td>
					<td><a class="btn small" href="/app/simuler?prospect={p.id}">Simuler</a></td>
				</tr>
			{/each}
		</tbody>
	</table>
{/if}
