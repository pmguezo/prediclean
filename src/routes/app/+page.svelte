<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { formatDateFr, minutesToHHMM } from '#lib/domain/dates.ts';
	import { formatKm, formatMinutes } from '#lib/domain/money.ts';
	import { TOOL_IDS, TOOLS, type ToolId } from '#lib/domain/tools.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const STATUS: Record<string, string> = { nouveau: 'Nouveau', a_contacter: 'À contacter', contacte: 'Contacté', interesse: 'Intéressé' };

	const activeTools = $derived(TOOL_IDS.filter((id) => data.enabledTools.includes(id)));
	const inactiveTools = $derived(TOOL_IDS.filter((id) => !data.enabledTools.includes(id)));
	let busyTool = $state<ToolId | null>(null);

	async function enableTool(id: ToolId) {
		busyTool = id;
		try {
			const next = [...new Set([...data.enabledTools, id])];
			await fetch('/api/settings', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabledTools: next }) });
			await invalidateAll();
		} finally {
			busyTool = null;
		}
	}
</script>

<svelte:head><title>Boîte à outils · Prediclean</title></svelte:head>

<div class="hero">
	<h1>Bonjour {data.user.name}</h1>
	<p class="muted">Utilisez uniquement les outils dont vous avez besoin aujourd’hui. Vous pouvez en ajouter ou en masquer à tout moment.</p>
</div>

{#if data.todo.length}
	<section class="panel todo" aria-labelledby="h-todo">
		<h2 id="h-todo">Réglages optionnels à compléter quand vous voudrez</h2>
		<ul>{#each data.todo as t (t.id)}<li><a href="/app/bienvenue?etape={t.id}">{t.label}</a></li>{/each}</ul>
	</section>
{/if}

<section aria-label="Vos outils actifs">
	<div class="actions">
		{#each activeTools as id (id)}
			{@const t = TOOLS[id]}
			<a class="action" href={t.href}>
				<strong>{t.label}</strong>
				<span>{t.description}</span>
				<span class="go">{t.cta} →</span>
			</a>
		{/each}
	</div>
</section>

{#if data.enabledTools.includes('tournee') && data.counts.contracts === 0}
	<section class="panel empty">
		<h2>Créez votre première tournée en 1 minute</h2>
		<p>Ajoutez simplement 2 ou 3 adresses à la volée : Prediclean calcule vos trajets, propose le meilleur ordre et place vos passages sur la carte.</p>
		<div class="row">
			<a class="btn primary" href="/app/tournee?composer=1">+ Composer une tournée maintenant</a>
			<a class="btn" href="/app/clients/nouveau">Fiche complète client & site</a>
			<a class="btn ghost" href="/app/import">Importer un tableau</a>
		</div>
	</section>
{/if}

{#if data.enabledTools.includes('tournee') && data.counts.contracts > 0}
	<section class="block" aria-labelledby="h-next">
		<div class="sec-head">
			<h2 id="h-next">Vos prochains jours</h2>
			<a class="btn small" href="/app/tournee?composer=1">+ Composer / ajouter des arrêts</a>
		</div>
		<div class="days">
			{#each data.days as d (d.date)}
				<article class="panel day">
					<h3>{d.date === data.today ? 'Aujourd’hui' : formatDateFr(d.date)}</h3>
					{#if !d.working && d.visits.length === 0}
						<p class="muted">{d.offReason}</p>
					{:else if d.visits.length === 0}
						<p class="muted">Aucun passage prévu.</p>
					{:else}
						<ol>
							{#each d.visits as v, i (i)}
								<li><span class="num">{minutesToHHMM(v.start)}–{minutesToHHMM(v.end)}</span> {v.label} {#if v.locked}<span class="tag">fixe</span>{/if}</li>
							{/each}
						</ol>
						<p class="small muted">
							Route : {formatMinutes(d.travelMin)}, {formatKm(d.meters)}
							{#if d.uncertain > 0}<span class="tag warn">{d.uncertain} trajet(s) estimé(s)</span>{/if}
						</p>
						{#each d.conflicts as c, i (i)}<p class="notice danger small">{c}</p>{/each}
					{/if}
					<a class="small" href="/app/tournee?date={d.date}">Ouvrir la journée</a>
				</article>
			{/each}
		</div>
	</section>
{/if}

{#if data.enabledTools.includes('prospection') && data.prospects.length > 0}
	<section class="panel block">
		<div class="sec-head">
			<h2>Prospects en cours</h2>
			<a class="small" href="/app/prospects">Voir tout le suivi</a>
		</div>
		<ul>
			{#each data.prospects as p (p.id)}
				<li><a href="/app/prospects/{p.id}">{p.title}</a> <span class="tag">{STATUS[p.status] ?? p.status}</span></li>
			{/each}
		</ul>
	</section>
{/if}

{#if inactiveTools.length > 0 && data.role === 'owner'}
	<section class="panel block more-tools" aria-labelledby="h-more-tools">
		<h2 id="h-more-tools">D’autres outils disponibles à la demande</h2>
		<p class="small muted">Activez-les seulement quand vous en avez l’utilité — ils apparaîtront dans votre menu.</p>
		<div class="chips">
			{#each inactiveTools as id (id)}
				<div class="chip">
					<div>
						<strong>{TOOLS[id].label}</strong>
						<p class="small muted">{TOOLS[id].description}</p>
					</div>
					<button class="btn small" disabled={busyTool === id} onclick={() => enableTool(id)}>+ Activer</button>
				</div>
			{/each}
		</div>
	</section>
{/if}

<style>
	.hero {
		margin-bottom: 1rem;
	}
	.hero h1 {
		margin-bottom: 0.25rem;
	}
	.hero p {
		margin: 0;
		max-width: 65ch;
	}
	.todo {
		margin-bottom: 1rem;
		border-left: 4px solid var(--eau);
	}
	.todo h2 {
		font-size: var(--step-0);
		margin-bottom: 0.35rem;
	}
	.todo ul {
		margin: 0;
		padding-left: 1.2rem;
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1.5rem;
	}
	.actions {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
		gap: 0.85rem;
		margin-bottom: 1.25rem;
	}
	.action {
		display: grid;
		align-content: start;
		gap: 0.35rem;
		padding: 1.1rem 1.15rem;
		border-radius: var(--radius-m);
		background: var(--surface);
		border: 1px solid var(--line-strong);
		border-top: 4px solid var(--eau);
		color: var(--ink);
		text-decoration: none;
		transition: border-color 0.12s ease, background 0.12s ease;
	}
	.action:hover {
		background: var(--eau-soft);
		border-color: var(--eau);
	}
	.action strong {
		font-size: var(--step-1);
		color: var(--eau-strong);
	}
	.action span {
		font-size: var(--step--1);
		color: var(--ink-2);
	}
	.action .go {
		margin-top: 0.35rem;
		font-weight: 700;
		color: var(--eau-strong);
	}
	.empty {
		border-left: 6px solid var(--marker);
		margin-bottom: 1rem;
	}
	.block {
		margin-top: 1.25rem;
	}
	.sec-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.5rem;
	}
	.sec-head h2 {
		margin: 0;
	}
	.days {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
		gap: 0.75rem;
	}
	.day h3 {
		font-size: var(--step-0);
		margin: 0 0 0.35rem;
	}
	.day h3::first-letter {
		text-transform: uppercase;
	}
	.day ol {
		padding-left: 1.2rem;
		margin: 0 0 0.5rem;
	}
	.more-tools h2 {
		font-size: var(--step-0);
		margin-bottom: 0.25rem;
	}
	.chips {
		display: grid;
		gap: 0.6rem;
		margin-top: 0.6rem;
	}
	.chip {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.65rem 0.8rem;
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-s);
		background: var(--surface-2);
	}
	.chip p {
		margin: 0.15rem 0 0;
		max-width: 60ch;
	}
</style>
