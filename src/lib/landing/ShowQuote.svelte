<script lang="ts">
	// Showcase 2: from a building to a price, with the app's insertion and economics engines.
	import Frame from './Frame.svelte';
	import { landing } from './profile.svelte.ts';
	import { caseFor, bestSlot, quoteOutcome, weekdayLabel, VISITS_PER_MONTH } from './cases.ts';
	import { formatEur, formatMinutes, formatSignedMinutes, formatKm } from '#lib/domain/money.ts';
	import { minutesToHHMM } from '#lib/domain/dates.ts';

	const profile = $derived(landing.current ?? 'solo');
	const c = $derived(caseFor(profile));
	const STEPS = $derived(['L’immeuble', 'Le créneau', 'Le prix', profile === 'solo' ? 'Ce qu’il vous laisse' : profile === 'renfort' ? 'Moi ou un partenaire' : 'Équipe et marge']);
	let step = $state(0);
	let key = $state<string | null>(null);
	let duration = $state(60);
	let priceEur = $state<number | null>(null);
	$effect(() => {
		void landing.epoch;
		step = 0;
		key = null;
		priceEur = null;
		duration = 60;
	});
	$effect(() => {
		if (landing.prospect) {
			key = landing.prospect;
			priceEur = null;
		}
	});
	const prospect = $derived(c.prospects.find((p) => p.key === key) ?? c.prospects[0]);
	const slot = $derived(bestSlot(c, { loc: prospect.loc, label: prospect.name }, Math.max(15, Math.min(240, Number(duration) || 60))));
	const proposal = $derived(slot ? quoteOutcome(c, slot, duration, 100) : null);
	const suggested = $derived(proposal ? Math.ceil(proposal.floorCents / 100) * 100 + 300 : 0);
	const price = $derived(priceEur !== null && Number.isFinite(priceEur) && priceEur > 0 ? Math.round(priceEur * 100) : suggested);
	const out = $derived(slot ? quoteOutcome(c, slot, duration, price) : null);
</script>

<Frame steps={STEPS} bind:step title="la simulation d’un devis">
	<div class="pad">
		{#if step === 0}
			<div class="grid">
				<div class="field">
					<label for="q-b">Immeuble</label>
					<select id="q-b" value={prospect.key} onchange={(e) => { key = e.currentTarget.value; priceEur = null; }}>
						{#each c.prospects as p (p.key)}<option value={p.key}>{p.name}{p.lots ? ` · ${p.lots} lots` : ''}</option>{/each}
					</select>
				</div>
				<div class="field">
					<label for="q-d">Durée sur place</label>
					<div class="unit-input"><input id="q-d" type="number" min="15" max="240" step="5" bind:value={duration} /><span class="unit">min</span></div>
				</div>
			</div>
			<p class="small muted">{prospect.address}. Une fois par semaine. Changez l’immeuble ou la durée : tout se recalcule ici, dans votre navigateur.</p>
			<button class="btn primary" onclick={() => (step = 1)}>Trouver le créneau</button>
		{:else if step === 1}
			{#if slot}
				<p class="big">Le <strong>{weekdayLabel(slot.weekday)} à {minutesToHHMM(slot.start)}</strong>{profile !== 'solo' ? ` · ${slot.resource.name}` : ''}</p>
				<p>Entre {slot.prevLabel || 'le départ'} et {slot.nextLabel || 'le retour'} : <strong>{formatSignedMinutes(slot.deltaTravelMin)}</strong> de route ({formatKm(Math.max(0, slot.deltaMeters))}).</p>
				<p class="small muted">Le meilleur créneau de la semaine, sur {profile === 'equipe' ? 'toutes les tournées' : profile === 'renfort' ? 'votre tournée et celle de votre binôme' : 'votre tournée'}, sans décaler les passages à heure fixe.</p>
				<button class="btn primary" onclick={() => (step = 2)}>Et le prix ?</button>
			{:else}
				<p>Pas de créneau possible dans la semaine avec cette durée. Essayez une durée plus courte.</p>
			{/if}
		{:else if step === 2 && out}
			<p class="big">Prix minimum : <strong>{formatEur(out.floorCents)} HT</strong> par passage</p>
			<p class="small">
				{#if profile === 'solo'}Pour qu’il vous reste {formatEur(c.goalCents)} net de l’heure travaillée, après cotisations, impôt, véhicule et fournitures.
				{:else if profile === 'renfort'}Pour qu’il vous reste {formatEur(c.goalCents)} de l’heure si vous le faites vous-même, une fois tout payé.
				{:else}Coût chargé de {slot?.resource.name} ({formatMinutes(out.minutes)} de travail et de route), véhicule et fournitures, plus {c.ex.targetMarginBp / 100} % de marge.{/if}
			</p>
			<div class="field narrow">
				<label for="q-p">Votre prix</label>
				<div class="unit-input"><input id="q-p" type="number" min="1" step="1" value={(price / 100).toFixed(0)} oninput={(e) => (priceEur = Number(e.currentTarget.value))} /><span class="unit">€ HT / passage</span></div>
			</div>
			{#if price < out.floorCents}<p class="notice warn small">Sous le minimum : {profile === 'solo' ? 'il vous resterait moins que votre objectif.' : 'vous y perdez.'}</p>{/if}
			<button class="btn primary" onclick={() => (step = 3)}>Voir le résultat</button>
		{:else if step === 3 && out && slot}
			{#if profile === 'solo'}
				<p class="big">Ce chantier vous laisse <strong>{formatEur(out.netPerMonthCents)} net par mois</strong>, soit <strong>{out.at.perWorkedHourCents === null ? '–' : formatEur(out.at.perWorkedHourCents)} par heure travaillée</strong>, après cotisations et impôt.</p>
				<table class="data small">
					<tbody>
						{#each out.at.lines.filter((l) => l.kind !== 'owner') as l (l.key)}<tr><td>{l.label}{#if l.detail}<br /><span class="muted">{l.detail}</span>{/if}</td><td class="r num">{l.kind === 'revenue' ? '' : '− '}{formatEur(l.cents)}</td></tr>{/each}
						<tr class="total"><td>Ce qui vous reste, par passage</td><td class="r num">{formatEur(out.at.forOwnerTimeCents ?? 0)}</td></tr>
						<tr><td>Heures travaillées (route, sur place, part de temps non facturé)</td><td class="r num">{formatMinutes(Math.round(out.workedMinutes))}</td></tr>
					</tbody>
				</table>
				<p class="small muted">Micro-entreprise avec versement libératoire : taux officiels vérifiés le 3 décembre 2026. Estimation de gestion.</p>
			{:else if profile === 'renfort' && out.handOver}
				<div class="two">
					<div><span class="lbl">Je le fais</span><strong class="num">{formatEur(Math.round(out.handOver.perVisit.own.forOwnerTime * VISITS_PER_MONTH))}</strong><span class="small">par mois pour {formatMinutes(Math.round(out.minutes * VISITS_PER_MONTH))} de mon temps</span></div>
					<div><span class="lbl">Je le confie à {out.partner?.name}</span><strong class="num">{formatEur(Math.round(out.handOver.perVisit.sub.forOwnerTime * VISITS_PER_MONTH))}</strong><span class="small">par mois, {formatEur(out.partner?.rateCents ?? 0)} par passage au partenaire ; vous libérez {formatMinutes(Math.round(out.handOver.perVisit.releasedMinutes * VISITS_PER_MONTH))}</span></div>
				</div>
				<p class="small">Au-dessus de {formatEur(out.handOver.switchingPriceCents)} par passage payé au partenaire, le faire vous-même rapporte plus. Vos cotisations portent sur les {formatEur(price)} facturés, part reversée comprise.</p>
			{:else if out.crew}
				<p class="big">Marge : <strong>{formatEur(Math.round((out.crew.forOwnerTimeCents ?? 0) * VISITS_PER_MONTH))} par mois</strong> ({formatEur(out.crew.forOwnerTimeCents ?? 0)} par passage)</p>
				<p>{slot.resource.name} : {formatMinutes(out.crewMinutes)} de travail payé par passage, soit {formatEur(out.crew.labourFullCents)} de masse salariale chargée.</p>
				<p class="small muted">Coûts horaires chargés de l’exemple ; cotisations et impôt du dirigeant non comptés ici.</p>
			{/if}
			<p><a class="btn" href="#message">Écrire au {prospect.buyerKind === 'syndic' ? 'syndic' : 'client'}</a></p>
		{/if}
	</div>
</Frame>

<style>
	.pad {
		padding: 1rem;
		min-height: 18rem;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
		gap: 0.75rem;
	}
	.big {
		font-size: var(--step-1);
	}
	.narrow {
		max-width: 18rem;
	}
	.two {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
		gap: 0.6rem;
	}
	.two > div {
		display: grid;
		gap: 0.15rem;
		background: var(--surface-2);
		border-radius: var(--radius-s);
		padding: 0.6rem 0.8rem;
	}
	.two strong {
		font-size: var(--step-2);
	}
	.lbl {
		font-weight: 700;
		color: var(--ink-2);
	}
	tr.total td {
		font-weight: 800;
	}
	select {
		max-width: 100%;
	}
</style>
