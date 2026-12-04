<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import MoneyInput from '#lib/components/MoneyInput.svelte';
	import { formatEur, formatSignedEur, formatMinutes } from '#lib/domain/money.ts';
	import { WEEKDAY_LABELS } from '#lib/domain/dates.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const q = untrack(() => page.url.searchParams);
	const MAP: Record<string, string> = { reprice: 'reprice', move: 'move_round', subcontract: 'self_or_sub', lose: 'lose_client', take: 'take_job', hours: 'add_hours' };
	let kind = $state<string | null>(MAP[q.get('action') ?? ''] ?? null);
	let contractId = $state<number | null>(Number(q.get('contract')) || null);
	let target = $state<string>('new');
	let name = $state('');
	let from = $state(untrack(() => data.today));
	let price = $state<number | null>(null);
	let weekdays = $state<number[]>([]);
	let partner = $state<string>('new');
	let partnerName = $state('Partenaire');
	let partnerRate = $state<number | null>(null);
	let coord = $state(10);
	let hoursWeek = $state(10);
	let hourCost = $state<number | null>(2200);
	let quoteId = $state<number | null>(null);
	let wholeCustomer = $state(false);
	let expense = $state({ label: '', amount: null as number | null, recurrence: 'once' });
	let alt = $state({ label: '', revenue: null as number | null, minutes: 0 });
	let busy = $state(false);
	let msg = $state('');
	let err = $state('');
	let selected = $state<number[]>([]);
	let period = $state<'week' | 'month' | 'year'>('month');
	let cmp = $state.raw<null | { base: Outcome; alternatives: { outcome: Outcome; deltas: Record<string, number>; drivers: string[] }[] }>(null);
	let sensContract = $state<number | null>(untrack(() => contractId));
	let sensInput = $state('subcontract_rate');
	let sens = $state.raw<null | { label: string; note: string; base: number; points: { input: number; result: number }[]; crossing: number | null; unit: string }>(null);
	type Outcome = { label: string; measures: { expectedEndCents: number; directCents: number; turnoverChargesCents: number; forOwnerTimeCents: number; ownerMinutes: number; perOwnerHourCents: number | null; visits: number; travelMin: number }; receiptsCents: number; extraCostsCents: number; residualCents: number; usableGapMin: number; conflictDays: number };

	const contract = $derived(data.contracts.find((c) => c.id === contractId) ?? null);
	$effect(() => {
		if (contract) {
			untrack(() => {
				price = contract.priceCents;
				weekdays = [...contract.weekdays];
			});
		}
	});

	async function post(body: Record<string, unknown>) {
		busy = true;
		err = '';
		msg = '';
		try {
			const r = await fetch('/api/pilotage/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, from, scenarioId: target === 'new' ? null : Number(target), name: target === 'new' ? name || null : null }) });
			const j = await r.json();
			if (!r.ok) {
				err = j.message ?? 'Action impossible';
				return;
			}
			msg = 'Ajouté au scénario. Votre tournée confirmée ne change pas.';
			await invalidateAll();
			target = String(j.scenarioId);
			if (!selected.includes(j.scenarioId)) selected = [...selected.slice(-1), j.scenarioId];
			await compareNow();
		} finally {
			busy = false;
		}
	}
	function submit(e: SubmitEvent) {
		e.preventDefault();
		if (kind === 'reprice') return post({ kind, contractId, priceCents: price });
		if (kind === 'move_round') return post({ kind, contractId, weekdays });
		if (kind === 'lose_client') return post({ kind, contractId: wholeCustomer ? null : contractId, customerId: wholeCustomer ? contract?.customerId : null });
		if (kind === 'self_or_sub') return post({ kind, contractId, subcontractor: partner === 'new' ? { name: partnerName, visitRateCents: partnerRate, coordinationMin: coord } : { workerId: Number(partner) } });
		if (kind === 'add_hours') return post({ kind, hours: { hoursPerWeek: Number(hoursWeek), hourlyCostCents: hourCost, label: 'Heures salariées' } });
		if (kind === 'take_job') return post({ kind, quoteId });
	}
	async function compareNow() {
		const r = await fetch(`/api/pilotage/compare?period=${period}&ids=${selected.join(',')}`);
		const j = await r.json();
		if (r.ok) cmp = j;
		else err = j.message;
	}
	$effect(() => {
		void period;
		void selected.length;
		untrack(compareNow);
	});
	async function runSens() {
		sens = null;
		const r = await fetch(`/api/pilotage/sensitivity?contract=${sensContract}&input=${sensInput}&coord=${coord}`);
		const j = await r.json();
		if (r.ok) sens = j;
		else err = j.message;
	}
	const fmtInput = (x: number) => (sensInput === 'subcontract_rate' || sensInput === 'supplies' ? formatEur(x) : sensInput === 'payment_delay' ? `${x} j` : sensInput === 'visits' ? `${x}` : `${x} min`);
	const ROWS: { label: string; get: (o: Outcome) => number; kind: 'eur' | 'min' }[] = [
		{ label: 'CA réalisé', get: (o) => o.measures.expectedEndCents, kind: 'eur' },
		{ label: 'Coûts concernés (charges, coûts directs, dépenses ajoutées)', get: (o) => o.measures.directCents + o.measures.turnoverChargesCents + o.extraCostsCents, kind: 'eur' },
		{ label: 'Ce qui reste pour votre temps', get: (o) => o.measures.forOwnerTimeCents - o.extraCostsCents, kind: 'eur' },
		{ label: 'Votre temps', get: (o) => o.measures.ownerMinutes, kind: 'min' },
		{ label: 'Encaissements attendus', get: (o) => o.receiptsCents, kind: 'eur' },
		{ label: 'Résultat après votre objectif', get: (o) => o.residualCents, kind: 'eur' },
		{ label: 'Créneaux utilisables', get: (o) => o.usableGapMin, kind: 'min' }
	];
	const fmt = (v: number, k: string) => (k === 'eur' ? formatEur(v) : formatMinutes(v));
	const fmtD = (v: number, k: string) => (k === 'eur' ? formatSignedEur(v) : `${v >= 0 ? '+' : '−'}${formatMinutes(Math.abs(v))}`);
</script>

<svelte:head><title>Scénarios · Prediclean</title></svelte:head>

<h1>Tester une décision</h1>
<p class="muted lead">Partez d’une action réelle, combinez-en plusieurs, comparez avec votre tournée confirmée. Rien ne change tant que vous n’acceptez pas.</p>
{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}

<div class="actions" role="group" aria-label="Actions">
	{#each data.actions as a (a.kind)}
		<button class="action" aria-pressed={kind === a.kind} onclick={() => (kind = a.kind)}><strong>{a.label}</strong><span>{a.hint}</span></button>
	{/each}
</div>

{#if kind}
	<form class="panel form" onsubmit={submit}>
		<div class="grid-2">
			{#if kind !== 'add_hours' && kind !== 'take_job'}
				<div class="field">
					<label for="sc-c">Contrat</label>
					<select id="sc-c" bind:value={contractId} required>
						<option value={null} disabled>Choisir…</option>
						{#each data.contracts as c (c.id)}<option value={c.id}>{c.site}{c.customer ? ` (${c.customer})` : ''} — {c.recurrence}</option>{/each}
					</select>
				</div>
			{/if}
			{#if kind === 'take_job'}
				<div class="field">
					<label for="sc-q">Devis</label>
					<select id="sc-q" bind:value={quoteId} required>{#each data.quotes as x (x.id)}<option value={x.id}>{x.ref} — {x.title}</option>{/each}</select>
					<p class="small"><a href="/app/simuler">ou simuler un nouveau chantier</a></p>
				</div>
			{/if}
			<div class="field"><label for="sc-f">À partir du</label><input id="sc-f" type="date" bind:value={from} required /></div>
			{#if kind === 'reprice'}<MoneyInput id="sc-p" label={`Nouveau prix HT ${contract?.mode === 'monthly' ? 'par mois' : contract?.mode === 'hourly' ? 'de l’heure' : 'par passage'}`} bind:cents={price} />{/if}
			{#if kind === 'move_round'}
				<fieldset class="days"><legend>Nouveaux jours</legend>{#each WEEKDAY_LABELS as d, i (d)}<label><input type="checkbox" value={i + 1} bind:group={weekdays} /> {d.slice(0, 3)}</label>{/each}</fieldset>
			{/if}
			{#if kind === 'lose_client'}<label class="check"><input type="checkbox" bind:checked={wholeCustomer} /> Tous les contrats de ce client</label>{/if}
			{#if kind === 'self_or_sub'}
				<div class="field">
					<label for="sc-pt">Partenaire</label>
					<select id="sc-pt" bind:value={partner}>{#each data.partners as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}<option value="new">Nouveau partenaire…</option></select>
				</div>
				{#if partner === 'new'}
					<div class="field"><label for="sc-pn">Nom du partenaire</label><input id="sc-pn" type="text" bind:value={partnerName} /></div>
					<MoneyInput id="sc-pr" label="Prix tout compris par passage" bind:cents={partnerRate} />
				{/if}
				<div class="field"><label for="sc-co">Votre temps de coordination par passage</label><div class="unit-input"><input id="sc-co" type="number" min="0" max="120" bind:value={coord} /><span class="unit">min</span></div></div>
			{/if}
			{#if kind === 'add_hours'}
				<div class="field"><label for="sc-h">Heures par semaine</label><input id="sc-h" type="number" min="1" max="35" bind:value={hoursWeek} /></div>
				<MoneyInput id="sc-hc" label="Coût horaire chargé" unit="€ / h" bind:cents={hourCost} />
				<p class="small muted">Sans travail de remplacement ajouté, ces heures coûtent sans rapporter : ajoutez un chantier ou un « travail de remplacement » au même scénario.</p>
			{/if}
		</div>
		<div class="row">
			<label for="sc-t" class="small">Ajouter à</label>
			<select id="sc-t" bind:value={target} style="width:auto">
				<option value="new">un nouveau scénario</option>
				{#each data.scenarios as s (s.id)}<option value={String(s.id)}>{s.name}</option>{/each}
			</select>
			{#if target === 'new'}<input type="text" aria-label="Nom du scénario" placeholder="Nom (facultatif)" bind:value={name} style="width:auto" />{/if}
			<button class="btn primary" type="submit" disabled={busy}>Simuler</button>
		</div>
	</form>
{/if}

{#if target !== 'new'}
	<details class="panel more">
		<summary>Ajouter une dépense datée ou un travail de remplacement à ce scénario</summary>
		<div class="grid-2">
			<div class="field"><label for="ex-l">Dépense</label><input id="ex-l" type="text" bind:value={expense.label} placeholder="Matériel, véhicule…" /></div>
			<MoneyInput id="ex-a" label="Montant" bind:cents={expense.amount} />
			<div class="field"><label for="ex-r">Fréquence</label><select id="ex-r" bind:value={expense.recurrence}><option value="once">une fois</option><option value="monthly">chaque mois</option><option value="yearly">chaque année</option></select></div>
			<button class="btn" disabled={busy || !expense.label || !expense.amount} onclick={() => post({ kind: 'expense', expense: { label: expense.label, amountCents: expense.amount, recurrence: expense.recurrence } })}>Ajouter la dépense</button>
		</div>
		<div class="grid-2">
			<div class="field"><label for="al-l">Travail de remplacement</label><input id="al-l" type="text" bind:value={alt.label} placeholder="Ex. ménage de bureaux le jeudi" /></div>
			<MoneyInput id="al-r" label="CA par mois" bind:cents={alt.revenue} />
			<div class="field"><label for="al-m">Temps par mois</label><div class="unit-input"><input id="al-m" type="number" min="0" bind:value={alt.minutes} /><span class="unit">min</span></div></div>
			<button class="btn" disabled={busy || !alt.label || !alt.revenue} onclick={() => post({ kind: 'alt_job', altJob: { label: alt.label, revenueCentsPerMonth: alt.revenue, minutesPerMonth: Number(alt.minutes) } })}>Compter ce travail</button>
		</div>
	</details>
{/if}

<section class="panel block">
	<h2>Comparer</h2>
	<div class="row">
		{#each data.scenarios as s (s.id)}
			<label class="check"><input type="checkbox" value={s.id} bind:group={selected} disabled={!selected.includes(s.id) && selected.length >= 3} /> {s.name}{s.stale ? ' (tournée modifiée depuis)' : ''}</label>
		{/each}
		{#if data.scenarios.length === 0}<p class="small muted">Aucun scénario pour l’instant : choisissez une action ci-dessus.</p>{/if}
	</div>
	<div class="seg" role="group" aria-label="Période">
		{#each [['week', 'Semaine'], ['month', 'Mois'], ['year', 'Année']] as [k, l] (k)}<button class="btn small" aria-pressed={period === k} onclick={() => (period = k as typeof period)}>{l}</button>{/each}
	</div>
	{#if cmp}
		<div class="scroll">
			<table class="data">
				<thead><tr><th></th><th class="r">{cmp.base.label}</th>{#each cmp.alternatives as a (a.outcome.label)}<th class="r alt">{a.outcome.label}</th><th class="r alt">Écart</th>{/each}</tr></thead>
				<tbody>
					{#each ROWS as r (r.label)}
						<tr>
							<td>{r.label}</td>
							<td class="r num">{fmt(r.get(cmp.base), r.kind)}</td>
							{#each cmp.alternatives as a (a.outcome.label)}<td class="r num alt">{fmt(r.get(a.outcome), r.kind)}</td><td class="r num alt">{fmtD(r.get(a.outcome) - r.get(cmp.base), r.kind)}</td>{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		{#each cmp.alternatives as a (a.outcome.label)}
			<p class="small"><strong>{a.outcome.label}</strong> : {a.drivers.length ? a.drivers.join(' ; ') : 'pas de différence notable'}.{#if a.outcome.conflictDays} {a.outcome.conflictDays} journée(s) avec un conflit à résoudre.{/if}</p>
		{/each}
		{#each selected as sid (sid)}<a class="btn small" href="/app/previsions?scenario={sid}">Vérifier et accepter « {data.scenarios.find((s) => s.id === sid)?.name} »</a> {/each}
	{/if}
</section>

<section class="panel block">
	<h2>Ce qui peut renverser la décision</h2>
	<div class="row">
		<div class="field"><label for="se-c">Contrat</label><select id="se-c" bind:value={sensContract}>{#each data.contracts as c (c.id)}<option value={c.id}>{c.site}</option>{/each}</select></div>
		<div class="field">
			<label for="se-i">Hypothèse</label>
			<select id="se-i" bind:value={sensInput}>
				<option value="subcontract_rate">Prix du sous-traitant</option>
				<option value="site_minutes">Minutes sur place</option>
				<option value="journey_minutes">Temps de trajet</option>
				<option value="visits">Passages vendus</option>
				<option value="supplies">Fournitures</option>
				<option value="payment_delay">Délai de paiement</option>
			</select>
		</div>
		<button class="btn" onclick={runSens} disabled={!sensContract}>Calculer</button>
	</div>
	{#if sens}
		<p class="small">{sens.note}</p>
		{#if sens.crossing !== null}<p><strong>Point de bascule : {fmtInput(sens.crossing)}</strong> {sens.unit.includes('prix') ? '(au-delà, faire vous-même rapporte plus)' : '(au-delà, le résultat passe sous votre objectif)'}.</p>{:else}<p>Pas de point de bascule dans la plage étudiée.</p>{/if}
		<div class="spark" aria-label="Résultat selon {sens.label}">
			{#each sens.points as p (p.input)}
				{@const max = Math.max(...sens.points.map((x) => Math.abs(x.result)), 1)}
				<span class="b" class:neg={p.result < 0} style="height:{(Math.abs(p.result) / max) * 100}%" title="{fmtInput(p.input)} → {formatSignedEur(p.result)}"></span>
			{/each}
		</div>
		<p class="small muted">De {fmtInput(sens.points[0].input)} à {fmtInput(sens.points[sens.points.length - 1].input)} ; les autres hypothèses restent fixes.</p>
	{/if}
</section>

<style>
	.lead {
		max-width: 70ch;
	}
	.actions {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
		gap: 0.6rem;
		margin: 1rem 0;
	}
	.action {
		text-align: left;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: 0.8rem;
		display: grid;
		align-content: start;
		gap: 0.2rem;
		cursor: pointer;
		font: inherit;
		color: inherit;
	}
	.action span {
		color: var(--ink-2);
		font-size: var(--step--1);
	}
	.action[aria-pressed='true'] {
		border-color: var(--eau);
		box-shadow: inset 0 0 0 2px var(--eau);
	}
	.form,
	.more,
	.block {
		margin-top: 1rem;
	}
	.days {
		border: 0;
		padding: 0;
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.check {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		font-weight: 500;
	}
	.seg {
		margin: 0.5rem 0;
	}
	.seg [aria-pressed='true'] {
		background: var(--ink);
		color: #fff;
	}
	.scroll {
		overflow-x: auto;
	}
	th.alt,
	td.alt {
		background: var(--marker-soft);
	}
	.spark {
		display: flex;
		align-items: flex-end;
		gap: 2px;
		height: 5rem;
		border-bottom: 1px solid var(--line);
		margin: 0.5rem 0;
	}
	.spark .b {
		flex: 1;
		background: var(--eau);
		min-height: 1px;
	}
	.spark .b.neg {
		background: var(--danger);
	}
</style>
