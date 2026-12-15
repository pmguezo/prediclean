<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { invalidateAll } from '$app/navigation';
	import MoneyInput from '#lib/components/MoneyInput.svelte';
	import { formatEur, formatSignedEur, formatMinutes } from '#lib/domain/money.ts';
	import { formatDateFr, WEEKDAY_LABELS } from '#lib/domain/dates.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const q = untrack(() => page.url.searchParams);
	const MAP: Record<string, string> = { reprice: 'reprice', move: 'move_round', subcontract: 'self_or_sub', lose: 'lose_client', take: 'take_job', hours: 'add_hours' };

	const solo = $derived(data.profile === 'solo');
	const primaryActions = $derived(
		solo ? data.actions.filter((a) => !['self_or_sub', 'add_hours'].includes(a.kind)) : data.actions
	);
	const teamActions = $derived(
		solo ? data.actions.filter((a) => ['self_or_sub', 'add_hours'].includes(a.kind)) : []
	);

	// Active draft scenario being edited / inspected (or 'new' to start fresh)
	const initialScenarioFromUrl = untrack(() => Number(q.get('scenario')) || null);
	let activeId = $state<number | 'new'>(
		untrack(() =>
			initialScenarioFromUrl && data.scenarios.some((s) => s.id === initialScenarioFromUrl)
				? initialScenarioFromUrl
				: data.scenarios[0]?.id ?? 'new'
		)
	);
	let selected = $state<number[]>(
		untrack(() =>
			initialScenarioFromUrl && data.scenarios.some((s) => s.id === initialScenarioFromUrl)
				? [initialScenarioFromUrl]
				: data.scenarios[0]
					? [data.scenarios[0].id]
					: []
		)
	);

	let kind = $state<string | null>(MAP[q.get('action') ?? ''] ?? null);
	let contractId = $state<number | null>(Number(q.get('contract')) || null);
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
	let quoteId = $state<number | null>(untrack(() => data.quotes[0]?.id ?? null));
	let wholeCustomer = $state(false);
	let expense = $state({ label: '', amount: null as number | null, recurrence: 'once' });
	let alt = $state({ label: '', revenue: null as number | null, minutes: 0 });
	let renaming = $state<{ id: number; name: string } | null>(null);

	let busy = $state(false);
	let msg = $state('');
	let err = $state('');
	let period = $state<'week' | 'month' | 'year'>('month');

	type Outcome = {
		label: string;
		scenarioId: number | null;
		measures: { expectedEndCents: number; directCents: number; turnoverChargesCents: number; forOwnerTimeCents: number; ownerMinutes: number; perOwnerHourCents: number | null; visits: number; travelMin: number };
		receiptsCents: number;
		extraCostsCents: number;
		residualCents: number;
		usableGapMin: number;
		conflictDays: number;
	};
	let cmp = $state.raw<null | { base: Outcome; alternatives: { outcome: Outcome; deltas: Record<string, number>; drivers: string[] }[] }>(null);

	// Inline review & accept workflow (replaces teleporting to /app/previsions!)
	type Preview = {
		scenarioId: number;
		name: string;
		stale: boolean;
		currentVersion: number;
		conflicts: { key: string; date: string; message: string; excessMin: number; baselineExcessMin: number }[];
		preexisting: { key: string; date: string; message: string }[];
		appointments: { added: { site: string; date: string }[]; removed: { site: string; date: string }[]; shifted: { site: string; date: string; start: number | null; fromStart: number }[] };
		termChanges: { site: string; from: string; changes: Record<string, { old: unknown; new: unknown }> }[];
		lostPins: { site: string; date: string }[];
		days: { date: string; status: string }[];
	};
	let reviewData = $state.raw<Preview | null>(null);
	let ack = $state<string[]>([]);
	let acceptKey: string | null = null;

	// Sensitivity (folded inside <details>)
	let sensContract = $state<number | null>(untrack(() => contractId ?? data.contracts[0]?.id ?? null));
	let sensInput = $state('site_minutes');
	let sens = $state.raw<null | { label: string; note: string; base: number; points: { input: number; result: number }[]; crossing: number | null; unit: string }>(null);

	const activeScenario = $derived(typeof activeId === 'number' ? data.scenarios.find((s) => s.id === activeId) ?? null : null);
	const contract = $derived(data.contracts.find((c) => c.id === contractId) ?? null);
	$effect(() => {
		if (contract) {
			untrack(() => {
				price = contract.priceCents;
				weekdays = [...contract.weekdays];
			});
		}
	});

	// Keep selected/activeId consistent after invalidations
	$effect(() => {
		const ids = new Set(data.scenarios.map((s) => s.id));
		if (typeof activeId === 'number' && !ids.has(activeId)) {
			activeId = data.scenarios[0]?.id ?? 'new';
		}
		const cleanSel = selected.filter((id) => ids.has(id));
		if (cleanSel.length !== selected.length) selected = cleanSel;
	});

	async function postAction(body: Record<string, unknown>) {
		busy = true;
		err = '';
		msg = '';
		try {
			const r = await fetch('/api/pilotage/action', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					...body,
					from,
					scenarioId: activeId === 'new' ? null : activeId,
					name: activeId === 'new' ? name || null : null
				})
			});
			const j = await r.json();
			if (!r.ok) {
				err = j.message ?? 'Action impossible';
				return;
			}
			msg = 'Simulation enregistrée dans le scénario. Votre tournée confirmée reste intacte.';
			name = '';
			await invalidateAll();
			activeId = j.scenarioId;
			if (!selected.includes(j.scenarioId)) selected = [...selected.slice(-2), j.scenarioId];
			await compareNow();
		} finally {
			busy = false;
		}
	}

	function submit(e: SubmitEvent) {
		e.preventDefault();
		if (kind === 'reprice') return postAction({ kind, contractId, priceCents: price });
		if (kind === 'move_round') return postAction({ kind, contractId, weekdays });
		if (kind === 'lose_client') return postAction({ kind, contractId: wholeCustomer ? null : contractId, customerId: wholeCustomer ? contract?.customerId : null });
		if (kind === 'self_or_sub') return postAction({ kind, contractId, subcontractor: partner === 'new' ? { name: partnerName, visitRateCents: partnerRate, coordinationMin: coord } : { workerId: Number(partner) } });
		if (kind === 'add_hours') return postAction({ kind, hours: { hoursPerWeek: Number(hoursWeek), hourlyCostCents: hourCost, label: 'Heures salariées' } });
		if (kind === 'take_job') return postAction({ kind, quoteId });
	}

	async function scenarioOp(id: number, body: Record<string, unknown>) {
		busy = true;
		err = '';
		msg = '';
		try {
			const r = await fetch(`/api/scenarios/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
			const j = await r.json();
			if (!r.ok) {
				err = j.message ?? 'Action impossible';
				return null;
			}
			await invalidateAll();
			await compareNow();
			return j;
		} finally {
			busy = false;
		}
	}

	async function removeItem(scenarioId: number, item: (typeof data.scenarios)[number]['items'][number]) {
		if (item.kind === 'ajout' && item.contractId) await scenarioOp(scenarioId, { action: 'remove', contractId: item.contractId });
		else if ((item.kind === 'retrait' || item.kind === 'modification') && item.contractId) await scenarioOp(scenarioId, { action: 'restore', contractId: item.contractId });
		else if (item.changeId) await scenarioOp(scenarioId, { action: 'remove_change', changeId: item.changeId });
	}

	async function saveRename(e: SubmitEvent) {
		e.preventDefault();
		if (!renaming?.name.trim()) return;
		if (await scenarioOp(renaming.id, { action: 'rename', name: renaming.name.trim() })) {
			renaming = null;
			msg = 'Scénario renommé.';
		}
	}

	async function discardScenario(id: number, label: string) {
		if (!confirm(`Abandonner le scénario « ${label} » ? Votre tournée confirmée ne change pas.`)) return;
		if (await scenarioOp(id, { action: 'discard' })) {
			if (reviewData?.scenarioId === id) reviewData = null;
			selected = selected.filter((x) => x !== id);
			msg = `Scénario « ${label} » abandonné.`;
		}
	}

	async function openReview(id: number) {
		err = '';
		busy = true;
		try {
			const r = await fetch(`/api/scenarios/${id}`);
			const j = await r.json();
			if (!r.ok) err = j.message ?? 'Vérification impossible';
			else {
				reviewData = j;
				ack = [];
			}
		} finally {
			busy = false;
		}
	}

	async function confirmApply() {
		if (!reviewData) return;
		acceptKey ??= crypto.randomUUID();
		busy = true;
		err = '';
		msg = '';
		try {
			const r = await fetch(`/api/scenarios/${reviewData.scenarioId}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'idempotency-key': acceptKey },
				body: JSON.stringify({ action: 'accept', reviewedVersion: reviewData.currentVersion, acknowledge: ack })
			});
			const j = await r.json();
			if (!r.ok) {
				err = j.message ?? 'Application impossible';
				if (r.status === 409) await openReview(reviewData.scenarioId);
				return;
			}
			acceptKey = null;
			msg = j.already
				? 'Ce scénario était déjà appliqué : rien n’a été modifié une seconde fois.'
				: `Scénario « ${reviewData.name} » appliqué à votre tournée (${j.promoted} ajout(s), ${j.ended} arrêt(s), ${j.termsApplied} modification(s)).`;
			selected = selected.filter((x) => x !== reviewData!.scenarioId);
			reviewData = null;
			await invalidateAll();
			await compareNow();
		} finally {
			busy = false;
		}
	}

	async function compareNow() {
		if (selected.length === 0) {
			cmp = null;
			return;
		}
		const r = await fetch(`/api/pilotage/compare?period=${period}&ids=${selected.join(',')}`);
		const j = await r.json();
		if (r.ok) cmp = j;
		else err = j.message;
	}
	$effect(() => {
		void period;
		void selected.join(',');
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
	const KIND_BADGE: Record<string, [string, string]> = {
		ajout: ['ajout', 'marker'],
		retrait: ['retrait', 'danger'],
		modification: ['modifié', 'eau'],
		expense: ['dépense', 'warn'],
		hours: ['heures', ''],
		alt_job: ['remplacement', 'ok']
	};
	const ROWS = $derived<{ label: string; get: (o: Outcome) => number; kind: 'eur' | 'min' }[]>([
		{ label: 'Chiffre d’affaires HT', get: (o) => o.measures.expectedEndCents, kind: 'eur' },
		{ label: 'Coûts et charges', get: (o) => o.measures.directCents + o.measures.turnoverChargesCents + o.extraCostsCents, kind: 'eur' },
		{ label: solo ? 'Ce qui vous reste' : 'Pour votre temps', get: (o) => o.measures.forOwnerTimeCents - o.extraCostsCents, kind: 'eur' },
		{ label: 'Temps de travail', get: (o) => o.measures.ownerMinutes, kind: 'min' },
		{ label: 'Temps de route', get: (o) => Math.round(o.measures.travelMin), kind: 'min' },
		{ label: 'Encaissements attendus', get: (o) => o.receiptsCents, kind: 'eur' }
	]);
	const fmt = (v: number, k: string) => (k === 'eur' ? formatEur(v) : formatMinutes(v));
	const fmtD = (v: number, k: string) => (k === 'eur' ? formatSignedEur(v) : `${v >= 0 ? '+' : '−'}${formatMinutes(Math.abs(v))}`);
</script>

<svelte:head><title>{solo ? 'Et si… ?' : 'Scénarios'} · Prediclean</title></svelte:head>

<h1>{solo ? 'Et si… ? Tester une décision' : 'Scénarios : tester avant de décider'}</h1>
<p class="muted lead">
	Un scénario est un <strong>brouillon sans risque</strong> copié depuis votre tournée actuelle. Testez un changement de prix, un nouveau chantier ou un jour déplacé, comparez l’impact, puis <strong>appliquez</strong> ou <strong>abandonnez</strong> ici même.
</p>

{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}

<!-- STEP 1: Active Draft Scenarios -->
<section class="panel block" aria-labelledby="h-drafts">
	<div class="sec-head">
		<h2 id="h-drafts">1. Vos scénarios brouillons ({data.scenarios.length})</h2>
		<button class="btn small" class:primary={activeId === 'new'} onclick={() => (activeId = 'new')}>+ Nouveau scénario</button>
	</div>

	{#if data.scenarios.length === 0}
		<p class="muted small">Aucun brouillon en cours. Choisissez une hypothèse à tester ci-dessous : votre premier scénario sera créé automatiquement.</p>
	{:else}
		<div class="draft-grid">
			{#each data.scenarios as s (s.id)}
				{@const isCurrent = activeId === s.id}
				<article class="draft-card" class:active={isCurrent}>
					<div class="draft-top">
						<label class="check">
							<input type="checkbox" value={s.id} bind:group={selected} disabled={!selected.includes(s.id) && selected.length >= 3} />
							<strong>{s.name}</strong>
						</label>
						{#if s.stale}<span class="tag warn">tournée modifiée depuis</span>{/if}
					</div>
					{#if renaming?.id === s.id}
						<form class="row" onsubmit={saveRename} style="margin:0.35rem 0">
							<input type="text" aria-label="Nouveau nom" bind:value={renaming.name} required />
							<button class="btn small primary" type="submit">OK</button>
							<button class="btn small" type="button" onclick={() => (renaming = null)}>Annuler</button>
						</form>
					{/if}
					{#if s.items.length === 0}
						<p class="small muted">Scénario vide (identique à la tournée actuelle).</p>
					{:else}
						<ul class="item-list small">
							{#each s.items as it (it.id)}
								<li>
									<span class="tag {KIND_BADGE[it.kind]?.[1] ?? ''}">{KIND_BADGE[it.kind]?.[0] ?? it.kind}</span>
									<span><strong>{it.label}</strong> — {it.detail} <span class="muted">(dès le {formatDateFr(it.fromDate, { day: 'numeric', month: 'short' })})</span></span>
									<button class="btn small ghost" title="Retirer ce changement" onclick={() => removeItem(s.id, it)}>✕</button>
								</li>
							{/each}
						</ul>
					{/if}
					<div class="row draft-acts">
						<button class="btn small" aria-pressed={isCurrent} onclick={() => (activeId = s.id)}>{isCurrent ? 'Sélectionné' : 'Modifier'}</button>
						<button class="btn small primary" disabled={busy || s.items.length === 0} onclick={() => openReview(s.id)}>Appliquer à ma tournée</button>
						<button class="btn small ghost" onclick={() => (renaming = { id: s.id, name: s.name })}>Renommer</button>
						<button class="btn small ghost" onclick={() => discardScenario(s.id, s.name)}>Abandonner</button>
					</div>
				</article>
			{/each}
		</div>
	{/if}
</section>

<!-- Inline Apply / Review Modal Section -->
{#if reviewData}
	<section class="panel review block" aria-live="polite">
		<div class="sec-head">
			<h2>Vérifier avant d’appliquer « {reviewData.name} »</h2>
			<button class="btn small ghost" onclick={() => (reviewData = null)}>Fermer</button>
		</div>
		{#if reviewData.stale}
			<p class="notice warn small">Votre tournée confirmée a changé depuis la création de ce scénario : les effets ci-dessous sont recalculés sur votre tournée d’aujourd’hui.</p>
		{/if}
		<p class="small">
			Sur les 8 prochaines semaines :
			<strong>{reviewData.appointments.added.length}</strong> passage(s) ajouté(s),
			<strong>{reviewData.appointments.removed.length}</strong> retiré(s),
			<strong>{reviewData.appointments.shifted.length}</strong> horaire(s) décalé(s).
		</p>
		{#if reviewData.termChanges.length}
			<ul class="small">
				{#each reviewData.termChanges as t (t.site + t.from)}
					<li>
						<strong>{t.site}</strong> à partir du {formatDateFr(t.from)} :
						{Object.entries(t.changes)
							.map(([k, v]) => `${k === 'price_cents' ? 'prix' : k} ${typeof v.old === 'number' && k.endsWith('cents') ? formatEur(v.old) : String(v.old)} → ${typeof v.new === 'number' && k.endsWith('cents') ? formatEur(v.new) : String(v.new)}`)
							.join(', ')}
					</li>
				{/each}
			</ul>
		{/if}
		{#if reviewData.lostPins.length}
			<p class="notice warn small">{reviewData.lostPins.length} passage(s) verrouillé(s) ne seraient plus prévus : {reviewData.lostPins.map((p) => `${p.site} le ${p.date}`).join(', ')}.</p>
		{/if}
		{#if reviewData.conflicts.length}
			<fieldset class="small conflicts-box">
				<legend><strong>Conflits à confirmer avant d’appliquer</strong></legend>
				{#each reviewData.conflicts as c (c.key)}
					<label class="check"><input type="checkbox" value={c.key} bind:group={ack} /> {formatDateFr(c.date)} : {c.message}</label>
				{/each}
			</fieldset>
		{:else}
			<p class="small notice ok">Aucun nouveau conflit détecté sur les 8 prochaines semaines.</p>
		{/if}
		<div class="row" style="margin-top:0.75rem">
			<button class="btn primary" disabled={busy || ack.length < reviewData.conflicts.length} onclick={confirmApply}>Confirmer et appliquer à ma tournée</button>
			<button class="btn" onclick={() => (reviewData = null)}>Annuler</button>
		</div>
	</section>
{/if}

<!-- STEP 2: Add an action to active or new scenario -->
<section class="panel block" aria-labelledby="h-test">
	<div class="sec-head">
		<h2 id="h-test">2. Que voulez-vous tester ?</h2>
		<span class="tag {activeScenario ? 'eau' : 'marker'}">
			{activeScenario ? `Ajout dans « ${activeScenario.name} »` : 'Créera un nouveau scénario'}
		</span>
	</div>

	<div class="actions" role="group" aria-label="Hypothèses à tester">
		{#each primaryActions as a (a.kind)}
			<button class="action" aria-pressed={kind === a.kind} onclick={() => (kind = kind === a.kind ? null : a.kind)}>
				<strong>{a.label}</strong><span>{a.hint}</span>
			</button>
		{/each}
	</div>

	{#if teamActions.length > 0}
		<details class="small" style="margin-top:0.5rem">
			<summary>Et si je faisais appel à un partenaire ou un renfort ?</summary>
			<div class="actions" style="margin-top:0.5rem">
				{#each teamActions as a (a.kind)}
					<button class="action" aria-pressed={kind === a.kind} onclick={() => (kind = kind === a.kind ? null : a.kind)}>
						<strong>{a.label}</strong><span>{a.hint}</span>
					</button>
				{/each}
			</div>
		</details>
	{/if}

	{#if kind}
		<form class="form" onsubmit={submit}>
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
						<label for="sc-q">Devis en cours</label>
						{#if data.quotes.length}
							<select id="sc-q" bind:value={quoteId} required>{#each data.quotes as x (x.id)}<option value={x.id}>{x.ref} — {x.title}</option>{/each}</select>
						{:else}
							<p class="small muted">Aucun devis en brouillon ou envoyé. <a href="/app/simuler">Simuler d’abord un nouveau chantier →</a></p>
						{/if}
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
					<div class="field"><label for="sc-co">Temps de coordination par passage</label><div class="unit-input"><input id="sc-co" type="number" min="0" max="120" bind:value={coord} /><span class="unit">min</span></div></div>
				{/if}
				{#if kind === 'add_hours'}
					<div class="field"><label for="sc-h">Heures par semaine</label><input id="sc-h" type="number" min="1" max="35" bind:value={hoursWeek} /></div>
					<MoneyInput id="sc-hc" label="Coût horaire chargé" unit="€ / h" bind:cents={hourCost} />
				{/if}
			</div>
			<div class="row" style="margin-top:0.5rem">
				{#if activeId === 'new'}
					<input type="text" aria-label="Nom du scénario" placeholder="Nom du scénario (facultatif)" bind:value={name} style="width:auto; flex:1 1 14rem" />
				{/if}
				<button class="btn primary" type="submit" disabled={busy || (kind === 'take_job' && !data.quotes.length)}>
					{activeScenario ? `Ajouter à « ${activeScenario.name} »` : 'Créer et comparer'}
				</button>
			</div>
		</form>
	{/if}

	{#if activeScenario}
		<details class="more">
			<summary class="small">Ajouter aussi une dépense (matériel, véhicule…) ou un chantier de remplacement à « {activeScenario.name} »</summary>
			<div class="grid-2" style="margin-top:0.6rem">
				<div class="field"><label for="ex-l">Dépense</label><input id="ex-l" type="text" bind:value={expense.label} placeholder="Ex. autolaveuse, véhicule…" /></div>
				<MoneyInput id="ex-a" label="Montant" bind:cents={expense.amount} />
				<div class="field"><label for="ex-r">Fréquence</label><select id="ex-r" bind:value={expense.recurrence}><option value="once">une fois</option><option value="monthly">chaque mois</option><option value="yearly">chaque année</option></select></div>
				<div style="align-self:end"><button class="btn small" disabled={busy || !expense.label || !expense.amount} onclick={() => postAction({ kind: 'expense', expense: { label: expense.label, amountCents: expense.amount, recurrence: expense.recurrence } })}>Ajouter la dépense</button></div>
			</div>
			<div class="grid-2" style="margin-top:0.6rem">
				<div class="field"><label for="al-l">Travail de remplacement</label><input id="al-l" type="text" bind:value={alt.label} placeholder="Ex. bureaux le jeudi" /></div>
				<MoneyInput id="al-r" label="CA par mois" bind:cents={alt.revenue} />
				<div class="field"><label for="al-m">Temps par mois</label><div class="unit-input"><input id="al-m" type="number" min="0" value={alt.minutes} oninput={(e) => (alt.minutes = Number(e.currentTarget.value))} /><span class="unit">min</span></div></div>
				<div style="align-self:end"><button class="btn small" disabled={busy || !alt.label || !alt.revenue} onclick={() => postAction({ kind: 'alt_job', altJob: { label: alt.label, revenueCentsPerMonth: alt.revenue, minutesPerMonth: Number(alt.minutes) } })}>Compter ce travail</button></div>
			</div>
		</details>
	{/if}
</section>

<!-- STEP 3: Clear Comparison -->
{#if cmp && cmp.alternatives.length > 0}
	<section class="panel block" aria-labelledby="h-cmp">
		<div class="sec-head">
			<h2 id="h-cmp">3. Comparaison avec votre tournée actuelle</h2>
			<div class="seg" role="group" aria-label="Période">
				{#each [['week', 'Semaine'], ['month', 'Mois'], ['year', 'Année']] as [k, l] (k)}<button class="btn small" aria-pressed={period === k} onclick={() => (period = k as typeof period)}>{l}</button>{/each}
			</div>
		</div>

		{#each cmp.alternatives as a (a.outcome.label)}
			{@const dNet = (a.outcome.measures.forOwnerTimeCents - a.outcome.extraCostsCents) - cmp.base.measures.forOwnerTimeCents}
			{@const dMin = a.outcome.measures.ownerMinutes - cmp.base.measures.ownerMinutes}
			<div class="verdict" class:pos={dNet > 0} class:neg={dNet < 0}>
				<strong>{a.outcome.label} :</strong>
				{formatSignedEur(dNet)} {solo ? 'pour vous' : 'pour votre temps'} ({dMin >= 0 ? '+' : '−'}{formatMinutes(Math.abs(dMin))} de travail).
				{#if a.drivers.length}<span class="small"> {a.drivers.join(' · ')}.</span>{/if}
				{#if a.outcome.conflictDays}<span class="tag danger">{a.outcome.conflictDays} jour(s) en conflit</span>{:else}<span class="tag ok">aucun conflit</span>{/if}
			</div>
		{/each}

		<div class="scroll">
			<table class="data">
				<thead><tr><th></th><th class="r">{cmp.base.label}</th>{#each cmp.alternatives as a (a.outcome.label)}<th class="r alt">{a.outcome.label}</th><th class="r alt">Écart</th>{/each}</tr></thead>
				<tbody>
					{#each ROWS as r (r.label)}
						<tr>
							<td>{r.label}</td>
							<td class="r num">{fmt(r.get(cmp.base), r.kind)}</td>
							{#each cmp.alternatives as a (a.outcome.label)}
								<td class="r num alt">{fmt(r.get(a.outcome), r.kind)}</td>
								<td class="r num alt">{fmtD(r.get(a.outcome) - r.get(cmp.base), r.kind)}</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>
{/if}

<!-- Advanced: Sensitivity & Past Scenarios (folded to avoid clutter) -->
<details class="panel block">
	<summary><strong>Analyse avancée : à partir de quel seuil la décision bascule ?</strong></summary>
	<p class="small muted" style="margin-top:0.5rem">Faites varier une seule donnée sur un contrat (temps sur place, trajet, fournitures, sous-traitance) pour voir le point de bascule.</p>
	<div class="row" style="margin-top:0.5rem">
		<div class="field"><label for="se-c">Contrat</label><select id="se-c" bind:value={sensContract}>{#each data.contracts as c (c.id)}<option value={c.id}>{c.site}</option>{/each}</select></div>
		<div class="field">
			<label for="se-i">Hypothèse</label>
			<select id="se-i" bind:value={sensInput}>
				<option value="site_minutes">Minutes sur place</option>
				<option value="journey_minutes">Temps de trajet</option>
				<option value="supplies">Fournitures</option>
				<option value="visits">Passages vendus</option>
				{#if !solo}<option value="subcontract_rate">Prix du sous-traitant</option>{/if}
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
</details>

{#if data.pastScenarios.length > 0}
	<details class="panel block">
		<summary class="small">Historique des scénarios passés ({data.pastScenarios.length})</summary>
		<ul class="small" style="margin-top:0.5rem">
			{#each data.pastScenarios as s (s.id)}
				<li><strong>{s.name}</strong> — {s.status === 'accepted' ? `appliqué le ${s.accepted_at?.slice(0, 10).split('-').reverse().join('/')}` : 'abandonné'}</li>
			{/each}
		</ul>
	</details>
{/if}

<style>
	.lead {
		max-width: 72ch;
	}
	.block {
		margin-top: 1rem;
	}
	.sec-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.6rem;
	}
	.sec-head h2 {
		margin: 0;
		font-size: var(--step-1);
	}
	.draft-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 21rem), 1fr));
		gap: 0.75rem;
	}
	.draft-card {
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-m);
		padding: 0.75rem;
		background: var(--surface);
		display: grid;
		gap: 0.5rem;
		align-content: start;
	}
	.draft-card.active {
		border-color: var(--eau);
		box-shadow: inset 4px 0 0 var(--eau);
	}
	.draft-top {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: center;
		justify-content: space-between;
	}
	.item-list {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 0.3rem;
	}
	.item-list li {
		display: grid;
		grid-template-columns: auto 1fr auto;
		gap: 0.4rem;
		align-items: center;
		padding: 0.25rem 0;
		border-bottom: 1px dotted var(--line);
	}
	.draft-acts {
		margin-top: 0.25rem;
	}
	.review {
		border: 2px solid var(--eau);
		background: var(--surface);
	}
	.conflicts-box {
		border: 1px solid var(--danger);
		border-radius: var(--radius-s);
		padding: 0.6rem;
		display: grid;
		gap: 0.35rem;
	}
	.actions {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr));
		gap: 0.55rem;
	}
	.action {
		text-align: left;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: 0.75rem;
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
		background: var(--eau-soft);
		box-shadow: inset 0 0 0 2px var(--eau);
	}
	.form {
		margin-top: 0.85rem;
		padding-top: 0.85rem;
		border-top: 1px solid var(--line);
	}
	.more {
		margin-top: 0.85rem;
		padding-top: 0.65rem;
		border-top: 1px dashed var(--line-strong);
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
	.seg [aria-pressed='true'] {
		background: var(--ink);
		color: #fff;
	}
	.verdict {
		padding: 0.6rem 0.8rem;
		border-radius: var(--radius-s);
		background: var(--surface-2);
		border-left: 4px solid var(--line-strong);
		margin-bottom: 0.6rem;
	}
	.verdict.pos {
		border-left-color: var(--ok, #1f6f5c);
		background: var(--ok-soft, #e8f5ee);
	}
	.verdict.neg {
		border-left-color: var(--danger);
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
