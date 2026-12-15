<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import SettingsForm from '#lib/components/SettingsForm.svelte';
	import MoneyInput from '#lib/components/MoneyInput.svelte';
	import AiSettings from '#lib/components/AiSettings.svelte';
	import { formatEur } from '#lib/domain/money.ts';
	import { TOOL_IDS, TOOLS, type ToolId } from '#lib/domain/tools.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let toolBusy = $state(false);
	let toolErr = $state('');
	async function toggleTool(id: ToolId) {
		toolErr = '';
		const next = new Set(data.enabledTools);
		if (next.has(id)) {
			if (next.size <= 1) {
				toolErr = 'Gardez au moins un outil actif.';
				return;
			}
			next.delete(id);
		} else next.add(id);
		toolBusy = true;
		try {
			const r = await fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabledTools: [...next] }) });
			if (!r.ok) toolErr = (await r.json().catch(() => ({}))).message ?? 'Modification impossible.';
			else await invalidateAll();
		} finally {
			toolBusy = false;
		}
	}

	let offStart = $state('');
	let offEnd = $state('');
	let offLabel = $state('Congés');
	let newItem = $state({ name: '', unit: 'unité', price: null as number | null });

	const FIELD_LABELS: Record<string, string> = $derived({
		hourlyValueCents: 'Valeur de l’heure',
		vehicleComponents: 'Coût véhicule',
		targetMarginBp: data.profile === 'solo' ? 'Réserve pour imprévus' : 'Marge cible',
		defaultSuppliesCents: 'Fournitures par défaut',
		base: 'Adresse de départ',
		end: 'Adresse de fin',
		workingDays: 'Jours travaillés',
		dayStart: 'Début de journée',
		dayEnd: 'Fin de journée',
		breaks: 'Pauses',
		bufferMin: 'Marge entre chantiers',
		overheadPerHourCents: 'Frais généraux / heure',
		overheadPerVisitCents: 'Frais généraux / passage',
		paidWaiting: 'Attente payée',
		onboarded: 'Premier réglage',
		regionName: 'Zone de la carte'
	});

	async function addOff(e: SubmitEvent) {
		e.preventDefault();
		await fetch('/api/unavailability', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ start_date: offStart, end_date: offEnd || offStart, label: offLabel }) });
		offStart = offEnd = '';
		await invalidateAll();
	}
	async function delOff(id: number) {
		await fetch(`/api/unavailability?id=${id}`, { method: 'DELETE' });
		await invalidateAll();
	}
	async function addItem(e: SubmitEvent) {
		e.preventDefault();
		await fetch('/api/catalog', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: newItem.name, unit: newItem.unit, unit_price_cents: newItem.price }) });
		newItem = { name: '', unit: 'unité', price: null };
		await invalidateAll();
	}
	async function delItem(id: number) {
		await fetch(`/api/catalog?id=${id}`, { method: 'DELETE' });
		await invalidateAll();
	}
	function short(v: string) {
		try {
			const x = JSON.parse(v);
			if (typeof x === 'object' && x && 'label' in x) return x.label;
			return typeof x === 'object' ? JSON.stringify(x).slice(0, 60) : String(x);
		} catch {
			return v;
		}
	}
</script>

<svelte:head><title>Réglages · Prediclean</title></svelte:head>

<h1>Réglages</h1>
<section class="panel block profile-line" aria-label="Profil de l’entreprise">
	<p>
		Profil : <strong>{data.profileInfo.short}</strong> <span class="muted small">({data.profileInfo.label})</span>.
		{#if data.hiddenModules.length}Masqué pour ce profil : {data.hiddenModules.join(' ; ')}.{:else}Tous les modules sont affichés.{/if}
		<a href="/app/profil">Changer de profil</a>
	</p>
	{#if data.todo.length}<p class="small">À compléter : {#each data.todo as t, i (t.id)}{i ? ' · ' : ''}<a href="/app/bienvenue?etape={t.id}">{t.label}</a>{/each}</p>{/if}
</section>

<section class="panel block" aria-labelledby="h-tools">
	<h2 id="h-tools">Ma boîte à outils</h2>
	<p class="small muted">Activez uniquement les outils que vous utilisez : votre menu reste clair, et désactiver un outil ne supprime rien.</p>
	<div class="tool-list">
		{#each TOOL_IDS as id (id)}
			{@const t = TOOLS[id]}
			<label class="tool-row">
				<input type="checkbox" checked={data.enabledTools.includes(id)} disabled={toolBusy} onchange={() => toggleTool(id)} />
				<span><strong>{t.label}</strong><br /><span class="small muted">{t.description}</span></span>
			</label>
		{/each}
	</div>
	{#if toolErr}<p class="small notice danger">{toolErr}</p>{/if}
</section>
<p class="muted" style="margin-top:0.75rem">Ces hypothèses servent aux nouveaux calculs. Un devis accepté garde une copie des hypothèses du jour où vous l’avez accepté.</p>

{#key data.settings.updatedAt}
	<SettingsForm settings={data.settings} mode="edit" onsaved={() => invalidateAll()} />
{/key}

<section class="panel block">
	<h2>Congés et jours fermés</h2>
	<form class="row" onsubmit={addOff}>
		<div class="field"><label for="os">Du</label><input id="os" type="date" required bind:value={offStart} /></div>
		<div class="field"><label for="oe">Au (inclus)</label><input id="oe" type="date" bind:value={offEnd} /></div>
		<div class="field"><label for="ol">Motif</label><input id="ol" type="text" bind:value={offLabel} /></div>
		<button class="btn" type="submit">Ajouter</button>
	</form>
	{#if data.unavailability.length === 0}
		<p class="muted">Aucun congé enregistré.</p>
	{:else}
		<ul class="plain">
			{#each data.unavailability as u (u.id)}
				<li>{u.label} : du {u.start_date.split('-').reverse().join('/')} au {u.end_date.split('-').reverse().join('/')} <button class="btn small ghost" onclick={() => delOff(u.id)}>Supprimer</button></li>
			{/each}
		</ul>
	{/if}
</section>

<section class="panel block">
	<h2>Mon catalogue de fournitures</h2>
	<p class="muted small">Vos prix d’achat servent à estimer les fournitures d’un chantier. Un prix inconnu reste vide : il n’est jamais inventé.</p>
	<div class="table-scroll">
	<table class="data">
		<thead><tr><th>Produit</th><th>Unité</th><th class="r">Prix HT</th><th>Prix du</th><th></th></tr></thead>
		<tbody>
			{#each data.catalog as c (c.id)}
				<tr>
					<td>{c.name}</td><td>{c.unit}</td>
					<td class="r num">{c.unit_price_cents === null ? 'inconnu' : formatEur(c.unit_price_cents)}</td>
					<td>{c.price_date ?? '—'}</td>
					<td><button class="btn small ghost" onclick={() => delItem(c.id)}>Supprimer</button></td>
				</tr>
			{:else}
				<tr><td colspan="5" class="muted">Catalogue vide.</td></tr>
			{/each}
		</tbody>
	</table>
	</div>
	<form class="row additem" onsubmit={addItem}>
		<div class="field"><label for="ni">Produit</label><input id="ni" type="text" required bind:value={newItem.name} /></div>
		<div class="field"><label for="nu">Unité</label><input id="nu" type="text" bind:value={newItem.unit} /></div>
		<MoneyInput id="np" label="Prix HT" bind:cents={newItem.price} allowEmpty />
		<button class="btn" type="submit">Ajouter au catalogue</button>
	</form>
</section>

<div class="block"><AiSettings /></div>

<section class="panel block">
	<h2>Historique des hypothèses</h2>
	<h3>Versions datées (utilisées pour les prévisions et le réalisé)</h3>
	<div class="table-scroll">
	<table class="data small">
		<thead><tr><th>À partir du</th><th class="r">Valeur de l’heure</th><th class="r">Véhicule</th><th class="r">Réserve</th><th>Origine</th></tr></thead>
		<tbody>
			{#each data.versions as v (v.effectiveFrom)}
				<tr>
					<td>{v.effectiveFrom === '2000-01-01' ? 'toujours (valeur d’origine)' : v.effectiveFrom.split('-').reverse().join('/')}</td>
					<td class="r num">{(v.hourly / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })}</td>
					<td class="r num">{(v.perKm / 100).toLocaleString('fr-FR')} €/km</td>
					<td class="r num">{(v.marginBp / 100).toLocaleString('fr-FR')} %</td>
					<td class="small">{v.reason ?? v.source}{v.provenance ? ` · ${v.provenance}` : ''}</td>
				</tr>
			{/each}
		</tbody>
	</table>
	</div>
	<h3>Toutes les modifications</h3>
	{#if data.log.length === 0}
		<p class="muted">Aucune modification pour l’instant.</p>
	{:else}
		<div class="table-scroll">
		<table class="data small">
			<thead><tr><th>Date (UTC)</th><th>Réglage</th><th>Avant</th><th>Après</th></tr></thead>
			<tbody>
				{#each data.log as l, i (i)}
					<tr><td class="num">{l.changed_at}</td><td>{FIELD_LABELS[l.field] ?? l.field}</td><td>{short(l.old_value)}</td><td>{short(l.new_value)}</td></tr>
				{/each}
			</tbody>
		</table>
		</div>
	{/if}
</section>

<style>
	.block {
		margin-top: 1.25rem;
		max-width: 52rem;
	}
	.plain {
		padding-left: 1.1rem;
	}
	.row .field {
		margin-bottom: 0;
	}
	.row {
		align-items: end;
		margin-bottom: 1rem;
	}
	.additem {
		margin-top: 1rem;
	}
	.additem :global(.field) {
		flex: 1 1 9rem;
	}
	.tool-list {
		display: grid;
		gap: 0.5rem;
		margin-top: 0.5rem;
	}
	.tool-row {
		display: flex;
		gap: 0.55rem;
		align-items: flex-start;
		padding: 0.5rem 0.6rem;
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		cursor: pointer;
	}
	.tool-row input {
		margin-top: 0.25rem;
	}
</style>
