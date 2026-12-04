<script lang="ts">
	// Showcase 3: the week calendar and the round on the map, kept in sync. Phone: two tabs; desktop: side by side.
	import type { Map as LMap, LayerGroup } from 'leaflet';
	import LeafletMap from '#lib/components/LeafletMap.svelte';
	import Frame from './Frame.svelte';
	import { landing } from './profile.svelte.ts';
	import { caseFor, week, weekdayLabel } from './cases.ts';
	import { minutesToHHMM } from '#lib/domain/dates.ts';
	import { formatMinutes } from '#lib/domain/money.ts';

	type Leaflet = typeof import('leaflet');
	const profile = $derived(landing.current ?? 'solo');
	const c = $derived(caseFor(profile));
	const days = $derived(week(c));
	const STEPS = $derived([profile === 'solo' ? 'Ma semaine' : profile === 'renfort' ? 'Moi et mes renforts' : 'Les équipes', 'Une journée sur la carte']);
	let step = $state(0);
	let tab = $state<'week' | 'map'>('week');
	let day = $state(2);
	let sel = $state<string | null>(null);
	let only = $state<string | null>(null);
	$effect(() => {
		void landing.epoch;
		step = 0;
		day = 2;
		sel = null;
		// a company: start with one crew, the whole company is one tap away
		only = profile === 'equipe' ? (c.resources[0]?.id ?? null) : null;
	});
	const START = 360;
	const END = 1140;
	const pct = (m: number) => ((Math.max(START, Math.min(END, m)) - START) / (END - START)) * 100;
	const res = $derived(c.resources.filter((r) => r.kind !== 'partner' && (!only || r.id === only)));
	const partner = $derived(c.resources.find((r) => r.kind === 'partner'));
	const partnerVisits = $derived(partner ? c.visits.filter((v) => v.resource === partner.id) : []);
	const today = $derived(days.filter((d) => d.weekday === day && (!only || d.resource.id === only)));
	function pick(id: string, wd: number) {
		sel = id;
		day = wd;
	}

	let map = $state.raw<LMap | null>(null);
	let Lr = $state.raw<Leaflet | null>(null);
	let layer: LayerGroup | null = null;
	function ready(m: LMap, L: Leaflet) {
		map = m;
		Lr = L;
		layer = L.layerGroup().addTo(m);
	}
	$effect(() => {
		if (!map || !Lr || !layer) return;
		const L = Lr;
		layer.clearLayers();
		L.marker([c.home.lat, c.home.lng], { icon: L.divIcon({ className: 'lp-home', html: '<span>⌂</span>', iconSize: [26, 26] }), title: c.home.label, keyboard: false }).addTo(layer);
		const pts: [number, number][] = [[c.home.lat, c.home.lng]];
		for (const d of today) {
			const line: [number, number][] = [[c.home.lat, c.home.lng]];
			d.schedule.items.forEach((it, i) => {
				if (it.stop.kind !== 'visit' || !it.stop.loc) return;
				const ll: [number, number] = [it.stop.loc.lat, it.stop.loc.lng];
				line.push(ll);
				pts.push(ll);
				const on = sel === it.stop.id;
				const mk = L.marker(ll, { icon: L.divIcon({ className: `lp-n${on ? ' on' : ''}`, html: `<span style="background:${d.resource.color}">${i + 1}</span>`, iconSize: on ? [34, 34] : [26, 26] }), title: `${minutesToHHMM(it.start)} ${it.stop.label}` }).addTo(layer!);
				mk.on('click', () => (sel = it.stop.id));
			});
			line.push([c.home.lat, c.home.lng]);
			L.polyline(line, { color: d.resource.color, weight: 3, opacity: 0.8 }).addTo(layer);
		}
		if (pts.length > 1) map.fitBounds(pts, { padding: [28, 28], maxZoom: 15 });
	});
	let showMap = $state(false);
	function nearView(node: HTMLElement) {
		const io = new IntersectionObserver((es) => {
			if (es.some((e) => e.isIntersecting)) {
				showMap = true;
				io.disconnect();
			}
		}, { rootMargin: '150px 0px' });
		io.observe(node);
		return { destroy: () => io.disconnect() };
	}
</script>

<Frame steps={STEPS} bind:step title="le planning de la semaine et les tournées">
	<div class="tabs" role="tablist" aria-label="Vue">
		<button role="tab" aria-selected={tab === 'week'} class:on={tab === 'week'} onclick={() => (tab = 'week')}>Semaine</button>
		<button role="tab" aria-selected={tab === 'map'} class:on={tab === 'map'} onclick={() => (tab = 'map')}>Carte</button>
	</div>
	{#if res.length > 1}
		<div class="filter" role="group" aria-label="Qui">
			<button class:on={!only} aria-pressed={!only} onclick={() => (only = null)}>Tout le monde</button>
			{#each c.resources.filter((r) => r.kind !== 'partner') as r (r.id)}<button class:on={only === r.id} aria-pressed={only === r.id} onclick={() => (only = r.id)}><span class="sw" style="background:{r.color}"></span>{r.name}</button>{/each}
		</div>
	{/if}
	<div class="layout" class:map-first={tab === 'map'}>
		<div class="week" aria-label="Semaine">
			<div class="days">
				{#each [1, 2, 3, 4, 5] as wd (wd)}
					<div class="col" class:today={wd === day}>
						<button class="dh" aria-pressed={wd === day} onclick={() => (day = wd)}>{weekdayLabel(wd).slice(0, 3)}.</button>
						<div class="lane">
							{#each days.filter((d) => d.weekday === wd && res.some((r) => r.id === d.resource.id)) as d, ri (d.resource.id)}
								{#each d.schedule.items.filter((it) => it.stop.kind === 'visit') as it (it.stop.id)}
									<button
										class="ev"
										class:on={sel === it.stop.id}
										style="top:{pct(it.start)}%;height:{Math.max(3.2, pct(it.end) - pct(it.start))}%;--c:{d.resource.color};left:{(ri / Math.max(1, days.filter((x) => x.weekday === wd && res.some((r) => r.id === x.resource.id)).length)) * 100}%;width:{100 / Math.max(1, days.filter((x) => x.weekday === wd && res.some((r) => r.id === x.resource.id)).length)}%"
										title="{minutesToHHMM(it.start)}–{minutesToHHMM(it.end)} {it.stop.label} · {d.resource.name}"
										onclick={() => pick(it.stop.id, wd)}
									><span>{minutesToHHMM(it.start)}</span> {it.stop.label.replace(' (exemple)', '')}</button>
								{/each}
							{/each}
						</div>
					</div>
				{/each}
			</div>
			{#if partnerVisits.length && partner}
				<p class="small">Confié à {partner.name} : {partnerVisits.map((v) => `${v.site.name}, ${weekdayLabel(v.weekday)}`).join(' ; ')} (le partenaire organise sa journée).</p>
			{/if}
		</div>
		<div class="map" use:nearView>
			{#if showMap}
				<LeafletMap center={[c.home.lat, c.home.lng]} zoom={13} height="100%" label="Tournées du {weekdayLabel(day)}" onready={ready} />
			{:else}<div class="ph" aria-hidden="true"></div>{/if}
		</div>
	</div>
	<div class="foot small" aria-live="polite">
		{#if step === 0}
			{#each today as d (d.resource.id)}<p><span class="sw" style="background:{d.resource.color}"></span><strong>{d.resource.name}</strong>, {weekdayLabel(day)} : {d.schedule.items.filter((i) => i.stop.kind === 'visit').length} passage(s), départ {minutesToHHMM(d.schedule.depart)}, retour {minutesToHHMM(d.schedule.returnAt)}, {formatMinutes(d.schedule.travelMin)} de route.</p>{/each}
			<button class="btn small" onclick={() => { step = 1; tab = 'map'; }}>Voir la journée sur la carte</button>
		{:else}
			<p>Touchez un passage dans la semaine ou sur la carte : il est mis en évidence dans les deux.{#if sel}{' '}Sélection : {c.visits.find((v) => v.id === sel)?.label}.{/if}</p>
		{/if}
	</div>
</Frame>

<style>
	.tabs {
		display: none;
	}
	.filter {
		display: flex;
		gap: 0.3rem;
		flex-wrap: wrap;
		padding: 0.5rem 0.8rem 0;
	}
	.filter button {
		border: 1px solid var(--line);
		background: var(--surface);
		border-radius: 999px;
		padding: 0.2rem 0.6rem;
		font: inherit;
		font-size: var(--step--1);
		min-height: 36px;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
	}
	.filter button.on {
		border-color: var(--eau);
		background: var(--eau-soft);
	}
	.sw {
		display: inline-block;
		width: 0.7rem;
		height: 0.7rem;
		border-radius: 50%;
		margin-right: 0.2rem;
	}
	.layout {
		display: grid;
		grid-template-columns: 1.2fr 1fr;
		gap: 0;
		height: 28rem;
	}
	.week {
		padding: 0.6rem;
		overflow: hidden;
		display: grid;
		grid-template-rows: 1fr auto;
	}
	.days {
		display: grid;
		grid-template-columns: repeat(5, 1fr);
		gap: 0.25rem;
		min-height: 0;
	}
	.col {
		display: grid;
		grid-template-rows: auto 1fr;
		min-width: 0;
	}
	.dh {
		border: 0;
		background: none;
		font: inherit;
		font-weight: 750;
		padding: 0.3rem 0;
		border-bottom: 3px solid transparent;
		cursor: pointer;
		min-height: 36px;
	}
	.col.today .dh {
		border-bottom-color: var(--eau);
		color: var(--eau-strong);
	}
	.lane {
		position: relative;
		background: repeating-linear-gradient(to bottom, var(--surface-2) 0, var(--surface-2) 1px, transparent 1px, transparent 12.82%);
		border-radius: var(--radius-s);
	}
	.ev {
		position: absolute;
		border: 0;
		border-left: 4px solid var(--c);
		background: color-mix(in srgb, var(--c) 16%, white);
		font: inherit;
		font-size: 0.68rem;
		line-height: 1.15;
		text-align: left;
		padding: 0.1rem 0.2rem;
		overflow: hidden;
		cursor: pointer;
		border-radius: 3px;
		color: var(--ink);
	}
	.ev span {
		font-weight: 750;
	}
	.ev.on {
		outline: 3px solid var(--ink);
		z-index: 2;
	}
	.map {
		position: relative;
		border-left: 1px solid var(--line);
	}
	.map :global(.wrap) {
		border: 0;
		border-radius: 0;
		height: 100% !important;
	}
	.ph {
		height: 100%;
		background: repeating-linear-gradient(45deg, #e8ece9, #e8ece9 12px, #eef2f0 12px, #eef2f0 24px);
	}
	.foot {
		padding: 0.5rem 0.8rem 0.8rem;
		border-top: 1px solid var(--line);
		min-height: 5.5rem;
	}
	.foot p {
		margin: 0.2rem 0;
	}
	:global(.lp-n span) {
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		border-radius: 50%;
		color: #fff;
		font-weight: 800;
		border: 2px solid #fff;
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
	}
	:global(.lp-n.on span) {
		outline: 3px solid var(--ink);
	}
	@media (max-width: 760px) {
		.tabs {
			display: grid;
			grid-template-columns: 1fr 1fr;
			border-bottom: 1px solid var(--line);
		}
		.tabs button {
			border: 0;
			background: none;
			font: inherit;
			font-weight: 700;
			min-height: 44px;
			border-bottom: 3px solid transparent;
			cursor: pointer;
		}
		.tabs button.on {
			border-bottom-color: var(--eau);
			color: var(--eau-strong);
		}
		.layout {
			display: block;
			height: 26rem;
		}
		.layout .map,
		.layout .week {
			height: 100%;
		}
		.layout:not(.map-first) .map,
		.layout.map-first .week {
			/* kept mounted so both stay in sync; only one is shown */
			position: absolute;
			visibility: hidden;
			width: 100%;
			height: 26rem;
			pointer-events: none;
		}
		.layout {
			position: relative;
		}
		.map {
			border-left: 0;
		}
	}
</style>
