<script lang="ts">
	import { formatDateFr, minutesToHHMM } from '#lib/domain/dates.ts';
	import { formatKm, formatMinutes } from '#lib/domain/money.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const STATUS: Record<string, string> = { nouveau: 'Nouveau', a_contacter: 'À contacter', contacte: 'Contacté', interesse: 'Intéressé' };
</script>

<svelte:head><title>Accueil · Prediclean</title></svelte:head>

<h1>Bonjour {data.user.name}</h1>

{#if data.todo.length}
	<section class="panel todo" aria-labelledby="h-todo">
		<h2 id="h-todo">À compléter</h2>
		<ul>{#each data.todo as t (t.id)}<li><a href="/app/bienvenue?etape={t.id}">{t.label}</a></li>{/each}</ul>
	</section>
{/if}

<div class="actions">
	<a class="action" href="/app/carte">
		<strong>Trouver un chantier</strong>
		<span>Immeubles, syndics et bureaux près de votre tournée</span>
	</a>
	<a class="action" href="/app/simuler">
		<strong>Simuler un devis</strong>
		<span>Quel jour passer, combien de route en plus, quel prix minimum</span>
	</a>
	<a class="action" href="/app/tournee">
		<strong>Voir ma tournée</strong>
		<span>Jour par jour, sur la carte</span>
	</a>
</div>

{#if data.counts.contracts === 0}
	<section class="panel empty">
		<h2>Votre tournée est vide</h2>
		<p>Commencez par saisir une journée normale : un client, son immeuble et le jour où vous y passez. Vous pouvez aussi importer un tableau.</p>
		<div class="row">
			<a class="btn primary" href="/app/clients/nouveau">Ajouter un client et son site</a>
			<a class="btn" href="/app/import">Importer un tableau</a>
		</div>
	</section>
{/if}

<section class="days">
	{#each data.days as d (d.date)}
		<article class="panel day">
			<h2>{d.date === data.today ? "Aujourd’hui" : formatDateFr(d.date)}</h2>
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
</section>

{#if data.prospects.length > 0}
	<section class="panel" style="margin-top:1rem">
		<h2>Prospects en cours</h2>
		<ul>
			{#each data.prospects as p (p.id)}
				<li><a href="/app/prospects/{p.id}">{p.title}</a> <span class="tag">{STATUS[p.status] ?? p.status}</span></li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.actions {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
		gap: 0.75rem;
		margin-bottom: 1.25rem;
	}
	.action {
		display: grid;
		align-content: start;
		gap: 0.25rem;
		padding: 1rem 1.1rem;
		border-radius: var(--radius-m);
		background: var(--eau);
		color: #fff;
		text-decoration: none;
	}
	.action:hover {
		background: var(--eau-strong);
	}
	.action strong {
		font-size: var(--step-1);
	}
	.action span {
		opacity: 0.9;
	}
	.empty {
		border-left: 6px solid var(--marker);
		margin-bottom: 1rem;
	}
	.days {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
		gap: 0.75rem;
	}
	.day h2 {
		font-size: var(--step-1);
	}
	.day h2::first-letter {
		text-transform: uppercase;
	}
	.day ol {
		padding-left: 1.2rem;
		margin: 0 0 0.5rem;
	}
</style>
