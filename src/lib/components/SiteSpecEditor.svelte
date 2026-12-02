<script lang="ts">
	import { untrack } from 'svelte';
	import { estimateDuration, SCOPE_ITEMS, tasksFromQuantities, type SiteSpec, type Productivity } from '#lib/domain/scope.ts';

	let { siteId, onsaved }: { siteId: number; onsaved?: (typical: number) => void } = $props();

	let loaded = $state.raw<null | {
		version: number;
		spec: SiteSpec;
		review: { message: string; suggestion: number | null; outside: boolean } | null;
		clues: { lots_total: number | null; lots_main: number | null; lots_parking: number | null; construction: string | null; source_date: string } | null;
		productivity: Productivity;
	}>(null);
	let q = $state<Record<string, number | null>>({});
	let tasks = $state<{ label: string; every?: string | null }[]>([]);
	let periodic = $state<{ label: string; every: string; minutes: number }[]>([]);
	let exclusions = $state('');
	let msg = $state('');
	let err = $state('');

	async function load() {
		const res = await fetch(`/api/sites/${siteId}/spec`);
		const j = await res.json();
		loaded = j;
		q = Object.fromEntries(SCOPE_ITEMS.map((d) => [d.key, (j.spec.quantities[d.key] as number | undefined) ?? null]));
		tasks = j.spec.tasks;
		periodic = j.spec.periodic;
		exclusions = j.spec.exclusions;
	}
	$effect(() => {
		void siteId;
		untrack(load);
	});
	const quantities = $derived(Object.fromEntries(Object.entries(q).filter(([, v]) => v !== null && Number(v) > 0).map(([k, v]) => [k, Number(v)])));
	const est = $derived(estimateDuration(quantities, loaded?.productivity ?? {}));

	async function save(e: SubmitEvent) {
		e.preventDefault();
		err = '';
		const res = await fetch(`/api/sites/${siteId}/spec`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ quantities, tasks: tasks.length ? tasks : tasksFromQuantities(quantities), periodic, exclusions })
		});
		const j = await res.json();
		if (!res.ok) {
			err = j.message ?? 'Enregistrement impossible';
			return;
		}
		loaded = j;
		tasks = j.spec.tasks;
		msg = `Cahier des charges enregistré (version ${j.version}).`;
		onsaved?.(j.estimate.typical);
	}
</script>

<form class="spec" onsubmit={save}>
	{#if loaded?.clues}
		<p class="small notice">
			Données publiques (RNIC, {loaded.clues.source_date}) : {loaded.clues.lots_main ?? '?'} lots principaux, {loaded.clues.lots_parking ?? 0} lots de stationnement{loaded.clues.construction ? `, construit ${loaded.clues.construction}` : ''}.
			Le nombre de lots est un indice : il ne dit pas à lui seul combien de temps prend le ménage.
		</p>
	{/if}
	<div class="items">
		{#each SCOPE_ITEMS as d (d.key)}
			<div class="field">
				<label for="sq-{d.key}">{d.label}</label>
				<div class="unit-input"><input id="sq-{d.key}" type="number" min="0" step="any" bind:value={q[d.key]} /><span class="unit">{d.unit}</span></div>
			</div>
		{/each}
	</div>
	<p class="estimate">
		Durée estimée d’un passage : <strong>{est.lines.length ? `${est.low} à ${est.high} min` : '–'}</strong>
		{#if est.lines.length}(typique {est.typical} min){/if}
		<br /><span class="small muted">{est.explanation}</span>
	</p>
	{#if loaded?.review}<p class="small" class:notice={loaded.review.outside} class:warn={loaded.review.outside}>{loaded.review.message}</p>{/if}

	<h3>Tâches à chaque passage</h3>
	<ul class="tasks">
		{#each tasks as t, i (i)}
			<li><input type="text" aria-label="Tâche {i + 1}" bind:value={t.label} /><button type="button" class="btn small ghost" onclick={() => (tasks = tasks.filter((_, k) => k !== i))}>retirer</button></li>
		{/each}
	</ul>
	<div class="row">
		<button type="button" class="btn small" onclick={() => (tasks = [...tasks, { label: '' }])}>+ tâche</button>
		<button type="button" class="btn small ghost" onclick={() => (tasks = tasksFromQuantities(quantities))}>Regénérer à partir des quantités</button>
	</div>
	<h3>Tâches périodiques</h3>
	{#each periodic as p, i (i)}
		<div class="row per">
			<input type="text" aria-label="Tâche périodique" bind:value={p.label} />
			<select aria-label="Fréquence" bind:value={p.every}><option value="hebdomadaire">hebdomadaire</option><option value="mensuel">mensuel</option><option value="trimestriel">trimestriel</option><option value="annuel">annuel</option></select>
			<div class="unit-input"><input type="number" min="0" aria-label="Durée" bind:value={p.minutes} /><span class="unit">min</span></div>
			<button type="button" class="btn small ghost" onclick={() => (periodic = periodic.filter((_, k) => k !== i))}>retirer</button>
		</div>
	{/each}
	<button type="button" class="btn small" onclick={() => (periodic = [...periodic, { label: 'Nettoyage approfondi', every: 'mensuel', minutes: 120 }])}>+ tâche périodique</button>
	<div class="field"><label for="sp-ex">Exclusions (ce qui n’est pas compris)</label><textarea id="sp-ex" rows="2" bind:value={exclusions}></textarea></div>
	{#if err}<p class="notice danger small" role="alert">{err}</p>{/if}
	{#if msg}<p class="notice ok small" role="status">{msg}</p>{/if}
	<button class="btn primary" type="submit">Enregistrer le cahier des charges</button>
</form>

<style>
	.items {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
		gap: 0 1rem;
	}
	.estimate {
		background: var(--eau-soft);
		padding: 0.6rem 0.8rem;
		border-radius: var(--radius-m);
	}
	.tasks {
		list-style: none;
		padding: 0;
		margin: 0 0 0.5rem;
		display: grid;
		gap: 0.3rem;
	}
	.tasks li {
		display: flex;
		gap: 0.4rem;
	}
	.per {
		margin-bottom: 0.4rem;
	}
	.per select,
	.per .unit-input {
		width: auto;
	}
	textarea {
		width: 100%;
	}
</style>
