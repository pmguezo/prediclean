<script lang="ts">
	import { page } from '$app/state';
	const solo = $derived(page.data.profile === 'solo');
	import { todayParis } from '#lib/domain/dates.ts';
	import { untrack } from 'svelte';
	import AddressInput, { type PickedAddress } from './AddressInput.svelte';
	import MoneyInput from './MoneyInput.svelte';
	import TimeInput from './TimeInput.svelte';
	import { WEEKDAY_LABELS } from '#lib/domain/dates.ts';
	import type { Settings, BreakRule } from '#lib/server/settings.ts';

	// step: one onboarding step (journée only): money is asked in its own step, onboarding is not closed here
	let { settings, mode, onsaved, step = false }: { settings: Settings; mode: 'onboarding' | 'edit'; onsaved?: (s: Settings) => void; step?: boolean } = $props();

	// local editable copy (initial snapshot of the prop)
	const init = untrack(() => structuredClone($state.snapshot(settings)) as Settings);
	let base = $state<PickedAddress | null>(init.base ? { ...init.base, status: 'ok' } : null);
	const sameEnd0 = !init.end || !init.base || (init.end.lat === init.base.lat && init.end.lng === init.base.lng);
	let sameEnd = $state(sameEnd0);
	let end = $state<PickedAddress | null>(init.end && !sameEnd0 ? { ...init.end, status: 'ok' } : null);
	let workingDays = $state<number[]>([...init.workingDays]);
	let dayStart = $state(init.dayStart);
	let dayEnd = $state(init.dayEnd);
	let breaks = $state<BreakRule[]>(init.breaks.map((b) => ({ ...b })));
	let bufferMin = $state(init.bufferMin);
	let hourly = $state<number | null>(init.hourlyValueCents);
	let vc = $state({ ...init.vehicleComponents });
	let marginPct = $state(init.targetMarginBp / 100);
	let supplies = $state<number | null>(init.defaultSuppliesCents);
	let ohHour = $state<number | null>(init.overheadPerHourCents);
	let ohVisit = $state<number | null>(init.overheadPerVisitCents);
	let paidWaiting = $state(init.paidWaiting);
	let regionName = $state(init.regionName);
	let region = $state<PickedAddress | null>(null);

	let saving = $state(false);
	let error = $state('');
	let saved = $state(false);

	const perKm = $derived(
		(Number(vc.fuelPerKmCents) || 0) +
			(Number(vc.maintenancePerKmCents) || 0) +
			(Number(vc.tyresPerKmCents) || 0) +
			(Number(vc.depreciationPerKmCents) || 0) +
			(Number(vc.insurancePerKmCents) || 0) +
			(Number(vc.otherPerKmCents) || 0)
	);
	function setSimplePerKm(euros: number) {
		if (!Number.isFinite(euros) || euros < 0) return;
		const cents = Math.round(euros * 1000) / 10;
		vc = { fuelPerKmCents: 0, maintenancePerKmCents: 0, tyresPerKmCents: 0, depreciationPerKmCents: 0, insurancePerKmCents: 0, otherPerKmCents: cents };
	}
	const VEHICLE_PRESETS = [
		{ label: 'Électrique (~0,25 €/km)', eur: 0.25 },
		{ label: 'Voiture (~0,40 €/km)', eur: 0.4 },
		{ label: 'Utilitaire (~0,55 €/km)', eur: 0.55 },
		{ label: 'Barème fiscal (~0,60 €/km)', eur: 0.6 }
	];
	const margin = $derived(Number(marginPct) / 100);
	const markup = $derived(margin < 1 ? margin / (1 - margin) : Infinity);
	const marginError = $derived(
		!Number.isFinite(Number(marginPct)) ? 'Saisissez un pourcentage.' : Number(marginPct) < 0 ? 'La marge ne peut pas être négative.' : Number(marginPct) >= 100 ? 'Une marge de 100 % ou plus est impossible : le prix devrait être infini.' : ''
	);
	const fmtPct = (x: number) => (x * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' %';
	const eur = (c: number) => (c / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';

	function toggleDay(d: number) {
		workingDays = workingDays.includes(d) ? workingDays.filter((x) => x !== d) : [...workingDays, d].sort();
	}

	const vehicleFields: { key: keyof typeof vc; label: string; hint: string }[] = [
		{ key: 'fuelPerKmCents', label: 'Carburant ou électricité', hint: 'Ex. 7 L/100 km à 1,75 € ≈ 12 centimes par km' },
		{ key: 'maintenancePerKmCents', label: 'Entretien et réparations', hint: 'Révisions, freins, vidanges, ramenés au km' },
		{ key: 'tyresPerKmCents', label: 'Pneus', hint: 'Prix d’un train de pneus ÷ km parcourus avec' },
		{ key: 'depreciationPerKmCents', label: 'Usure du véhicule (amortissement)', hint: 'Perte de valeur par an ÷ km par an' },
		{ key: 'insurancePerKmCents', label: 'Assurance et carte grise', hint: 'Coût annuel ÷ km par an' },
		{ key: 'otherPerKmCents', label: 'Autre (ou un total unique)', hint: 'Si vous préférez une seule valeur, mettez-la ici et laissez le reste à 0' }
	];

	let identity = $state(untrack(() => ({ ...settings.identity })));
	let effectiveFrom = $state(todayParis());
	let reason = $state('');
	async function save(e: SubmitEvent) {
		e.preventDefault();
		error = '';
		saved = false;
		if (!base) {
			error = 'Indiquez l’adresse de départ de vos journées.';
			return;
		}
		if (marginError) {
			error = marginError;
			return;
		}
		saving = true;
		const patch: Record<string, unknown> = {
			base: { label: base.label, lat: base.lat, lng: base.lng },
			end: sameEnd || !end ? { label: base.label, lat: base.lat, lng: base.lng } : { label: end.label, lat: end.lat, lng: end.lng },
			...(mode === 'onboarding' ? { workingDays, dayStart, dayEnd, breaks } : {}),
			bufferMin: Number(bufferMin),
			hourlyValueCents: hourly ?? 0,
			vehicleComponents: vc,
			targetMarginBp: Math.round(Number(marginPct) * 100),
			defaultSuppliesCents: supplies ?? 0,
			overheadPerHourCents: ohHour ?? 0,
			overheadPerVisitCents: ohVisit ?? 0,
			paidWaiting,
			regionName
		};
		if (region) {
			patch.regionLat = region.lat;
			patch.regionLng = region.lng;
		}
		if (step) for (const k of ['hourlyValueCents', 'targetMarginBp', 'defaultSuppliesCents', 'overheadPerHourCents', 'overheadPerVisitCents', 'paidWaiting']) delete patch[k];
		if (mode === 'onboarding' && !step) patch.onboarded = true;
		if (mode === 'edit') patch.identity = { ...identity, vatRateBp: Math.round(Number(identity.vatRateBp)), quoteValidityDays: Number(identity.quoteValidityDays) };
		try {
			const res = await fetch('/api/settings', {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(mode === 'edit' ? { ...patch, _effectiveFrom: effectiveFrom, _reason: reason || null } : patch)
			});
			if (!res.ok) {
				const j = await res.json().catch(() => ({}));
				error = j.message ?? `Enregistrement impossible (${res.status}).`;
				return;
			}
			saved = true;
			onsaved?.(await res.json());
		} catch {
			error = 'Le serveur ne répond pas.';
		} finally {
			saving = false;
		}
	}
</script>

<form class="settings" onsubmit={save}>
	<section class="panel">
		<h2>Où commencent et finissent vos journées</h2>
		<AddressInput id="base" label="Adresse de départ" bind:value={base} required hint="Votre domicile ou votre local. Elle sert à calculer le premier et le dernier trajet." />
		<label class="check"><input type="checkbox" bind:checked={sameEnd} /> Je finis mes journées au même endroit</label>
		{#if !sameEnd}
			<AddressInput id="end" label="Adresse de fin de journée" bind:value={end} />
		{/if}
	</section>

	<section class="panel">
		<h2>Vos jours et horaires de travail</h2>
		{#if mode === 'edit'}
			<p>Vos horaires (plusieurs plages par jour, pauses, exceptions, congés) se règlent dans <a href="/app/planning/disponibilites">Planning → Disponibilités</a>.</p>
		{:else}
		<fieldset class="days">
			<legend>Jours travaillés</legend>
			{#each WEEKDAY_LABELS as d, i (d)}
				<label class="day"><input type="checkbox" checked={workingDays.includes(i + 1)} onchange={() => toggleDay(i + 1)} /> {d}</label>
			{/each}
		</fieldset>
		<div class="grid-2">
			<TimeInput id="ds" label="Je peux partir dès" bind:minutes={dayStart} />
			<TimeInput id="de" label="Je dois être rentré·e avant" bind:minutes={dayEnd} />
		</div>
		{#if step}
			<details style="margin-top:0.75rem">
				<summary class="small">Pauses et battement entre chantiers (par défaut : {breaks.map((b) => `${b.duration} min`).join(', ') || 'aucune'}, {bufferMin} min entre chantiers)</summary>
				<p class="muted small" style="margin-top:0.5rem">Chaque pause se place dans une plage horaire : par exemple 45 min de déjeuner entre 12 h et 14 h.</p>
				{#each breaks as b, i (i)}
					<div class="break">
						<div class="field"><label for="bl{i}">Nom</label><input id="bl{i}" type="text" bind:value={b.label} /></div>
						<TimeInput id="bs{i}" label="Au plus tôt à" bind:minutes={b.start} />
						<TimeInput id="be{i}" label="Terminée avant" bind:minutes={b.end} />
						<div class="field">
							<label for="bd{i}">Durée</label>
							<div class="unit-input"><input id="bd{i}" type="number" min="0" max="600" bind:value={b.duration} /><span class="unit">min</span></div>
						</div>
						<button type="button" class="btn small danger" onclick={() => (breaks = breaks.filter((_, j) => j !== i))}>Retirer</button>
					</div>
				{/each}
				<button type="button" class="btn small" onclick={() => (breaks = [...breaks, { label: 'Pause', start: 600, end: 660, duration: 15 }])}>Ajouter une pause</button>
				<div class="field" style="margin-top:1rem">
					<label for="buf">Battement entre deux chantiers</label>
					<span class="hint">Temps laissé libre après chaque passage (ranger, se garer, imprévus).</span>
					<div class="unit-input"><input id="buf" type="number" min="0" max="120" bind:value={bufferMin} /><span class="unit">min</span></div>
				</div>
			</details>
		{:else}
		<h3>Pauses</h3>
		<p class="muted small">Chaque pause se place dans une plage horaire : par exemple 45 min de déjeuner entre 12 h et 14 h.</p>
		{#each breaks as b, i (i)}
			<div class="break">
				<div class="field"><label for="bl{i}">Nom</label><input id="bl{i}" type="text" bind:value={b.label} /></div>
				<TimeInput id="bs{i}" label="Au plus tôt à" bind:minutes={b.start} />
				<TimeInput id="be{i}" label="Terminée avant" bind:minutes={b.end} />
				<div class="field">
					<label for="bd{i}">Durée</label>
					<div class="unit-input"><input id="bd{i}" type="number" min="0" max="600" bind:value={b.duration} /><span class="unit">min</span></div>
				</div>
				<button type="button" class="btn small danger" onclick={() => (breaks = breaks.filter((_, j) => j !== i))}>Retirer</button>
			</div>
		{/each}
		<button type="button" class="btn small" onclick={() => (breaks = [...breaks, { label: 'Pause', start: 600, end: 660, duration: 15 }])}>Ajouter une pause</button>
		{/if}
		{/if}
		{#if !step}
		<div class="field" style="margin-top:1rem">
			<label for="buf">Battement entre deux chantiers</label>
			<span class="hint">Temps laissé libre après chaque passage (ranger, se garer, imprévus).</span>
			<div class="unit-input"><input id="buf" type="number" min="0" max="120" bind:value={bufferMin} /><span class="unit">min</span></div>
		</div>
		{/if}
	</section>

	{#if !step}
	<section class="panel">
		<h2>Ce que vaut votre temps</h2>
		<MoneyInput id="hourly" label="Valeur d’une heure de votre travail" unit="€ HT / heure" bind:cents={hourly} />
		<p class="explain">
			C’est ce que vous voulez gagner pour une heure de travail, sur place comme sur la route. Ce n’est pas une dépense que vous payez, mais c’est un vrai
			coût : une heure passée en voiture est une heure que vous ne pouvez pas vendre ailleurs. Prediclean le compte toujours à part pour que vous le voyiez.
		</p>
	</section>
	{/if}

	<section class="panel">
		<h2>Ce que coûte votre véhicule</h2>
		<p class="small muted">Choisissez un repère simple ou saisissez votre coût au kilomètre (hors temps de conduite).</p>
		<div class="row" style="margin-bottom:0.75rem">
			{#each VEHICLE_PRESETS as pr (pr.label)}
				<button type="button" class="btn small" onclick={() => setSimplePerKm(pr.eur)}>{pr.label}</button>
			{/each}
		</div>
		<div class="field" style="max-width:16rem">
			<label for="vc-simple">Coût au kilomètre</label>
			<div class="unit-input">
				<input id="vc-simple" type="number" min="0" max="10" step="0.01" inputmode="decimal" value={Math.round(perKm) / 100} oninput={(e) => setSimplePerKm(Number((e.currentTarget as HTMLInputElement).value))} />
				<span class="unit">€ / km</span>
			</div>
		</div>
		<details style="margin-top:0.5rem">
			<summary class="small">Détailler poste par poste (carburant, entretien, pneus, assurance…)</summary>
			<p class="explain" style="margin-top:0.5rem">
				Comptez seulement ce que chaque kilomètre en plus vous coûte vraiment. Votre temps de conduite est déjà compté à part. Si vous utilisez le barème kilométrique fiscal, mettez-le directement ci-dessus.
			</p>
			<div class="grid-2">
				{#each vehicleFields as f (f.key)}
					<div class="field">
						<label for="vc-{f.key}">{f.label}</label>
						<span class="hint">{f.hint}</span>
						<div class="unit-input">
							<input id="vc-{f.key}" type="number" min="0" step="0.1" inputmode="decimal" bind:value={vc[f.key]} />
							<span class="unit">centimes / km</span>
						</div>
					</div>
				{/each}
			</div>
			<p class="total">Total détaillé : <strong class="num">{eur(perKm)} par km</strong></p>
		</details>
	</section>

	{#if !step}
	<section class="panel">
		<h2>{solo ? 'Votre réserve pour imprévus et vos fournitures' : 'Votre marge et vos fournitures'}</h2>
		<div class="field">
			<label for="margin">{solo ? 'Réserve pour imprévus, sur le prix de vente' : 'Marge cible sur le prix de vente'}</label>
			<div class="unit-input"><input id="margin" type="number" min="0" max="99" step="0.5" bind:value={marginPct} aria-invalid={!!marginError} /><span class="unit">%</span></div>
			{#if marginError}<span class="small" style="color:var(--danger)">{marginError}</span>{/if}
		</div>
		{#if !marginError}
			<p class="explain">
				Avec {fmtPct(margin)} {solo ? 'de réserve' : 'de marge'}, sur 100 € facturés il vous reste {(margin * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} € une fois tous vos coûts
				payés (temps compris). Attention, ce n’est pas la même chose qu’ajouter {fmtPct(margin)} à vos coûts : pour l’obtenir, il faut majorer vos coûts de
				{fmtPct(markup)}. Le prix minimum se calcule donc ainsi : coût ÷ (1 − {fmtPct(margin)}).
			</p>
		{/if}
		<MoneyInput id="supplies" label="Fournitures par passage, par défaut" unit="€ HT" bind:cents={supplies} hint="Produits, sacs, microfibres utilisés en moyenne à chaque passage. Modifiable pour chaque chantier." />
	</section>

	<details class="panel">
		<summary><strong>Options avancées : frais généraux et attente</strong></summary>
		<p class="explain">Laissez à zéro si vous ne voulez pas les compter. S’ils sont renseignés, ils s’ajoutent au coût de chaque nouveau chantier.</p>
		<div class="grid-2">
			<MoneyInput id="ohh" label="Frais généraux par heure engagée" unit="€ / heure" bind:cents={ohHour} hint="Téléphone, assurance pro, comptable… ramenés à vos heures" />
			<MoneyInput id="ohv" label="Frais généraux par passage" unit="€ / passage" bind:cents={ohVisit} />
		</div>
		<label class="check"><input type="checkbox" bind:checked={paidWaiting} /> Compter comme du temps de travail l’attente imposée par un chantier (attendre l’ouverture de l’accès)</label>
		<div class="field" style="margin-top:1rem">
			<label for="region">Zone de départ de la carte</label>
			<input id="region" type="text" bind:value={regionName} />
		</div>
		<AddressInput id="regionpick" label="Centrer la carte sur" bind:value={region} hint="Laissez vide pour garder le centre actuel ({init.regionName})." />
	</details>
	{/if}

	{#if mode === 'edit'}
		<section class="panel">
			<h2>Identité de l’entreprise (devis et documents)</h2>
			<div class="grid-2">
				<div class="field"><label for="id-name">Nom ou dénomination</label><input id="id-name" type="text" bind:value={identity.legalName} /></div>
				<div class="field"><label for="id-form">Forme juridique</label><input id="id-form" type="text" placeholder="Entrepreneur individuel, SARL…" bind:value={identity.legalForm} /></div>
				<div class="field"><label for="id-siret">SIRET</label><input id="id-siret" type="text" inputmode="numeric" bind:value={identity.siret} /></div>
				<div class="field"><label for="id-addr">Adresse</label><input id="id-addr" type="text" bind:value={identity.address} /></div>
				<div class="field">
					<label for="id-vat">TVA</label>
					<select id="id-vat" bind:value={identity.vatRegime}>
						<option value="franchise">Franchise en base de TVA (pas de TVA facturée)</option>
						<option value="assujetti">Je facture la TVA</option>
					</select>
				</div>
				{#if identity.vatRegime === 'assujetti'}
					<div class="field"><label for="id-rate">Taux de TVA</label><div class="unit-input"><input id="id-rate" type="number" min="0" max="30" step="0.1" value={identity.vatRateBp / 100} oninput={(e) => (identity.vatRateBp = Math.round(Number(e.currentTarget.value) * 100))} /><span class="unit">%</span></div></div>
					<div class="field"><label for="id-vatn">N° de TVA intracommunautaire</label><input id="id-vatn" type="text" bind:value={identity.vatNumber} /></div>
				{/if}
				<div class="field"><label for="id-ins">Assurance (RC Pro)</label><input id="id-ins" type="text" bind:value={identity.insurance} /></div>
				<div class="field"><label for="id-val">Validité des devis</label><div class="unit-input"><input id="id-val" type="number" min="1" max="365" bind:value={identity.quoteValidityDays} /><span class="unit">jours</span></div></div>
				<div class="field"><label for="id-pay">Conditions de paiement</label><input id="id-pay" type="text" placeholder="à 30 jours fin de mois" bind:value={identity.paymentTerms} /></div>
			</div>
			<p class="small muted">Un client qui ne récupère pas la TVA (une copropriété, par exemple) paie le montant TTC : en franchise, ce montant est égal au HT. Les mentions imprimées sur le devis sont à jour au {'2 décembre 2026'} ; faites-les relire par votre expert-comptable.</p>
		</section>
		<section class="panel">
			<h2>À partir de quand ?</h2>
			<p class="small muted">Un changement de valeur horaire, de coût véhicule, de fournitures, de frais ou {solo ? 'de réserve' : 'de marge'} s’applique à partir de cette date. Les jours passés et les passages déjà relevés gardent leurs chiffres.</p>
			<div class="grid-2">
				<div class="field"><label for="eff">Date d’effet des hypothèses économiques</label><input id="eff" type="date" bind:value={effectiveFrom} /></div>
				<div class="field"><label for="eff-r">Motif {effectiveFrom < todayParis() ? '(obligatoire : date passée)' : '(facultatif)'}</label><input id="eff-r" type="text" bind:value={reason} /></div>
			</div>
		</section>
	{/if}
	{#if error}<p class="notice danger" role="alert">{error}</p>{/if}
	{#if saved && mode === 'edit'}<p class="notice ok" role="status">Réglages enregistrés. Les devis déjà acceptés gardent les hypothèses de leur date.</p>{/if}
	<div class="actions">
		<button class="btn primary" type="submit" disabled={saving}>{saving ? 'Enregistrement…' : step ? 'Enregistrer et continuer' : mode === 'onboarding' ? 'Enregistrer et commencer' : 'Enregistrer les réglages'}</button>
	</div>
</form>

<style>
	.settings {
		display: grid;
		gap: 1rem;
		max-width: 52rem;
	}
	.check {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		font-weight: 500;
	}
	.days {
		border: 0;
		padding: 0;
		margin: 0 0 1rem;
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.days legend {
		font-weight: 600;
		margin-bottom: 0.4rem;
	}
	.day {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.4rem 0.7rem;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		font-weight: 500;
		text-transform: capitalize;
	}
	.day:has(input:checked) {
		background: var(--eau-soft);
		border-color: var(--eau);
	}
	.break {
		display: grid;
		grid-template-columns: 1.4fr 1fr 1fr 0.8fr auto;
		gap: 0.6rem;
		align-items: end;
		border-bottom: 1px dashed var(--line);
		margin-bottom: 0.6rem;
	}
	.break .btn {
		margin-bottom: 0.9rem;
	}
	@media (max-width: 640px) {
		.break {
			grid-template-columns: 1fr 1fr;
		}
	}
	.explain {
		background: var(--surface-2);
		border-left: 4px solid var(--eau);
		padding: 0.6rem 0.8rem;
		border-radius: 0 var(--radius-s) var(--radius-s) 0;
		max-width: 70ch;
	}
	.total {
		font-size: var(--step-1);
	}
	summary {
		cursor: pointer;
	}
	.actions {
		position: sticky;
		bottom: 0;
		padding: 0.75rem 0;
		background: linear-gradient(transparent, var(--paper) 30%);
	}
</style>
