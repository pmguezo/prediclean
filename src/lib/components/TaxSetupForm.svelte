<script lang="ts">
	import { untrack } from 'svelte';
	import MoneyInput from './MoneyInput.svelte';
	import { formatEur } from '#lib/domain/money.ts';
	import { todayParis } from '#lib/domain/dates.ts';
	import type { BusinessProfile } from '#lib/domain/profiles.ts';
	import type { MicroRates, TaxSetup } from '#lib/domain/economics.ts';

	let { profile, compact = false, onsaved }: { profile: BusinessProfile; compact?: boolean; onsaved?: () => void } = $props();

	let t = $state<TaxSetup | null>(null);
	let saved = $state(false);
	let rates = $state.raw<MicroRates | null>(null);
	let refs = $state.raw<{ label: string; source: string; checked: string; note: string | null }[]>([]);
	let taxMode = $state<'vl' | 'bareme' | 'unknown'>('unknown');
	let ratePct = $state<number | null>(null);
	let est = $state({ parts: 1, other: 0 as number | null, turnover: 2_400_000 as number | null });
	let estResult = $state.raw<null | { rateBp: number; extraTaxCents: number; microTaxableCents: number }>(null);
	let ov = $state({ social: '', cfp: '', chamber: '', vl: '' });
	let msg = $state('');
	let err = $state('');
	let busy = $state(false);

	const pct = (bp: number) => `${(bp / 100).toLocaleString('fr-FR', { maximumFractionDigits: 3 })} %`;
	const num = (s: string) => (s.trim() === '' ? null : Math.round(Number(s.replace(',', '.')) * 100));

	async function load() {
		const j = await (await fetch('/api/pilotage/tax')).json();
		const x = j.tax as TaxSetup;
		if (profile === 'equipe' && !j.saved) x.regime = 'societe';
		t = x;
		saved = j.saved;
		rates = j.rates;
		refs = j.references;
		taxMode = x.versementLiberatoire ? 'vl' : x.householdRateBp !== null ? 'bareme' : 'unknown';
		ratePct = x.householdRateBp !== null ? x.householdRateBp / 100 : null;
		ov = {
			social: x.overrides.socialBp != null ? String(x.overrides.socialBp / 100).replace('.', ',') : '',
			cfp: x.overrides.cfpBp != null ? String(x.overrides.cfpBp / 100).replace('.', ',') : '',
			chamber: x.overrides.chamberBp != null ? String(x.overrides.chamberBp / 100).replace('.', ',') : '',
			vl: x.overrides.vlBp != null ? String(x.overrides.vlBp / 100).replace('.', ',') : ''
		};
	}
	$effect(() => {
		untrack(load);
	});

	function current(): TaxSetup | null {
		if (!t) return null;
		return {
			...t,
			versementLiberatoire: taxMode === 'vl',
			householdRateBp: taxMode === 'bareme' && ratePct !== null && ratePct !== undefined ? Math.round(Number(ratePct) * 100) : null,
			overrides: { socialBp: num(ov.social), cfpBp: num(ov.cfp), chamberBp: num(ov.chamber), vlBp: num(ov.vl) }
		};
	}

	let timer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		const c = current();
		if (!c) return;
		const body = JSON.stringify({ tax: c });
		if (timer) clearTimeout(timer);
		timer = setTimeout(async () => {
			const r = await fetch('/api/pilotage/tax', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
			if (r.ok) rates = await r.json();
		}, 250);
	});

	async function estimate() {
		const r = await fetch('/api/pilotage/tax', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ estimate: { parts: est.parts, otherTaxableCents: est.other ?? 0, microTurnoverCents: est.turnover ?? 0 } }) });
		if (r.ok) estResult = await r.json();
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		const c = current();
		if (!c) return;
		busy = true;
		err = msg = '';
		const r = await fetch('/api/pilotage/tax', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tax: c, effectiveFrom: todayParis() }) });
		busy = false;
		if (!r.ok) {
			err = (await r.json().catch(() => ({ message: 'Erreur' }))).message;
			return;
		}
		msg = 'Enregistré. Les chiffres à partir d’aujourd’hui en tiennent compte ; le passé ne change pas.';
		saved = true;
		onsaved?.();
	}
</script>

{#if t}
	<form class="tax" onsubmit={save}>
		{#if profile !== 'solo'}
			<fieldset class="field">
				<legend>Forme de votre entreprise</legend>
				<label class="opt"><input type="radio" bind:group={t.regime} value="micro" /> Micro-entreprise</label>
				<label class="opt"><input type="radio" bind:group={t.regime} value="societe" /> EURL, SASU, SARL ou autre société</label>
			</fieldset>
		{/if}

		{#if t.regime === 'micro'}
			<div class="grid-2">
				<fieldset class="field">
					<legend>Immatriculation</legend>
					<label class="opt"><input type="radio" bind:group={t.registration} value="artisan" /> Artisan (chambre de métiers) : le cas du nettoyage</label>
					<label class="opt"><input type="radio" bind:group={t.registration} value="commercant" /> Commerçant</label>
				</fieldset>
				<div class="field">
					<label for="tx-start">Début d’activité</label>
					<input id="tx-start" type="date" bind:value={t.activityStart} />
					<span class="hint">Sert au calcul de l’ACRE, de la CFE et de la taxe pour frais de chambre la première année.</span>
				</div>
			</div>
			<label class="opt"><input type="checkbox" bind:checked={t.acre} /> J’ai obtenu l’ACRE (cotisations réduites la première année)</label>

			<fieldset class="field">
				<legend>Impôt sur le revenu</legend>
				<label class="opt"><input type="radio" bind:group={taxMode} value="vl" /> J’ai choisi le versement libératoire (1,7 % du chiffre d’affaires, payé avec les cotisations)</label>
				<label class="opt"><input type="radio" bind:group={taxMode} value="bareme" /> Non : mon bénéfice forfaitaire s’ajoute aux revenus du foyer</label>
				<label class="opt"><input type="radio" bind:group={taxMode} value="unknown" /> Je ne sais pas encore</label>
			</fieldset>
			{#if taxMode === 'bareme'}
				<div class="panel sub">
					<div class="field">
						<label for="tx-rate">Taux d’imposition de votre foyer sur ce revenu</label>
						<div class="unit-input"><input id="tx-rate" type="number" min="0" max="45" step="0.1" bind:value={ratePct} /><span class="unit">%</span></div>
						<span class="hint">Appliqué à la moitié de votre chiffre d’affaires (abattement forfaitaire de 50 %). C’est une estimation : l’impôt réel dépend de tout le foyer.</span>
					</div>
					<details>
						<summary>M’aider à l’estimer (trois questions)</summary>
						<div class="grid-3">
							<div class="field"><label for="tx-parts">Nombre de parts du foyer</label><input id="tx-parts" type="number" min="1" max="10" step="0.5" bind:value={est.parts} /></div>
							<MoneyInput id="tx-other" label="Autres revenus imposables du foyer, par an" unit="€" bind:cents={est.other} />
							<MoneyInput id="tx-ca" label="Votre chiffre d’affaires prévu, par an" unit="€" bind:cents={est.turnover} />
						</div>
						<button type="button" class="btn small" onclick={estimate}>Estimer</button>
						{#if estResult}
							<p class="small">
								Environ {formatEur(estResult.extraTaxCents)} d’impôt en plus sur {formatEur(estResult.microTaxableCents)} imposables, soit <strong>{pct(estResult.rateBp)}</strong>.
								<button type="button" class="btn small ghost" onclick={() => (ratePct = estResult!.rateBp / 100)}>Utiliser ce taux</button>
							</p>
							<p class="small muted">Barème 2026 par part, sans plafonnement du quotient familial ni décote. Votre taux de prélèvement à la source (espace particulier impots.gouv) est une autre bonne base.</p>
						{/if}
					</details>
				</div>
			{/if}
		{:else}
			<div class="grid-2">
				<div class="field">
					<label for="tx-oc">Vos cotisations de dirigeant, en % de ce qui vous reste</label>
					<div class="unit-input"><input id="tx-oc" type="number" min="0" max="80" step="0.5" value={t.ownerContribBp != null ? t.ownerContribBp / 100 : ''} oninput={(e) => (t!.ownerContribBp = e.currentTarget.value === '' ? null : Math.round(Number(e.currentTarget.value) * 100))} /><span class="unit">%</span></div>
				</div>
				<div class="field">
					<label for="tx-ot">Votre impôt, en % de ce qui vous reste</label>
					<div class="unit-input"><input id="tx-ot" type="number" min="0" max="60" step="0.5" value={t.ownerTaxBp != null ? t.ownerTaxBp / 100 : ''} oninput={(e) => (t!.ownerTaxBp = e.currentTarget.value === '' ? null : Math.round(Number(e.currentTarget.value) * 100))} /><span class="unit">%</span></div>
				</div>
			</div>
			<p class="notice small">Pour une société, Prediclean ne modélise pas la fiscalité en détail : ces deux taux donnent une estimation simplifiée, <strong>à valider avec votre comptable</strong>.</p>
		{/if}

		<h3>Vos frais fixes de l’année</h3>
		<div class="grid-3">
			<MoneyInput id="tx-cfe" label="CFE" unit="€ / an" bind:cents={t.cfeAnnualCents} hint="Le montant de votre avis. Exonérée l’année de création." />
			<MoneyInput id="tx-ins" label="Assurance (RC pro…)" unit="€ / an" bind:cents={t.insuranceAnnualCents} />
			<MoneyInput id="tx-oth" label="Autres (téléphone, compte bancaire, comptable…)" unit="€ / an" bind:cents={t.otherFixedAnnualCents} />
		</div>

		{#if !compact}<MoneyInput id="tx-goal" label="Ce que vous voulez qu’il vous reste, par heure travaillée" unit="€ net / h" bind:cents={t.netHourlyGoalCents} allowEmpty hint="Après cotisations, impôt et frais, en comptant trajets et temps non facturé. Sert au prix minimum de vos devis." />{/if}

		{#if t.regime === 'micro' && !compact}
			<details>
				<summary>Utiliser mes propres taux</summary>
				<div class="grid-3">
					<div class="field"><label for="ov-s">Cotisations sociales</label><div class="unit-input"><input id="ov-s" inputmode="decimal" bind:value={ov.social} placeholder="21,2" /><span class="unit">%</span></div></div>
					<div class="field"><label for="ov-c">Formation professionnelle</label><div class="unit-input"><input id="ov-c" inputmode="decimal" bind:value={ov.cfp} placeholder="0,3" /><span class="unit">%</span></div></div>
					<div class="field"><label for="ov-ch">Taxe pour frais de chambre</label><div class="unit-input"><input id="ov-ch" inputmode="decimal" bind:value={ov.chamber} placeholder="0,48" /><span class="unit">%</span></div></div>
					<div class="field"><label for="ov-vl">Versement libératoire</label><div class="unit-input"><input id="ov-vl" inputmode="decimal" bind:value={ov.vl} placeholder="1,7" /><span class="unit">%</span></div></div>
				</div>
				<p class="small muted">Laissez vide pour garder le taux officiel. Un taux saisi est affiché comme le vôtre.</p>
			</details>
		{/if}

		{#if rates && t.regime === 'micro'}
			<div class="rates" aria-live="polite">
				<p><strong>Sur chaque euro encaissé aujourd’hui : {pct(rates.totalBp)}</strong></p>
				<ul class="small">
					{#each rates.parts as p (p.key)}<li>{p.label} : {p.detail}</li>{/each}
					{#each rates.notes as n (n)}<li class="muted">{n}</li>{/each}
				</ul>
			</div>
		{/if}

		{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
		{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}
		<p class="row"><button class="btn primary" type="submit" disabled={busy}>{compact ? 'Enregistrer et continuer' : 'Enregistrer'}</button></p>
		<p class="small muted">Estimations de gestion, pas une déclaration fiscale ni une comptabilité.</p>

		{#if !compact}
			<details class="sources">
				<summary>Sources officielles et dates de vérification</summary>
				<ul class="small">
					{#each refs as r (r.label)}<li><strong>{r.label}</strong> — vérifié {r.checked}. {r.note}<br /><span class="muted src">{r.source}</span></li>{/each}
				</ul>
			</details>
		{/if}
	</form>
{:else}
	<p class="muted">Chargement…</p>
{/if}

<style>
	.tax {
		display: grid;
		gap: 0.9rem;
		max-width: 52rem;
	}
	fieldset.field {
		border: 0;
		padding: 0;
		margin: 0;
	}
	legend {
		font-weight: 700;
		margin-bottom: 0.3rem;
	}
	.opt {
		display: flex;
		gap: 0.5rem;
		align-items: flex-start;
		padding: 0.3rem 0;
		min-height: 40px;
	}
	.opt input {
		margin-top: 0.25rem;
	}
	.sub {
		padding: 0.8rem;
	}
	.grid-3 {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
		gap: 0.75rem;
	}
	.rates {
		background: var(--eau-soft);
		border-radius: var(--radius-m);
		padding: 0.7rem 0.9rem;
	}
	.rates p {
		margin: 0 0 0.3rem;
	}
	h3 {
		margin: 0.4rem 0 0;
		font-size: var(--step-0);
	}
	.src {
		word-break: break-all;
	}
</style>
