<script lang="ts">
	import { goto } from '$app/navigation';
	import SettingsForm from '#lib/components/SettingsForm.svelte';
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();
</script>

<svelte:head><title>Bienvenue · Prediclean</title></svelte:head>

<div class="intro">
	<h1>Bienvenue, {data.user.name}</h1>
	<p>
		Avant de chercher des chantiers, décrivez une journée normale : d’où vous partez, quand vous travaillez et ce que vaut votre temps. Ces réglages servent à
		calculer le prix minimum de chaque nouveau chantier. Vous pourrez tout modifier plus tard.
	</p>
	<p class="muted small">La carte s’ouvre sur la {data.settings.regionName} ; vous pourrez changer cette zone dans les réglages.</p>
</div>
<SettingsForm settings={data.settings} mode="onboarding" onsaved={() => goto('/app', { invalidateAll: true })} />

<style>
	.intro {
		max-width: 52rem;
		margin-bottom: 1rem;
	}
	.intro p {
		max-width: 70ch;
	}
</style>
