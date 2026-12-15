<script lang="ts">
	import { untrack } from 'svelte';
	import LeafletMap from '#lib/components/LeafletMap.svelte';
	import AddressInput, { type PickedAddress } from '#lib/components/AddressInput.svelte';
	import ProspectCard from '#lib/components/ProspectCard.svelte';
	import { CATEGORY_LABELS } from '#lib/domain/categories.ts';
	import { WEEKDAY_LABELS } from '#lib/domain/dates.ts';
	import { formatSignedMinutes } from '#lib/domain/money.ts';
	import type { CoproHit, EtabHit, MandateFilter, SearchResult, SearchSort, Territory } from '#lib/server/prospecting.ts';
	import type { Map as LMap, LayerGroup } from 'leaflet';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	type Leaflet = typeof import('leaflet');
	type Hit = CoproHit | EtabHit;

	let territories = $state.raw<Territory[]>(untrack(() => data.territories));
	let checked = $state<number[]>(untrack(() => data.territories.filter((t) => t.active).map((t) => t.id)));

	// Search & optional filters
	let cats = $state<string[]>(['copro', 'syndic']);
	let onlyProSyndic = $state(true);
	let mandateFilter = $state<MandateFilter>('all');
	let minLots = $state<number | null>(null);
	let maxLots = $state<number | null>(null);
	let excludePublic = $state(true);
	let onlyWithContacts = $state(false);
	let sortBy = $state<SearchSort>('default');
	let text = $state('');
	let statusFilter = $state('');
	let moreFiltersOpen = $state(false);

	let sideMode = $state<'search' | 'zones' | 'near'>('search');
	let result = $state.raw<SearchResult | null>(null);
	let selected = $state<string | null>(null);
	let searching = $state(false);
	let mapMoved = $state(false);
	let error = $state('');
	let mobileView = $state<'list' | 'map'>('list');
	let tab = $state<'copro' | 'etab'>('copro');
	let page = $state(0);
	const PAGE = 50;

	// Map quick-jump (fly to a city or address)
	let jumpQ = $state('');
	let jumpHits = $state.raw<{ label: string; lat: number; lng: number }[]>([]);
	let jumpOpen = $state(false);
	let jumpTimer: ReturnType<typeof setTimeout> | null = null;

	// zone creation
	type Tool = null | 'freehand' | 'polygon' | 'radius' | 'isochrone' | 'edit';
	let tool = $state<Tool>(null);
	let pending = $state.raw<null | { kind: 'polygon' | 'isochrone' | 'radius'; geojson: GeoJSON.FeatureCollection; params: Record<string, unknown> }>(null);
	let zoneName = $state('');
	let editingId = $state<number | null>(null);
	let origins = $state<{ label: string; lat: number; lng: number }[]>([]);
	let originPick = $state<PickedAddress | null>(null);
	let km = $state(2);
	let minutesList = $state('10');
	let zoneMsg = $state('');

	// near my round
	let nearDay = $state(untrack(() => data.roundDays[0] ?? data.settings.workingDays[0] ?? 1));
	let nearKm = $state(1.5);
	let near = $state.raw<null | { date: string; candidates: number; failedLegs: number; shortlist: { kind: string; sourceId: string; name: string; address: string; lat: number; lng: number; lots: number | null; category: string; nearestStop: string; straightKm: number; estDetourMin: number; roadDetourMin: number | null; roadDetourMeters: number | null; uncertain: boolean; slot: string | null }[] }>(null);
	let nearLoading = $state(false);

	// lookup (official enterprise search)
	let lookupQ = $state('');
	let lookupRes = $state.raw<null | { hits: { siren: string; siret: string; name: string; address: string; lat: number | null; lng: number | null; naf: string | null; isHq: boolean }[]; total: number; error: string | null }>(null);

	let map: LMap | null = null;
	let L: Leaflet | null = null;
	let zonesLayer: LayerGroup | null = null;
	let hitsLayer: LayerGroup | null = null;
	let linkLayer: LayerGroup | null = null;
	let draftLayer: LayerGroup | null = null;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	let draw: any = null;
	const markerById = new Map<string, import('leaflet').CircleMarker>();

	const activeFilterCount = $derived(
		(onlyProSyndic ? 1 : 0) +
			(mandateFilter !== 'all' ? 1 : 0) +
			(minLots ? 1 : 0) +
			(maxLots ? 1 : 0) +
			(excludePublic ? 1 : 0) +
			(onlyWithContacts ? 1 : 0) +
			(statusFilter ? 1 : 0) +
			(text.trim() ? 1 : 0) +
			(sortBy !== 'default' ? 1 : 0)
	);

	const hits = $derived<Hit[]>(result ? [...result.copros, ...result.etabs] : []);
	const selectedHit = $derived(hits.find((h) => h.id === selected) ?? null);
	const listItems = $derived(tab === 'copro' ? (result?.copros ?? []) : (result?.etabs ?? []));
	const pageItems = $derived(listItems.slice(0, (page + 1) * PAGE));
	const syndicStats = $derived.by(() => {
		if (!selectedHit || !result) return null;
		const siret = selectedHit.type === 'copro' ? selectedHit.syndic?.siret : selectedHit.siret;
		const e = result.etabs.find((x) => x.siret === siret);
		return e ? { copros: e.linkedCopros, lots: e.linkedLots } : null;
	});

	const initialCenter = $derived<[number, number]>(
		data.settings.base ? [data.settings.base.lat, data.settings.base.lng] : [data.settings.regionLat, data.settings.regionLng]
	);
	const initialZoom = $derived(data.settings.base ? 13 : Math.max(12, data.settings.regionZoom));

	function toggleCat(c: string) {
		if (cats.includes(c)) {
			if (cats.length > 1) cats = cats.filter((x) => x !== c);
		} else {
			cats = [...cats, c];
		}
	}

	function resetFilters() {
		cats = ['copro', 'syndic'];
		onlyProSyndic = true;
		mandateFilter = 'all';
		minLots = null;
		maxLots = null;
		excludePublic = true;
		onlyWithContacts = false;
		sortBy = 'default';
		text = '';
		statusFilter = '';
		runSearch(true);
	}

	function onJumpInput() {
		if (jumpTimer) clearTimeout(jumpTimer);
		const q = jumpQ.trim();
		if (q.length < 3) {
			jumpHits = [];
			jumpOpen = false;
			return;
		}
		jumpTimer = setTimeout(async () => {
			try {
				const r = await fetch(`/api/geo/search?q=${encodeURIComponent(q)}`);
				if (r.ok) {
					const j = await r.json();
					jumpHits = (j.candidates ?? []).slice(0, 5);
					jumpOpen = jumpHits.length > 0;
				}
			} catch {
				/* ignore */
			}
		}, 250);
	}

	async function flyTo(h: { label: string; lat: number; lng: number }) {
		jumpQ = h.label;
		jumpOpen = false;
		if (map) {
			map.setView([h.lat, h.lng], 14);
			await runSearch(true);
		}
	}

	async function ready(m: LMap, lib: Leaflet) {
		map = m;
		L = lib;
		const renderer = lib.canvas({ padding: 0.3 });
		zonesLayer = lib.layerGroup().addTo(m);
		const roundLayer = lib.layerGroup().addTo(m);
		hitsLayer = lib.layerGroup().addTo(m);
		linkLayer = lib.layerGroup().addTo(m);
		draftLayer = lib.layerGroup().addTo(m);
		(hitsLayer as unknown as { _renderer: unknown })._renderer = renderer;
		for (const s of data.roundSites) {
			lib.marker([s.lat, s.lng], {
				icon: lib.divIcon({ className: 'round-pin', html: '<span></span>', iconSize: [16, 16], iconAnchor: [8, 8] }),
				title: `${s.name} (déjà dans votre tournée)`,
				keyboard: false
			})
				.bindTooltip(`${s.name} : déjà dans votre tournée`)
				.addTo(roundLayer);
		}
		if (data.settings.base) {
			lib.marker([data.settings.base.lat, data.settings.base.lng], {
				icon: lib.divIcon({ className: 'home-pin', html: '<span>⌂</span>', iconSize: [24, 24], iconAnchor: [12, 12] }),
				title: 'Votre point de départ'
			}).addTo(roundLayer);
		}
		drawZones();
		m.on('moveend', () => {
			if (result) mapMoved = true;
		});

		const td = await import('terra-draw');
		const { TerraDrawLeafletAdapter } = await import('terra-draw-leaflet-adapter');
		const editable = { feature: { draggable: true, coordinates: { midpoints: true, draggable: true, deletable: true } } };
		draw = new td.TerraDraw({
			adapter: new TerraDrawLeafletAdapter({ lib, map: m }),
			modes: [
				new td.TerraDrawFreehandMode({ styles: { fillColor: '#f2c230', fillOpacity: 0.25, outlineColor: '#8a6a00', outlineWidth: 2 } }),
				new td.TerraDrawPolygonMode({ styles: { fillColor: '#f2c230', fillOpacity: 0.25, outlineColor: '#8a6a00', outlineWidth: 2 } }),
				new td.TerraDrawSelectMode({ flags: { polygon: editable, freehand: editable } }),
				new td.TerraDrawRenderMode({ modeName: 'static', styles: {} })
			]
		});
		(window as unknown as Record<string, unknown>).__pc = { draw, map: m };
		draw.on('finish', (id: string, ctx: { action: string }) => {
			if (tool !== 'freehand' && tool !== 'polygon') return;
			if (ctx?.action && ctx.action !== 'draw') return;
			const f = draw.getSnapshotFeature(id);
			if (!f) return;
			pending = { kind: 'polygon', geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: f.geometry, properties: {} }] }, params: {} };
			zoneName = zoneName || `Zone ${territories.length + 1}`;
			draw.setMode('static');
		});

		// Immediately populate the map so the user never faces a blank screen
		await runSearch(checked.length === 0);
	}

	function drawZones() {
		if (!L || !zonesLayer) return;
		zonesLayer.clearLayers();
		for (const t of territories) {
			if (!checked.includes(t.id) || t.id === editingId) continue;
			const style = { color: t.kind === 'isochrone' ? '#6b3fa0' : t.kind === 'radius' ? '#1a5fd0' : '#0a5450', weight: 2, fillOpacity: 0.07, dashArray: t.kind === 'radius' ? '6 4' : undefined };
			if (t.kind === 'radius') {
				for (const c of (t.params.centers as { lat: number; lng: number }[]) ?? []) L.circle([c.lat, c.lng], { radius: Number(t.params.km) * 1000, ...style }).bindTooltip(t.name).addTo(zonesLayer);
			} else {
				L.geoJSON(t.geojson, { style: () => style }).bindTooltip(t.name).addTo(zonesLayer);
			}
		}
	}
	$effect(() => {
		void checked.length;
		void territories;
		void editingId;
		untrack(drawZones);
	});

	function color(h: Hit) {
		if (h.type === 'copro') return h.prospect ? '#c99400' : '#0f6e6a';
		return h.category === 'syndic' ? '#1d2433' : h.category === 'bureaux' || h.category === 'petits_bureaux' ? '#6b3fa0' : '#b65a00';
	}

	function drawHits() {
		if (!L || !hitsLayer) return;
		hitsLayer.clearLayers();
		markerById.clear();
		for (const h of hits) {
			const r = h.type === 'copro' ? Math.min(9, 3 + Math.sqrt(h.lots ?? 1) / 2) : 6;
			const m = L.circleMarker([h.lat, h.lng], { radius: r, color: '#fff', weight: 1, fillColor: color(h), fillOpacity: 0.9 });
			const tip = h.contacts?.phone ? `${h.name} · ${h.contacts.phone}` : h.name;
			m.bindTooltip(tip);
			m.on('click', () => select(h.id, false));
			m.addTo(hitsLayer);
			markerById.set(h.id, m);
		}
	}
	$effect(() => {
		void result;
		untrack(drawHits);
	});

	function drawLink() {
		if (!L || !linkLayer) return;
		linkLayer.clearLayers();
		const h = selectedHit;
		if (!h) return;
		L.circleMarker([h.lat, h.lng], { radius: 13, color: '#1a5fd0', weight: 3, fill: false }).addTo(linkLayer);
		if (h.type === 'copro' && h.syndic?.lat && h.syndic?.lng) {
			L.polyline([[h.lat, h.lng], [h.syndic.lat, h.syndic.lng]], { color: '#1d2433', weight: 2, dashArray: '4 6' }).bindTooltip('Géré par ' + h.syndic.name).addTo(linkLayer);
			L.marker([h.syndic.lat, h.syndic.lng], { icon: L.divIcon({ className: 'buyer-pin', html: '<span>D</span>', iconSize: [22, 22], iconAnchor: [11, 11] }), title: `Décideur : ${h.syndic.name}` }).addTo(linkLayer);
		}
	}
	$effect(() => {
		void selectedHit;
		untrack(drawLink);
	});

	function select(id: string, pan = true) {
		selected = id;
		const h = hits.find((x) => x.id === id);
		if (h && map && pan) map.panTo([h.lat, h.lng]);
		if (!pan) {
			const idx = listItems.findIndex((x) => x.id === id);
			if (idx < 0) tab = h?.type === 'copro' ? 'copro' : 'etab';
			queueMicrotask(() => document.getElementById(`hit-${id}`)?.scrollIntoView({ block: 'nearest' }));
		}
	}

	let lastUsedVisible = true;
	async function runSearch(visible = true) {
		searching = true;
		error = '';
		mapMoved = false;
		lastUsedVisible = visible;
		try {
			let areas: unknown[] | undefined;
			if (visible && map) {
				const bb = map.getBounds();
				const [w, s2, e, n] = [bb.getWest(), bb.getSouth(), bb.getEast(), bb.getNorth()];
				areas = [{ id: 'visible', name: 'carte visible', kind: 'polygon', geometry: { type: 'Polygon', coordinates: [[[w, s2], [e, s2], [e, n], [w, n], [w, s2]]] } }];
			}
			const res = await fetch('/api/prospect-search', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					...(areas ? { areas } : { territoryIds: checked }),
					categories: cats,
					onlyProSyndic,
					mandateFilter,
					minLots: minLots || undefined,
					maxLots: maxLots || undefined,
					excludePublic,
					onlyWithContacts,
					sortBy,
					text,
					statuses: statusFilter ? [statusFilter] : undefined
				})
			});
			const j = await res.json();
			if (!res.ok) {
				error = j.message ?? 'Recherche impossible';
				return;
			}
			result = j;
			page = 0;
			tab = j.copros.length || !j.etabs.length ? 'copro' : 'etab';
			if (!visible && map && j.copros.length + j.etabs.length > 0 && L) {
				const pts = [...j.copros, ...j.etabs].filter((h: Hit) => h.type === 'copro' || (h as EtabHit).inArea).map((h: Hit) => [h.lat, h.lng] as [number, number]);
				if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.1), { maxZoom: 15 });
			}
		} finally {
			searching = false;
		}
	}

	let drawOn = false;
	function drawStart() {
		if (draw && !drawOn) {
			draw.start();
			drawOn = true;
		}
	}
	function drawStop() {
		if (draw && drawOn) {
			draw.clear();
			draw.stop();
			drawOn = false;
		}
	}
	function startTool(t: Tool) {
		pending = null;
		zoneMsg = '';
		tool = t;
		if (!draw) return;
		if (t === 'freehand' || t === 'polygon') drawStart();
		else drawStop();
		if (!drawOn) {
			if ((t === 'radius' || t === 'isochrone') && origins.length === 0 && data.settings.base) origins = [{ label: 'Mon point de départ', lat: data.settings.base.lat, lng: data.settings.base.lng }];
			return;
		}
		draw.clear();
		if (t === 'freehand') draw.setMode('freehand');
		else if (t === 'polygon') draw.setMode('polygon');
		else draw.setMode('static');
		if ((t === 'radius' || t === 'isochrone') && origins.length === 0 && data.settings.base) origins = [{ label: 'Mon point de départ', lat: data.settings.base.lat, lng: data.settings.base.lng }];
	}
	function cancelTool() {
		tool = null;
		pending = null;
		editingId = null;
		drawStop();
		draftLayer?.clearLayers();
	}
	function addOrigin() {
		if (originPick) origins = [...origins, { label: originPick.label, lat: originPick.lat, lng: originPick.lng }];
		originPick = null;
	}
	function addRoundOrigins() {
		const seen = new Set(origins.map((o) => `${o.lat},${o.lng}`));
		origins = [...origins, ...data.roundSites.filter((s) => !seen.has(`${s.lat},${s.lng}`)).slice(0, 6 - origins.length).map((s) => ({ label: s.name, lat: s.lat, lng: s.lng }))];
	}
	function previewRadius() {
		if (!L || !draftLayer) return;
		draftLayer.clearLayers();
		for (const o of origins) L.circle([o.lat, o.lng], { radius: km * 1000, color: '#c99400', weight: 2, fillOpacity: 0.12 }).addTo(draftLayer);
		pending = { kind: 'radius', geojson: { type: 'FeatureCollection', features: [] }, params: { centers: origins, km } };
		zoneName = zoneName || `${km} km autour de ${origins.length > 1 ? `${origins.length} adresses` : origins[0]?.label}`;
	}
	async function computeIsochrones() {
		zoneMsg = 'Calcul des zones de temps de route (IGN)…';
		const minutes = minutesList.split(/[ ,;]+/).map(Number).filter((x) => x > 0);
		const res = await fetch('/api/isochrone', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origins, minutes }) });
		const j = await res.json();
		if (!res.ok) {
			zoneMsg = j.message ?? 'Calcul impossible';
			return;
		}
		zoneMsg = j.failures.length ? `Certaines zones n’ont pas pu être calculées : ${j.failures.join(' ; ')}` : `${j.features.length} zone(s) calculée(s) : une par adresse et par durée.`;
		if (!j.features.length) return;
		draftLayer?.clearLayers();
		if (L && draftLayer) L.geoJSON(j, { style: () => ({ color: '#6b3fa0', weight: 2, fillOpacity: 0.12 }) }).addTo(draftLayer);
		pending = { kind: 'isochrone', geojson: { type: 'FeatureCollection', features: j.features }, params: { origins, minutes } };
		zoneName = zoneName || `${minutes.join('/')} min de route`;
	}
	async function saveZone() {
		if (!pending) return;
		const payload = { name: zoneName || 'Zone', kind: pending.kind, geojson: pending.geojson, params: pending.params };
		const res = editingId
			? await fetch(`/api/territories/${editingId}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
			: await fetch('/api/territories', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
		const j = await res.json();
		if (!res.ok) {
			zoneMsg = j.message ?? 'Enregistrement impossible';
			return;
		}
		const id = editingId ?? j.id;
		territories = await (await fetch('/api/territories')).json();
		if (!checked.includes(id)) checked = [...checked, id];
		cancelTool();
		zoneName = '';
		sideMode = 'search';
		await runSearch(false);
	}
	function editZone(t: Territory) {
		if (!draw || t.kind !== 'polygon') return;
		cancelTool();
		tool = 'edit';
		editingId = t.id;
		zoneName = t.name;
		drawStart();
		const feats = t.geojson.features.map((f, i) => ({ id: crypto.randomUUID(), type: 'Feature', geometry: f.geometry, properties: { mode: 'polygon', i } }));
		draw.addFeatures(feats);
		draw.setMode('select');
		if (feats[0]) draw.selectFeature(feats[0].id);
	}
	function finishEdit() {
		if (!draw) return;
		const feats = draw.getSnapshot().filter((f: GeoJSON.Feature) => f.geometry.type === 'Polygon');
		pending = { kind: 'polygon', geojson: { type: 'FeatureCollection', features: feats.map((f: GeoJSON.Feature) => ({ type: 'Feature', geometry: f.geometry, properties: {} })) }, params: {} };
		saveZone();
	}
	async function deleteZone(t: Territory) {
		if (!confirm(`Supprimer la zone « ${t.name} » ? Les prospects enregistrés sont conservés.`)) return;
		await fetch(`/api/territories/${t.id}`, { method: 'DELETE' });
		territories = territories.filter((x) => x.id !== t.id);
		checked = checked.filter((x) => x !== t.id);
	}

	async function runNear() {
		nearLoading = true;
		near = null;
		error = '';
		try {
			const res = await fetch('/api/prospect-near-round', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ weekday: nearDay, maxKm: nearKm, categories: cats, onlyProSyndic, minLots: minLots || undefined })
			});
			const j = await res.json();
			if (!res.ok) error = j.message ?? 'Recherche impossible';
			else near = j;
		} finally {
			nearLoading = false;
		}
	}
	async function openNear(n: { lat: number; lng: number; kind: string; sourceId: string }) {
		const res = await fetch('/api/prospect-search', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ areas: [{ id: 'pt', name: 'point', kind: 'radius', lat: n.lat, lng: n.lng, km: 0.03 }], categories: n.kind === 'copro' ? ['copro', 'syndic'] : ['syndic', 'centre_affaires', 'bureaux', 'petits_bureaux'] })
		});
		const j: SearchResult = await res.json();
		result = j;
		const h = [...j.copros, ...j.etabs].find((x) => (x.type === 'copro' ? x.rnicId : x.siret) === n.sourceId);
		if (h) {
			tab = h.type === 'copro' ? 'copro' : 'etab';
			select(h.id);
		}
	}
	async function runLookup(e: SubmitEvent) {
		e.preventDefault();
		lookupRes = await (await fetch(`/api/company/lookup?q=${encodeURIComponent(lookupQ)}`)).json();
	}
	async function openLookup(h: { siret: string; lat: number | null; lng: number | null }) {
		if (h.lat === null || h.lng === null) return;
		await openNear({ lat: h.lat, lng: h.lng, kind: 'etab', sourceId: h.siret });
		if (!selectedHit) error = 'Cet établissement n’est pas dans l’index régional (activité hors catégories). Enregistrez-le comme site depuis « Clients et sites » pour le qualifier.';
	}
	const date = (d: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : 'inconnue');
	const STATUS: Record<string, string> = { nouveau: 'Nouveau', a_contacter: 'À contacter', contacte: 'Contacté', interesse: 'Intéressé', refus: 'Refus', client: 'Client', ecarte: 'Écarté' };
	const CAT_CHIPS: [string, string][] = [
		['copro', 'Copropriétés'],
		['syndic', 'Syndics'],
		['centre_affaires', 'Centres d’affaires'],
		['bureaux', 'Bureaux 10+'],
		['petits_bureaux', 'Petits bureaux']
	];
</script>

<svelte:head><title>Trouver un chantier · Prediclean</title></svelte:head>

<div class="head">
	<h1>Trouver un chantier</h1>
	<div class="switch" role="group" aria-label="Affichage sur mobile">
		<button class="btn small" aria-pressed={mobileView === 'list'} onclick={() => (mobileView = 'list')}>Liste ({hits.length})</button>
		<button class="btn small" aria-pressed={mobileView === 'map'} onclick={() => (mobileView = 'map')}>Carte</button>
	</div>
</div>

<div class="layout" data-view={mobileView}>
	<div class="side">
		<div class="mode-tabs" role="tablist" aria-label="Mode de recherche">
			<button role="tab" aria-selected={sideMode === 'search'} onclick={() => (sideMode = 'search')}>Filtres & résultats</button>
			<button role="tab" aria-selected={sideMode === 'near'} onclick={() => (sideMode = 'near')}>Près de ma tournée</button>
			<button role="tab" aria-selected={sideMode === 'zones'} onclick={() => (sideMode = 'zones')}>Zones ({territories.length})</button>
		</div>

		{#if sideMode === 'search'}
			<section class="panel filters-panel">
				<div class="cat-chips" role="group" aria-label="Types de lieux">
					{#each CAT_CHIPS as [v, l] (v)}
						<button type="button" class="chip" aria-pressed={cats.includes(v)} onclick={() => { toggleCat(v); runSearch(lastUsedVisible); }}>{l}</button>
					{/each}
				</div>

				{#if cats.includes('copro')}
					<label class="pro-toggle">
						<input type="checkbox" bind:checked={onlyProSyndic} onchange={() => runSearch(lastUsedVisible)} />
						<span><strong>Copropriétés avec syndic pro uniquement</strong></span>
					</label>
					{#if result && onlyProSyndic && result.stats.hiddenWithoutSyndic > 0}
						<p class="small muted" style="margin:-0.2rem 0 0.4rem">
							{result.stats.hiddenWithoutSyndic} copropriété(s) sans syndic pro masquée(s).
							<button type="button" class="linklike small" onclick={() => { onlyProSyndic = false; runSearch(lastUsedVisible); }}>Tout afficher</button>
						</p>
					{/if}
				{/if}

				<div class="row search-row">
					<input type="search" aria-label="Filtrer par nom, rue ou syndic" placeholder="Nom, adresse ou syndic…" bind:value={text} onkeydown={(e) => e.key === 'Enter' && runSearch(lastUsedVisible)} />
					<button class="btn primary small" onclick={() => runSearch(lastUsedVisible)} disabled={searching}>{searching ? '…' : 'Filtrer'}</button>
				</div>

				<div class="row filter-bar">
					<button type="button" class="btn small ghost" aria-expanded={moreFiltersOpen} onclick={() => (moreFiltersOpen = !moreFiltersOpen)}>
						{moreFiltersOpen ? 'Moins de filtres' : 'Plus de filtres'} {#if activeFilterCount > 0}<span class="tag eau">{activeFilterCount}</span>{/if}
					</button>
					<label class="small inline-check">
						<input type="checkbox" bind:checked={onlyWithContacts} onchange={() => runSearch(lastUsedVisible)} /> Avec tél / e-mail
					</label>
				</div>

				{#if moreFiltersOpen}
					<div class="more-filters">
						{#if cats.includes('copro')}
							<div class="field">
								<label for="mf">Mandat du syndic</label>
								<select id="mf" bind:value={mandateFilter} onchange={() => runSearch(lastUsedVisible)}>
									<option value="all">Tous les mandats</option>
									<option value="active">Mandat en cours uniquement</option>
									<option value="expiring_12m">Fin de mandat dans les 12 prochains mois</option>
								</select>
							</div>
							<div class="grid-2">
								<div class="field"><label for="ml">Lots min.</label><input id="ml" type="number" min="0" bind:value={minLots} placeholder="ex. 15" /></div>
								<div class="field"><label for="mxl">Lots max.</label><input id="mxl" type="number" min="0" bind:value={maxLots} placeholder="illimité" /></div>
							</div>
							<div class="row quick-lots">
								<span class="small muted">Raccourcis :</span>
								{#each [10, 25, 50] as n (n)}
									<button type="button" class="chip small-chip" aria-pressed={minLots === n} onclick={() => { minLots = minLots === n ? null : n; runSearch(lastUsedVisible); }}>{n}+ lots</button>
								{/each}
							</div>
						{/if}

						<label class="inline-check small">
							<input type="checkbox" bind:checked={excludePublic} onchange={() => runSearch(lastUsedVisible)} /> Exclure les acheteurs publics (mairies, administrations)
						</label>

						<div class="grid-2">
							<div class="field">
								<label for="sf">Statut suivi</label>
								<select id="sf" bind:value={statusFilter} onchange={() => runSearch(lastUsedVisible)}>
									<option value="">Tous</option>
									{#each Object.entries(STATUS) as [v, l] (v)}<option value={v}>{l}</option>{/each}
								</select>
							</div>
							<div class="field">
								<label for="sb">Trier par</label>
								<select id="sb" bind:value={sortBy} onchange={() => runSearch(lastUsedVisible)}>
									<option value="default">Pertinence / taille</option>
									<option value="contacts_first">Coordonnées connues d’abord</option>
									<option value="syndic_portfolio">Plus gros portefeuilles syndic</option>
									<option value="lots_desc">Plus grand nombre de lots</option>
									<option value="lots_asc">Petits immeubles d’abord</option>
								</select>
							</div>
						</div>

						<div class="row">
							<button type="button" class="btn small primary" onclick={() => runSearch(lastUsedVisible)} disabled={searching}>Appliquer</button>
							<button type="button" class="btn small ghost" onclick={resetFilters}>Réinitialiser</button>
						</div>

						<details class="small" style="margin-top:0.4rem">
							<summary>Chercher une entreprise hors zone par nom (Sirene)</summary>
							<form class="row" onsubmit={runLookup} style="margin-top:0.4rem">
								<input type="search" aria-label="Nom ou adresse" bind:value={lookupQ} placeholder="ex. nom d’un cabinet" />
								<button class="btn small" type="submit">Chercher</button>
							</form>
							{#if lookupRes}
								{#if lookupRes.error}<p class="notice warn small">{lookupRes.error}</p>{/if}
								<ul class="small">
									{#each lookupRes.hits as h (h.siret)}
										<li><button class="linklike" onclick={() => openLookup(h)}>{h.name}</button> <span class="muted">{h.address}</span></li>
									{/each}
								</ul>
							{/if}
						</details>
					</div>
				{/if}

				{#if checked.length > 0}
					<div class="row" style="margin-top:0.5rem">
						<button class="btn small wide" onclick={() => runSearch(false)} disabled={searching}>Rechercher dans {checked.length} zone(s) enregistrée(s)</button>
					</div>
				{/if}
			</section>
		{:else if sideMode === 'zones'}
			<section class="panel">
				<p class="small muted">Dessinez un secteur sur la carte, un rayon ou un temps de route pour filtrer précisément.</p>
				<ul class="zones">
					{#each territories as t (t.id)}
						<li>
							<label><input type="checkbox" bind:group={checked} value={t.id} /> {t.name}</label>
							<span class="tag">{t.kind === 'radius' ? `rayon ${t.params.km} km` : t.kind === 'isochrone' ? 'temps de route' : 'dessinée'}</span>
							{#if t.kind === 'polygon'}<button class="btn small ghost" onclick={() => editZone(t)}>Modifier</button>{/if}
							<button class="btn small ghost" onclick={() => deleteZone(t)} aria-label="Supprimer {t.name}">✕</button>
						</li>
					{/each}
				</ul>
				<div class="tools">
					<button class="btn small" aria-pressed={tool === 'freehand'} onclick={() => startTool('freehand')}>Main levée</button>
					<button class="btn small" aria-pressed={tool === 'polygon'} onclick={() => startTool('polygon')}>Point par point</button>
					<button class="btn small" aria-pressed={tool === 'radius'} onclick={() => startTool('radius')}>Rayon (km)</button>
					<button class="btn small" aria-pressed={tool === 'isochrone'} onclick={() => startTool('isochrone')}>Temps de route</button>
				</div>
				{#if tool === 'freehand' || tool === 'polygon'}
					<p class="small notice">{tool === 'freehand' ? 'Cliquez sur la carte puis déplacez la souris ; cliquez à nouveau pour fermer.' : 'Cliquez sur chaque sommet ; cliquez sur le premier point pour fermer.'}</p>
				{/if}
				{#if tool === 'edit'}
					<p class="small notice">Déplacez les sommets puis enregistrez.</p>
					<div class="row"><button class="btn small primary" onclick={finishEdit}>Enregistrer</button><button class="btn small" onclick={cancelTool}>Annuler</button></div>
				{/if}
				{#if tool === 'radius' || tool === 'isochrone'}
					<div class="origins">
						<p class="small"><strong>{tool === 'radius' ? 'Centres' : 'Points de départ'}</strong></p>
						<ul class="small">
							{#each origins as o, i (i)}<li>{o.label} <button class="btn small ghost" onclick={() => (origins = origins.filter((_, j) => j !== i))}>Retirer</button></li>{/each}
						</ul>
						<AddressInput id="origin" label="Ajouter une adresse" bind:value={originPick} onpick={addOrigin} />
						{#if data.roundSites.length}<button class="btn small" onclick={addRoundOrigins}>Ajouter les sites de ma tournée</button>{/if}
						{#if tool === 'radius'}
							<div class="field"><label for="km">Rayon (vol d’oiseau)</label><div class="unit-input"><input id="km" type="number" min="0.2" max="100" step="0.5" bind:value={km} /><span class="unit">km</span></div></div>
							<button class="btn small" onclick={previewRadius} disabled={!origins.length}>Voir sur la carte</button>
						{:else}
							<div class="field"><label for="mins">Temps de route (min)</label><input id="mins" type="text" bind:value={minutesList} /></div>
							<button class="btn small" onclick={computeIsochrones} disabled={!origins.length}>Calculer</button>
						{/if}
					</div>
				{/if}
				{#if zoneMsg}<p class="small" role="status">{zoneMsg}</p>{/if}
				{#if pending && tool !== 'edit'}
					<div class="row save">
						<input type="text" aria-label="Nom de la zone" bind:value={zoneName} placeholder="Nom de la zone" />
						<button class="btn small primary" onclick={saveZone}>Enregistrer</button>
						<button class="btn small" onclick={cancelTool}>Annuler</button>
					</div>
				{/if}
				{#if checked.length > 0}
					<button class="btn primary small wide" style="margin-top:0.5rem" onclick={() => { sideMode = 'search'; runSearch(false); }} disabled={searching}>
						Chercher dans {checked.length} zone(s) cochée(s)
					</button>
				{/if}
			</section>
		{:else}
			<section class="panel">
				<p class="small muted">Trouvez les chantiers les plus proches d’un jour de tournée existant, triés par détour réel par la route.</p>
				<div class="grid-2">
					<div class="field">
						<label for="nd">Jour de tournée</label>
						<select id="nd" bind:value={nearDay}>{#each data.settings.workingDays as d (d)}<option value={d}>{WEEKDAY_LABELS[d - 1]}</option>{/each}</select>
					</div>
					<div class="field"><label for="nk">À moins de</label><div class="unit-input"><input id="nk" type="number" min="0.3" max="10" step="0.5" bind:value={nearKm} /><span class="unit">km</span></div></div>
				</div>
				<label class="inline-check small" style="margin-bottom:0.5rem">
					<input type="checkbox" bind:checked={onlyProSyndic} /> Copropriétés avec syndic pro uniquement
				</label>
				<button class="btn primary small wide" onclick={runNear} disabled={nearLoading}>{nearLoading ? 'Calcul des détours…' : 'Trouver les meilleurs détours'}</button>
				{#if near}
					<p class="small" style="margin-top:0.6rem">{near.candidates} candidats ; top {near.shortlist.length} par détour réel (tournée du {date(near.date)}).</p>
					<ol class="small near">
						{#each near.shortlist as n (n.sourceId)}
							<li>
								<button class="linklike" onclick={() => openNear(n)}>{n.name}</button>
								<span class="num">{n.roadDetourMin !== null ? `${formatSignedMinutes(n.roadDetourMin)} de route` : `≈ ${formatSignedMinutes(n.estDetourMin)} (estimé)`}</span>
								<span class="muted">{n.slot ?? ''}{n.lots ? ` · ${n.lots} lots` : ''}</span>
							</li>
						{/each}
					</ol>
				{/if}
			</section>
		{/if}

		{#if error}<p class="notice danger small" role="alert">{error}</p>{/if}

		{#if result}
			<section class="panel results">
				<div class="tabs" role="tablist">
					<button role="tab" aria-selected={tab === 'copro'} onclick={() => { tab = 'copro'; page = 0; }}>Immeubles ({result.copros.length})</button>
					<button role="tab" aria-selected={tab === 'etab'} onclick={() => { tab = 'etab'; page = 0; }}>Décideurs et bureaux ({result.etabs.length})</button>
				</div>
				{#if result.truncated}<p class="notice warn small">Beaucoup de résultats : zoomez sur un quartier ou ajoutez un filtre.</p>{/if}
				{#if listItems.length === 0}
					<p class="muted small">Aucun résultat ici pour ces critères. Dézoomez la carte ou élargissez les filtres.</p>
				{/if}
				<ul class="hits">
					{#each pageItems as h (h.id)}
						<li id="hit-{h.id}">
							<button class="hit" aria-current={selected === h.id} onclick={() => select(h.id)}>
								<span class="dot" style:background={color(h)}></span>
								<span class="hname">{h.name}</span>
								<span class="small muted">{h.address}</span>
								{#if h.type === 'copro'}
									<span class="small">
										{h.lots ?? '?'} lots · {h.syndic ? h.syndic.name : h.buyerStatus === 'unresolved' ? (h.syndicName || 'syndic pro non rattaché') : 'syndic non publié'}
									</span>
								{:else}
									<span class="small">
										{CATEGORY_LABELS[h.category as keyof typeof CATEGORY_LABELS]}{h.linkedCopros ? ` · ${h.linkedCopros} copros (${h.linkedLots} lots)` : ''}
									</span>
									{#if h.publicBuyer}<span class="tag warn">marché public</span>{/if}
								{/if}
								{#if h.contacts?.phone || h.contacts?.email}
									<span class="contact-pills small">
										{#if h.contacts.phone}<span class="cpill">Tél. {h.contacts.phone}</span>{/if}
										{#if h.contacts.email}<span class="cpill">{h.contacts.email}</span>{/if}
									</span>
								{/if}
								{#if h.prospect}<span class="tag marker">{STATUS[h.prospect.status] ?? h.prospect.status}</span>{/if}
							</button>
						</li>
					{/each}
				</ul>
				{#if pageItems.length < listItems.length}<button class="btn small wide" style="margin-top:0.4rem" onclick={() => page++}>Afficher plus ({listItems.length - pageItems.length} restants)</button>{/if}
				<p class="small muted sources">
					{#each result.sources as s (s.source)}{s.label} ({date(s.source_date)}).{' '}{/each}
				</p>
			</section>
		{/if}
	</div>

	<div class="mapcol">
		<!-- Floating map search bar: fly to any town/street + instant "Rechercher ici" pill -->
		<div class="map-toolbar">
			<div class="jump-wrap">
				<input
					type="search"
					aria-label="Aller à une commune ou adresse"
					placeholder="Aller à une commune, rue…"
					bind:value={jumpQ}
					oninput={onJumpInput}
					onfocus={() => (jumpOpen = jumpHits.length > 0)}
				/>
				{#if jumpOpen && jumpHits.length}
					<ul class="jump-list" role="listbox">
						{#each jumpHits as h (h.label)}
							<li><button type="button" onclick={() => flyTo(h)}>{h.label}</button></li>
						{/each}
					</ul>
				{/if}
			</div>
			<button
				type="button"
				class="btn small search-here"
				class:primary={mapMoved}
				onclick={() => runSearch(true)}
				disabled={searching}
			>
				{searching ? 'Recherche…' : mapMoved ? 'Rechercher dans cette zone' : 'Actualiser cette zone'}
			</button>
			{#if result}
				<span class="map-stat small">
					{hits.length} résultat{hits.length > 1 ? 's' : ''}{#if result.stats.withContacts > 0} · <strong>{result.stats.withContacts} avec contact</strong>{/if}
				</span>
			{/if}
		</div>

		<LeafletMap center={initialCenter} zoom={initialZoom} height="calc(100dvh - 10rem)" label="Carte des zones et des résultats" onready={ready} />
		<p class="small legend">
			<span><i style="background:#0f6e6a"></i> copropriété</span>
			<span><i style="background:#1d2433"></i> syndic</span>
			<span><i style="background:#b65a00"></i> centre d’affaires</span>
			<span><i style="background:#6b3fa0"></i> bureaux</span>
			<span><i style="background:#c99400"></i> déjà suivi</span>
			<span><i class="sq"></i> ma tournée</span>
		</p>
		{#if selectedHit}
			<div class="card-wrap panel">
				{#key selectedHit.id}
					<ProspectCard
						hit={selectedHit}
						templates={data.templates}
						workingDays={data.settings.workingDays}
						sender={{ ...data.settings.sender, fallbackName: data.user.name }}
						{syndicStats}
						onsaved={() => runSearch(lastUsedVisible)}
						onclose={() => (selected = null)}
					/>
				{/key}
			</div>
		{/if}
	</div>
</div>

<style>
	.head {
		display: flex;
		align-items: center;
		gap: 1rem;
		margin-bottom: 0.5rem;
	}
	.head h1 {
		margin: 0;
	}
	.switch {
		display: none;
		margin-left: auto;
	}
	.switch .btn[aria-pressed='true'],
	.tools .btn[aria-pressed='true'] {
		background: var(--ink);
		color: #fff;
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(20rem, 26rem) 1fr;
		gap: 1rem;
		align-items: start;
	}
	.side {
		display: grid;
		gap: 0.65rem;
		min-width: 0;
	}
	.mode-tabs {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.25rem;
		background: var(--surface-2);
		padding: 0.25rem;
		border-radius: var(--radius-s);
		border: 1px solid var(--line);
	}
	.mode-tabs button {
		background: none;
		border: 0;
		padding: 0.4rem 0.35rem;
		border-radius: var(--radius-s);
		font: inherit;
		font-size: var(--step--1);
		font-weight: 600;
		color: var(--ink-2);
		cursor: pointer;
	}
	.mode-tabs button[aria-selected='true'] {
		background: var(--surface);
		color: var(--eau-strong);
		box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
	}
	.filters-panel {
		display: grid;
		gap: 0.55rem;
	}
	.cat-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.chip {
		background: var(--surface);
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		padding: 0.22rem 0.6rem;
		font: inherit;
		font-size: var(--step--1);
		font-weight: 500;
		cursor: pointer;
	}
	.chip[aria-pressed='true'] {
		background: var(--eau);
		border-color: var(--eau);
		color: #fff;
	}
	.small-chip {
		padding: 0.15rem 0.45rem;
	}
	.pro-toggle,
	.inline-check {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-weight: 500;
		cursor: pointer;
	}
	.pro-toggle {
		padding: 0.4rem 0.55rem;
		background: var(--eau-soft);
		border-radius: var(--radius-s);
		font-size: var(--step--1);
	}
	.search-row {
		flex-wrap: nowrap;
	}
	.search-row input {
		flex: 1 1 auto;
		min-width: 0;
	}
	.filter-bar {
		justify-content: space-between;
		align-items: center;
	}
	.more-filters {
		border-top: 1px solid var(--line);
		padding-top: 0.6rem;
		display: grid;
		gap: 0.55rem;
	}
	.quick-lots {
		align-items: center;
		gap: 0.35rem;
	}
	.mapcol {
		position: sticky;
		top: 3.8rem;
		min-width: 0;
	}
	.map-toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.45rem;
		margin-bottom: 0.45rem;
	}
	.jump-wrap {
		position: relative;
		flex: 1 1 13rem;
		max-width: 22rem;
	}
	.jump-wrap input {
		width: 100%;
	}
	.jump-list {
		position: absolute;
		top: calc(100% + 2px);
		left: 0;
		right: 0;
		z-index: 1050;
		background: var(--surface);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-s);
		box-shadow: var(--shadow-pop);
		list-style: none;
		margin: 0;
		padding: 0.25rem;
	}
	.jump-list button {
		display: block;
		width: 100%;
		text-align: left;
		background: none;
		border: 0;
		padding: 0.4rem 0.5rem;
		font: inherit;
		font-size: var(--step--1);
		cursor: pointer;
		border-radius: var(--radius-s);
	}
	.jump-list button:hover {
		background: var(--eau-soft);
	}
	.map-stat {
		color: var(--ink-2);
		margin-left: auto;
	}
	.card-wrap {
		position: absolute;
		top: 3.2rem;
		right: 0.6rem;
		width: min(31rem, 94%);
		max-height: calc(100dvh - 12rem);
		overflow: auto;
		z-index: 900;
		box-shadow: var(--shadow-pop);
	}
	@media (max-width: 860px) {
		.switch {
			display: flex;
		}
		.layout {
			grid-template-columns: 1fr;
		}
		.layout[data-view='list'] .mapcol {
			position: static;
		}
		.layout[data-view='list'] .mapcol :global(.wrap),
		.layout[data-view='list'] .mapcol .legend,
		.layout[data-view='list'] .map-toolbar {
			display: none;
		}
		.layout[data-view='map'] .side {
			display: none;
		}
		.card-wrap {
			position: static;
			width: 100%;
			max-height: none;
			margin-top: 0.75rem;
		}
	}
	.zones {
		list-style: none;
		padding: 0;
		margin: 0.5rem 0;
	}
	.zones li {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		align-items: center;
		padding: 0.25rem 0;
		border-bottom: 1px solid var(--line);
	}
	.zones label {
		font-weight: 500;
		display: flex;
		gap: 0.35rem;
		align-items: center;
		margin-right: auto;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		margin: 0.5rem 0;
	}
	.origins {
		border: 1px dashed var(--line-strong);
		padding: 0.6rem;
		border-radius: var(--radius-s);
	}
	.save input {
		flex: 1 1 10rem;
	}
	.wide {
		width: 100%;
	}
	.tabs {
		display: flex;
		gap: 0.25rem;
		border-bottom: 1px solid var(--line);
		margin-bottom: 0.5rem;
	}
	.tabs button {
		background: none;
		border: 0;
		padding: 0.5rem 0.6rem;
		font-weight: 650;
		color: var(--ink-2);
		cursor: pointer;
		border-bottom: 3px solid transparent;
	}
	.tabs button[aria-selected='true'] {
		color: var(--ink);
		border-bottom-color: var(--eau);
	}
	.hits {
		list-style: none;
		padding: 0;
		margin: 0;
		max-height: 55vh;
		overflow: auto;
	}
	.hit {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.1rem 0.5rem;
		width: 100%;
		text-align: left;
		background: none;
		border: 0;
		border-bottom: 1px solid var(--line);
		padding: 0.5rem 0.25rem;
		cursor: pointer;
	}
	.hit > :not(.dot) {
		grid-column: 2;
	}
	.hit .dot {
		grid-row: 1 / span 4;
		width: 12px;
		height: 12px;
		border-radius: 50%;
		margin-top: 0.3rem;
	}
	.hit[aria-current='true'] {
		background: var(--eau-soft);
	}
	.hname {
		font-weight: 650;
	}
	.contact-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		margin-top: 0.15rem;
	}
	.cpill {
		background: var(--ok-soft, #e8f5ee);
		color: var(--eau-strong);
		padding: 0.08rem 0.4rem;
		border-radius: 4px;
		font-weight: 600;
	}
	.hit .tag {
		justify-self: start;
	}
	.linklike {
		background: none;
		border: 0;
		padding: 0;
		color: var(--eau-strong);
		text-decoration: underline;
		cursor: pointer;
		text-align: left;
	}
	.near {
		padding-left: 1.1rem;
		display: grid;
		gap: 0.3rem;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 0.9rem;
		margin: 0.35rem 0 0;
	}
	.legend i {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		margin-right: 0.25rem;
	}
	.legend i.sq {
		border-radius: 2px;
		background: #fff;
		border: 3px solid #0f6e6a;
	}
	.sources {
		margin-top: 0.75rem;
	}
	:global(.round-pin span) {
		display: block;
		width: 16px;
		height: 16px;
		border-radius: 3px;
		background: #fff;
		border: 3px solid #0f6e6a;
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
	}
	:global(.home-pin span) {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		background: var(--ink);
		color: #fff;
		font-weight: 700;
	}
	:global(.buyer-pin span) {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: #1d2433;
		color: #fff;
		font-size: 12px;
		font-weight: 700;
		border: 2px solid #fff;
	}
</style>
