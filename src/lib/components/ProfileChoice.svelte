<script lang="ts">
	import { PROFILES, PROFILE_IDS, type BusinessProfile } from '#lib/domain/profiles.ts';

	let {
		value = $bindable(),
		name = 'profil',
		legend = 'Votre activité',
		current = null
	}: { value: BusinessProfile | null; name?: string; legend?: string; current?: BusinessProfile | null } = $props();
</script>

<fieldset class="choice">
	<legend>{legend}</legend>
	{#each PROFILE_IDS as id (id)}
		{@const p = PROFILES[id]}
		<label class:on={value === id}>
			<input type="radio" {name} value={id} bind:group={value} />
			<span class="txt">
				<strong>{p.short}</strong>{#if current === id}<span class="tag eau">profil actuel</span>{/if}
				<span class="full">{p.label}</span>
				<span class="who small muted">{p.who}</span>
			</span>
		</label>
	{/each}
</fieldset>

<style>
	.choice {
		border: 0;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 0.6rem;
	}
	legend {
		font-weight: 700;
		margin-bottom: 0.5rem;
	}
	label {
		display: flex;
		gap: 0.75rem;
		align-items: flex-start;
		padding: 0.8rem 0.9rem;
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		background: var(--surface);
		cursor: pointer;
	}
	label.on {
		border-color: var(--eau);
		box-shadow: inset 0 0 0 1px var(--eau);
		background: var(--eau-soft);
	}
	input {
		margin-top: 0.3rem;
		width: 1.2rem;
		height: 1.2rem;
		flex: none;
	}
	.txt {
		display: grid;
		gap: 0.15rem;
	}
	strong {
		font-size: var(--step-1);
	}
	.tag {
		margin-left: 0.5rem;
	}
	.full {
		color: var(--ink-2);
	}
</style>
