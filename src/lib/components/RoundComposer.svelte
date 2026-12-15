<script lang="ts">
	import { untrack } from 'svelte';
	import AddressInput, { type PickedAddress } from './AddressInput.svelte';
	import MoneyInput from './MoneyInput.svelte';
	import RouteMap, { type MapLeg, type MapStop } from './RouteMap.svelte';
	import { isoWeekday, minutesToHHMM, WEEKDAY_LABELS } from '#lib/domain/dates.ts';
	import { formatKm, formatMinutes } from '#lib/domain/money.ts';
	import type { DraftPreviewResult, DraftStopInput } from '#lib/server/roundcompose.ts';

	interface ExistingSite {
		id: number;
		name: string;
		address: string;
		lat: number | null;
		lng: number | null;
		customer_name: string | null;
	}

	let {
		initialDate,
		sites,
		fallbackCenter,
		initialStop = null,
		workerId = null,
		oncreated,
		onclose
	}: {
		initialDate: string;
		sites: ExistingSite[];
		fallbackCenter: [number, number];
		initialStop?: Omit<DraftStopInput, 'key'> | null;
		workerId?: number | null;
		oncreated: (date: string) => void;
		onclose: () => void;
	} = $props();

	let date = $state(untrack(() => initialDate));
	let recurrence = $state<'once' | 'weekly' | 'biweekly'>('weekly');
	let weekdays = $state<number[]>(untrack(() => [isoWeekday(initialDate)]));
	let includeExisting = $state(true);

	let stops = $state<DraftStopInput[]>(
		untrack(() => (initialStop ? [{ ...initialStop, key: 's1' }] : []))
	);

	// quick-add stop form
	let addMode = $state<'address' | 'site'>(untrack(() => (sites.length > 0 && !initialStop ? 'site' : 'address')));
	let pickedSiteId = $state<number | null>(untrack(() => sites[0]?.id ?? null));
	let addr = $state<PickedAddress | null>(null);
	let stopLabel = $state('');
	let durationMin = $state(60);
	let priceCents = $state<number | null>(null);
	let showPrice = $state(false);
	let seq = 2;

	let preview = $state.raw<DraftPreviewResult | null>(null);
	let loading = $state(false);
	let saving = $state(false);
	let err = $state('');

	const DURATIONS = [30, 45, 60, 90, 120];

	function onDateChange() {
		if (recurrence !== 'once') {
			const wd = isoWeekday(date);
			if (!weekdays.includes(wd)) weekdays = [wd];
		}
	}

	function toggleWeekday(d: number) {
		if (weekdays.includes(d)) {
			if (weekdays.length > 1) weekdays = weekdays.filter((x) => x !== d);
		} else {
			weekdays = [...weekdays, d].sort();
		}
	}

	function addFromAddress() {
		err = '';
		if (!addr) {
			err = 'Choisissez une adresse dans la liste proposée.';
			return;
		}
		const label = stopLabel.trim() || addr.label.split(',')[0] || addr.label;
		stops = [
			...stops,
			{
				key: `s${seq++}`,
				label,
				address: addr.label,
				lat: addr.lat,
				lng: addr.lng,
				durationMin,
				priceCents: showPrice ? priceCents : null
			}
		];
		addr = null;
		stopLabel = '';
		priceCents = null;
	}

	function addFromSite() {
		err = '';
		const s = sites.find((x) => x.id === pickedSiteId);
		if (!s || s.lat === null || s.lng === null) {
			err = 'Choisissez un site localisé.';
			return;
		}
		stops = [
			...stops,
			{
				key: `s${seq++}`,
				siteId: s.id,
				label: s.name,
				address: s.address,
				lat: s.lat,
				lng: s.lng,
				durationMin,
				priceCents: showPrice ? priceCents : null
			}
		];
		priceCents = null;
	}

	function move(idx: number, dir: -1 | 1) {
		const target = idx + dir;
		if (target < 0 || target >= stops.length) return;
		const copy = [...stops];
		const [item] = copy.splice(idx, 1);
		copy.splice(target, 0, item);
		stops = copy;
	}

	function removeStop(key: string) {
		stops = stops.filter((s) => s.key !== key);
	}

	function adjustDuration(key: string, delta: number) {
		stops = stops.map((s) => (s.key === key ? { ...s, durationMin: Math.max(15, Math.min(480, s.durationMin + delta)) } : s));
	}

	let timer: ReturnType<typeof setTimeout> | null = null;
	async function refreshPreview(optimize = false) {
		if (stops.length === 0) {
			preview = null;
			return;
		}
		loading = true;
		err = '';
		try {
			const r = await fetch('/api/round/draft-preview', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ date, stops, includeExisting, optimize, workerId })
			});
			const j = await r.json();
			if (!r.ok) {
				err = j.message ?? 'Calcul impossible';
				return;
			}
			preview = j;
			if (optimize && j.optimizedKeys) {
				const byKey = new Map(stops.map((s) => [s.key, s]));
				const reordered = (j.optimizedKeys as string[]).map((k) => byKey.get(k)).filter((x): x is DraftStopInput => Boolean(x));
				if (reordered.length === stops.length) stops = reordered;
			}
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		const sig = JSON.stringify({ date, includeExisting, workerId, stops: stops.map((s) => [s.key, s.lat, s.lng, s.durationMin, s.fixedStart]) });
		void sig;
		if (timer) clearTimeout(timer);
		if (stops.length === 0) {
			preview = null;
			return;
		}
		timer = setTimeout(() => {
			untrack(() => refreshPreview(false));
		}, 220);
	});

	const timingByKey = $derived(new Map((preview?.items ?? []).filter((i) => i.draft).map((i) => [i.key, i])));

	const mapData = $derived.by((): { stops: MapStop[]; legs: MapLeg[] } => {
		if (!preview) {
			return {
				stops: stops.map((s, i) => ({ id: s.key, label: s.label, lat: s.lat, lng: s.lng, order: i + 1, kind: 'proposed' })),
				legs: []
			};
		}
		const ms: MapStop[] = [{ id: 'home', label: preview.home.label, lat: preview.home.lat, lng: preview.home.lng, order: null, kind: 'home' }];
		const legs: MapLeg[] = [];
		let prev: [number, number] = [preview.home.lat, preview.home.lng];
		let n = 0;
		for (const it of preview.items) {
			if (it.kind !== 'visit' || it.lat === null || it.lng === null) continue;
			n++;
			ms.push({
				id: it.key,
				label: it.label,
				lat: it.lat,
				lng: it.lng,
				order: n,
				kind: it.draft ? 'proposed' : 'visit',
				time: `${minutesToHHMM(it.start)}–${minutesToHHMM(it.end)}`
			});
			if (it.legIn && it.legIn.minutes > 0) {
				legs.push({ from: prev, to: [it.lat, it.lng], kind: it.draft ? 'new' : 'base', uncertain: it.legIn.uncertain, label: `${Math.round(it.legIn.minutes)} min · ${formatKm(it.legIn.meters)}` });
			}
			prev = [it.lat, it.lng];
		}
		if (preview.legOut) {
			legs.push({ from: prev, to: [preview.end.lat, preview.end.lng], kind: 'base', uncertain: preview.legOut.uncertain, label: `Retour ${Math.round(preview.legOut.minutes)} min` });
		}
		return { stops: ms, legs };
	});

	async function commit() {
		if (!stops.length || saving) return;
		saving = true;
		err = '';
		try {
			const r = await fetch('/api/round/compose', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ date, recurrence, weekdays, stops, workerId })
			});
			const j = await r.json();
			if (!r.ok) {
				err = j.message ?? 'Enregistrement impossible';
				return;
			}
			oncreated(j.date);
		} finally {
			saving = false;
		}
	}
</script>

<section class="composer panel" aria-labelledby="rc-title">
	<header class="head">
		<div>
			<h2 id="rc-title">Composer une tournée à la volée</h2>
			<p class="small muted">Empilez vos arrêts, ajustez l’ordre ou optimisez le trajet en un clic, puis enregistrez.</p>
		</div>
		<button class="btn small ghost" type="button" onclick={onclose}>Fermer</button>
	</header>

	<div class="when row">
		<div class="field">
			<label for="rc-date">Date de départ</label>
			<input id="rc-date" type="date" bind:value={date} onchange={onDateChange} />
		</div>
		<div class="field">
			<span class="lbl">Fréquence</span>
			<div class="seg" role="group" aria-label="Fréquence">
				<button type="button" class="btn small" aria-pressed={recurrence === 'weekly'} onclick={() => (recurrence = 'weekly')}>Chaque semaine</button>
				<button type="button" class="btn small" aria-pressed={recurrence === 'biweekly'} onclick={() => (recurrence = 'biweekly')}>1 sem. sur 2</button>
				<button type="button" class="btn small" aria-pressed={recurrence === 'once'} onclick={() => (recurrence = 'once')}>Une seule fois</button>
			</div>
		</div>
		{#if recurrence !== 'once'}
			<div class="field">
				<span class="lbl">Jours</span>
				<div class="days">
					{#each WEEKDAY_LABELS as label, i (label)}
						<button type="button" class="day-pill" aria-pressed={weekdays.includes(i + 1)} onclick={() => toggleWeekday(i + 1)}>{label.slice(0, 3)}</button>
					{/each}
				</div>
			</div>
		{/if}
	</div>

	<div class="body">
		<div class="left">
			<div class="add-box">
				<div class="row mode-bar">
					<strong>Ajouter un arrêt</strong>
					{#if sites.length > 0}
						<div class="seg" role="group" aria-label="Source de l’arrêt">
							<button type="button" class="btn small" aria-pressed={addMode === 'address'} onclick={() => (addMode = 'address')}>Nouvelle adresse</button>
							<button type="button" class="btn small" aria-pressed={addMode === 'site'} onclick={() => (addMode = 'site')}>Site existant</button>
						</div>
					{/if}
				</div>

				{#if addMode === 'site' && sites.length > 0}
					<div class="field">
						<label for="rc-site">Site</label>
						<select id="rc-site" bind:value={pickedSiteId}>
							{#each sites as s (s.id)}
								<option value={s.id}>{s.name}{s.customer_name ? ` (${s.customer_name})` : ''} — {s.address}</option>
							{/each}
						</select>
					</div>
				{:else}
					<AddressInput
						id="rc-addr"
						label="Adresse"
						bind:value={addr}
						onpick={(a) => {
							if (!stopLabel) stopLabel = a.label.split(',')[0] ?? '';
						}}
					/>
					<div class="field">
						<label for="rc-name">Nom court (facultatif)</label>
						<input id="rc-name" type="text" bind:value={stopLabel} placeholder="Ex. Résidence Les Tilleuls" />
					</div>
				{/if}

				<div class="dur-row">
					<span class="small"><strong>Durée :</strong></span>
					{#each DURATIONS as d (d)}
						<button type="button" class="pill" aria-pressed={durationMin === d} onclick={() => (durationMin = d)}>{d >= 60 ? `${d / 60} h`.replace('.5 h', ' h 30') : `${d} min`}</button>
					{/each}
					<label class="custom-dur small"><input type="number" min="5" max="480" step="5" bind:value={durationMin} aria-label="Durée en minutes" /> min</label>
				</div>

				<div class="row add-foot">
					<label class="small check"><input type="checkbox" bind:checked={showPrice} /> Indiquer un prix HT</label>
					{#if showPrice}
						<div class="inline-price"><MoneyInput id="rc-price" label="Prix HT / passage" bind:cents={priceCents} allowEmpty /></div>
					{/if}
					<button
						type="button"
						class="btn primary small"
						onclick={addMode === 'site' && sites.length > 0 ? addFromSite : addFromAddress}
					>
						+ Ajouter cet arrêt
					</button>
				</div>
			</div>

			{#if err}<p class="notice danger small" role="alert">{err}</p>{/if}

			<div class="stops-list">
				<div class="row list-head">
					<h3>Arrêts de la tournée ({stops.length})</h3>
					{#if preview?.savedTravelMin && preview.savedTravelMin > 0.5}
						<button type="button" class="btn small ok-btn" onclick={() => refreshPreview(true)}>
							Optimiser l’ordre (−{Math.round(preview.savedTravelMin)} min)
						</button>
					{/if}
				</div>
				{#if stops.length === 0}
					<p class="muted small">Aucun arrêt ajouté pour l’instant. Saisissez une adresse ou choisissez un site ci-dessus.</p>
				{:else}
					<ol>
						{#each stops as s, i (s.key)}
							{@const t = timingByKey.get(s.key)}
							<li>
								<span class="badge">{i + 1}</span>
								<div class="info">
									<strong>{s.label}</strong>
									<span class="small muted">{s.address}</span>
									{#if t}
										<span class="small num time">
											{minutesToHHMM(t.start)}–{minutesToHHMM(t.end)}
											{#if t.legIn && t.legIn.minutes > 0}· trajet {Math.round(t.legIn.minutes)} min ({formatKm(t.legIn.meters)}){/if}
										</span>
									{/if}
								</div>
								<div class="ctrls">
									<button type="button" class="btn small ghost" title="−15 min" onclick={() => adjustDuration(s.key, -15)}>−15</button>
									<span class="small num">{s.durationMin}m</span>
									<button type="button" class="btn small ghost" title="+15 min" onclick={() => adjustDuration(s.key, 15)}>+15</button>
									<button type="button" class="btn small ghost" disabled={i === 0} aria-label="Monter" onclick={() => move(i, -1)}>↑</button>
									<button type="button" class="btn small ghost" disabled={i === stops.length - 1} aria-label="Descendre" onclick={() => move(i, 1)}>↓</button>
									<button type="button" class="btn small ghost" aria-label="Retirer" onclick={() => removeStop(s.key)}>✕</button>
								</div>
							</li>
						{/each}
					</ol>
				{/if}
			</div>
		</div>

		<div class="right">
			{#if preview}
				<div class="kpis" aria-busy={loading}>
					<div><span class="small muted">Journée</span><strong class="num">{minutesToHHMM(preview.depart)} – {minutesToHHMM(preview.returnAt)}</strong></div>
					<div><span class="small muted">Sur place</span><strong class="num">{formatMinutes(preview.siteMin)}</strong></div>
					<div><span class="small muted">Route</span><strong class="num">{formatMinutes(preview.travelMin)} · {formatKm(preview.meters)}</strong></div>
				</div>
				{#each preview.conflicts as c, i (i)}
					<p class="notice danger small">{c.message}</p>
				{/each}
			{:else}
				<p class="small muted">L’itinéraire et les temps de route s’afficheront ici dès le premier arrêt.</p>
			{/if}
			<RouteMap stops={mapData.stops} legs={mapData.legs} center={preview ? [preview.home.lat, preview.home.lng] : fallbackCenter} height="290px" label="Aperçu de la tournée en cours de création" />
			<label class="small check" style="margin-top:0.5rem">
				<input type="checkbox" bind:checked={includeExisting} /> Tenir compte des passages déjà prévus ce jour-là
			</label>
			<div class="row commit-row">
				<button type="button" class="btn primary" disabled={stops.length === 0 || saving} onclick={commit}>
					{saving ? 'Enregistrement…' : `Enregistrer cette tournée (${stops.length} arrêt${stops.length > 1 ? 's' : ''})`}
				</button>
				<button type="button" class="btn ghost" onclick={onclose}>Annuler</button>
			</div>
		</div>
	</div>
</section>

<style>
	.composer {
		border: 2px solid var(--eau);
		margin-bottom: 1rem;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.75rem;
		margin-bottom: 0.75rem;
	}
	.head h2 {
		margin: 0;
		font-size: var(--step-1);
	}
	.head p {
		margin: 0.15rem 0 0;
	}
	.when {
		align-items: end;
		padding-bottom: 0.75rem;
		border-bottom: 1px solid var(--line);
		margin-bottom: 0.85rem;
	}
	.when .field {
		margin: 0;
	}
	.lbl {
		display: block;
		font-size: var(--step--1);
		font-weight: 600;
		margin-bottom: 0.25rem;
	}
	.seg [aria-pressed='true'] {
		background: var(--ink);
		color: #fff;
		border-color: var(--ink);
	}
	.days {
		display: flex;
		gap: 0.25rem;
		flex-wrap: wrap;
	}
	.day-pill,
	.pill {
		background: var(--surface);
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		padding: 0.2rem 0.55rem;
		font: inherit;
		font-size: var(--step--1);
		cursor: pointer;
	}
	.day-pill[aria-pressed='true'],
	.pill[aria-pressed='true'] {
		background: var(--eau);
		color: #fff;
		border-color: var(--eau);
	}
	.body {
		display: grid;
		grid-template-columns: minmax(0, 1.25fr) minmax(18rem, 1fr);
		gap: 1rem;
		align-items: start;
	}
	@media (max-width: 960px) {
		.body {
			grid-template-columns: 1fr;
		}
	}
	.add-box {
		background: var(--surface-2);
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: 0.75rem;
		display: grid;
		gap: 0.6rem;
	}
	.mode-bar {
		justify-content: space-between;
	}
	.dur-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
	}
	.custom-dur input {
		width: 4.2rem;
		padding: 0.2rem 0.35rem;
	}
	.add-foot {
		justify-content: space-between;
		align-items: center;
	}
	.inline-price {
		max-width: 11rem;
	}
	.check {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-weight: 500;
	}
	.stops-list {
		margin-top: 0.85rem;
	}
	.list-head {
		justify-content: space-between;
		margin-bottom: 0.4rem;
	}
	.list-head h3 {
		margin: 0;
		font-size: var(--step-0);
	}
	.ok-btn {
		background: var(--marker);
		border-color: var(--marker);
		color: var(--ink);
		font-weight: 700;
	}
	.stops-list ol {
		list-style: none;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 0.4rem;
	}
	.stops-list li {
		display: grid;
		grid-template-columns: auto 1fr auto;
		gap: 0.55rem;
		align-items: center;
		padding: 0.5rem 0.6rem;
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		background: var(--surface);
	}
	.badge {
		width: 1.65rem;
		height: 1.65rem;
		border-radius: 50%;
		background: var(--eau);
		color: #fff;
		font-weight: 700;
		font-size: var(--step--1);
		display: grid;
		place-items: center;
	}
	.info {
		display: grid;
		min-width: 0;
	}
	.time {
		color: var(--eau-strong);
		font-weight: 600;
	}
	.ctrls {
		display: flex;
		align-items: center;
		gap: 0.15rem;
		flex-wrap: wrap;
	}
	.kpis {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.5rem;
		margin-bottom: 0.6rem;
		padding: 0.55rem 0.7rem;
		background: var(--eau-soft);
		border-radius: var(--radius-s);
	}
	.kpis div {
		display: grid;
	}
	.commit-row {
		margin-top: 0.75rem;
	}
</style>
