<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { addDays, formatDateFr, todayParis } from '#lib/domain/dates.ts';
	import { formatEur, formatKm, formatSignedEur } from '#lib/domain/money.ts';
	import type { Totals } from '#lib/server/forecast.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let period = $state<'week' | 'month' | 'year'>('month');
	let anchor = $state(todayParis());
	let scenarioId = $state<number | null>(untrack(() => Number(page.url.searchParams.get('scenario')) || data.scenarios.find((s) => s.status === 'draft')?.id || null));
	let f = $state.raw<null | {
		from: string;
		to: string;
		actual: Totals & { estimateRevenueCents: number; estimateMinutes: number };
		confirmed: Totals;
		scenario: Totals | null;
		reconciliation: { contractId: number; site: string; priceCents: number; visits: number; allocations: { date: string; allocated: number; completed: boolean; actual: number | null }[]; recordedCents: number; remainingCents: number; rule: string }[];
	}>(null);
	let loading = $state(false);
	let msg = $state('');
	let err = $state('');
	let newName = $state('');
	let removeFrom = $state(todayParis());

	const drafts = $derived(data.scenarios.filter((s) => s.status === 'draft'));
	const current = $derived(data.scenarios.find((s) => s.id === scenarioId) ?? null);
	const items = $derived(data.scenarioItems.filter((i) => i.scenario_id === scenarioId));
	const removed = $derived(new Set(items.filter((i) => i.kind === 'retrait').map((i) => i.contract_id)));

	async function load() {
		loading = true;
		err = '';
		try {
			const res = await fetch(`/api/forecast?period=${period}&date=${anchor}${scenarioId ? `&scenario=${scenarioId}` : ''}`);
			const j = await res.json();
			if (!res.ok) err = j.message;
			else f = j;
		} finally {
			loading = false;
		}
	}
	$effect(() => {
		void period;
		void anchor;
		void scenarioId;
		void data.scenarioItems;
		untrack(load);
	});

	function shift(n: number) {
		if (period === 'week') anchor = addDays(anchor, 7 * n);
		else if (period === 'month') {
			const [y, m] = anchor.split('-').map(Number);
			const d = new Date(Date.UTC(y, m - 1 + n, 1));
			anchor = d.toISOString().slice(0, 10);
		} else anchor = `${Number(anchor.slice(0, 4)) + n}-01-01`;
	}
	const label = $derived(
		f
			? period === 'week'
				? `Semaine du ${formatDateFr(f.from, { day: 'numeric', month: 'long' })}`
				: period === 'month'
					? new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(f.from + 'T00:00:00Z'))
					: f.from.slice(0, 4)
			: ''
	);

	const rows: { key: keyof Totals; label: string; kind: 'eur' | 'km' | 'h' | 'n'; cost?: boolean; hint?: string }[] = [
		{ key: 'visits', label: 'Passages', kind: 'n' },
		{ key: 'revenueCents', label: 'Chiffre d’affaires HT', kind: 'eur' },
		{ key: 'labourCents', label: 'Temps valorisé (route + sur place)', kind: 'eur', cost: true, hint: 'votre heure × heures engagées' },
		{ key: 'vehicleCents', label: 'Véhicule', kind: 'eur', cost: true },
		{ key: 'suppliesCents', label: 'Fournitures', kind: 'eur', cost: true },
		{ key: 'otherCents', label: 'Parking et autres frais', kind: 'eur', cost: true },
		{ key: 'overheadCents', label: 'Frais généraux répartis', kind: 'eur', cost: true },
		{ key: 'marginCents', label: 'Marge restante', kind: 'eur' },
		{ key: 'meters', label: 'Kilomètres', kind: 'km' },
		{ key: 'hours', label: 'Heures (route + sur place)', kind: 'h' }
	];
	function fmt(v: number, kind: string) {
		if (kind === 'eur') return formatEur(v);
		if (kind === 'km') return formatKm(v);
		if (kind === 'h') return `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} h`;
		return String(v);
	}
	function diff(v: number, kind: string) {
		if (kind === 'eur') return formatSignedEur(v);
		if (kind === 'km') return (v >= 0 ? '+' : '−') + formatKm(Math.abs(v));
		if (kind === 'h') return (v >= 0 ? '+' : '−') + Math.abs(v).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' h';
		return (v >= 0 ? '+' : '') + v;
	}

	async function act(body: Record<string, unknown>, id = scenarioId) {
		msg = '';
		err = '';
		const res = await fetch(`/api/scenarios/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		const j = await res.json();
		if (!res.ok) {
			err = j.message ?? 'Action impossible';
			return null;
		}
		await invalidateAll();
		return j;
	}
	async function create(e: SubmitEvent) {
		e.preventDefault();
		const res = await fetch('/api/scenarios', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: newName || 'Scénario' }) });
		const j = await res.json();
		if (res.ok) {
			newName = '';
			await invalidateAll();
			scenarioId = j.id;
		} else err = j.message;
	}
	async function accept() {
		if (!current || !confirm(`Accepter « ${current.name} » ? Les ajouts deviennent des passages confirmés et les retraits arrêtent les contrats concernés.`)) return;
		const r = await act({ action: 'accept' });
		if (r) {
			msg = r.already ? 'Ce scénario était déjà accepté : rien n’a été ajouté une seconde fois.' : `Scénario accepté : ${r.promoted} ajout(s) confirmé(s), ${r.ended} contrat(s) arrêté(s).`;
			scenarioId = null;
		}
	}
	async function discard() {
		if (!current || !confirm(`Abandonner « ${current.name} » ? Votre tournée confirmée ne change pas.`)) return;
		if (await act({ action: 'discard' })) scenarioId = null;
	}
	async function changePrice(c: { id: number; price_cents: number }) {
		const v = prompt('Nouveau prix HT (même unité) dans ce scénario :', (c.price_cents / 100).toString().replace('.', ','));
		if (!v) return;
		const cents = Math.round(Number(v.replace(',', '.')) * 100);
		if (!Number.isFinite(cents)) return;
		await act({ action: 'modify', contractId: c.id, changes: { price_cents: cents }, fromDate: removeFrom });
	}
</script>

<svelte:head><title>Prévisions · Prediclean</title></svelte:head>

<h1>Prévisions</h1>
<p class="muted lead">Ce que rapporte votre tournée, ce qui a vraiment été fait, et ce que changerait un scénario. Rien n’est modifié tant que vous n’acceptez pas un scénario.</p>

<div class="bar row">
	<div class="seg" role="group" aria-label="Période">
		<button class="btn small" aria-pressed={period === 'week'} onclick={() => (period = 'week')}>Semaine</button>
		<button class="btn small" aria-pressed={period === 'month'} onclick={() => (period = 'month')}>Mois</button>
		<button class="btn small" aria-pressed={period === 'year'} onclick={() => (period = 'year')}>Année</button>
	</div>
	<button class="btn small" onclick={() => shift(-1)} aria-label="Période précédente">‹</button>
	<strong class="cap period">{label}</strong>
	<button class="btn small" onclick={() => shift(1)} aria-label="Période suivante">›</button>
	<label class="small" for="scn">Comparer avec</label>
	<select id="scn" bind:value={scenarioId} style="width:auto">
		<option value={null}>Aucun scénario</option>
		{#each drafts as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
	</select>
</div>
{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}

{#if f}
	<div class="panel table-wrap" aria-busy={loading}>
		<table class="data">
			<thead>
				<tr>
					<th></th>
					<th class="r">Réalisé<br /><span class="small muted">passages faits</span></th>
					<th class="r">Prévision confirmée<br /><span class="small muted">tournée actuelle</span></th>
					{#if f.scenario}
						<th class="r scen">Avec le scénario<br /><span class="small muted">{current?.name}</span></th>
						<th class="r scen">Écart</th>
					{/if}
				</tr>
			</thead>
			<tbody>
				{#each rows as r (r.key)}
					<tr class:strong={r.key === 'marginCents' || r.key === 'revenueCents'}>
						<td>{r.label}{#if r.hint}<br /><span class="small muted">{r.hint}</span>{/if}</td>
						<td class="r num">{fmt(f.actual[r.key], r.kind)}</td>
						<td class="r num">{fmt(f.confirmed[r.key], r.kind)}</td>
						{#if f.scenario}
							<td class="r num scen">{fmt(f.scenario[r.key], r.kind)}</td>
							<td class="r num scen">{diff(f.scenario[r.key] - f.confirmed[r.key], r.kind)}</td>
						{/if}
					</tr>
				{/each}
			</tbody>
		</table>
		{#if f.confirmed.uncertainLegs > 0 || (f.scenario?.uncertainLegs ?? 0) > 0}
			<p class="small notice warn">Certains trajets sont encore estimés à vol d’oiseau ({f.confirmed.uncertainLegs} dans la prévision{f.scenario ? `, ${f.scenario.uncertainLegs} dans le scénario` : ''}). Ils seront remplacés par l’itinéraire réel dès qu’il est calculé.</p>
		{/if}
		{#if f.actual.visits > 0}
			<p class="small">
				Passages faits : {f.actual.visits}. Ils étaient prévus pour {formatEur(f.actual.estimateRevenueCents)} et {Math.round(f.actual.estimateMinutes / 6) / 10} h sur place ;
				relevé réel : {formatEur(f.actual.revenueCents)} et {Math.round(f.actual.siteMin / 6) / 10} h.
			</p>
		{/if}
		<p class="small muted">
			Marge restante = chiffre d’affaires − temps valorisé − véhicule − fournitures − frais. Le temps valorisé est un coût économique (la valeur de votre heure), pas une dépense.
			Un forfait mensuel compte une fois par mois et se répartit à parts égales sur les passages du mois.
		</p>
	</div>

	{#if f.reconciliation.length}
		<section class="panel block">
			<h2>Forfaits mensuels du mois</h2>
			{#each f.reconciliation as r (r.contractId)}
				<p><strong>{r.site}</strong> : {r.rule}</p>
				<p class="small">Relevé à ce jour : {formatEur(r.recordedCents)} · reste à relever : {formatEur(r.remainingCents)}</p>
				<ul class="small">{#each r.allocations as a (a.date)}<li>{a.date} : {formatEur(a.allocated)} {a.completed ? '(fait)' : ''}</li>{/each}</ul>
			{/each}
		</section>
	{/if}
{/if}

<section class="panel block">
	<h2>Scénarios</h2>
	<p class="small muted">Un scénario part de votre tournée confirmée. Ajoutez-y des chantiers depuis « Simuler un devis », retirez ou modifiez des contrats ici, puis comparez.</p>
	<form class="row" onsubmit={create}>
		<input type="text" aria-label="Nom du nouveau scénario" placeholder="Nom du scénario (ex. Avec la résidence du Parc)" bind:value={newName} style="flex:1 1 16rem" />
		<button class="btn" type="submit">Créer un scénario</button>
	</form>
	{#if current}
		<div class="scenario">
			<h3>{current.name}</h3>
			{#if items.filter((i) => i.kind === 'ajout').length === 0 && removed.size === 0}<p class="small muted">Scénario vide : identique à la tournée confirmée.</p>{/if}
			<ul class="small">
				{#each items as i (i.kind + i.contract_id)}
					<li>
						{#if i.kind === 'ajout'}<span class="tag marker">ajout</span> {i.label} · {i.recurrenceText} · {formatEur(i.price_cents ?? 0)} · dès le {i.from_date}
							<button class="btn small ghost" onclick={() => act({ action: 'remove', contractId: i.contract_id })}>Retirer du scénario</button>
						{:else}<span class="tag danger">retrait</span> {i.label} à partir du {i.from_date}
							<button class="btn small ghost" onclick={() => act({ action: 'restore', contractId: i.contract_id })}>Annuler le retrait</button>
						{/if}
					</li>
				{/each}
			</ul>
			<details>
				<summary class="small">Retirer ou modifier un contrat de la tournée dans ce scénario</summary>
				<div class="field narrow"><label for="rf">À partir du</label><input id="rf" type="date" bind:value={removeFrom} /></div>
				<ul class="small">
					{#each data.contracts.filter((c) => !removed.has(c.id)) as c (c.id)}
						<li>
							{c.site} · {c.recurrence} · {formatEur(c.price_cents)}
							<button class="btn small ghost" onclick={() => act({ action: 'remove', contractId: c.id, fromDate: removeFrom })}>Retirer</button>
							<button class="btn small ghost" onclick={() => changePrice(c)}>Changer le prix</button>
						</li>
					{/each}
				</ul>
			</details>
			<div class="row">
				<a class="btn" href="/app/simuler?scenario={current.id}">Ajouter un chantier à ce scénario</a>
				<button class="btn primary" onclick={accept}>Accepter le scénario</button>
				<button class="btn danger" onclick={discard}>Abandonner</button>
			</div>
		</div>
	{/if}
	{#if data.scenarios.some((s) => s.status !== 'draft')}
		<details>
			<summary class="small">Scénarios passés</summary>
			<ul class="small">{#each data.scenarios.filter((s) => s.status !== 'draft') as s (s.id)}<li>{s.name} : {s.status === 'accepted' ? `accepté le ${s.accepted_at?.slice(0, 10)}` : 'abandonné'}</li>{/each}</ul>
		</details>
	{/if}
</section>

<style>
	.lead {
		max-width: 70ch;
	}
	.bar {
		margin-bottom: 1rem;
	}
	.seg .btn[aria-pressed='true'] {
		background: var(--ink);
		color: #fff;
	}
	.period {
		min-width: 10rem;
		text-align: center;
	}
	.table-wrap {
		overflow-x: auto;
	}
	th.scen,
	td.scen {
		background: var(--marker-soft);
	}
	tr.strong td {
		font-weight: 750;
	}
	.block {
		margin-top: 1rem;
	}
	.scenario {
		border-left: 6px solid var(--marker);
		padding-left: 0.9rem;
		margin-top: 1rem;
	}
	.narrow {
		max-width: 14rem;
	}
</style>
