<script lang="ts">
	import { onDestroy } from 'svelte';
	import { DEMO_NOTE, TEAM, absenceOptions } from './adapter.ts';
	import { StoryPlayer, observe } from './player.svelte.ts';
	import { formatEur, formatMinutes } from '#lib/domain/money.ts';
	import { minutesToHHMM } from '#lib/domain/dates.ts';

	const STEPS = ['Jeudi, une absence', 'Option A : une collègue', 'Option B : un partenaire', 'Le choix, chiffré'];
	const player = new StoryPlayer(STEPS.length);
	onDestroy(() => player.destroy());
	const o = absenceOptions();
</script>

<div class="story" use:observe={player} role="region" aria-label="Démonstration : une absence le jeudi">
	<ol class="steps" aria-label="Étapes">
		{#each STEPS as s, i (s)}
			<li><button class:on={player.step === i} class:done={player.step > i} aria-current={player.step === i ? 'step' : undefined} onclick={() => player.go(i)}>{i + 1}. {s}</button></li>
		{/each}
	</ol>
	<div class="controls">
		<button class="btn small" onclick={() => player.go(player.step - 1)} disabled={player.step === 0} aria-label="Étape précédente">‹</button>
		{#if player.playing}<button class="btn small" onclick={() => player.pause()}>Pause</button>{:else}<button class="btn small" onclick={() => player.play()}>Lecture</button>{/if}
		<button class="btn small" onclick={() => player.go(player.step + 1)} disabled={player.step === STEPS.length - 1} aria-label="Étape suivante">›</button>
		<button class="btn small ghost" onclick={() => player.replay()}>Rejouer</button>
	</div>
	<div class="cards" aria-live="polite">
		<section class="c" class:dim={player.step === 1 || player.step === 2}>
			<h3>{TEAM.absent} est absent jeudi</h3>
			<ul>{#each TEAM.visits as v (v.id)}<li>{v.label} — {v.duration} min</li>{/each}</ul>
			<p class="small">Deux passages à replacer, {formatEur(o.revenue)} HT de chiffre d’affaires.</p>
		</section>
		{#if player.step >= 1}
			<section class="c a" class:pick={player.step === 3}>
				<h3>A. {o.a.label}</h3>
				<p>{formatMinutes(o.a.minutes)} de travail dont {formatMinutes(o.a.travelMin)} de route, retour vers {minutesToHHMM(o.a.returnAt)}{o.a.feasible ? '' : ' (journée trop longue)'}.</p>
				<p class="small">Salaire chargé {formatEur(o.a.labourCents)} · véhicule {formatEur(o.a.vehicleCents)}</p>
				<p><strong>Reste {formatEur(o.a.remains)}</strong></p>
			</section>
		{/if}
		{#if player.step >= 2}
			<section class="c b" class:pick={player.step === 3}>
				<h3>B. {o.b.label}</h3>
				<p>{formatEur(o.b.partnerCents)} pour les deux passages, {formatMinutes(o.b.coordinationMin)} de coordination pour vous. Tant que le partenaire n’a pas accepté, c’est une capacité provisoire.</p>
				<p><strong>Reste {formatEur(o.b.remains)}</strong></p>
			</section>
		{/if}
	</div>
	{#if player.step >= 3}
		<p class="verdict">
			Écart : <strong>{formatEur(Math.abs(o.a.remains - o.b.remains))}</strong> en faveur de l’option {o.a.remains >= o.b.remains ? 'A' : 'B'}.
			Le partenaire devient aussi intéressant que la collègue sous <strong>{formatEur(o.switchingCents)}</strong> par passage.
			Rien n’est publié sans votre confirmation.
		</p>
	{/if}
	<p class="small muted">{DEMO_NOTE}</p>
</div>

<style>
	.story {
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		background: var(--surface);
		padding: 1rem;
	}
	.steps {
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		padding: 0;
		margin: 0 0 0.6rem;
	}
	.steps button {
		border: 1px solid var(--line);
		background: var(--surface-2);
		border-radius: 999px;
		padding: 0.3rem 0.7rem;
		font: inherit;
		font-size: var(--step--1);
		cursor: pointer;
		color: var(--ink);
	}
	.steps button.done {
		background: var(--eau-soft);
	}
	.steps button.on {
		background: var(--eau);
		color: #fff;
		border-color: var(--eau);
	}
	.controls {
		display: flex;
		gap: 0.3rem;
		margin-bottom: 0.8rem;
		flex-wrap: wrap;
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
		gap: 0.8rem;
	}
	.c {
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: 0.7rem;
		transition: opacity 0.3s;
	}
	.c.dim {
		opacity: 0.7;
	}
	.c.a {
		border-left: 5px solid var(--eau);
	}
	.c.b {
		border-left: 5px solid var(--marker);
	}
	.c.pick {
		box-shadow: var(--shadow-pop);
	}
	.verdict {
		background: var(--eau-soft);
		border-radius: var(--radius-m);
		padding: 0.7rem 0.9rem;
		margin-top: 0.8rem;
	}
	@media (prefers-reduced-motion: reduce) {
		.c {
			transition: none;
		}
	}
</style>
