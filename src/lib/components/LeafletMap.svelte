<script lang="ts">
	import 'leaflet/dist/leaflet.css';
	import type { Map as LMap } from 'leaflet';

	type Leaflet = typeof import('leaflet');
	let {
		center,
		zoom = 12,
		label = 'Carte',
		height = '420px',
		onready
	}: {
		center: [number, number];
		zoom?: number;
		label?: string;
		height?: string;
		onready?: (map: LMap, L: Leaflet) => void | (() => void) | Promise<void>;
	} = $props();

	let failed = $state(false);

	function mount(node: HTMLElement) {
		let map: LMap | undefined;
		let cleanup: void | (() => void);
		let cancelled = false;
		import('leaflet')
			.then((mod) => {
				if (cancelled) return;
				const L = (mod.default ?? mod) as Leaflet;
				map = L.map(node, { zoomControl: true, attributionControl: true }).setView(center, zoom);
				// Plan IGN v2 (Géoplateforme WMTS, Etalab 2.0 licence, no key, no request quota)
				const ign = L.tileLayer(
					'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
					{ maxZoom: 19, minZoom: 5, attribution: '&copy; <a href="https://www.ign.fr/" target="_blank" rel="noopener">IGN</a> Plan IGN · Géoplateforme' }
				);
				ign.addTo(map);
				ign.on('tileerror', () => (failed = true));
				ign.on('tileload', () => (failed = false));
				map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
				const r = onready?.(map, L);
				if (r instanceof Promise) r.catch((e) => console.error('[carte] initialisation', e));
				cleanup = typeof r === 'function' ? r : undefined;
				// keep size right when the container is revealed (mobile list/map switch)
				const ro = new ResizeObserver(() => map?.invalidateSize());
				ro.observe(node);
				const prev = cleanup;
				cleanup = () => {
					ro.disconnect();
					if (typeof prev === 'function') prev();
				};
			})
			.catch((e) => {
				console.error('[carte]', e);
				failed = true;
			});
		return () => {
			cancelled = true;
			if (typeof cleanup === 'function') cleanup();
			map?.remove();
		};
	}
</script>

<div class="wrap" style:height>
	<div class="map" role="region" aria-label={label} {@attach mount}></div>
	{#if failed}
		<p class="offline small" role="status">Fond de carte indisponible pour le moment : les points et la liste restent utilisables.</p>
	{/if}
</div>

<style>
	.wrap {
		position: relative;
		border-radius: var(--radius-m);
		overflow: hidden;
		border: 1px solid var(--line);
		background: #e8ece9;
	}
	.map {
		position: absolute;
		inset: 0;
	}
	.offline {
		position: absolute;
		left: 0.5rem;
		bottom: 0.5rem;
		right: 0.5rem;
		z-index: 800;
		margin: 0;
		background: var(--warn-soft);
		border: 1px solid #efd39a;
		padding: 0.35rem 0.6rem;
		border-radius: var(--radius-s);
	}
	.wrap :global(.leaflet-container) {
		font-family: var(--font);
	}
</style>
