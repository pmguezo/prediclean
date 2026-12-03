<script lang="ts">
	import type { Snippet } from 'svelte';
	import ProfileSwitch from './ProfileSwitch.svelte';

	let {
		steps,
		step = $bindable(0),
		title,
		children
	}: { steps: string[]; step?: number; title: string; children: Snippet } = $props();
</script>

<div class="frame">
	<ProfileSwitch label="Profil de l’exemple : {title}" />
	<ol class="steps" aria-label="Étapes : {title}">
		{#each steps as s, i (s)}
			<li>
				<button class:on={step === i} class:done={step > i} aria-current={step === i ? 'step' : undefined} onclick={() => (step = i)}>
					<span class="n">{i + 1}</span><span class="t">{s}</span>
				</button>
			</li>
		{/each}
	</ol>
	<div class="body">{@render children()}</div>
</div>

<style>
	.frame {
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-m);
		background: var(--surface);
		overflow: hidden;
		box-shadow: 0 1px 2px rgba(29, 36, 51, 0.06);
	}
	.steps {
		list-style: none;
		margin: 0;
		padding: 0.4rem;
		display: flex;
		gap: 0.3rem;
		overflow-x: auto;
		border-bottom: 1px solid var(--line);
		scrollbar-width: thin;
	}
	.steps button {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		border: 1px solid var(--line);
		background: var(--surface);
		border-radius: 999px;
		padding: 0.3rem 0.65rem 0.3rem 0.35rem;
		font: inherit;
		font-size: var(--step--1);
		font-weight: 650;
		color: var(--ink-2);
		white-space: nowrap;
		min-height: 40px;
		cursor: pointer;
	}
	.n {
		display: inline-grid;
		place-items: center;
		width: 1.6rem;
		height: 1.6rem;
		border-radius: 50%;
		background: var(--surface-2);
		font-weight: 800;
	}
	.steps button.on {
		border-color: var(--eau);
		color: var(--eau-strong);
		background: var(--eau-soft);
	}
	.steps button.on .n {
		background: var(--eau);
		color: #fff;
	}
	.steps button.done .n {
		background: var(--ok-soft);
	}
	@media (max-width: 600px) {
		.steps button:not(.on) .t {
			display: none;
		}
		.steps button:not(.on) {
			padding-right: 0.35rem;
		}
	}
	.body {
		position: relative;
	}
</style>
