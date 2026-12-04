<script lang="ts">
	import { invalidateAll, goto } from '$app/navigation';
	import PinPicker from '#lib/components/PinPicker.svelte';
	import ContractFields from '#lib/components/ContractFields.svelte';
	import MoneyInput from '#lib/components/MoneyInput.svelte';
	import SiteSpecEditor from '#lib/components/SiteSpecEditor.svelte';
	import { newDraft, draftToContract } from '#lib/contract-draft.ts';
	import { formatDateFr, minutesToHHMM } from '#lib/domain/dates.ts';
	import { formatEur } from '#lib/domain/money.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let lat = $state<number | null>(null);
	let lng = $state<number | null>(null);
	let pinMoved = $state(false);
	let addOpen = $state(false);
	let draft = $state(newDraft(null));
	let msg = $state('');
	let err = $state('');
	let recording = $state<{ contractId: number; date: string; minutes: number; km: number | null; supplies: number | null; other: number | null; revenue: number | null; note: string } | null>(null);

	$effect.pre(() => {
		lat = data.site.lat;
		lng = data.site.lng;
	});

	const MODE: Record<string, string> = { per_visit: 'par passage', hourly: 'de l’heure', monthly: 'par mois' };
	const PRORA: Record<string, string> = { full: 'forfait complet', calendar_days: 'prorata calendaire', scheduled_visits: 'prorata des passages' };
	let editing = $state<null | { id: number; price: number | null; free: boolean; mode: string; proration: string; duration: number; from: string; reason: string }>(null);
	function startEdit(c: (typeof data.contracts)[number]) {
		const t = c.current!;
		editing = { id: c.id, price: t.price_cents, free: t.price_status === 'free', mode: t.billing_mode, proration: t.proration, duration: t.duration_min, from: data.today > c.start_date ? data.today : c.start_date, reason: '' };
	}
	async function saveEdit(e: SubmitEvent) {
		e.preventDefault();
		if (!editing) return;
		const x = editing;
		const ok = await api(`/api/contracts/${x.id}`, 'PATCH', {
			price_cents: x.free ? 0 : x.price,
			price_status: x.free ? 'free' : x.price === null ? 'missing' : 'set',
			billing_mode: x.mode,
			proration: x.proration,
			duration_min: Number(x.duration),
			effective_from: x.from,
			reason: x.reason || null
		});
		if (ok) {
			editing = null;
			msg = 'Conditions enregistrées. Les périodes antérieures et les passages déjà relevés ne changent pas.';
			await invalidateAll();
		}
	}
	function priceText(t: { price_cents: number | null; price_status: string; billing_mode: string }) {
		if (t.price_status === 'free') return 'offert';
		if (t.price_status === 'missing' || t.price_cents === null) return 'prix à définir';
		return `${formatEur(t.price_cents)} ${MODE[t.billing_mode]}`;
	}

	async function api(url: string, method: string, body?: unknown) {
		err = '';
		const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
		const j = await res.json().catch(() => ({}));
		if (!res.ok) {
			err = j.message ?? `Erreur ${res.status}`;
			return null;
		}
		return j;
	}

	async function savePin() {
		if (await api(`/api/sites/${data.site.id}`, 'PATCH', { lat, lng, geocode_status: 'manual' })) {
			msg = 'Position enregistrée.';
			pinMoved = false;
			await invalidateAll();
		}
	}
	async function addContract(e: SubmitEvent) {
		e.preventDefault();
		if (await api('/api/contracts', 'POST', { ...draftToContract(draft), site_id: data.site.id })) {
			addOpen = false;
			draft = newDraft(null);
			await invalidateAll();
		}
	}
	async function endContract(id: number) {
		if (!confirm('Arrêter ce contrat ? Les passages passés et leurs relevés sont conservés.')) return;
		await api(`/api/contracts/${id}`, 'DELETE');
		await invalidateAll();
	}
	async function skip(contractId: number, date: string) {
		await api(`/api/contracts/${contractId}/exception`, 'POST', { date, kind: 'skip', note: 'Annulé ponctuellement' });
		await invalidateAll();
	}
	async function moveTo(contractId: number, date: string) {
		const nd = prompt('Nouvelle date (AAAA-MM-JJ) pour ce passage :', date);
		if (!nd) return;
		await api(`/api/contracts/${contractId}/exception`, 'POST', { date, kind: 'move', new_date: nd });
		await invalidateAll();
	}
	async function clearEx(contractId: number, date: string) {
		await api(`/api/contracts/${contractId}/exception?date=${date}`, 'DELETE');
		await invalidateAll();
	}
	async function archive() {
		if (!confirm('Archiver ce site ? Les passages à venir sont retirés de la tournée ; les passages déjà faits restent dans vos chiffres.')) return;
		await api(`/api/sites/${data.site.id}`, 'DELETE');
		await goto('/app/clients');
	}
	function startRecord(t: { contractId: number; date: string; duration: number; revenue: number | null }) {
		recording = { contractId: t.contractId, date: t.date, minutes: t.duration, km: null, supplies: null, other: 0, revenue: t.revenue, note: '' };
	}
	async function saveRecord(e: SubmitEvent) {
		e.preventDefault();
		if (!recording) return;
		const r = recording;
		const ok = await api('/api/visits', 'PATCH', {
			contract_id: r.contractId,
			date: r.date,
			status: 'completed',
			actual_minutes: r.minutes,
			actual_meters: r.km === null || r.km === undefined ? null : Math.round(Number(r.km) * 1000),
			actual_supplies_cents: r.supplies,
			actual_other_cents: r.other,
			actual_revenue_cents: r.revenue,
			note: r.note
		});
		if (ok) {
			recording = null;
			await invalidateAll();
		}
	}
</script>

<svelte:head><title>{data.site.name} · Prediclean</title></svelte:head>

<p class="small"><a href="/app/clients">Clients et sites</a></p>
<div class="row head">
	<h1>{data.site.name}</h1>
	{#if data.site.archived_at}<span class="tag">Archivé</span>{/if}
	<a class="btn primary" href="/app/simuler?site={data.site.id}">Simuler un devis pour ce site</a>
</div>
<p>{data.site.address}</p>

<div class="cols">
	<section class="panel">
		<h2>Qui décide</h2>
		{#if data.customer}
			<p><strong>{data.customer.name}</strong></p>
			<p class="small">{data.customer.address ?? 'Adresse du décideur inconnue'}</p>
			<p class="small">{data.customer.email ?? 'E-mail inconnu'} · {data.customer.phone ?? 'téléphone inconnu'}</p>
		{:else}
			<p class="muted">Aucun client rattaché.</p>
		{/if}
		{#if data.prospect}<p><a href="/app/prospects/{data.prospect.id}">Voir la fiche prospect</a></p>{/if}
		{#if data.site.access_notes}<h3>Accès</h3><p class="small pre">{data.site.access_notes}</p>{/if}
	</section>
	<section class="panel">
		<h2>Position sur la carte</h2>
		{#if data.site.geocode_status === 'ambiguous' || data.site.geocode_status === 'failed'}
			<p class="notice warn small">L’adresse n’a pas été localisée avec certitude. Vérifiez le point ou placez-le à la main : les trajets en dépendent.</p>
		{/if}
		<PinPicker bind:lat bind:lng fallback={[data.settings.regionLat, data.settings.regionLng]} onmove={() => (pinMoved = true)} />
		{#if pinMoved}<button class="btn small primary" style="margin-top:0.5rem" onclick={savePin}>Enregistrer la nouvelle position</button>{/if}
		{#if msg}<p class="small" role="status">{msg}</p>{/if}
	</section>
</div>

{#if err}<p class="notice danger" role="alert">{err}</p>{/if}

<section class="panel block">
	<details>
		<summary><h2 class="inline">Cahier des charges et durée</h2></summary>
		<p class="small muted">Surfaces et équipements visibles : Prediclean en déduit une fourchette de durée (temps unitaires modifiables) et la liste des tâches imprimée sur le devis.</p>
		<SiteSpecEditor siteId={data.site.id} />
	</details>
</section>

<section class="panel block">
	<div class="row"><h2>Contrats et passages</h2><button class="btn small" onclick={() => (addOpen = !addOpen)}>Ajouter des passages</button></div>
	{#if addOpen}
		<form class="add" onsubmit={addContract}>
			<ContractFields bind:draft idp="add" />
			<button class="btn primary" type="submit">Enregistrer ces passages</button>
		</form>
	{/if}
	{#if data.contracts.length === 0}
		<p class="muted">Aucun passage prévu pour ce site.</p>
	{:else}
		<div class="table-scroll">
		<table class="data">
			<thead><tr><th>Fréquence</th><th>Horaires</th><th class="r">Prix HT</th><th>Période</th><th>État</th><th></th></tr></thead>
			<tbody>
				{#each data.contracts as c (c.id)}
					<tr>
						<td>{c.recurrenceText}</td>
						<td class="num">
							{c.duration_min} min,
							{#if c.fixed_start !== null}à {minutesToHHMM(c.fixed_start as number)} (fixe){:else}entre {minutesToHHMM(c.window_start as number)} et {minutesToHHMM(c.window_end as number)}{/if}
						</td>
						<td class="r num">
							{#if c.current}{#if c.current.price_status === 'missing'}<span class="tag warn">prix à définir</span>{:else}{priceText(c.current)}{/if}
								{#if c.current.billing_mode === 'monthly'}<br /><span class="small muted">{PRORA[c.current.proration]}</span>{/if}{/if}
						</td>
						<td class="small">du {c.start_date}{c.end_date ? ` au ${c.end_date}` : ''}</td>
						<td>
							{#if c.scenario_id}<span class="tag marker">Scénario : {c.scenario_name}</span>
							{:else if c.status === 'ended'}<span class="tag">Arrêté</span>
							{:else}<span class="tag eau">Confirmé</span>{/if}
						</td>
						<td>
							{#if !c.scenario_id && c.status === 'confirmed'}
								<button class="btn small ghost" onclick={() => startEdit(c)}>Modifier les conditions</button>
								<button class="btn small ghost" onclick={() => endContract(c.id)}>Arrêter</button>
							{/if}
						</td>
					</tr>
					{#if c.terms.length > 1}
						<tr><td colspan="6" class="small">
							<details><summary>Historique des conditions ({c.terms.length} versions)</summary>
								<ul class="small">
									{#each c.terms as t (t.effective_from)}
										<li>À partir du {formatDateFr(t.effective_from)} : {t.recurrenceText}, {t.duration_min} min, {priceText(t)}{t.reason ? `, motif : ${t.reason}` : ''}{t.provenance ? ` (${t.provenance})` : ''}</li>
									{/each}
								</ul>
							</details>
						</td></tr>
					{/if}
					{#if editing?.id === c.id}
						<tr><td colspan="6">
							<form class="add" onsubmit={saveEdit}>
								<p class="small">Les nouvelles conditions s’appliquent à partir de la date choisie. Les mois passés, les passages déjà relevés et les devis émis ne changent pas.</p>
								<div class="grid-2">
									<div class="field"><label for="e-from">À partir du</label><input id="e-from" type="date" bind:value={editing.from} required /></div>
									<div class="field"><label for="e-dur">Durée sur place</label><div class="unit-input"><input id="e-dur" type="number" min="5" max="720" bind:value={editing.duration} /><span class="unit">min</span></div></div>
									<div class="field"><label for="e-mode">Facturation</label>
										<select id="e-mode" bind:value={editing.mode}><option value="per_visit">par passage</option><option value="hourly">à l’heure</option><option value="monthly">forfait mensuel</option></select></div>
									<MoneyInput id="e-price" label="Prix HT" bind:cents={editing.price} allowEmpty hint="Laissez vide si le prix reste à définir" />
									{#if editing.mode === 'monthly'}
										<div class="field"><label for="e-pro">Mois incomplets</label>
											<select id="e-pro" bind:value={editing.proration}><option value="full">forfait complet</option><option value="calendar_days">prorata calendaire</option><option value="scheduled_visits">prorata des passages prévus</option></select></div>
									{/if}
									<div class="field"><label for="e-reason">Motif {editing.from < data.today ? '(obligatoire : date passée)' : '(facultatif)'}</label><input id="e-reason" type="text" bind:value={editing.reason} required={editing.from < data.today} /></div>
								</div>
								<label class="check"><input type="checkbox" bind:checked={editing.free} /> Passage offert (0 €)</label>
								<div class="row"><button class="btn primary" type="submit">Enregistrer</button><button class="btn" type="button" onclick={() => (editing = null)}>Annuler</button></div>
							</form>
						</td></tr>
					{/if}
				{/each}
			</tbody>
		</table>
		</div>
	{/if}
</section>

<div class="cols block">
	<section class="panel">
		<h2>Prochains passages</h2>
		{#if data.upcoming.length === 0}
			<p class="muted">Aucun passage dans les 8 prochaines semaines.</p>
		{:else}
			<ul class="plain">
				{#each data.upcoming as v (v.key)}
					<li>
						<span class="cap">{formatDateFr(v.date)}</span>
						{#if v.moved}<span class="tag warn">déplacé du {v.originalDate}</span>{/if}
						{#if v.locked}<span class="tag">verrouillé</span>{/if}
						<span class="acts">
							{#if v.moved}<button class="btn small ghost" onclick={() => clearEx(v.contractId, v.originalDate)}>Annuler le déplacement</button>
							{:else}
								<button class="btn small ghost" onclick={() => skip(v.contractId, v.date)}>Annuler ce passage</button>
								<button class="btn small ghost" onclick={() => moveTo(v.contractId, v.date)}>Déplacer</button>
							{/if}
						</span>
					</li>
				{/each}
			</ul>
		{/if}
		{#if data.exceptions.some((e) => e.kind === 'skip')}
			<h3>Exceptions</h3>
			<ul class="plain small">
				{#each data.exceptions.filter((e) => e.kind === 'skip') as e (e.contract_id + e.date)}
					<li>{formatDateFr(e.date)} : pas de passage <button class="btn small ghost" onclick={() => clearEx(e.contract_id, e.date)}>Rétablir</button></li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="panel">
		<h2>Passages faits</h2>
		{#if data.toRecord.length > 0}
			<p class="small">À relever :</p>
			<ul class="plain">
				{#each data.toRecord as t (t.contractId + t.date)}
					<li><span class="cap">{formatDateFr(t.date)}</span> <button class="btn small" onclick={() => startRecord(t)}>Marquer comme fait</button></li>
				{/each}
			</ul>
		{/if}
		{#if recording}
			<form class="record" onsubmit={saveRecord}>
				<h3>Relevé du {formatDateFr(recording.date)}</h3>
				<div class="grid-2">
					<div class="field"><label for="rm">Temps réel sur place</label><div class="unit-input"><input id="rm" type="number" min="0" bind:value={recording.minutes} /><span class="unit">min</span></div></div>
					<div class="field"><label for="rk">Km réels pour ce passage</label><div class="unit-input"><input id="rk" type="number" min="0" step="0.1" bind:value={recording.km} /><span class="unit">km</span></div></div>
					<MoneyInput id="rs" label="Fournitures utilisées" bind:cents={recording.supplies} allowEmpty />
					<MoneyInput id="ro" label="Autres frais (parking…)" bind:cents={recording.other} />
					<MoneyInput id="rr" label="Recette HT" bind:cents={recording.revenue} />
				</div>
				<div class="field"><label for="rn">Note</label><input id="rn" type="text" bind:value={recording.note} /></div>
				<div class="row"><button class="btn primary" type="submit">Enregistrer le relevé</button><button class="btn" type="button" onclick={() => (recording = null)}>Annuler</button></div>
			</form>
		{/if}
		{#if data.past.length === 0}
			<p class="muted small">Aucun passage relevé.</p>
		{:else}
			<div class="table-scroll">
			<table class="data small">
				<thead><tr><th>Date</th><th class="r">Prévu</th><th class="r">Réel</th><th class="r">Recette</th></tr></thead>
				<tbody>
					{#each data.past as p (p.id)}
						<tr>
							<td>{p.date}{#if p.status === 'cancelled'}{' '}(annulé){/if}</td>
							<td class="r num">{p.est_minutes ?? '–'} min</td>
							<td class="r num">{p.actual_minutes ?? '–'} min</td>
							<td class="r num">{p.actual_revenue_cents != null ? formatEur(p.actual_revenue_cents as number) : '–'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
			</div>
		{/if}
	</section>
</div>

{#if !data.site.archived_at}
	<p class="block"><button class="btn danger" onclick={archive}>Archiver ce site</button></p>
{/if}

<style>
	.head h1 {
		margin: 0;
	}
	.head .btn {
		margin-left: auto;
	}
	.cols {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr));
		gap: 1rem;
	}
	.block {
		margin-top: 1rem;
	}
	.plain {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.plain li {
		padding: 0.35rem 0;
		border-bottom: 1px solid var(--line);
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: center;
	}
	.acts {
		margin-left: auto;
	}
	.add,
	.record {
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-m);
		padding: 1rem;
		margin: 0.75rem 0;
	}
	.pre {
		white-space: pre-wrap;
	}
	.row h2 {
		margin: 0;
	}
	h2.inline {
		display: inline;
		font-size: var(--step-1);
	}
</style>
