<script lang="ts">
	import { formatEur } from '#lib/domain/money.ts';
	import { todayParis } from '#lib/domain/dates.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const prev = () => {
		const [y, m] = todayParis().split('-').map(Number);
		return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
	};
	let month = $state(prev());
	let preview = $state.raw<null | { rows: Record<string, string | number>[]; missing: { site: string }[]; totalHtCents: number }>(null);
	let err = $state('');
	let site = $state<number | null>(null);
	let carnetMonth = $state(prev());
	let f = $state({ times: true, durations: true, workers: false, issues: true });
	async function load() {
		err = '';
		const r = await fetch(`/api/billing?month=${month}`);
		const j = await r.json();
		if (!r.ok) err = j.message;
		else preview = j;
	}
</script>

<svelte:head><title>Facturation et carnets · Prediclean</title></svelte:head>
<h1>Facturation et carnets de passage</h1>
<p class="muted lead">Prediclean ne fait pas les factures : il prépare un fichier pour votre outil de facturation, à partir des prestations réalisées. L’exporter fixe le montant du mois et la date de facturation ; il ne marque jamais un paiement comme reçu.</p>

<section class="panel">
	<h2>Export de facturation (CSV)</h2>
	<div class="row">
		<div class="field"><label for="m">Mois de service</label><input id="m" type="month" bind:value={month} /></div>
		<button class="btn" onclick={load}>Aperçu</button>
		<a class="btn primary" href="/api/billing?month={month}&format=csv" download>Télécharger le CSV</a>
	</div>
	{#if err}<p class="notice danger small">{err}</p>{/if}
	{#if preview}
		<p class="small">{preview.rows.length} ligne(s), {formatEur(preview.totalHtCents)} HT.{#if preview.missing.length}{' '}Non exportés (prix à définir) : {preview.missing.map((x) => x.site).join(', ')}.{/if}</p>
		<div class="scroll"><table class="data small"><thead><tr><th>ID</th><th>Client</th><th>Site</th><th class="r">HT</th><th>TVA</th><th class="r">TTC</th><th>Échéance</th></tr></thead><tbody>
			{#each preview.rows as r (r.id_export)}<tr><td>{r.id_export}</td><td>{r.client}</td><td>{r.site}</td><td class="r num">{r.montant_ht}</td><td>{r.regime_tva}</td><td class="r num">{r.montant_ttc}</td><td>{r.echeance}</td></tr>{/each}
		</tbody></table></div>
	{/if}
	<details class="small"><summary>Colonnes du fichier</summary><p>UTF-8, séparateur point-virgule, point décimal. Réexporter le même mois donne les mêmes identifiants et montants.</p><ul>{#each data.columns as c (c[0])}<li><code>{c[0]}</code> : {c[1]}</li>{/each}</ul></details>
	<p class="small"><a href="/app/pilotage/tresorerie">Enregistrer les paiements reçus</a></p>
</section>

<section class="panel block">
	<h2>Carnet de passage mensuel (PDF)</h2>
	<div class="row">
		<div class="field"><label for="s">Site</label><select id="s" bind:value={site}>{#each data.sites as x (x.id)}<option value={x.id}>{x.name}</option>{/each}</select></div>
		<div class="field"><label for="cm">Mois</label><input id="cm" type="month" bind:value={carnetMonth} /></div>
	</div>
	<fieldset class="flds"><legend class="small">Ce que le destinataire voit</legend>
		<label><input type="checkbox" bind:checked={f.times} /> heures de passage</label>
		<label><input type="checkbox" bind:checked={f.durations} /> durées</label>
		<label><input type="checkbox" bind:checked={f.workers} /> prénoms des intervenants</label>
		<label><input type="checkbox" bind:checked={f.issues} /> signalements</label>
	</fieldset>
	<a class="btn" class:disabled={!site} href={site ? `/api/sites/${site}/carnet?month=${carnetMonth}&times=${+f.times}&durations=${+f.durations}&workers=${+f.workers}&issues=${+f.issues}` : undefined}>Télécharger le carnet</a>
	<p class="small muted">Établi à partir des relevés : passages faits, partiels, non effectués et non relevés. Les codes d’accès n’y figurent jamais.</p>
</section>
<style>
	.lead { max-width: 72ch; }
	.block { margin-top: 1rem; }
	.scroll { overflow-x: auto; }
	.row { align-items: end; }
	.flds { border: 0; padding: 0; display: flex; gap: 1rem; flex-wrap: wrap; margin: 0.5rem 0; }
	.flds label { display: flex; gap: 0.3rem; align-items: center; font-weight: 500; }
</style>
