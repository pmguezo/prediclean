<script lang="ts">
	import { untrack } from 'svelte';
	import MoneyInput from '#lib/components/MoneyInput.svelte';
	import { formatEur } from '#lib/domain/money.ts';
	import { todayParis } from '#lib/domain/dates.ts';
	import { page } from '$app/state';
	import TaxSetupForm from '#lib/components/TaxSetupForm.svelte';

	const profile = $derived(page.data.profile ?? 'solo');

	type Ref = { value: { bicServicesBp: number; bicServicesWithVflBp: number }; source: string; checked: string; note?: string };
	let refs = $state.raw<null | { micro: Ref }>(null);
	let mode = $state<'monthly' | 'hourly'>('hourly');
	let monthly = $state<number | null>(200000);
	let hourly = $state<number | null>(2400);
	let weeks = $state(45);
	let hours = $state(35);
	let unbillPct = $state(20);
	let fixedAnnual = $state<number | null>(0);
	let chargePct = $state(0);
	let inPayroll = $state(false);
	let delay = $state(30);
	let reservePct = $state(20);
	let advanced = $state(false);
	let from = $state(todayParis());
	let reason = $state('');
	let preview = $state.raw<null | { hourly: number; includes: string; billableHours: number; overheadPerHourCents: number }>(null);
	let err = $state('');
	let msg = $state('');
	let current = $state.raw<null | Record<string, unknown>>(null);
	// when the tax status is filled in, the turnover rate and the fixed costs come from it
	const fromTax = $derived(!!(current as { tax?: { regime?: string } } | null)?.tax);
	const microTax = $derived((current as { tax?: { regime?: string } } | null)?.tax?.regime === 'micro');

	async function load() {
		const r = await fetch('/api/pilotage/profile');
		const j = await r.json();
		refs = j.references;
		const p = j.profile;
		current = p;
		hourly = p.hourlyValueCents;
		weeks = p.weeksWorked;
		hours = p.hoursPerWeek;
		unbillPct = p.unbillableShareBp / 100;
		fixedAnnual = p.fixedAnnualCents;
		chargePct = p.turnoverChargeBp / 100;
		inPayroll = !!p.ownerCompInPayroll;
		delay = p.paymentDelayDays;
		reservePct = p.targetMarginBp / 100;
	}
	$effect(() => {
		untrack(load);
	});
	const payload = () => ({
		monthlyTargetCents: mode === 'monthly' ? monthly : null,
		hourlyValueCents: mode === 'hourly' ? hourly : null,
		weeksWorked: Number(weeks),
		hoursPerWeek: Number(hours),
		unbillableShareBp: Math.round(Number(unbillPct) * 100),
		fixedAnnualCents: fixedAnnual ?? 0,
		turnoverChargeBp: Math.round(Number(chargePct) * 100),
		ownerCompInPayroll: inPayroll,
		paymentDelayDays: Number(delay),
		targetMarginBp: Math.round(Number(reservePct) * 100)
	});
	let t: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		const p = payload();
		if (t) clearTimeout(t);
		t = setTimeout(async () => {
			const r = await fetch('/api/pilotage/profile', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...p, preview: true }) });
			const j = await r.json();
			if (r.ok) {
				preview = j;
				err = '';
			} else err = j.message;
		}, 300);
	});
	async function save(e: SubmitEvent) {
		e.preventDefault();
		msg = '';
		const r = await fetch('/api/pilotage/profile', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...payload(), effectiveFrom: from, reason: reason || null }) });
		const j = await r.json();
		if (!r.ok) err = j.message;
		else {
			msg = 'Profil enregistré. Les mois passés et les passages déjà relevés gardent leurs chiffres.';
			await load();
		}
	}
</script>

<svelte:head><title>{profile === 'solo' ? 'Mon statut et mes objectifs' : 'Mon profil économique'} · Prediclean</title></svelte:head>

<h1>{profile === 'solo' ? 'Mon statut et mes objectifs' : 'Mon profil économique'}</h1>
<p class="muted lead">Quelques questions pour que vos prix et votre pilotage paient vraiment votre temps, sans rien compter deux fois. Ce sont des hypothèses de gestion, datées et modifiables.</p>

<section class="panel">
	<h2>{profile === 'equipe' ? 'Forme de l’entreprise et rémunération du dirigeant' : 'Mon statut, mes cotisations et mon impôt'}</h2>
	<TaxSetupForm {profile} onsaved={load} />
</section>

<form onsubmit={save}>
	<section class="panel">
		<h2>Ce que doit rapporter une heure de votre temps</h2>
		<fieldset class="seg">
			<label><input type="radio" bind:group={mode} value="hourly" /> Je connais ma valeur horaire</label>
			<label><input type="radio" bind:group={mode} value="monthly" /> Je pars de ce que je veux gagner par mois</label>
		</fieldset>
		{#if mode === 'hourly'}
			<MoneyInput id="h" label="Valeur d’une heure facturable de votre temps" unit="€ / h" bind:cents={hourly} hint={fromTax ? 'Calculée depuis votre objectif net par heure travaillée (ci-dessus) quand vous l’avez indiqué.' : 'Ce que vous voulez gagner par heure travaillée facturable, avant charges sur le chiffre d’affaires.'} />
		{:else}
			<MoneyInput id="mt" label="Ce que vous voulez gagner par mois" unit="€ / mois" bind:cents={monthly} hint="Votre rémunération, avant charges sur le chiffre d’affaires (comptées à part)." />
		{/if}
		<div class="grid-2">
			<div class="field"><label for="w">Semaines travaillées par an</label><input id="w" type="number" min="1" max="52" bind:value={weeks} /><span class="hint">Congés, jours fériés et maladie déjà retirés ici, et nulle part ailleurs.</span></div>
			<div class="field"><label for="hw">Heures par semaine</label><input id="hw" type="number" min="1" max="70" bind:value={hours} /></div>
			<div class="field"><label for="u">Part du temps non facturable</label><div class="unit-input"><input id="u" type="number" min="0" max="89" bind:value={unbillPct} /><span class="unit">%</span></div><span class="hint">Prospection, devis, administratif, achats. Typiquement 15 à 25 %.</span></div>
		</div>
		{#if preview}
			<p class="result">
				Valeur retenue : <strong>{formatEur(preview.hourly)} / h</strong> sur {preview.billableHours} heures facturables par an.
				<br /><span class="small">{preview.includes}</span>
			</p>
		{/if}
	</section>

	<section class="panel">
		<h2>Vos charges et frais fixes</h2>
		<div class="grid-2">
			{#if microTax}
			<div class="field">
				<span class="lbl">Charges proportionnelles au chiffre d’affaires</span>
				<p><strong>{(chargePct).toLocaleString('fr-FR')} %</strong> <span class="small muted">calculées depuis votre statut (cotisations, CFP, taxe pour frais de chambre, impôt)</span></p>
			</div>
			{:else}
			<div class="field">
				<label for="c">Charges proportionnelles au chiffre d’affaires</label>
				<div class="unit-input"><input id="c" type="number" min="0" max="89" step="0.1" bind:value={chargePct} /><span class="unit">% du CA HT</span></div>
				{#if refs}
					<span class="hint">
						Micro-entrepreneur, prestations de services (BIC) : {refs.micro.value.bicServicesBp / 100} % ({refs.micro.value.bicServicesWithVflBp / 100} % avec versement libératoire), source <a href={refs.micro.source} target="_blank" rel="noopener">service-public</a>, vérifié le {refs.micro.checked}.
						<button type="button" class="btn small ghost" onclick={() => (chargePct = refs!.micro.value.bicServicesBp / 100)}>Utiliser {refs.micro.value.bicServicesBp / 100} %</button>
					</span>
				{/if}
			</div>
			{/if}
			{#if fromTax}
				<div class="field"><span class="lbl">Frais fixes par an</span><p><strong>{formatEur(fixedAnnual ?? 0)}</strong> <span class="small muted">CFE, assurance et autres, saisis avec votre statut</span></p></div>
			{:else}
				<MoneyInput id="fa" label="Frais fixes par an" unit="€ / an" bind:cents={fixedAnnual} hint="Assurance, téléphone, comptabilité, CFE, logiciel… Hors véhicule (compté au km)." />
			{/if}
		</div>
		{#if preview}<p class="small">Frais fixes répartis : <strong>{formatEur(preview.overheadPerHourCents)}</strong> par heure facturable (frais ÷ heures facturables : ils ne sont comptés qu’une fois).</p>{/if}
		{#if profile !== 'solo'}<label class="check"><input type="checkbox" bind:checked={inPayroll} /> Je suis salarié(e) de ma société : ma rémunération est déjà dans le coût de la masse salariale (elle ne sera pas déduite une seconde fois).</label>{/if}
		<div class="field narrow"><label for="d">Délai de paiement habituel de vos clients</label><div class="unit-input"><input id="d" type="number" min="0" max="180" bind:value={delay} /><span class="unit">jours après fin de mois</span></div></div>
	</section>

	<details class="panel" bind:open={advanced}>
		<summary>Option avancée : {profile === 'solo' ? 'réserve pour imprévus' : 'réserve commerciale'}</summary>
		<div class="field narrow"><label for="r">Réserve visée sur le prix de vente</label><div class="unit-input"><input id="r" type="number" min="0" max="80" step="0.5" bind:value={reservePct} /><span class="unit">% du prix HT</span></div></div>
		<p class="small muted">Le prix cible devient coût ÷ (1 − charges − réserve), arrondi au centime supérieur. Avec les hypothèses d’origine (24 €/h, 0 % de charges, 20 % de réserve), l’exemple à 40 € de coût donne toujours 50 € HT.</p>
	</details>

	<section class="panel">
		<div class="grid-2">
			<div class="field"><label for="f">À partir du</label><input id="f" type="date" bind:value={from} /></div>
			<div class="field"><label for="re">Motif {from < todayParis() ? '(obligatoire)' : '(facultatif)'}</label><input id="re" type="text" bind:value={reason} /></div>
		</div>
		{#if err}<p class="notice danger small" role="alert">{err}</p>{/if}
		{#if msg}<p class="notice ok small" role="status">{msg}</p>{/if}
		<button class="btn primary" type="submit">Enregistrer le profil</button>
		<p class="small"><a href="/app/reglages">Historique des versions et autres réglages</a></p>
	</section>
</form>

<style>
	.lead {
		max-width: 70ch;
	}
	section.panel,
	details.panel {
		margin-bottom: 1rem;
	}
	.seg {
		border: 0;
		padding: 0;
		margin: 0 0 0.8rem;
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
	}
	.seg label,
	.check {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		font-weight: 500;
	}
	.result {
		background: var(--eau-soft);
		border-radius: var(--radius-m);
		padding: 0.6rem 0.8rem;
	}
	.narrow {
		max-width: 22rem;
	}
	.lbl {
		font-weight: 700;
	}
</style>
