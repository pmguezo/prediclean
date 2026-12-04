<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { untrack } from 'svelte';
	import type { PageProps } from './$types';
	import { fillTemplate } from '#lib/domain/templates.ts';
	// fictional example values for the preview; empty ones show what a real message may lack
	let sample = $state<'copro' | 'bureau'>('copro');
	const SAMPLE = {
		copro: { destinataire: 'Cabinet Exemple Gestion (fictif)', immeuble: 'Résidence Les Tilleuls (exemple)', adresse_site: 'Boulevard des Anglais, 44100 Nantes', ville: 'Nantes', jour: 'jeudi', creneau: 'matin', prix: '55 € HT par passage', passage_proche: 'Je passe déjà chaque jeudi à moins de 0,8 km de votre immeuble.', lots: '24' },
		bureau: { destinataire: 'Société Exemple Conseil (fictive)', immeuble: 'Bureaux Erdre (exemple)', adresse_site: 'Rue de la Bavière, 44300 Nantes', ville: 'Nantes', jour: 'mardi', creneau: 'fin de journée', prix: null, passage_proche: null, lots: null }
	};
	let { data }: PageProps = $props();
	const s0 = untrack(() => data.settings.sender);
	let sender = $state({ name: s0.name ?? '', company: s0.company ?? '', phone: s0.phone ?? '', email: s0.email ?? '' });
	let edits = $state(untrack(() => data.templates.map((t) => ({ ...t }))));
	let msg = $state('');
	async function saveSender(e: SubmitEvent) {
		e.preventDefault();
		const r = await fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sender }) });
		msg = r.ok ? 'Vos informations sont enregistrées.' : 'Enregistrement impossible.';
	}
	async function saveTpl(t: { id?: number; name: string; subject: string; body: string }) {
		const r = await fetch('/api/templates', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(t) });
		msg = r.ok ? 'Modèle enregistré.' : (await r.json()).message;
		await invalidateAll();
	}
	function addTpl() {
		edits = [...edits, { id: 0, name: 'Nouveau modèle', subject: 'Objet', body: 'Bonjour {{destinataire}},\n\n…\n\n{{mon_nom}}' }];
	}
</script>

<svelte:head><title>Modèles de message · Prediclean</title></svelte:head>
<h1>Modèles de message</h1>
{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}
<form class="panel" onsubmit={saveSender}>
	<h2>Vos informations d’expéditeur</h2>
	<p class="small muted">Elles remplissent {'{{mon_nom}}'}, {'{{mon_entreprise}}'} et {'{{mon_telephone}}'}. Un message de prospection doit vous identifier clairement.</p>
	<div class="grid-2">
		<div class="field"><label for="sn">Nom</label><input id="sn" type="text" bind:value={sender.name} /></div>
		<div class="field"><label for="sc">Entreprise</label><input id="sc" type="text" bind:value={sender.company} /></div>
		<div class="field"><label for="sp">Téléphone</label><input id="sp" type="tel" bind:value={sender.phone} /></div>
		<div class="field"><label for="se">E-mail</label><input id="se" type="email" bind:value={sender.email} /></div>
	</div>
	<button class="btn primary" type="submit">Enregistrer</button>
</form>
<p class="small muted" style="margin-top:1rem">Champs disponibles : {#each data.placeholders as p (p.key)}<code>{`{{${p.key}}}`}</code> ({p.label}) ·{' '}{/each}</p>
{#each edits as t, i (i)}
	{@const vals = { ...SAMPLE[sample], mon_nom: sender.name || null, mon_entreprise: sender.company || null, mon_telephone: sender.phone || null }}
	{@const subj = fillTemplate(t.subject, vals)}
	{@const bod = fillTemplate(t.body, vals)}
	<section class="panel" style="margin-top:1rem">
		<div class="field"><label for="tn{i}">Nom du modèle</label><input id="tn{i}" type="text" bind:value={t.name} /></div>
		<div class="field"><label for="ts{i}">Objet</label><input id="ts{i}" type="text" bind:value={t.subject} /></div>
		<div class="field"><label for="tb{i}">Message</label><textarea id="tb{i}" rows="10" bind:value={t.body}></textarea></div>
		<div class="preview" aria-live="polite">
			<div class="row"><strong class="small">Aperçu</strong>
				<select aria-label="Exemple" bind:value={sample} style="width:auto"><option value="copro">copropriété proche de ma tournée (fictive)</option><option value="bureau">bureaux sans passage proche (fictifs)</option></select></div>
			<p><strong>{subj.text}</strong></p>
			<pre>{bod.text}</pre>
			{#if [...subj.missing, ...bod.missing].length}<p class="small notice warn">Champs vides pour ce destinataire : {[...new Set([...subj.missing, ...bod.missing])].join(', ')}. Ils restent visibles entre accolades : complétez ou retirez-les avant d’envoyer.</p>{/if}
		</div>
		<button class="btn" onclick={() => saveTpl({ ...t, id: t.id || undefined })}>Enregistrer ce modèle</button>
	</section>
{/each}
<button class="btn" style="margin-top:1rem" onclick={addTpl}>Ajouter un modèle</button>

<style>
	.preview {
		border-left: 4px solid var(--eau);
		background: var(--surface-2);
		padding: 0.6rem 0.8rem;
		margin: 0.5rem 0;
	}
	.preview pre {
		white-space: pre-wrap;
		font-family: inherit;
		margin: 0;
	}
</style>
