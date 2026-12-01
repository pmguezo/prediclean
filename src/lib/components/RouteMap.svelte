<script lang="ts">
	import LeafletMap from './LeafletMap.svelte';
	import type { Map as LMap, LayerGroup } from 'leaflet';

	export interface MapStop {
		id: string;
		label: string;
		lat: number;
		lng: number;
		order: number | null;
		kind: 'visit' | 'home' | 'proposed' | 'prospect';
		time?: string;
	}
	export interface MapLeg {
		from: [number, number];
		to: [number, number];
		kind: 'base' | 'new' | 'displaced';
		uncertain?: boolean;
		label?: string;
	}

	let {
		stops,
		legs,
		center,
		selected = null,
		height = '420px',
		label = 'Carte de la tournée',
		onselect
	}: {
		stops: MapStop[];
		legs: MapLeg[];
		center: [number, number];
		selected?: string | null;
		height?: string;
		label?: string;
		onselect?: (id: string) => void;
	} = $props();

	let map = $state.raw<LMap | null>(null);
	let L = $state.raw<typeof import('leaflet') | null>(null);
	let layer: LayerGroup | null = null;
	let fittedFor = '';

	function ready(m: LMap, lib: typeof import('leaflet')) {
		map = m;
		L = lib;
		layer = lib.layerGroup().addTo(m);
	}

	const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

	$effect(() => {
		if (!map || !L || !layer) return;
		const lib = L;
		layer.clearLayers();
		for (const l of legs) {
			const style =
				l.kind === 'new'
					? { color: '#c99400', weight: 5, dashArray: '10 7', opacity: 0.95 }
					: l.kind === 'displaced'
						? { color: '#b3261e', weight: 3, dashArray: '2 7', opacity: 0.85 }
						: { color: '#0f6e6a', weight: 4, opacity: l.uncertain ? 0.45 : 0.75, dashArray: l.uncertain ? '6 6' : undefined };
			const line = lib.polyline([l.from, l.to], style);
			if (l.label) line.bindTooltip(esc(l.label), { sticky: true });
			line.addTo(layer);
		}
		for (const s of stops) {
			const cls = `rm-pin rm-${s.kind}${selected === s.id ? ' rm-sel' : ''}`;
			const text = s.kind === 'home' ? '⌂' : s.order !== null ? String(s.order) : '';
			const icon = lib.divIcon({ className: cls, html: `<span>${text}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] });
			const m = lib.marker([s.lat, s.lng], { icon, title: s.label, alt: s.label, keyboard: true, riseOnHover: true });
			m.bindTooltip(`${s.time ? esc(s.time) + ' · ' : ''}${esc(s.label)}`);
			m.on('click', () => onselect?.(s.id));
			m.on('keypress', (e) => {
				if ((e as unknown as { originalEvent: KeyboardEvent }).originalEvent.key === 'Enter') onselect?.(s.id);
			});
			m.addTo(layer);
		}
		const sig = stops.map((s) => s.id).join('|');
		if (sig !== fittedFor && stops.length > 0) {
			fittedFor = sig;
			const b = lib.latLngBounds(stops.map((s) => [s.lat, s.lng] as [number, number]));
			map.fitBounds(b.pad(0.2), { maxZoom: 15 });
		}
	});
</script>

<LeafletMap {center} zoom={12} {height} {label} onready={ready} />
<p class="legend small">
	<span><i class="sw base"></i> trajet actuel</span>
	<span><i class="sw new"></i> trajet ajouté</span>
	<span><i class="sw disp"></i> trajet remplacé</span>
	<span><i class="sw unc"></i> estimé (incertain)</span>
</p>

<style>
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem 1rem;
		margin: 0.35rem 0 0;
		color: var(--ink-2);
	}
	.sw {
		display: inline-block;
		width: 22px;
		height: 0;
		vertical-align: middle;
		border-top: 4px solid #0f6e6a;
	}
	.sw.new {
		border-top: 4px dashed #c99400;
	}
	.sw.disp {
		border-top: 3px dotted #b3261e;
	}
	.sw.unc {
		border-top: 4px dashed rgba(15, 110, 106, 0.45);
	}
	:global(.rm-pin span) {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		font-weight: 800;
		font-size: 13px;
		color: #fff;
		background: #0f6e6a;
		border: 2px solid #fff;
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
	}
	:global(.rm-home span) {
		background: #1d2433;
	}
	:global(.rm-proposed span) {
		background: #f2c230;
		color: #1d2433;
		border-color: #1d2433;
	}
	:global(.rm-prospect span) {
		background: #fff;
		color: #1d2433;
		border: 2px solid #1d2433;
		width: 18px;
		height: 18px;
	}
	:global(.rm-sel span) {
		outline: 3px solid #1a5fd0;
		outline-offset: 2px;
	}
</style>
