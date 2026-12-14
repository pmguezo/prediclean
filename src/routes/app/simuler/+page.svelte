<script lang="ts">
	import { untrack } from 'svelte';
	import AddressInput, { type PickedAddress } from '#lib/components/AddressInput.svelte';
	import TimeInput from '#lib/components/TimeInput.svelte';
	import MoneyInput from '#lib/components/MoneyInput.svelte';
	import RouteMap, { type MapLeg, type MapStop } from '#lib/components/RouteMap.svelte';
	import QuotePanel from '#lib/components/QuotePanel.svelte';
	import { addDays, formatDateFr, minutesToHHMM, startOfWeek, todayParis, WEEKDAY_LABELS } from '#lib/domain/dates.ts';
	import { formatEur, formatKm, formatSignedMinutes } from '#lib/domain/money.ts';
	import type { OptionView, SimResult } from '#lib/server/simulate.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const init = untrack(() => data);
	const today = todayParis();
	type Source = 'site' | 'address' | 'prospect';
	let source = $state<Source>(init.prospect ? 'prospect' : init.preset.lat !== null ? 'address' : 'site');
	let siteId = $state<number | null>(init.preset.site ?? init.prospect?.site_id ?? init.sites.find((s) => !s.active)?.id ?? init.sites[0]?.id ?? null);
	let addr = $state<PickedAddress | null>(
		init.preset.lat !== null && init.preset.lng !== null ? { label: init.preset.label ?? 'Point choisi', lat: init.preset.lat, lng: init.preset.lng, status: 'ok' } : null
	);
	let duration = $state(60);
	let specEstimate = $state.raw<null | { low: number; high: number; typical: number }>(null);
	$effect(() => {
		const id = source === 'site' ? siteId : null;
		specEstimate = null;
		if (!id) return;
		fetch(`/api/sites/${id}/spec`)
			.then((r) => (r.ok ? r.json() : null))
			.then((j) => {
				if (j && j.estimate.typical > 0) specEstimate = j.estimate;
			})
			.catch(() => {});
	});
	let windowStart = $state(7 * 60);
	let windowEnd = $state(19 * 60);
	let fixed = $state(false);
	let fixedStart = $state(9 * 60);
	let supplies = $state<number | null>(init.settings.defaultSuppliesCents);
	let parking = $state<number | null>(0);
	let period = $state<'next' | 'this' | 'day' | 'two'>('next');
	let day = $state(addDays(today, 1));
	let onlyDays = $state<number[]>([]);
	let rankBy = $state<'cost' | 'driving' | 'time'>('cost');
	let scenarioId = $state<number | null>(init.preset.scenario);
	let brief = $state('');
	let aiProposal = $state.raw<null | { durationMin: number | null; weekdays: number[]; intervalWeeks: number | null; windowStart: number | null; windowEnd: number | null; fixedStart: number | null; notes: string; model: string }>(null);
	let aiMsg = $state('');
	let aiBusy = $state(false);
	async function extract() {
		aiBusy = true;
		aiMsg = '';
		aiProposal = null;
		try {
			const res = await fetch('/api/ai/extract', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ brief }) });
			const j = await res.json();
			if (!res.ok) aiMsg = j.unavailable ?? j.message ?? 'Assistance indisponible';
			else aiProposal = j;
		} catch {
			aiMsg = 'Assistance indisponible. Remplissez les champs à la main.';
		} finally {
			aiBusy = false;
		}
	}
	function applyProposal() {
		const p = aiProposal;
		if (!p) return;
		if (p.durationMin) duration = p.durationMin;
		if (p.windowStart !== null) windowStart = p.windowStart;
		if (p.windowEnd !== null) windowEnd = p.windowEnd;
		if (p.fixedStart !== null) {
			fixed = true;
			fixedStart = p.fixedStart;
		}
		if (p.weekdays.length) onlyDays = p.weekdays;
		aiProposal = null;
		aiMsg = 'Proposition appliquée : vérifiez les champs avant de lancer la recherche.';
	}

	let loading = $state(false);
	let error = $state('');
	let sim = $state.raw<SimResult | null>(null);
	let selectedId = $state<string | null>(null);
	let lastRequest = $state.raw<Record<string, unknown> | null>(null);
	let applied = $state<string>('');

	const range = $derived.by(() => {
		const monday = startOfWeek(today);
		if (period === 'this') return { from: today, to: addDays(monday, 6) };
		if (period === 'next') return { from: addDays(monday, 7), to: addDays(monday, 13) };
		if (period === 'two') return { from: today, to: addDays(today, 13) };
		return { from: day, to: day };
	});
	const selected = $derived(sim?.options.find((o) => o.id === selectedId) ?? sim?.options[0] ?? null);
	const site = $derived(data.sites.find((s) => s.id === siteId));
	const targetInfo = $derived.by(() => {
		if (!sim) return null;
		if (source === 'site' && site) return { siteId: site.id, prospectId: null, label: site.name, address: site.address, lat: sim.target.lat, lng: sim.target.lng, buyer: site.customer_name, needsSite: false };
		if (source === 'prospect' && data.prospect)
			return {
				siteId: data.prospect.site_id,
				prospectId: data.prospect.id,
				label: data.prospect.title,
				address: data.prospect.address ?? data.prospect.title,
				lat: sim.target.lat,
				lng: sim.target.lng,
				buyer: data.prospect.buyer,
				needsSite: !data.prospect.site_id
			};
		return { siteId: null, prospectId: null, label: addr?.label ?? 'Nouveau chantier', address: addr?.label ?? '', lat: sim.target.lat, lng: sim.target.lng, buyer: null, needsSite: true };
	});

	function toggleDay(d: number) {
		onlyDays = onlyDays.includes(d) ? onlyDays.filter((x) => x !== d) : [...onlyDays, d];
	}

	function buildRequest() {
		const target =
			source === 'site'
				? { siteId }
				: source === 'prospect' && data.prospect
					? data.prospect.site_id
						? { siteId: data.prospect.site_id }
						: { target: { lat: data.prospect.lat, lng: data.prospect.lng, label: data.prospect.title } }
					: { target: addr ? { lat: addr.lat, lng: addr.lng, label: addr.label } : null };
		return {
			...target,
			durationMin: Number(duration),
			windowStart,
			windowEnd,
			fixedStart: fixed ? fixedStart : null,
			from: range.from,
			to: range.to,
			weekdays: onlyDays.length ? onlyDays : null,
			scenarioId,
			suppliesCents: supplies,
			parkingCents: parking ?? 0,
			rankBy
		};
	}

	async function run(keepSelection = false) {
		error = '';
		applied = '';
		loading = true;
		const req = buildRequest();
		try {
			const res = await fetch('/api/simulate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req) });
			const j = await res.json();
			if (!res.ok) {
				error = j.message ?? 'Simulation impossible';
				return;
			}
			sim = j;
			lastRequest = req;
			if (!keepSelection || !j.options.some((o: OptionView) => o.id === selectedId)) selectedId = j.options[0]?.id ?? null;
		} catch {
			error = 'Le serveur ne répond pas.';
		} finally {
			loading = false;
		}
	}

	function submit(e: SubmitEvent) {
		e.preventDefault();
		run();
	}

	function mapData(o: OptionView | null): { stops: MapStop[]; legs: MapLeg[] } {
		if (!o) return { stops: [], legs: [] };
		const stops: MapStop[] = [];
		const home = o.proposed.legs[0];
		if (home) stops.push({ id: 'home', label: home.fromLabel || 'Départ', lat: home.fromLat, lng: home.fromLng, order: null, kind: 'home' });
		let n = 0;
		for (const s of o.proposed.stops) {
			if (s.kind !== 'visit' || s.lat === null || s.lng === null) continue;
			n++;
			stops.push({ id: s.id, label: s.label, lat: s.lat, lng: s.lng, order: n, kind: s.proposed ? 'proposed' : 'visit', time: `${minutesToHHMM(s.start)}–${minutesToHHMM(s.end)}` });
		}
		const newKeys = new Set(o.newLegs.map((l) => l.fromKey + '>' + l.toKey));
		const legs: MapLeg[] = o.proposed.legs.map((l) => ({
			from: [l.fromLat, l.fromLng],
			to: [l.toLat, l.toLng],
			kind: newKeys.has(l.fromKey + '>' + l.toKey) ? 'new' : 'base',
			uncertain: l.uncertain,
			label: `${Math.round(l.minutes)} min · ${formatKm(l.meters)}${l.uncertain ? ' (estimé)' : ''}`
		}));
		if (o.displaced) legs.push({ from: [o.displaced.fromLat, o.displaced.fromLng], to: [o.displaced.toLat, o.displaced.toLng], kind: 'displaced', label: 'Trajet remplacé' });
		return { stops, legs };
	}
	const md = $derived(mapData(selected));
	const top3 = $derived(sim?.options.slice(0, 3) ?? []);
</script>

<svelte:head><title>Simuler un devis · Prediclean</title></svelte:head>

<h1>Simuler un devis</h1>
<p class="muted lead">Choisissez un chantier : Prediclean cherche où il s’insère dans votre tournée, le détour qu’il ajoute et le prix en dessous duquel il ne faut pas descendre.</p>

<div class="layout">
	<form class="panel form" onsubmit={submit}>
		<fieldset class="src">
			<legend>Pour quel chantier ?</legend>
			<label><input type="radio" bind:group={source} value="site" /> Un site enregistré</label>
			{#if data.prospect}<label><input type="radio" bind:group={source} value="prospect" /> Le prospect choisi sur la carte</label>{/if}
			<label><input type="radio" bind:group={source} value="address" /> Une nouvelle adresse</label>
		</fieldset>
		{#if source === 'site'}
			{#if data.sites.length === 0}
				<p class="notice small">Aucun site enregistré. Choisissez « Une nouvelle adresse » ou <a href="/app/clients/nouveau">ajoutez un site</a>.</p>
			{:else}
				<div class="field">
					<label for="site">Site</label>
					<select id="site" bind:value={siteId}>
						{#each data.sites as s (s.id)}<option value={s.id}>{s.name}{s.active ? ' (déjà dans la tournée)' : ''}{s.lat === null ? ' : non localisé' : ''}</option>{/each}
					</select>
				</div>
			{/if}
		{:else if source === 'prospect' && data.prospect}
			<p><strong>{data.prospect.title}</strong><br /><span class="small muted">{data.prospect.address ?? ''}</span></p>
		{:else}
			<AddressInput id="sim-addr" label="Adresse du chantier" bind:value={addr} />
		{/if}

		<details class="ai">
			<summary class="small">Remplir depuis un descriptif (assistance IA)</summary>
			<div class="field">
				<label for="brief">Descriptif du chantier</label>
				<span class="hint">Ex. « Entretien hall et escaliers, 2 h le mardi matin, accès entre 8 h et 11 h ». N’y mettez ni nom ni coordonnées.</span>
				<textarea id="brief" rows="3" bind:value={brief}></textarea>
			</div>
			<button class="btn small" type="button" onclick={extract} disabled={aiBusy || !brief.trim()}>{aiBusy ? 'Analyse…' : 'Proposer les champs'}</button>
			{#if aiMsg}<p class="small" role="status">{aiMsg}</p>{/if}
			{#if aiProposal}
				<div class="notice small">
					<p><strong>Proposition à vérifier</strong> ({aiProposal.model})</p>
					<ul>
						<li>Durée : {aiProposal.durationMin ?? 'non trouvée'}{aiProposal.durationMin ? ' min' : ''}</li>
						<li>Jours : {aiProposal.weekdays.map((d) => WEEKDAY_LABELS[d - 1]).join(', ') || 'non trouvés'}</li>
						<li>Accès : {aiProposal.windowStart !== null ? minutesToHHMM(aiProposal.windowStart) : '?'} – {aiProposal.windowEnd !== null ? minutesToHHMM(aiProposal.windowEnd) : '?'}</li>
						<li>Heure imposée : {aiProposal.fixedStart !== null ? minutesToHHMM(aiProposal.fixedStart) : 'aucune'}</li>
						{#if aiProposal.notes}<li>Remarques : {aiProposal.notes}</li>{/if}
					</ul>
					<button class="btn small primary" type="button" onclick={applyProposal}>Appliquer</button>
					<button class="btn small" type="button" onclick={() => (aiProposal = null)}>Ignorer</button>
				</div>
			{/if}
		</details>
		<div class="grid-2">
			<div class="field">
				<label for="dur">Durée sur place</label>
				<div class="unit-input"><input id="dur" type="number" min="5" max="720" step="5" bind:value={duration} /><span class="unit">min</span></div>
				{#if specEstimate}
					<p class="small">Cahier des charges : {specEstimate.low} à {specEstimate.high} min. <button type="button" class="btn small ghost" onclick={() => (duration = specEstimate!.typical)}>Utiliser {specEstimate.typical} min</button></p>
				{/if}
			</div>
			<MoneyInput id="sim-sup" label="Fournitures par passage" unit="€ HT" bind:cents={supplies} />
		</div>
		<div class="grid-2">
			<TimeInput id="ws" label="Accès possible dès" bind:minutes={windowStart} />
			<TimeInput id="we" label="Fini avant" bind:minutes={windowEnd} />
		</div>
		<label class="check"><input type="checkbox" bind:checked={fixed} /> Le client impose une heure</label>
		{#if fixed}<TimeInput id="fx" label="Heure imposée" bind:minutes={fixedStart} />{/if}
		<MoneyInput id="sim-park" label="Parking, péage par passage" unit="€" bind:cents={parking} />

		<div class="field">
			<label for="period">Quand ?</label>
			<select id="period" bind:value={period}>
				<option value="next">La semaine prochaine</option>
				<option value="this">Le reste de cette semaine</option>
				<option value="two">Les 14 prochains jours</option>
				<option value="day">Un jour précis</option>
			</select>
		</div>
		{#if period === 'day'}<div class="field"><label for="day">Jour</label><input id="day" type="date" bind:value={day} /></div>{/if}
		{#if period !== 'day'}
			<fieldset class="days">
				<legend class="small">Seulement certains jours (facultatif)</legend>
				{#each WEEKDAY_LABELS as d, i (d)}
					{#if data.settings.workingDays.includes(i + 1)}
						<label class="day"><input type="checkbox" checked={onlyDays.includes(i + 1)} onchange={() => toggleDay(i + 1)} /> {d}</label>
					{/if}
				{/each}
			</fieldset>
		{/if}
		<div class="grid-2">
			<div class="field">
				<label for="rank">Classer par</label>
				<select id="rank" bind:value={rankBy}>
					<option value="cost">Prix minimum le plus bas</option>
					<option value="driving">Moins de route en plus</option>
					<option value="time">Moins de temps à réserver</option>
				</select>
			</div>
			{#if data.scenarios.length > 0}
				<div class="field">
					<label for="scn">Partir de</label>
					<select id="scn" bind:value={scenarioId}>
						<option value={null}>Ma tournée confirmée</option>
						{#each data.scenarios as s (s.id)}<option value={s.id}>Scénario : {s.name}</option>{/each}
					</select>
				</div>
			{/if}
		</div>
		<button class="btn primary wide" type="submit" disabled={loading}>{loading ? 'Calcul des trajets…' : 'Trouver les créneaux'}</button>
		{#if error}<p class="notice danger small" role="alert" style="margin-top:0.75rem">{error}</p>{/if}
	</form>

	<div class="results">
		{#if !sim}
			<div class="panel empty">
				<p>Les créneaux possibles s’afficheront ici, du meilleur au moins bon, avec la route ajoutée et le prix minimum de chacun.</p>
			</div>
		{:else}
			{#each sim.provider.messages as m, i (i)}<p class="notice warn small">{m}</p>{/each}
			{#if sim.options.length === 0}
				<div class="panel nofit" role="alert">
					<h2>Aucun créneau ne convient</h2>
					{#each sim.noFit.slice(0, 5) as n, i (i)}
						<p>{#if n.date}<strong class="cap">{formatDateFr(n.date)}</strong> :{' '}{/if}{n.message}</p>
					{/each}
					<p class="small">Essayez d’élargir le créneau d’accès, de raccourcir la durée, de choisir une autre semaine ou de modifier vos horaires dans les réglages.</p>
				</div>
			{:else}
				<h2 class="visually-hidden">Créneaux possibles</h2>
				<div class="compare" role="radiogroup" aria-label="Créneaux possibles">
					{#each top3 as o, i (o.id)}
						<button
							class="opt"
							role="radio"
							aria-checked={selected?.id === o.id}
							onclick={() => (selectedId = o.id)}
						>
							<span class="rank">{i === 0 ? 'Meilleur créneau' : `Option ${i + 1}`}</span>
							<strong class="cap">{formatDateFr(o.date, { weekday: 'long', day: 'numeric', month: 'short' })}</strong>
							{#if data.teamSize > 1}<span class="small">tournée de {o.workerName}</span>{/if}
							<span class="num">{minutesToHHMM(o.start)} – {minutesToHHMM(o.end)}</span>
							<span class="small">entre {o.prevLabel} et {o.nextLabel}</span>
							<span class="num">{formatSignedMinutes(o.deltaTravelMin)} de route, {o.deltaMeters >= 0 ? '+' : '−'}{formatKm(Math.abs(o.deltaMeters))}</span>
							<span class="num">{formatSignedMinutes(o.deltaCommittedMin)} à réserver</span>
							<span class="floor num">min. {formatEur(o.floor.floorCents)} HT</span>
							{#if o.uncertain}<span class="tag warn">trajet estimé</span>{/if}
						</button>
					{/each}
				</div>
				{#if sim.options.length > 3}
					<details class="more">
						<summary class="small">Autres créneaux possibles ({sim.options.length - 3})</summary>
						<ul>
							{#each sim.options.slice(3) as o (o.id)}
								<li><button class="btn small ghost other" onclick={() => (selectedId = o.id)}><span class="cap">{formatDateFr(o.date)}</span> {minutesToHHMM(o.start)}, entre {o.prevLabel} et {o.nextLabel} · {formatSignedMinutes(o.deltaTravelMin)} · min. {formatEur(o.floor.floorCents)}</button></li>
							{/each}
						</ul>
					</details>
				{/if}
				<p class="small muted">{sim.considered} emplacements testés dans vos journées. {#if sim.skippedDays.length > 0}{' '}Jours écartés : {sim.skippedDays.map((d) => `${d.date} (${d.reason})`).join(', ')}.{/if}</p>

				{#if selected}
					<div class="panel map-wrap">
						<RouteMap stops={md.stops} legs={md.legs} center={[sim.target.lat, sim.target.lng]} height="340px" label="Tournée du jour avec le nouveau chantier" />
						<ol class="steps small">
							{#each selected.proposed.stops as s (s.id)}
								<li class:prop={s.proposed} class:brk={s.kind === 'break'}>
									<span class="num">{minutesToHHMM(s.start)}–{minutesToHHMM(s.end)}</span>
									{s.label}
									{#if s.waitMin > 0 && s.kind === 'visit'}<span class="muted">(attente {Math.round(s.waitMin)} min)</span>{/if}
									{#if s.locked}<span class="tag">fixe</span>{/if}
								</li>
							{/each}
						</ol>
					</div>
					<div class="panel">
						{#key selected.id + JSON.stringify(sim.assumptions)}
							<QuotePanel
								existingQuote={data.devis}
								option={selected}
								{sim}
								request={lastRequest ?? {}}
								target={targetInfo!}
								scenarios={data.scenarios}
								onresimulate={() => run(true)}
								onapplied={(r) => (applied = r.mode)}
							/>
						{/key}
						{#if applied === 'scenario'}<p class="small"><a href="/app/pilotage/scenarios">Comparer et gérer dans Scénarios →</a></p>{/if}
						{#if applied === 'confirm'}<p class="small"><a href="/app/tournee?date={selected.date}">Voir la journée</a></p>{/if}
					</div>
				{/if}
			{/if}
		{/if}
	</div>
</div>

<style>
	.lead {
		max-width: 70ch;
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(18rem, 24rem) 1fr;
		gap: 1rem;
		align-items: start;
	}
	@media (max-width: 1000px) {
		.layout {
			grid-template-columns: 1fr;
		}
	}
	.form {
		position: sticky;
		top: 4rem;
	}
	@media (max-width: 1000px) {
		.form {
			position: static;
		}
	}
	.src,
	.days {
		border: 0;
		padding: 0;
		margin: 0 0 0.8rem;
		display: grid;
		gap: 0.3rem;
	}
	.days {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.src legend,
	.days legend {
		font-weight: 650;
		margin-bottom: 0.3rem;
	}
	.src label,
	.check {
		font-weight: 500;
		display: flex;
		gap: 0.4rem;
		align-items: center;
	}
	.check {
		margin-bottom: 0.8rem;
	}
	.day {
		font-weight: 500;
		font-size: var(--step--1);
		display: flex;
		gap: 0.3rem;
		align-items: center;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		padding: 0.2rem 0.55rem;
		text-transform: capitalize;
	}
	.wide {
		width: 100%;
	}
	.ai {
		margin: 0.25rem 0 0.9rem;
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-s);
		padding: 0.5rem 0.7rem;
	}
	.results {
		display: grid;
		gap: 0.9rem;
		min-width: 0;
	}
	.empty {
		color: var(--ink-2);
	}
	.compare {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
		gap: 0.6rem;
	}
	.opt {
		display: grid;
		gap: 0.15rem;
		text-align: left;
		padding: 0.8rem;
		border-radius: var(--radius-m);
		border: 1px solid var(--line-strong);
		background: var(--surface);
		cursor: pointer;
	}
	.opt[aria-checked='true'] {
		border: 2px solid var(--ink);
		box-shadow: inset 0 -5px 0 var(--marker);
	}
	.opt .rank {
		font-size: var(--step--1);
		color: var(--ink-3);
	}
	.opt .floor {
		font-weight: 800;
		font-size: var(--step-1);
		margin-top: 0.25rem;
	}
	.more ul {
		list-style: none;
		padding: 0;
	}
	.map-wrap {
		display: grid;
		grid-template-columns: 1.4fr 1fr;
		gap: 1rem;
	}
	@media (max-width: 760px) {
		.map-wrap {
			grid-template-columns: 1fr;
		}
	}
	.steps {
		margin: 0;
		padding-left: 1.2rem;
		display: grid;
		gap: 0.3rem;
		align-content: start;
	}
	.steps li.prop {
		background: var(--marker-soft);
		font-weight: 700;
		border-radius: 4px;
		padding: 0 0.3rem;
	}
	.steps li.brk {
		color: var(--ink-3);
	}
	.nofit {
		border-left: 6px solid var(--danger);
	}
</style>
