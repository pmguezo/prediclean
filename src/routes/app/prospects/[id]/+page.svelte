<script lang="ts">
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();
	const STATUS: Record<string, string> = { nouveau: 'Nouveau', a_contacter: 'À contacter', contacte: 'Contacté', interesse: 'Intéressé', refus: 'Refus', client: 'Client', ecarte: 'Écarté' };
	const src = $derived(data.copro ?? data.etab);
</script>

<svelte:head><title>{data.p.title} · Prediclean</title></svelte:head>
<p class="small"><a href="/app/prospects">Prospects</a></p>
<h1>{data.p.title}</h1>
<p><span class="tag">{STATUS[data.p.status] ?? data.p.status}</span> {#if data.p.do_not_contact}<span class="tag danger">Ne pas démarcher</span>{/if}</p>
<div class="panel">
	{#if src}
		<p>{src.address} {src.postcode ?? ''} {src.city ?? ''}</p>
		{#if data.copro}<p class="small">{data.copro.lots_total ?? '?'} lots · syndic : {data.copro.syndic_name ?? 'non publié'} · registre mis à jour le {data.copro.last_update}</p>{/if}
	{:else}
		<p class="notice warn">La fiche publique n’est plus dans l’index (retirée lors de la dernière mise à jour). Vos notes sont conservées.</p>
	{/if}
	{#if data.p.note}<p><strong>Note :</strong> {data.p.note}</p>{/if}
	{#if data.p.objections}<p><strong>Objections :</strong> {data.p.objections}</p>{/if}
	<p class="small">Contact : {data.p.contact_name ?? 'inconnu'} · {data.p.contact_email ?? 'e-mail inconnu'} · {data.p.contact_phone ?? 'téléphone inconnu'}{data.p.contact_source ? ` (source : ${data.p.contact_source})` : ''}</p>
	<div class="row">
		<a class="btn primary" href="/app/simuler?prospect={data.p.id}">Simuler un passage</a>
		{#if data.p.site_id}<a class="btn" href="/app/sites/{data.p.site_id}">Fiche du site</a>{/if}
		<a class="btn" href="/app/carte">Ouvrir la carte</a>
	</div>
</div>
<section class="panel" style="margin-top:1rem">
	<h2>Historique des contacts</h2>
	{#if data.log.length === 0}<p class="muted">Aucun contact enregistré.</p>{:else}<ul>{#each data.log as l, i (i)}<li>{l.at.slice(0, 10)} · {l.channel}{l.outcome ? ` · ${l.outcome}` : ''}</li>{/each}</ul>{/if}
</section>
