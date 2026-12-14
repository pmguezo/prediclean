<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import BuyerContacts from '#lib/components/BuyerContacts.svelte';
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();
	const STATUS: Record<string, string> = { nouveau: 'Nouveau', a_contacter: 'À contacter', contacte: 'Contacté', interesse: 'Intéressé', refus: 'Refus', client: 'Client', ecarte: 'Écarté' };
	const src = $derived(data.copro ?? data.etab);
	const buyerSiret = $derived(data.p.buyer_siret ?? data.copro?.syndic_siret ?? data.etab?.siret ?? null);
	const KIND: Record<string, string> = { rendez_vous: 'Rendez-vous', appel_offres: 'Appel d’offres', renouvellement: 'Renouvellement du contrat', assemblee_generale: 'Assemblée générale', autre: 'Autre échéance' };
	let ev = $state({ kind: 'rendez_vous', date: '', certainty: 'verified', source: '' });
	let err = $state('');
	async function addEvent(e: SubmitEvent) {
		e.preventDefault();
		err = '';
		const r = await fetch(`/api/prospects/${data.p.id}/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ev) });
		if (!r.ok) err = (await r.json()).message;
		else {
			ev = { ...ev, date: '', source: '' };
			await invalidateAll();
		}
	}
	async function delEvent(id: number) {
		await fetch(`/api/prospects/${data.p.id}/events?event=${id}`, { method: 'DELETE' });
		await invalidateAll();
	}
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
	{#if buyerSiret}
		<div style="margin:0.6rem 0">
			<BuyerContacts
				siret={String(buyerSiret)}
				onuse={async (c) => {
					await fetch(`/api/prospects/${data.p.id}`, {
						method: 'PATCH',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(c.channel === 'email' ? { contact_email: c.value } : c.channel === 'phone' ? { contact_phone: c.value } : {})
					});
					await invalidateAll();
				}}
			/>
		</div>
	{/if}
	<div class="row">
		<a class="btn primary" href="/app/simuler?prospect={data.p.id}">Simuler un devis</a>
		{#if src?.lat && src?.lng}<a class="btn" href="/app/tournee?composer=1&addName={encodeURIComponent(data.p.title)}&addAddress={encodeURIComponent(src.address ?? data.p.title)}&addLat={src.lat}&addLng={src.lng}">+ Ajouter à ma tournée</a>{/if}
		{#if data.p.site_id}<a class="btn" href="/app/sites/{data.p.site_id}">Fiche du site</a>{/if}
		<a class="btn" href="/app/carte">Ouvrir la carte</a>
	</div>
</div>
<section class="panel" style="margin-top:1rem">
	<h2>Dates à retenir</h2>
	<p class="small muted">Une date vérifiée (confirmée par le client, un avis publié) et une date estimée (une supposition) restent distinctes.</p>
	{#if data.copro?.mandate_end}<p class="small">Fin du mandat du syndic déclarée au registre : {String(data.copro.mandate_end).split('-').reverse().join('/')} (registre, à confirmer). <button class="btn small ghost" onclick={() => (ev = { kind: 'renouvellement', date: String(data.copro!.mandate_end).slice(0, 10), certainty: 'estimated', source: 'RNIC, fin de mandat déclarée' })}>Ajouter comme date estimée</button></p>{/if}
	<ul>{#each data.events as x (x.id)}<li>{KIND[x.kind] ?? x.kind} le {x.date.split('-').reverse().join('/')} <span class="tag {x.certainty === 'verified' ? 'ok' : ''}">{x.certainty === 'verified' ? 'vérifiée' : 'estimée'}</span>{x.source ? ` — ${x.source}` : ''} <button class="btn small ghost" onclick={() => delEvent(x.id)}>retirer</button></li>{/each}</ul>
	<form class="row" onsubmit={addEvent}>
		<select aria-label="Type" bind:value={ev.kind} style="width:auto">{#each Object.entries(KIND) as [k, l] (k)}<option value={k}>{l}</option>{/each}</select>
		<input type="date" aria-label="Date" required bind:value={ev.date} style="width:auto" />
		<select aria-label="Certitude" bind:value={ev.certainty} style="width:auto"><option value="verified">vérifiée</option><option value="estimated">estimée</option></select>
		<input type="text" aria-label="Source" placeholder="source (ex. e-mail du syndic)" bind:value={ev.source} style="width:auto" />
		<button class="btn small" type="submit">Ajouter</button>
	</form>
	{#if err}<p class="small notice danger">{err}</p>{/if}
</section>

<section class="panel" style="margin-top:1rem">
	<h2>Historique des contacts</h2>
	{#if data.log.length === 0}<p class="muted">Aucun contact enregistré.</p>{:else}<ul>{#each data.log as l, i (i)}<li>{l.at.slice(0, 10)} · {l.channel}{l.outcome ? ` · ${l.outcome}` : ''}</li>{/each}</ul>{/if}
</section>
