<script lang="ts">
	import { goto } from '$app/navigation';
	import { formatEur, formatSignedEur, formatMinutes } from '#lib/domain/money.ts';
	import { addDays, formatDateFr, minutesToHHMM } from '#lib/domain/dates.ts';
	import RevenusView from '#lib/components/RevenusView.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const h = $derived(data.home);
	const monthLabel = $derived(new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(h.from + 'T00:00:00Z')));
	const share = (part: number, total: number) => (total > 0 ? Math.max(0, Math.min(100, (part / total) * 100)) : 0);
	const hours = (m: number) => `${(Math.round(m / 6) / 10).toLocaleString('fr-FR')} h`;
	const FLAG: Record<string, string> = $derived({ below_goal: 'sous l’objectif', overrun: 'durée dépassée', neighbour_lost: 'voisins perdus', renewal: 'renouvellement', missing_price: 'prix à définir', thin: data.profile === 'solo' ? 'peu rentable' : 'marge mince' });
	const CAT: Record<string, string> = { supplies: 'Fournitures', other: 'Parking, autres', vehicle: 'Véhicule (carburant, entretien)', subcontract: 'Sous-traitance', payroll: 'Salaires', charges: 'Charges sur le CA', fixed: 'Frais fixes', tax: 'Impôts et taxes', purchase: 'Achats' };
	function month(n: number) {
		const [y, m] = h.from.split('-').map(Number);
		goto(`?date=${new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10)}`);
	}
</script>

<svelte:head><title>{data.profile === 'solo' ? 'Mes revenus' : 'Pilotage'} · Prediclean</title></svelte:head>

<div class="head">
	<button class="btn small" aria-label="Mois précédent" onclick={() => month(-1)}>‹</button>
	<h1 class="cap">{monthLabel}</h1>
	<button class="btn small" aria-label="Mois suivant" onclick={() => month(1)}>›</button>
	<a class="btn small ghost" href="/app/pilotage/scenarios">Tester une décision</a>
</div>
<p class="muted small">Estimations de gestion, pas une comptabilité. Chaque chiffre renvoie à son détail.</p>

<div class="grid">
	{#if data.profile === 'solo'}
		<RevenusView profile="solo" r={data.revenus} year={data.year} />
	{:else}
	<section class="panel card" aria-labelledby="h-finish">
		<h2 id="h-finish">Où finira le mois</h2>
		<p class="big num">{formatEur(h.finish.expectedEndCents)} <span class="unit">HT attendus</span></p>
		<div class="bar" aria-hidden="true">
			<span class="done" style="width:{share(h.finish.earnedCents, h.finish.expectedEndCents)}%"></span>
		</div>
		<dl class="kv">
			<div><dt>CA réalisé</dt><dd class="num">{formatEur(h.finish.earnedCents)}</dd></div>
			<div><dt>Encore prévu</dt><dd class="num">{formatEur(h.finish.stillPlannedCents)}</dd></div>
			{#if h.finish.pastUnrecordedCount}<div><dt>Si les passages non relevés ont été faits</dt><dd class="num">{formatEur(h.finish.ifUnrecordedDoneCents)}</dd></div>{/if}
		</dl>
		{#each h.finish.confidence as c (c)}<p class="small notice warn">{c}</p>{/each}
		<p class="small"><a href="/app/previsions">Voir les passages et les forfaits</a>{#if h.finish.pastUnrecordedCount}{' '}· <a href="/app/aujourdhui">Relever les passages</a>{/if}</p>
	</section>

	<section class="panel card" aria-labelledby="h-owner">
		<h2 id="h-owner">Ce que rapporte votre temps</h2>
		<p class="big num">
			{h.ownerTime.expected.perHourCents === null ? '–' : `${formatEur(h.ownerTime.expected.perHourCents)} / h`}
			<span class="unit">sur {hours(h.ownerTime.expected.ownerMinutes)} de votre temps</span>
		</p>
		<dl class="kv">
			<div><dt>Ce qui reste pour rémunérer votre temps</dt><dd class="num">{formatEur(h.ownerTime.expected.forOwnerTimeCents)}</dd></div>
			<div><dt>Votre objectif</dt><dd class="num">{formatEur(h.ownerTime.targetHourlyCents)} / h</dd></div>
			<div>
				<dt>Écart à votre objectif</dt>
				<dd class="num" class:neg={h.ownerTime.expected.gapCents < 0}>{formatSignedEur(h.ownerTime.expected.gapCents)}</dd>
			</div>
			<div><dt>Déjà réalisé</dt><dd class="num">{formatEur(h.ownerTime.realised.forOwnerTimeCents)} pour {hours(h.ownerTime.realised.ownerMinutes)}</dd></div>
		</dl>
		{#if h.ownerTime.expected.gapCents < 0}
			<p class="small">Il manque {formatEur(-h.ownerTime.expected.gapCents)} ce mois-ci pour payer vos {hours(h.ownerTime.expected.ownerMinutes)} à {formatEur(h.ownerTime.targetHourlyCents)}/h, une fois les charges, les coûts directs et la part de frais fixes payés.</p>
		{/if}
		<p class="small"><a href="/app/pilotage/hypotheses">Objectif, charges et frais fixes</a></p>
	</section>

		<RevenusView profile={data.profile} r={data.revenus} year={data.year} others={data.others} />
	{/if}

	<section class="panel card wide" aria-labelledby="h-att">
		<h2 id="h-att">Contrats à surveiller</h2>
		{#if h.attention.length === 0}
			<p>Aucun contrat ne ressort sur les 4 prochaines semaines.</p>
		{:else}
			<ul class="att">
				{#each h.attention as a (a.contractId)}
					<li>
						<div><strong>{a.site}</strong> {#each a.flags as f (f)}<span class="tag warn">{FLAG[f] ?? f}</span>{/each}</div>
						<p class="small">{a.messages.join(' ')}</p>
						<div class="acts">{#each a.actions.slice(0, 4) as x (x.href)}<a class="btn small ghost" href={x.href}>{x.label}</a>{/each}</div>
					</li>
				{/each}
			</ul>
		{/if}
		<p class="small"><a href="/app/pilotage/portefeuille">Tout le portefeuille</a></p>
	</section>

	<section class="panel card" aria-labelledby="h-since">
		<h2 id="h-since">Depuis le plan du {h.sincePlan.at.slice(0, 10).split('-').reverse().join('/')}</h2>
		<dl class="kv">
			<div><dt>CA attendu</dt><dd class="num">{formatSignedEur(h.sincePlan.expectedEndDelta)}</dd></div>
			<div><dt>Pour votre temps</dt><dd class="num">{formatSignedEur(h.sincePlan.forOwnerTimeDelta)}</dd></div>
			<div><dt>Votre temps</dt><dd class="num">{h.sincePlan.ownerMinutesDelta >= 0 ? '+' : '−'}{formatMinutes(Math.abs(h.sincePlan.ownerMinutesDelta))}</dd></div>
			<div><dt>Passages</dt><dd class="num">{h.sincePlan.visitsDelta >= 0 ? '+' : ''}{h.sincePlan.visitsDelta}</dd></div>
			<div><dt>Route</dt><dd class="num">{h.sincePlan.travelDelta >= 0 ? '+' : '−'}{formatMinutes(Math.abs(h.sincePlan.travelDelta))}</dd></div>
		</dl>
		<p class="small muted">Comparé à la prévision du mois telle qu’elle était la première fois que vous l’avez ouverte.</p>
	</section>

	<section class="panel card" aria-labelledby="h-cash">
		<h2 id="h-cash">Trésorerie prévisionnelle</h2>
		<div class="table-scroll">
		<table class="data small">
			<thead><tr><th>Mois</th><th class="r">Encaissements</th><th class="r">Sorties</th><th class="r">{h.cash.openingKnown ? 'Solde' : 'Mouvement net'}</th></tr></thead>
			<tbody>
				{#each h.cash.months as m (m.month)}
					<tr>
						<td class="cap">{new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' }).format(new Date(m.month + '-01T00:00:00Z'))}</td>
						<td class="r num">{formatEur(m.receiptsActualCents + m.receiptsExpectedCents)}{#if m.receiptsActualCents}<br /><span class="muted">dont reçu {formatEur(m.receiptsActualCents)}</span>{/if}</td>
						<td class="r num" title={Object.entries(m.outflows).map(([k, v]) => `${CAT[k] ?? k} ${formatEur(v)}`).join(', ')}>{formatEur(m.outTotalCents)}</td>
						<td class="r num">{h.cash.openingKnown ? formatEur(m.closingCents ?? 0) : formatSignedEur(m.netCents)}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		</div>
		{#if h.cash.missing.length}<p class="small muted">Manque : {h.cash.missing.join(' ; ')}.</p>{/if}
		<p class="small"><a href="/app/pilotage/tresorerie">Encaissements, échéances et dépenses</a></p>
	</section>

	<section class="panel card" aria-labelledby="h-cap">
		<h2 id="h-cap">Capacité cette semaine</h2>
		{#each h.capacity as c (c.worker)}
			<p><strong>{c.worker}</strong> : {hours(c.availableMin)} disponibles, {hours(c.siteMin)} sur place, {hours(c.travelMin)} de route, {hours(c.breakMin + c.adminMin)} de pauses et d’administratif.</p>
			<p class="small">Créneaux encore utilisables (au moins 1 h) : {hours(c.usableGapMin)}{#if c.gaps.length}{' '}— {c.gaps.map((g) => `${formatDateFr(g.date, { weekday: 'short', day: 'numeric' })} ${minutesToHHMM(g.start)}–${minutesToHHMM(g.end)}`).join(', ')}{/if}.</p>
		{/each}
		<p class="small"><a href="/app/tournee">Voir la semaine</a> · <a href="/app/carte">Chercher un chantier pour ces créneaux</a></p>
	</section>
</div>

<style>
	.head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.head h1 {
		margin: 0;
	}
	.grid {
		display: grid;
		/* at most two columns: a third column left a hole next to the first two cards */
		grid-template-columns: repeat(auto-fit, minmax(max(min(100%, 22rem), calc((100% - 1rem) / 2)), 1fr));
		gap: 1rem;
		margin-top: 0.75rem;
	}
	.wide {
		grid-column: 1 / -1;
	}
	.big {
		font-size: var(--step-3);
		font-weight: 750;
		margin: 0.2rem 0 0.5rem;
		line-height: 1.1;
		white-space: normal;
	}
	.unit {
		display: inline-block;
		font-size: var(--step-0);
		font-weight: 500;
		color: var(--ink-2);
	}
	.bar {
		height: 0.6rem;
		background: var(--eau-soft);
		border-radius: 999px;
		overflow: hidden;
		margin-bottom: 0.6rem;
	}
	.bar .done {
		display: block;
		height: 100%;
		background: var(--eau);
	}
	.kv {
		display: grid;
		gap: 0.25rem;
		margin: 0 0 0.5rem;
	}
	.kv div {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
		border-bottom: 1px dotted var(--line);
	}
	.kv dt {
		color: var(--ink-2);
	}
	.kv dd {
		margin: 0;
		font-weight: 700;
	}
	.neg {
		color: var(--danger);
	}
	.att {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 0.6rem;
	}
	.att li {
		border-left: 4px solid var(--marker);
		padding-left: 0.7rem;
	}
	.att p {
		margin: 0.2rem 0;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
</style>
