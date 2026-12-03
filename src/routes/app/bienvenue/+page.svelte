<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import SettingsForm from '#lib/components/SettingsForm.svelte';
	import ProfileChoice from '#lib/components/ProfileChoice.svelte';
	import type { BusinessProfile } from '#lib/domain/profiles.ts';
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();

	let choice = $state<BusinessProfile | null>(null);
	let err = $state<string | null>(null);
	async function chooseProfile() {
		if (!choice) return;
		const r = await fetch('/api/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'confirm', profile: choice }) });
		if (!r.ok) err = (await r.json().catch(() => ({ message: 'Erreur' }))).message;
		else await invalidateAll();
	}
</script>

<svelte:head><title>Bienvenue · Prediclean</title></svelte:head>

<div class="intro">
	<h1>Bienvenue, {data.user.name}</h1>
	{#if data.profileStatus === 'unset'}
		<p>Pour commencer, dites-nous comment vous travaillez. Les menus, les mots et les calculs s’adaptent à votre réponse ; vous pourrez en changer à tout moment.</p>
	{:else}
		<p>
			Avant de chercher des chantiers, décrivez une journée normale : d’où vous partez, quand vous travaillez et ce que vaut votre temps. Ces réglages servent à
			calculer le prix minimum de chaque nouveau chantier. Vous pourrez tout modifier plus tard.
		</p>
		<p class="muted small">La carte s’ouvre sur la {data.settings.regionName} ; vous pourrez changer cette zone dans les réglages.</p>
	{/if}
</div>
{#if data.profileStatus === 'unset'}
	<div class="narrow">
		<ProfileChoice bind:value={choice} legend="Votre activité" />
		{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
		<p><button class="btn primary" disabled={!choice} onclick={chooseProfile}>Continuer</button></p>
	</div>
{:else}
	<SettingsForm settings={data.settings} mode="onboarding" onsaved={() => goto('/app', { refreshAll: true })} />
{/if}

<style>
	.intro {
		max-width: 52rem;
		margin-bottom: 1rem;
	}
	.intro p {
		max-width: 70ch;
	}
	.narrow {
		max-width: 42rem;
		display: grid;
		gap: 0.8rem;
	}
</style>
