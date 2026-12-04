<script lang="ts">
	import { formatEur } from '#lib/domain/money.ts';
	import { formatDateFr } from '#lib/domain/dates.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const LABELS: Record<string, [string, string]> = {
		draft: ['Brouillon', ''],
		sent: ['Envoyé', 'eau'],
		accepted: ['Accepté', 'ok'],
		refused: ['Refusé', 'danger'],
		expired: ['Expiré', 'warn']
	};
	let filter = $state<string>('');
	const shown = $derived(filter ? data.quotes.filter((q) => q.status === filter) : data.quotes);
	const count = (s: string) => data.quotes.filter((q) => q.status === s).length;
	const unit = (m: string) => (m === 'monthly' ? '/ mois' : m === 'hourly' ? '/ h' : '/ passage');
</script>

<svelte:head><title>Devis · Prediclean</title></svelte:head>

<div class="bar">
	<h1>Devis</h1>
	<a class="btn primary" href="/app/simuler">Nouveau devis</a>
</div>
<p class="muted">Chaque devis garde ses versions : une version envoyée est figée, une modification crée la suivante. « Envoyé » signifie que vous avez indiqué l’avoir envoyé.</p>

<div class="filters" role="group" aria-label="Filtrer par statut">
	<button class="btn small" aria-pressed={filter === ''} onclick={() => (filter = '')}>Tous ({data.quotes.length})</button>
	{#each Object.entries(LABELS) as [k, [label]] (k)}
		<button class="btn small" aria-pressed={filter === k} onclick={() => (filter = k)}>{label} ({count(k)})</button>
	{/each}
</div>

{#if shown.length === 0}
	<p class="panel">Aucun devis {filter ? 'dans ce statut' : 'pour l’instant'}. Simulez un chantier et enregistrez-le : il apparaîtra ici.</p>
{:else}
	<div class="scroll">
		<table class="data">
			<thead><tr><th>Devis</th><th>Chantier</th><th>Client</th><th>Statut</th><th class="r">Prix</th><th class="r">Plancher</th><th>Mis à jour</th></tr></thead>
			<tbody>
				{#each shown as q (q.id)}
					<tr>
						<td><a href="/app/devis/{q.id}">{q.ref ?? `#${q.id}`}</a> <span class="small muted">v{q.rev}</span></td>
						<td>{q.site ?? q.title}</td>
						<td>{q.customer ?? '–'}</td>
						<td><span class="tag {LABELS[q.status]?.[1] ?? ''}">{LABELS[q.status]?.[0] ?? q.status}</span>{#if q.status === 'sent' && q.validUntil}<span class="small muted"> jusqu’au {formatDateFr(q.validUntil, { day: 'numeric', month: 'short' })}</span>{/if}</td>
						<td class="r num">
							{#if q.priceStatus === 'free'}offert{:else if q.priceCents === null}<span class="tag warn">prix à définir</span>{:else}{formatEur(q.priceCents)} <span class="small muted">{unit(q.billingMode)}</span>{/if}
						</td>
						<td class="r num">{q.floorCents !== null ? formatEur(q.floorCents) : '–'}</td>
						<td class="small">{q.updatedAt?.slice(0, 10).split('-').reverse().join('/')}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}

<style>
	.bar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.bar h1 {
		margin: 0;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin: 0.75rem 0 1rem;
	}
	.filters [aria-pressed='true'] {
		background: var(--eau);
		color: #fff;
		border-color: var(--eau);
	}
	.scroll {
		overflow-x: auto;
	}
</style>
