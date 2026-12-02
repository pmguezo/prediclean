<script lang="ts">
	import { untrack } from 'svelte';
	import { formatEur, formatSignedMinutes } from '#lib/domain/money.ts';
	import { minutesToHHMM, WEEKDAY_LABELS } from '#lib/domain/dates.ts';
	let { siret, workingDays }: { siret: string; workingDays: number[] } = $props();
	let weekday = $state(untrack(() => workingDays[0] ?? 1));
	let duration = $state(45);
	let list = $state.raw<{ rnicId: string; name: string; address: string; lots: number | null; nearestKm: number }[] | null>(null);
	let chosen = $state<string[]>([]);
	let res = $state.raw<null | { buildings: { rnicId: string; name: string; start: number | null; feasible: boolean; floorCents: number | null; separateDetourMin: number }[]; combined: { deltaTravelMin: number; floorTotalCents: number; feasible: boolean; uncertain: boolean }; separate: { deltaTravelMin: number; floorTotalCents: number }; note: string; date: string }>(null);
	let busy = $state(false);
	let err = $state('');
	async function find() {
		res = null;
		const r = await fetch(`/api/bundle?siret=${siret}&weekday=${weekday}`);
		list = await r.json();
		chosen = (list ?? []).slice(0, 3).map((x) => x.rnicId);
	}
	async function compute() {
		busy = true;
		err = '';
		const r = await fetch('/api/bundle', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ siret, rnicIds: chosen, weekday, durationMin: duration }) });
		const j = await r.json();
		busy = false;
		if (!r.ok) err = j.message;
		else res = j;
	}
</script>

<details class="bundle">
	<summary><strong>Offre groupée pour ce syndic</strong></summary>
	<div class="row">
		<div class="field"><label for="bu-d">Jour</label><select id="bu-d" bind:value={weekday}>{#each workingDays as d (d)}<option value={d}>{WEEKDAY_LABELS[d - 1]}</option>{/each}</select></div>
		<div class="field"><label for="bu-m">Durée par immeuble</label><div class="unit-input"><input id="bu-m" type="number" min="15" max="240" bind:value={duration} /><span class="unit">min</span></div></div>
		<button class="btn small" onclick={find}>Immeubles du syndic près de ma tournée</button>
	</div>
	{#if list}
		{#if list.length === 0}<p class="small">Aucun autre immeuble de ce syndic à moins de 3 km de votre tournée ce jour-là.</p>{/if}
		<ul class="small">{#each list as x (x.rnicId)}<li><label><input type="checkbox" value={x.rnicId} bind:group={chosen} disabled={!chosen.includes(x.rnicId) && chosen.length >= 8} /> {x.name} — {x.address}{x.lots ? `, ${x.lots} lots` : ''} ({x.nearestKm} km)</label></li>{/each}</ul>
		{#if list.length}<button class="btn small primary" disabled={busy || chosen.length === 0} onclick={compute}>{busy ? 'Calcul…' : `Calculer l’offre pour ${chosen.length} immeuble(s)`}</button>{/if}
	{/if}
	{#if err}<p class="small notice danger">{err}</p>{/if}
	{#if res}
		<p class="small">
			Ensemble, le {WEEKDAY_LABELS[weekday - 1]} : <strong>{formatSignedMinutes(res.combined.deltaTravelMin)}</strong> de route, prix minimum total <strong>{formatEur(res.combined.floorTotalCents)}</strong> HT par semaine{res.combined.uncertain ? ' (trajets en partie estimés)' : ''}.
			Séparément : {formatSignedMinutes(res.separate.deltaTravelMin)} et {formatEur(res.separate.floorTotalCents)}.
		</p>
		<ul class="small">{#each res.buildings as x (x.rnicId)}<li>{x.name} : {x.feasible ? `vers ${minutesToHHMM(x.start!)}, minimum ${formatEur(x.floorCents ?? 0)}` : 'ne rentre pas dans la journée'}</li>{/each}</ul>
		<p class="small muted">{res.note}</p>
	{/if}
</details>

<style>
	.bundle {
		margin-top: 0.6rem;
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: 0.5rem 0.7rem;
	}
	.bundle ul {
		list-style: none;
		padding: 0;
	}
	.row {
		align-items: end;
	}
</style>
