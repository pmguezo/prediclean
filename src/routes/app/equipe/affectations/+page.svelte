<script lang="ts">
	import { untrack } from 'svelte';
	import { addDays, formatDateFr, minutesToHHMM, todayParis } from '#lib/domain/dates.ts';
	import { formatEur, formatMinutes } from '#lib/domain/money.ts';

	type Route = { workerId: number | null; crewId: number | null; label: string; kind: string; members: number[]; depart: number; returnAt: number; travelMin: number; feasible: boolean; conflicts: string[]; visits: { contractId: number; site: string; duration: number; locked: boolean; status: string }[] };
	let date = $state(todayParis());
	let day = $state.raw<null | { people: { id: number; name: string; kind: string }[]; crews: { id: number; name: string }[]; routes: Route[] }>(null);
	let offers = $state.raw<{ id: number; contract_id: number; date: string; worker: string; price_cents: number | null; status: string; site: string }[]>([]);
	let err = $state('');
	let msg = $state('');
	let pending = $state<null | { contractId: number; site: string; target: string; preview: { before: { feasible: boolean; conflicts: string[]; travelMin: number }[]; after: { feasible: boolean; conflicts: string[]; travelMin: number }[] } }>(null);
	let absent = $state<number | null>(null);
	let absFrom = $state(todayParis());
	let absTo = $state(todayParis());
	let proposals = $state.raw<null | { label: string; moves: { site: string; date: string; toName: string }[]; unplaced: { site: string; date: string; reason: string }[]; addedTravelMin: number; addedLabourCents: number; subcontractCents: number; feasible: boolean; method: string }[]>(null);

	async function load() {
		err = '';
		const r = await fetch(`/api/team/day?date=${date}`);
		day = await r.json();
		offers = await (await fetch('/api/team/offers')).json();
	}
	$effect(() => {
		void date;
		untrack(load);
	});
	const parse = (t: string) => (t.startsWith('c') ? { crewId: Number(t.slice(1)) } : { workerId: Number(t.slice(1)) });
	async function preview(contractId: number, site: string, target: string) {
		if (!target) return;
		const r = await fetch('/api/team/assign', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contractId, date, to: parse(target), preview: true }) });
		const j = await r.json();
		if (!r.ok) err = j.message;
		else pending = { contractId, site, target, preview: j };
	}
	async function apply() {
		if (!pending) return;
		const p = pending;
		const target = day!.people.find((x) => `w${x.id}` === p.target);
		if (target?.kind === 'subcontractor') {
			const r = await fetch('/api/team/offers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'create', contractId: p.contractId, date, workerId: target.id }) });
			const j = await r.json();
			if (!r.ok) err = j.message;
			else msg = `Offre envoyée à ${target.name} : capacité provisoire jusqu’à son acceptation.`;
		} else {
			const r = await fetch('/api/team/assign', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contractId: p.contractId, date, to: parse(p.target) }) });
			const j = await r.json();
			if (!r.ok) err = j.message;
			else msg = 'Passage réaffecté.';
		}
		pending = null;
		await load();
	}
	async function withdraw(id: number) {
		await fetch('/api/team/offers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'withdraw', id }) });
		await load();
	}
	async function propose() {
		proposals = null;
		const r = await fetch(`/api/team/replacements?worker=${absent}&from=${absFrom}&to=${absTo < absFrom ? absFrom : absTo}`);
		const j = await r.json();
		if (!r.ok) err = j.message;
		else proposals = j;
	}
	async function publish(i: number) {
		const r = await fetch('/api/team/replacements', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proposal: proposals![i] }) });
		const j = await r.json();
		if (!r.ok) err = j.message;
		else {
			msg = `Publié : ${j.assigned} passage(s) réaffecté(s), ${j.offered} offre(s) envoyée(s).`;
			proposals = null;
			await load();
		}
	}
	const STATUS: Record<string, string> = { pending: 'en attente', accepted: 'acceptée', declined: 'refusée', withdrawn: 'retirée', superseded: 'prise par un autre' };
</script>

<svelte:head><title>Affectations · Prediclean</title></svelte:head>

<h1>Affectations et offres</h1>
<div class="row">
	<button class="btn small" aria-label="Jour précédent" onclick={() => (date = addDays(date, -1))}>‹</button>
	<input type="date" aria-label="Date" bind:value={date} style="width:auto" />
	<button class="btn small" aria-label="Jour suivant" onclick={() => (date = addDays(date, 1))}>›</button>
	<strong class="cap">{formatDateFr(date)}</strong>
</div>
{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}

{#if pending}
	<section class="panel pend">
		<h2>Réaffecter {pending.site}</h2>
		<p class="small">Route avant : {formatMinutes(pending.preview.before.reduce((t, d) => t + d.travelMin, 0))} ; après : {formatMinutes(pending.preview.after.reduce((t, d) => t + d.travelMin, 0))} (toutes personnes confondues).</p>
		{#each pending.preview.after.flatMap((d) => d.conflicts).filter((c) => !pending!.preview.before.flatMap((d) => d.conflicts).includes(c)) as c (c)}<p class="notice warn small">{c}</p>{/each}
		<div class="row"><button class="btn primary" onclick={apply}>Confirmer</button><button class="btn" onclick={() => (pending = null)}>Annuler</button></div>
	</section>
{/if}

{#if day}
	{#if day.routes.length === 0}<p class="panel">Aucun passage ce jour-là.</p>{/if}
	<div class="routes">
		{#each day.routes as r (`${r.crewId ?? ''}-${r.workerId ?? ''}`)}
			<section class="panel route" class:bad={!r.feasible}>
				<h2>{r.label} <span class="small muted">{r.kind === 'crew' ? 'équipe' : r.kind === 'subcontractor' ? 'partenaire' : ''}</span></h2>
				{#if r.kind !== 'subcontractor'}<p class="small">{minutesToHHMM(r.depart)}–{minutesToHHMM(r.returnAt)} · {formatMinutes(r.travelMin)} de route</p>{/if}
				{#each r.conflicts as c (c)}<p class="small notice warn">{c}</p>{/each}
				<ul>
					{#each r.visits as v (v.contractId)}
						<li>
							<span>{v.site} ({v.duration} min){v.locked ? ' 🔒' : ''}</span>
							<select aria-label="Confier {v.site} à" onchange={(e) => preview(v.contractId, v.site, (e.target as HTMLSelectElement).value)}>
								<option value="">Confier à…</option>
								{#each day.people as p (p.id)}<option value="w{p.id}">{p.name}{p.kind === 'subcontractor' ? ' (offre)' : ''}</option>{/each}
								{#each day.crews as c (c.id)}<option value="c{c.id}">{c.name} (équipe)</option>{/each}
							</select>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	</div>

	<section class="panel block">
		<h2>Absence : propositions de remplacement</h2>
		<div class="row">
			<div class="field"><label for="ab-w">Personne absente</label><select id="ab-w" bind:value={absent}>{#each day.people.filter((p) => p.kind !== 'subcontractor') as p (p.id)}<option value={p.id}>{p.name}</option>{/each}</select></div>
			<div class="field"><label for="ab-f">Du</label><input id="ab-f" type="date" bind:value={absFrom} /></div>
			<div class="field"><label for="ab-t">Au</label><input id="ab-t" type="date" bind:value={absTo} /></div>
			<button class="btn" disabled={!absent} onclick={propose}>Proposer</button>
		</div>
		<p class="small muted">Enregistrez l’absence elle-même dans Planning → Disponibilités. Ici, Prediclean propose qui reprend les passages ; rien n’est publié sans votre confirmation.</p>
		{#if proposals}
			<div class="two">
				{#each proposals as p, i (p.label)}
					<div class="prop">
						<h3>{p.label}</h3>
						<p class="small">{p.moves.length} passage(s) repris{p.unplaced.length ? `, ${p.unplaced.length} sans solution` : ''}. Trajet en plus : {formatMinutes(p.addedTravelMin)}. Coût salarié en plus : {formatEur(p.addedLabourCents)}. Sous-traitance : {formatEur(p.subcontractCents)}.</p>
						<ul class="small">{#each p.moves as m, k (k)}<li>{formatDateFr(m.date, { weekday: 'short', day: 'numeric' })} {m.site} → {m.toName}</li>{/each}{#each p.unplaced as u, k (k)}<li class="danger">{formatDateFr(u.date, { weekday: 'short', day: 'numeric' })} {u.site} : {u.reason}</li>{/each}</ul>
						<p class="small muted">{p.method}</p>
						<button class="btn primary small" disabled={p.moves.length === 0} onclick={() => publish(i)}>Publier cette option</button>
					</div>
				{/each}
			</div>
		{/if}
	</section>

	<section class="panel block">
		<h2>Offres aux partenaires</h2>
		{#if offers.length === 0}<p class="small muted">Aucune offre en cours.</p>{/if}
		<ul class="small">
			{#each offers as o (o.id)}
				<li>{formatDateFr(o.date, { weekday: 'short', day: 'numeric', month: 'short' })} — {o.site} → {o.worker}{o.price_cents ? ` à ${formatEur(o.price_cents)}` : ''} : <strong>{STATUS[o.status] ?? o.status}</strong>
					{#if o.status === 'pending' || o.status === 'accepted'}<button class="btn small ghost" onclick={() => withdraw(o.id)}>{o.status === 'accepted' ? 'reprendre la mission' : 'retirer'}</button>{/if}</li>
			{/each}
		</ul>
	</section>
{/if}

<style>
	.routes {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 20rem), 1fr));
		gap: 0.8rem;
		margin-top: 0.8rem;
	}
	.route.bad {
		border-left: 5px solid var(--danger);
	}
	.route ul {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 0.35rem;
	}
	.route li {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		align-items: center;
	}
	.route select {
		width: auto;
		max-width: 11rem;
	}
	.pend {
		border-left: 6px solid var(--marker);
		margin-top: 0.8rem;
	}
	.block {
		margin-top: 1rem;
	}
	.two {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
		gap: 0.8rem;
	}
	.prop {
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: 0.7rem;
	}
	.danger {
		color: var(--danger);
	}
	.row {
		align-items: end;
	}
</style>
