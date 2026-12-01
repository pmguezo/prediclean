<script lang="ts">
	import LeafletMap from './LeafletMap.svelte';
	import type { Map as LMap, Marker } from 'leaflet';

	let {
		lat = $bindable(),
		lng = $bindable(),
		fallback,
		onmove
	}: { lat: number | null; lng: number | null; fallback: [number, number]; onmove?: (lat: number, lng: number) => void } = $props();

	let marker: Marker | null = null;
	let mapRef: LMap | null = null;
	let LRef: typeof import('leaflet') | null = null;

	function place(map: LMap, L: typeof import('leaflet'), la: number, ln: number) {
		if (!marker) {
			marker = L.marker([la, ln], { draggable: true, keyboard: true, title: 'Position du site (déplaçable)', alt: 'Position du site' }).addTo(map);
			marker.on('dragend', () => {
				const p = marker!.getLatLng();
				lat = p.lat;
				lng = p.lng;
				onmove?.(p.lat, p.lng);
			});
		} else marker.setLatLng([la, ln]);
	}

	function ready(map: LMap, L: typeof import('leaflet')) {
		mapRef = map;
		LRef = L;
		// default marker icons from the leaflet package are resolved by the bundler poorly; use a simple divIcon
		L.Marker.prototype.options.icon = L.divIcon({ className: 'pin-icon', html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 22] });
		if (lat !== null && lng !== null) place(map, L, lat, lng);
		map.on('click', (e) => {
			lat = e.latlng.lat;
			lng = e.latlng.lng;
			place(map, L, e.latlng.lat, e.latlng.lng);
			onmove?.(e.latlng.lat, e.latlng.lng);
		});
	}

	$effect(() => {
		if (mapRef && LRef && lat !== null && lng !== null) {
			place(mapRef, LRef, lat, lng);
			mapRef.setView([lat, lng], Math.max(mapRef.getZoom(), 16));
		}
	});
</script>

<p class="small muted">Si le point n’est pas sur le bon immeuble, faites-le glisser ou cliquez au bon endroit sur la carte.</p>
<LeafletMap center={lat !== null && lng !== null ? [lat, lng] : fallback} zoom={lat !== null ? 16 : 11} height="260px" label="Position du site" onready={ready} />

<style>
	:global(.pin-icon span) {
		display: block;
		width: 22px;
		height: 22px;
		border-radius: 50% 50% 50% 0;
		transform: rotate(-45deg);
		background: var(--eau);
		border: 3px solid #fff;
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
	}
</style>
