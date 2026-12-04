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
		actual: Totals & { estimateRevenueCents: number; estimateMinutes: number; estimatedRates: number };
		confirmed: Totals;
		scenario: Totals | null;
		pastUnrecorded: { count: number; revenueCents: number; dates: string[] };
		missingPrice: { contractId: number; site: string; visits: number }[];
		assumptionVersions: { effectiveFrom: string; source: string; provenance: string | null }[];
		reconciliation: { contractId: number; site: string; priceCents: number | null; prorationLabel: string; recognisedCents: number | null; unattachedCents: number; visits: number; allocations: { date: string; allocated: number | null; completed: boolean; actual: number | null }[]; recordedCents: number; remainingCents: number | null; rule: string }[];
	}>(null);
	type Preview = {
		stale: boolean;
		currentVersion: number;
		conflicts: { key: string; date: string; message: string; excessMin: number; baselineExcessMin: number }[];
		preexisting: { key: string; date: string; message: string }[];
		appointments: { added: { site: string; date: string }[]; removed: { site: string; date: string }[]; shifted: { site: string; date: string; start: number | null; fromStart: number }[] };
		termChanges: { site: string; from: string; changes: Record<string, { old: unknown; new: unknown }> }[];
		lostPins: { site: string; date: string }[];
		days: { date: string; status: string }[];
	};
	let preview = $state.raw<Preview | null>(null);
	let ack = $state<string[]>([]);
	let priceEdit = $state<{ id: number; cents: number | null } | null>(null);
	let acceptKey: string | null = null;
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
		{ key: 'marginCents', label: page.data.profile === 'solo' ? 'Reste au-delà de la valeur de votre temps' : 'Marge restante', kind: 'eur' },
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
	async function review() {
		if (!current) return;
		err = '';
		const res = await fetch(`/api/scenarios/${current.id}`);
		const j = await res.json();
		if (!res.ok) err = j.message ?? 'Aperçu impossible';
		else {
			preview = j;
			ack = [];
		}
	}
	async function accept() {
		if (!current || !preview) return;
		acceptKey ??= crypto.randomUUID();
		msg = '';
		err = '';
		const res = await fetch(`/api/scenarios/${current.id}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'idempotency-key': acceptKey },
			body: JSON.stringify({ action: 'accept', reviewedVersion: preview.currentVersion, acknowledge: ack })
		});
		const r = await res.json();
		if (!res.ok) {
			err = r.message ?? 'Acceptation impossible';
			if (res.status === 409) await review();
			return;
		}
		acceptKey = null;
		msg = r.already ? 'Ce scénario était déjà accepté : rien n’a été ajouté une seconde fois.' : `Scénario accepté : ${r.promoted} ajout(s) confirmé(s), ${r.ended} contrat(s) arrêté(s), ${r.termsApplied} changement(s) de conditions.`;
		preview = null;
		scenarioId = null;
		await invalidateAll();
	}
	$effect(() => {
		void scenarioId;
		preview = null;
	});
	async function discard() {
		if (!current || !confirm(`Abandonner « ${current.name} » ? Votre tournée confirmée ne change pas.`)) return;
		if (await act({ action: 'discard' })) scenarioId = null;
	}
	async function savePrice(e: SubmitEvent) {
		e.preventDefault();
		if (!priceEdit) return;
		if (await act({ action: 'modify', contractId: priceEdit.id, changes: { price_cents: priceEdit.cents }, fromDate: removeFrom, reason: 'Revalorisation simulée' })) priceEdit = null;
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
	<span class="nav">
		<button class="btn small" onclick={() => shift(-1)} aria-label="Période précédente">‹</button>
		<strong class="cap period">{label}</strong>
		<button class="btn small" onclick={() => shift(1)} aria-label="Période suivante">›</button>
	</span>
	<span class="nav">
		<label class="small" for="scn">Comparer avec</label>
		<select id="scn" bind:value={scenarioId} style="width:auto">
			<option value={null}>Aucun scénario</option>
			{#each drafts as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
		</select>
	</span>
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
		{#if f.confirmed.missingPriceVisits > 0}
			<p class="small notice warn">
				<strong>Prévision incomplète :</strong> {f.confirmed.missingPriceVisits} passage(s) sans prix ({f.missingPrice.map((m) => m.site).join(', ')}).
				Leur chiffre d’affaires est inconnu, pas nul : le total ci-dessus ne le compte pas. Indiquez le prix depuis la fiche du site.
			</p>
		{/if}
		{#if f.pastUnrecorded.count > 0}
			<p class="small notice warn">
				{f.pastUnrecorded.count} passage(s) passé(s) pas encore relevé(s) ({formatEur(f.pastUnrecorded.revenueCents)} prévus). Ils restent dans la prévision confirmée tant que vous ne les marquez pas faits, partiels ou non faits.
			</p>
		{/if}
		{#if f.confirmed.freeVisits > 0}<p class="small muted">{f.confirmed.freeVisits} passage(s) offert(s), compté(s) à 0 €.</p>{/if}
		{#if f.actual.estimatedRates > 0}<p class="small muted">{f.actual.estimatedRates} passage(s) relevé(s) avant le gel des taux : valorisés avec les hypothèses en vigueur à leur date.</p>{/if}
		{#if f.assumptionVersions.length > 0}
			<details class="small"><summary>Hypothèses utilisées sur la période</summary>
				<ul>{#each f.assumptionVersions as v (v.effectiveFrom)}<li>En vigueur à partir du {v.effectiveFrom === '2000-01-01' ? 'début' : formatDateFr(v.effectiveFrom)} ({v.source}){v.provenance ? ` : ${v.provenance}` : ''}</li>{/each}</ul>
			</details>
		{/if}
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
			{page.data.profile === 'solo' ? 'Reste au-delà de la valeur de votre temps' : 'Marge restante'} = chiffre d’affaires − temps valorisé − véhicule − fournitures − frais. Le temps valorisé est un coût économique (la valeur de votre heure), pas une dépense.
			Un forfait mensuel suit la règle de son contrat (forfait complet ou prorata) ; le montant du mois se répartit à parts égales sur ses passages.
		</p>
	</div>

	{#if f.reconciliation.length}
		<section class="panel block">
			<h2>Forfaits mensuels du mois</h2>
			{#each f.reconciliation as r (r.contractId)}
				<p><strong>{r.site}</strong> ({r.prorationLabel}) : {r.rule}</p>
				<p class="small">Relevé à ce jour : {formatEur(r.recordedCents)} · reste à relever : {r.remainingCents === null ? 'inconnu (prix à définir)' : formatEur(r.remainingCents)}</p>
				<ul class="small">{#each r.allocations as a (a.date)}<li>{a.date} : {a.allocated === null ? 'à définir' : formatEur(a.allocated)} {a.completed ? '(fait)' : ''}</li>{/each}</ul>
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
						{:else if i.kind === 'modification'}<span class="tag eau">conditions</span> {i.label} à partir du {i.from_date}{i.price_cents !== null ? ` : ${formatEur(i.price_cents)}` : ''}
							<button class="btn small ghost" onclick={() => act({ action: 'restore', contractId: i.contract_id })}>Annuler la modification</button>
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
							<button class="btn small ghost" onclick={() => (priceEdit = { id: c.id, cents: c.price_cents })}>Changer le prix</button>
							{#if priceEdit?.id === c.id}
								<form class="row" onsubmit={savePrice}>
									<label for="pe-{c.id}">Nouveau prix HT à partir du {formatDateFr(removeFrom)}</label>
									<input id="pe-{c.id}" type="number" min="0" step="0.01" value={(priceEdit.cents ?? 0) / 100} oninput={(e) => (priceEdit = { id: c.id, cents: Math.round(Number((e.target as HTMLInputElement).value) * 100) })} style="width:8rem" />
									<button class="btn small primary" type="submit">Simuler</button>
									<button class="btn small" type="button" onclick={() => (priceEdit = null)}>Annuler</button>
								</form>
							{/if}
						</li>
					{/each}
				</ul>
			</details>
			<div class="row">
				<a class="btn" href="/app/simuler?scenario={current.id}">Ajouter un chantier à ce scénario</a>
				<button class="btn primary" onclick={review}>Vérifier avant d’accepter</button>
				<button class="btn danger" onclick={discard}>Abandonner</button>
			</div>
			{#if preview}
				<div class="review panel" aria-live="polite">
					<h3>Ce qui changera si vous acceptez</h3>
					{#if preview.stale}<p class="notice warn small">La tournée confirmée a changé depuis la création de ce scénario : les différences ci-dessous sont recalculées sur la version actuelle.</p>{/if}
					<p class="small">
						{preview.appointments.added.length} passage(s) ajouté(s), {preview.appointments.removed.length} retiré(s), {preview.appointments.shifted.length} décalé(s) sur les 8 prochaines semaines.
						Jours faisables : {preview.days.filter((d) => d.status === 'feasible').length}, avec un conflit déjà présent : {preview.days.filter((d) => d.status === 'pre_existing').length}, avec un conflit nouveau ou aggravé : {preview.days.filter((d) => d.status === 'new_or_worsened').length}.
					</p>
					{#each preview.termChanges as t (t.site + t.from)}
						<p class="small"><strong>{t.site}</strong> à partir du {formatDateFr(t.from)} : {Object.entries(t.changes).map(([k, v]) => `${k === 'price_cents' ? 'prix' : k} ${typeof v.old === 'number' && k.endsWith('cents') ? formatEur(v.old) : String(v.old)} → ${typeof v.new === 'number' && k.endsWith('cents') ? formatEur(v.new) : String(v.new)}`).join(', ')}</p>
					{/each}
					{#if preview.lostPins.length}<p class="notice warn small">{preview.lostPins.length} passage(s) épinglé(s) ne seraient plus prévus : {preview.lostPins.map((p) => `${p.site} le ${p.date}`).join(', ')}.</p>{/if}
					{#if preview.conflicts.length}
						<fieldset class="small">
							<legend>Conflits nouveaux ou aggravés : cochez chacun pour accepter quand même (sinon ajustez le scénario)</legend>
							{#each preview.conflicts as c (c.key)}
								<label class="check"><input type="checkbox" value={c.key} bind:group={ack} /> {formatDateFr(c.date)} : {c.message}{c.baselineExcessMin > 0 ? ` (déjà ${c.baselineExcessMin} min avant)` : ''}</label>
							{/each}
						</fieldset>
					{/if}
					{#if preview.preexisting.length}<p class="small muted">{preview.preexisting.length} conflit(s) existaient déjà dans la tournée confirmée et ne s’aggravent pas.</p>{/if}
					<div class="row">
						<button class="btn primary" onclick={accept} disabled={ack.length < preview.conflicts.length}>Accepter ce scénario</button>
						<button class="btn" onclick={() => (preview = null)}>Fermer</button>
					</div>
				</div>
			{/if}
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
	/* keep ‹ period › (and label + select) together when the bar wraps on a phone */
	.nav {
		display: inline-flex;
		align-items: center;
		gap: 0.6rem;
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
	.review {
		margin-top: 0.75rem;
	}
	.check {
		display: flex;
		gap: 0.4rem;
		align-items: flex-start;
		font-weight: 500;
	}
</style>
