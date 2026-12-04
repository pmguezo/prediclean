<script lang="ts">
	import { formatEur, formatSignedEur, formatMinutes, formatKm } from '#lib/domain/money.ts';
	import { formatDateFr } from '#lib/domain/dates.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const pf = $derived(data.pf);
	const solo = $derived(data.profile === 'solo');
	const FLAG: Record<string, string> = $derived({ below_goal: 'sous l’objectif', overrun: 'durée dépassée', neighbour_lost: 'voisins perdus', renewal: 'renouvellement', missing_price: 'prix à définir', thin: solo ? 'peu rentable' : 'marge mince' });
	// solo: per hour actually worked (the visit's hours plus their share of unbilled time)
	const perWorked = (cents: number, minutes: number) => (minutes > 0 ? formatEur(Math.round((cents * 60 * (1 - pf.unbilledShareBp / 10000)) / minutes)) : '–');
	let open = $state<number | null>(null);
</script>

<svelte:head><title>{solo ? 'Mes contrats' : 'Portefeuille'} · Prediclean</title></svelte:head>

<h1>{solo ? 'Mes contrats : ce que chacun vous laisse' : 'Portefeuille'}</h1>
<p class="muted lead">Toute l’activité du {formatDateFr(pf.from, { day: 'numeric', month: 'long' })} au {formatDateFr(pf.to, { day: 'numeric', month: 'long' })}, calculée sur les vraies journées. Chaque contrat porte sa part des trajets partagés (somme exacte) ; à côté, son détour marginal indique ce que la tournée économiserait sans lui.</p>

<section class="panel">
	<dl class="sum">
		<div><dt>CA attendu</dt><dd class="num">{formatEur(pf.total.expectedEndCents)}</dd></div>
		<div><dt>Avant frais fixes</dt><dd class="num">{formatEur(pf.total.beforeFixedCents)}</dd></div>
		<div><dt>{solo ? 'Vous laisse net' : 'Pour votre temps'}</dt><dd class="num">{formatEur(pf.total.forOwnerTimeCents)}</dd></div>
		<div><dt>{solo ? '€ net par heure travaillée' : '€ par heure de votre temps'}</dt><dd class="num">{solo ? perWorked(pf.total.forOwnerTimeCents, pf.total.ownerMinutes) : pf.total.perOwnerHourCents === null ? '–' : formatEur(pf.total.perOwnerHourCents)}</dd></div>
		<div><dt>Écart à l’objectif</dt><dd class="num" class:neg={pf.total.gapToTargetCents < 0}>{formatSignedEur(pf.total.gapToTargetCents)}</dd></div>
	</dl>
	<p class="small">
		Rapprochement des trajets : trajets calculés des journées {formatMinutes(pf.reconciliation.routedTravelMin)}, parts réparties {formatMinutes(pf.reconciliation.allocatedTravelMin)}, somme des détours marginaux {formatMinutes(pf.reconciliation.incrementalTravelMin)}.
		{pf.reconciliation.explanation}
	</p>
	<p class="small muted">Règle de répartition : {pf.rule}</p>
</section>

<section class="panel block">
	<div class="scroll">
		<table class="data">
			<thead>
				<tr><th>Contrat</th><th class="r">Passages</th><th class="r">CA</th><th class="r">Route (part)</th><th class="r">Route (marginale)</th><th class="r">{solo ? 'Vous laisse net' : 'Pour votre temps'}</th><th class="r">{solo ? '€ net / h travaillée' : '€/h'}</th><th class="r">Écart (part)</th><th class="r">Écart (marginal)</th><th></th></tr>
			</thead>
			<tbody>
				{#each pf.lines as l (l.contractId)}
					<tr class:flag={l.flags.length}>
						<td>{l.site}{#if l.customer}<br /><span class="small muted">{l.customer}</span>{/if}{#each l.flags as f (f)} <span class="tag warn">{FLAG[f]}</span>{/each}</td>
						<td class="r num">{l.visits}</td>
						<td class="r num">{l.revenueCents === null ? 'à définir' : formatEur(l.revenueCents)}</td>
						<td class="r num">{formatMinutes(l.allocated.travelMin)}<br /><span class="small muted">{formatKm(l.allocated.meters)}</span></td>
						<td class="r num">{formatMinutes(l.incremental.travelMin)}<br /><span class="small muted">{formatKm(l.incremental.meters)}</span></td>
						<td class="r num">{formatEur(l.allocated.forOwnerTimeCents)}</td>
						<td class="r num">{solo ? perWorked(l.allocated.forOwnerTimeCents, l.allocated.ownerMinutes) : l.allocated.perOwnerHourCents === null ? '–' : formatEur(l.allocated.perOwnerHourCents)}</td>
						<td class="r num" class:neg={l.allocated.gapCents < 0}>{formatSignedEur(l.allocated.gapCents)}</td>
						<td class="r num">{l.incremental.gapCents === null ? '–' : formatSignedEur(l.incremental.gapCents)}</td>
						<td><button class="btn small ghost" aria-expanded={open === l.contractId} onclick={() => (open = open === l.contractId ? null : l.contractId)}>Que faire ?</button></td>
					</tr>
					{#if open === l.contractId}
						<tr><td colspan="10">
							{#each l.messages as m (m)}<p class="small">{m}</p>{/each}
							<div class="acts">{#each l.actions as a (a.href)}<a class="btn small" href={a.href}>{a.label}</a>{/each}</div>
							<p class="small muted">Détail : {solo ? 'cotisations et impôt' : 'charges'} {formatEur(l.allocated.chargesCents)}, coûts directs {formatEur(l.allocated.directCents)}, frais fixes {formatEur(l.allocated.fixedCents)}, votre temps {formatMinutes(l.allocated.ownerMinutes)}.</p>
						</td></tr>
					{/if}
				{/each}
			</tbody>
		</table>
	</div>
</section>

<style>
	.lead {
		max-width: 75ch;
	}
	.sum {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
		gap: 0.6rem;
		margin: 0 0 0.6rem;
	}
	.sum dt {
		color: var(--ink-2);
		font-size: var(--step--1);
	}
	.sum dd {
		margin: 0;
		font-weight: 750;
		font-size: var(--step-1);
	}
	.neg {
		color: var(--danger);
	}
	.block {
		margin-top: 1rem;
	}
	.scroll {
		overflow-x: auto;
	}
	tr.flag td:first-child {
		border-left: 4px solid var(--marker);
	}
	.acts {
		display: flex;
		gap: 0.3rem;
		flex-wrap: wrap;
	}
</style>
