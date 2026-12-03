<script lang="ts">
	// Showcase 1: prospecting on a real Leaflet map, with the app's search methods one after the other.
	import type { Map as LMap, LayerGroup } from 'leaflet';
	import LeafletMap from '#lib/components/LeafletMap.svelte';
	import Frame from './Frame.svelte';
	import { landing } from './profile.svelte.ts';
	import { caseFor, weekdayLabel, DEMO_NOTE } from './cases.ts';
	import { areaContains, type SearchArea } from '#lib/domain/geometry.ts';
	import { haversineKm } from '#lib/domain/schedule.ts';
	import { wording } from '#lib/domain/profiles.ts';

	type Leaflet = typeof import('leaflet');
	const profile = $derived(landing.current ?? 'solo');
	const c = $derived(caseFor(profile));
	const w = $derived(wording(profile));

	const STEPS = ['Le quartier', 'Chercher', 'Un immeuble et son syndic', 'Le chiffrer'];
	let step = $state(0);
	let sub = $state(0);
	let km = $state(1.5);
	let picked = $state<string | null>(null);
	let sheetOpen = $state(true);
	$effect(() => {
		void landing.epoch;
		step = 0;
		sub = 0;
		picked = null;
	});

	// the search methods the app offers, as sub-steps of « Chercher »
	const METHODS = $derived([
		{ id: 'radius', title: 'Autour d’un point', text: `Un rayon de ${km.toLocaleString('fr-FR')} km autour de votre point de départ.` },
		{ id: 'iso', title: 'En temps de route', text: 'Tout ce qui est à 8 minutes de route, calculé sur le réseau routier dans l’application (forme estimée ici).' },
		{ id: 'draw', title: 'Une zone dessinée', text: 'Vous dessinez le quartier à la main, du doigt ou à la souris.' },
		{ id: 'visible', title: 'La carte visible', text: 'Tout ce qui est à l’écran, en un bouton.' },
		{ id: 'near', title: profile === 'solo' ? 'Près de ma tournée' : 'Près d’une tournée', text: profile === 'equipe' ? 'À moins de 600 m d’un chantier d’une équipe : la couleur dit laquelle.' : `À moins de 600 m d’un immeuble où vous passez déjà${profile === 'renfort' ? ', vous ou vos renforts' : ''}.` }
	]);

	function ring(lat: number, lng: number, kmR: number, n = 40, wobble = 0): [number, number][] {
		const out: [number, number][] = [];
		for (let i = 0; i <= n; i++) {
			const a = (i / n) * 2 * Math.PI;
			const r = kmR * (1 + wobble * Math.sin(3 * a) * 0.5 + wobble * Math.cos(5 * a) * 0.3);
			out.push([lng + (r / (111.32 * Math.cos((lat * Math.PI) / 180))) * Math.cos(a), lat + (r / 110.57) * Math.sin(a)]);
		}
		return out;
	}
	const areas = $derived.by((): SearchArea[] => {
		const h = c.home;
		const ps = c.prospects;
		const cx = ps.reduce((t, p) => t + p.lat, 0) / ps.length;
		const cy = ps.reduce((t, p) => t + p.lng, 0) / ps.length;
		const drawn: [number, number][] = [[cy - 0.012, cx - 0.006], [cy - 0.004, cx + 0.008], [cy + 0.011, cx + 0.006], [cy + 0.013, cx - 0.004], [cy + 0.002, cx - 0.01], [cy - 0.012, cx - 0.006]];
		const lats = [h.lat, ...ps.map((p) => p.lat), ...c.visits.map((v) => v.loc.lat)];
		const lngs = [h.lng, ...ps.map((p) => p.lng), ...c.visits.map((v) => v.loc.lng)];
		const [s, n, wv, e] = [Math.min(...lats) - 0.004, Math.max(...lats) + 0.004, Math.min(...lngs) - 0.006, Math.max(...lngs) + 0.006];
		return [
			{ id: 'radius', name: 'rayon', kind: 'radius', lat: h.lat, lng: h.lng, km },
			{ id: 'iso', name: 'temps de route', kind: 'isochrone', geometry: { type: 'Polygon', coordinates: [ring(h.lat, h.lng, 2.6, 48, 0.25)] } },
			{ id: 'draw', name: 'zone dessinée', kind: 'polygon', geometry: { type: 'Polygon', coordinates: [drawn] } },
			{ id: 'visible', name: 'carte visible', kind: 'polygon', geometry: { type: 'Polygon', coordinates: [[[wv, s], [e, s], [e, n], [wv, n], [wv, s]]] } }
		];
	});
	function nearest(lat: number, lng: number) {
		let best: { v: (typeof c.visits)[number]; d: number } | null = null;
		for (const v of c.visits) {
			const d = haversineKm({ lat, lng }, v.loc);
			if (!best || d < best.d) best = { v, d };
		}
		return best;
	}
	const found = $derived.by(() => {
		if (step < 1) return c.prospects.map((p) => p.key);
		const m = METHODS[sub]?.id;
		if (m === 'near') return c.prospects.filter((p) => (nearest(p.lat, p.lng)?.d ?? 99) <= 0.6).map((p) => p.key);
		const a = areas.find((x) => x.id === m);
		return a ? c.prospects.filter((p) => areaContains(a, p.lat, p.lng)).map((p) => p.key) : [];
	});
	const selected = $derived(c.prospects.find((p) => p.key === picked) ?? c.prospects.find((p) => found.includes(p.key)) ?? c.prospects[0]);
	const near = $derived(nearest(selected.lat, selected.lng));
	const resourceOf = (id: string) => c.resources.find((r) => r.id === id);

	// ------------------------------------------------------------------ map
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
		const m = METHODS[sub]?.id;
		if (step === 1 && m) {
			const style = { color: '#1a5fd0', weight: 2, fillOpacity: 0.08 };
			if (m === 'radius') L.circle([c.home.lat, c.home.lng], { radius: km * 1000, ...style, dashArray: '6 4' }).addTo(layer);
			else if (m === 'near') for (const v of c.visits) L.circle([v.loc.lat, v.loc.lng], { radius: 600, color: resourceOf(v.resource)?.color ?? '#0f6e6a', weight: 1, fillOpacity: 0.05 }).addTo(layer);
			else {
				const a = areas.find((x) => x.id === m)!;
				if (a.kind !== 'radius') L.polygon((a.geometry as GeoJSON.Polygon).coordinates[0].map(([x, y]) => [y, x] as [number, number]), { ...style, color: m === 'iso' ? '#6b3fa0' : m === 'draw' ? '#0a5450' : '#566072', dashArray: m === 'visible' ? '4 4' : undefined }).addTo(layer);
			}
		}
		L.marker([c.home.lat, c.home.lng], { icon: L.divIcon({ className: 'lp-home', html: '<span>⌂</span>', iconSize: [26, 26] }), title: c.home.label, keyboard: false }).addTo(layer);
		const seen = new Set<string>();
		for (const v of c.visits) {
			if (seen.has(v.site.key + v.resource)) continue;
			seen.add(v.site.key + v.resource);
			const r = resourceOf(v.resource);
			L.circleMarker([v.loc.lat, v.loc.lng], { radius: 6, color: '#fff', weight: 2, fillColor: r?.color ?? '#0f6e6a', fillOpacity: 1 }).bindTooltip(`${v.site.name} · ${r?.name ?? ''}`).addTo(layer);
		}
		for (const p of c.prospects) {
			const hit = found.includes(p.key);
			const isSel = step >= 2 && p.key === selected.key;
			const mk = L.circleMarker([p.lat, p.lng], { radius: isSel ? 11 : hit ? 9 : 6, color: '#5c4500', weight: isSel ? 3 : 1.5, fillColor: hit ? '#f2c230' : '#fff4cc', fillOpacity: hit ? 1 : 0.7 })
				.bindTooltip(`${p.name}${p.lots ? ` · ${p.lots} lots` : ''}`)
				.addTo(layer);
			mk.on('click', () => {
				picked = p.key;
				if (step < 2) step = 2;
			});
		}
	});
	$effect(() => {
		void landing.epoch;
		if (!map) return;
		const pts = [c.home, ...c.prospects, ...c.visits.map((v) => v.loc)].map((p) => [p.lat, p.lng] as [number, number]);
		map.fitBounds(pts, { padding: [24, 24], maxZoom: 15 });
	});

	// the map is mounted (and its tiles requested) only when it is about to be visible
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
	function toQuote() {
		landing.prospect = selected.key;
		document.getElementById('devis')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
	}
</script>

<Frame steps={STEPS} bind:step title="la prospection sur la carte">
	<div class="layout">
		<div class="map" use:nearView>
			{#if showMap}
				<LeafletMap center={[c.home.lat, c.home.lng]} zoom={13} height="100%" label="Carte de prospection de l’exemple" onready={ready} />
			{:else}
				<div class="ph" aria-hidden="true"></div>
			{/if}
		</div>
		<div class="sheet" class:closed={!sheetOpen}>
			<button class="grip" aria-expanded={sheetOpen} onclick={() => (sheetOpen = !sheetOpen)}><span class="visually-hidden">{sheetOpen ? 'Réduire le texte' : 'Afficher le texte'}</span></button>
			<div class="txt" aria-live="polite">
				{#if step === 0}
					<h3>Vos immeubles et {w.round}</h3>
					<p>{c.ex.intro}</p>
					<p class="small">
						{#if profile === 'equipe'}Chaque couleur est une équipe ou un agent.{:else if profile === 'renfort'}En vert vos passages, en couleur ceux de vos renforts.{:else}Les points verts sont vos passages de la semaine.{/if}
						En jaune, les copropriétés et bureaux à prospecter : {c.prospects.length} dans l’exemple, plusieurs milliers sur la vraie carte (registre des copropriétés, base Sirene).
					</p>
					<button class="btn primary" onclick={() => (step = 1)}>Chercher dans le quartier</button>
				{:else if step === 1}
					<h3>Chercher : {METHODS[sub].title}</h3>
					<p>{METHODS[sub].text}</p>
					{#if METHODS[sub].id === 'radius'}
						<label class="small" for="lp-km">Rayon : {km.toLocaleString('fr-FR')} km</label>
						<input id="lp-km" type="range" min="0.5" max="3" step="0.5" bind:value={km} />
					{/if}
					<p class="small"><strong>{found.length} immeuble{found.length > 1 ? 's' : ''}</strong>{found.length ? ` : ${c.prospects.filter((p) => found.includes(p.key)).map((p) => p.name).join(', ')}` : ''}.</p>
					<div class="subnav" role="group" aria-label="Méthodes de recherche">
						{#each METHODS as m, i (m.id)}<button class="dot" class:on={i === sub} aria-label={m.title} aria-pressed={i === sub} onclick={() => (sub = i)}></button>{/each}
						{#if sub < METHODS.length - 1}<button class="btn small" onclick={() => sub++}>Autre façon de chercher</button>{:else}<button class="btn small primary" onclick={() => (step = 2)}>Choisir un immeuble</button>{/if}
					</div>
				{:else if step === 2}
					<h3>{selected.name}</h3>
					<p class="small">{selected.address}{selected.lots ? ` · ${selected.lots} lots` : ''}</p>
					<p>{selected.buyerKind === 'syndic' ? 'Syndic' : 'Entreprise'} : <strong>{selected.buyerName}</strong>. Coordonnées : à retrouver depuis le site du cabinet, une fois, puis réutilisées pour tous ses immeubles.</p>
					{#if near}
						<p class="hint">
							{#if profile === 'equipe'}Convient à <strong>{resourceOf(near.v.resource)?.name}</strong> : elle passe à {Math.round(near.d * 1000)} m le {weekdayLabel(near.v.weekday)} ({near.v.site.name}).
							{:else if profile === 'renfort' && near.v.resource !== 'owner'}{resourceOf(near.v.resource)?.name} passe à {Math.round(near.d * 1000)} m le {weekdayLabel(near.v.weekday)}.
							{:else}Vous passez déjà à {Math.round(near.d * 1000)} m le {weekdayLabel(near.v.weekday)} ({near.v.site.name}).{/if}
						</p>
					{/if}
					<p class="small muted">Touchez un autre point jaune pour changer d’immeuble.</p>
					<button class="btn primary" onclick={() => (step = 3)}>Le chiffrer</button>
				{:else}
					<h3>Le chiffrer</h3>
					<p>Quel jour, combien de route en plus, et {profile === 'solo' ? 'ce qu’il vous laisserait net' : profile === 'renfort' ? 'le faire vous-même ou le confier' : 'quelle équipe, pour quelle marge'} : la simulation juste en dessous reprend {selected.name}.</p>
					<button class="btn primary" onclick={toQuote}>Simuler le devis</button>
				{/if}
			</div>
		</div>
	</div>
	<p class="note small muted">{DEMO_NOTE}</p>
</Frame>

<style>
	.layout {
		display: grid;
		grid-template-columns: 22rem 1fr;
		min-height: 30rem;
	}
	.map {
		order: 2;
		position: relative;
		height: 30rem;
	}
	.ph {
		height: 100%;
		background: repeating-linear-gradient(45deg, #e8ece9, #e8ece9 12px, #eef2f0 12px, #eef2f0 24px);
	}
	.sheet {
		order: 1;
		border-right: 1px solid var(--line);
		padding: 0.9rem 1rem;
		overflow: auto;
		max-height: 30rem;
	}
	.grip {
		display: none;
	}
	h3 {
		margin: 0 0 0.4rem;
		font-size: var(--step-1);
	}
	.hint {
		background: var(--eau-soft);
		border-radius: var(--radius-s);
		padding: 0.4rem 0.6rem;
	}
	.subnav {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.dot {
		width: 1.6rem;
		height: 1.6rem;
		min-width: 24px;
		border-radius: 50%;
		border: 2px solid var(--eau);
		background: var(--surface);
		padding: 0;
		cursor: pointer;
	}
	.dot.on {
		background: var(--eau);
	}
	input[type='range'] {
		width: 100%;
	}
	.note {
		margin: 0;
		padding: 0.4rem 0.8rem 0.6rem;
	}
	:global(.lp-home) {
		display: grid;
		place-items: center;
		background: var(--ink);
		color: #fff;
		border-radius: 6px;
		font-weight: 800;
	}
	.map :global(.wrap) {
		border: 0;
		border-radius: 0;
	}
	@media (max-width: 760px) {
		/* phone: the map fills the frame, the step text sits in a bottom sheet over it */
		.layout {
			display: block;
			position: relative;
			height: min(78svh, 36rem);
			min-height: 26rem;
		}
		.map {
			height: 100%;
		}
		.sheet {
			position: absolute;
			left: 0;
			right: 0;
			bottom: 0;
			z-index: 900;
			max-height: 55%;
			border-right: 0;
			border-top: 1px solid var(--line);
			background: var(--surface);
			border-radius: 14px 14px 0 0;
			box-shadow: 0 -6px 20px rgba(29, 36, 51, 0.15);
			padding-top: 0.2rem;
		}
		.sheet.closed .txt {
			display: none;
		}
		.grip {
			display: block;
			margin: 0 auto 0.3rem;
			width: 3.5rem;
			height: 1.6rem;
			border: 0;
			background: none;
			cursor: pointer;
			position: relative;
		}
		.grip::after {
			content: '';
			position: absolute;
			left: 0.5rem;
			right: 0.5rem;
			top: 0.6rem;
			height: 5px;
			border-radius: 3px;
			background: var(--line-strong);
		}
	}
</style>
