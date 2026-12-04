<script lang="ts">
	import { goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import AddressInput, { type PickedAddress } from '#lib/components/AddressInput.svelte';
	import PinPicker from '#lib/components/PinPicker.svelte';
	import ContractFields from '#lib/components/ContractFields.svelte';
	import { newDraft, draftToContract } from '#lib/contract-draft.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let customerMode = $state<'existing' | 'new'>(untrack(() => (data.customers.length > 0 ? 'existing' : 'new')));
	let customerId = $state<number | null>(untrack(() => data.preselect ?? data.customers[0]?.id ?? null));
	let customer = $state({ name: '', kind: 'syndic', email: '', phone: '', contact_name: '' });
	let custAddr = $state<PickedAddress | null>(null);
	let siteName = $state('');
	let addr = $state<PickedAddress | null>(null);
	let lat = $state<number | null>(null);
	let lng = $state<number | null>(null);
	let access = $state('');
	let withContract = $state(true);
	let draft = $state(newDraft(untrack(() => data.settings.defaultSuppliesCents)));
	let error = $state('');
	let saving = $state(false);

	function picked(a: PickedAddress) {
		lat = a.lat;
		lng = a.lng;
		if (!siteName) siteName = a.label.split(' ').slice(0, 6).join(' ');
	}

	async function submit(e: SubmitEvent, again = false) {
		e.preventDefault();
		error = '';
		if (!addr) {
			error = "Choisissez l'adresse du site dans la liste proposée.";
			return;
		}
		saving = true;
		const moved = addr && lat !== null && (Math.abs(lat - addr.lat) > 1e-6 || Math.abs((lng ?? 0) - addr.lng) > 1e-6);
		const payload = {
			customer_id: customerMode === 'existing' ? customerId : null,
			customer:
				customerMode === 'new'
					? { ...customer, address: custAddr?.label ?? null, lat: custAddr?.lat ?? null, lng: custAddr?.lng ?? null }
					: null,
			site: {
				name: siteName || addr.label,
				address: addr.label,
				lat,
				lng,
				geocode_status: moved ? 'manual' : addr.status,
				geocode_score: addr.score ?? null,
				geocode_label: addr.label,
				access_notes: access
			},
			contract: withContract ? draftToContract(draft) : null
		};
		try {
			const res = await fetch('/api/quick-add', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
			const j = await res.json();
			if (!res.ok) {
				error = j.message ?? 'Enregistrement impossible.';
				return;
			}
			if (again) {
				// keep the customer, reset the site
				customerMode = 'existing';
				customerId = j.customerId;
				siteName = '';
				addr = null;
				lat = lng = null;
				access = '';
				await goto(`/app/clients/nouveau?client=${j.customerId}`, { refreshAll: true });
			} else {
				await goto(`/app/sites/${j.siteId}`);
			}
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head><title>Nouveau client et site · Prediclean</title></svelte:head>

<h1>Ajouter un client et son site</h1>
<p class="muted">Le client est celui qui décide et paie (syndic, entreprise). Le site est l’endroit où vous faites le ménage. Un client peut avoir plusieurs sites.</p>

<form class="form" onsubmit={(e) => submit(e)}>
	<section class="panel">
		<h2>Le client</h2>
		{#if data.customers.length > 0}
			<div class="row choice">
				<label><input type="radio" bind:group={customerMode} value="existing" /> Client existant</label>
				<label><input type="radio" bind:group={customerMode} value="new" /> Nouveau client</label>
			</div>
		{/if}
		{#if customerMode === 'existing'}
			<div class="field">
				<label for="cust">Client</label>
				<select id="cust" bind:value={customerId}>
					{#each data.customers as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
				</select>
			</div>
		{:else}
			<div class="grid-2">
				<div class="field"><label for="cn">Nom</label><input id="cn" type="text" required bind:value={customer.name} placeholder="Ex. Cabinet Durand Immobilier" /></div>
				<div class="field">
					<label for="ck">Type</label>
					<select id="ck" bind:value={customer.kind}>
						<option value="syndic">Syndic de copropriété</option>
						<option value="entreprise">Entreprise / bureaux</option>
						<option value="autre">Autre</option>
					</select>
				</div>
				<div class="field"><label for="ce">E-mail professionnel</label><input id="ce" type="email" bind:value={customer.email} /></div>
				<div class="field"><label for="cp">Téléphone</label><input id="cp" type="tel" bind:value={customer.phone} /></div>
				<div class="field"><label for="cc">Interlocuteur</label><input id="cc" type="text" bind:value={customer.contact_name} /></div>
			</div>
			<AddressInput id="caddr" label="Adresse du décideur (facultatif)" bind:value={custAddr} hint="L’adresse de son agence ou de son siège, pas celle de l’immeuble." />
		{/if}
	</section>

	<section class="panel">
		<h2>Le lieu d’intervention</h2>
		<AddressInput id="saddr" label="Adresse du site" bind:value={addr} onpick={picked} required />
		<div class="field"><label for="sn">Nom du site</label><input id="sn" type="text" bind:value={siteName} placeholder="Ex. Résidence Les Tilleuls" /></div>
		{#if addr}
			<PinPicker bind:lat bind:lng fallback={[data.settings.regionLat, data.settings.regionLng]} />
		{/if}
		<div class="field" style="margin-top:0.9rem"><label for="acc">Accès (codes, clés, consignes)</label><textarea id="acc" bind:value={access}></textarea></div>
	</section>

	<section class="panel">
		<label class="check"><input type="checkbox" bind:checked={withContract} /> <strong>J’y passe déjà régulièrement (ou un passage ponctuel est prévu)</strong></label>
		{#if withContract}
			<ContractFields bind:draft />
		{/if}
	</section>

	{#if error}<p class="notice danger" role="alert">{error}</p>{/if}
	<div class="row">
		<button class="btn primary" type="submit" disabled={saving}>Enregistrer</button>
		<button class="btn" type="button" disabled={saving} onclick={(e) => submit(e as unknown as SubmitEvent, true)}>Enregistrer et ajouter un autre site</button>
	</div>
</form>

<style>
	.form {
		display: grid;
		gap: 1rem;
		max-width: 52rem;
	}
	.choice label,
	.check {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		font-weight: 500;
	}
	.choice {
		margin-bottom: 0.8rem;
	}
	.check {
		margin-bottom: 1rem;
	}
</style>
