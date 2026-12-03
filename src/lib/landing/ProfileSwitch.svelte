<script lang="ts">
	// Compact three-way selector attached to the top of a showcase frame; one shared state.
	import { PROFILES, PROFILE_IDS } from '#lib/domain/profiles.ts';
	import { landing } from './profile.svelte.ts';

	let { label = 'Profil de l’exemple' }: { label?: string } = $props();
</script>

<div class="switch" role="radiogroup" aria-label={label}>
	{#each PROFILE_IDS as id (id)}
		<button role="radio" aria-checked={landing.current === id} title={PROFILES[id].label} class:on={landing.current === id} onclick={() => landing.set(id)}>{PROFILES[id].short}</button>
	{/each}
</div>

<style>
	.switch {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		background: var(--surface-2);
		border-bottom: 1px solid var(--line);
	}
	button {
		border: 0;
		background: none;
		font: inherit;
		font-weight: 700;
		font-size: var(--step--1);
		padding: 0.55rem 0.3rem;
		min-height: 44px;
		color: var(--ink-2);
		cursor: pointer;
		border-bottom: 3px solid transparent;
	}
	button + button {
		border-left: 1px solid var(--line);
	}
	button.on {
		background: var(--surface);
		color: var(--eau-strong);
		border-bottom-color: var(--eau);
	}
	button:focus-visible {
		outline: 3px solid var(--focus);
		outline-offset: -3px;
	}
</style>
