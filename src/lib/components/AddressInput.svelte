<script lang="ts">
	export interface PickedAddress {
		label: string;
		lat: number;
		lng: number;
		status: 'ok' | 'ambiguous' | 'manual';
		score?: number;
		reason?: string;
	}
	interface Candidate {
		label: string;
		lat: number;
		lng: number;
		score: number;
		type: string;
	}
	let {
		id,
		label,
		value = $bindable(null),
		hint = '',
		required = false,
		onpick
	}: {
		id: string;
		label: string;
		value?: PickedAddress | null;
		hint?: string;
		required?: boolean;
		onpick?: (a: PickedAddress) => void;
	} = $props();

	let query = $state(value?.label ?? '');
	let candidates = $state<Candidate[]>([]);
	let open = $state(false);
	let loading = $state(false);
	let info = $state('');
	let activeIndex = $state(-1);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let seq = 0;

	function onInput() {
		open = true;
		activeIndex = -1;
		clearTimeout(timer);
		if (query.trim().length < 3) {
			candidates = [];
			return;
		}
		timer = setTimeout(search, 300);
	}

	async function search() {
		const mine = ++seq;
		loading = true;
		info = '';
		try {
			const res = await fetch(`/api/geo/search?q=${encodeURIComponent(query)}`);
			const data = await res.json();
			if (mine !== seq) return;
			candidates = data.candidates ?? [];
			info = data.status === 'unavailable' ? data.reason : data.status === 'ambiguous' ? (data.reason ?? '') : '';
			if (candidates.length === 0 && !info) info = 'Aucune adresse trouvée. Vérifiez la saisie ou placez le point sur la carte.';
		} catch {
			info = 'Recherche indisponible. Vous pourrez placer le point à la main.';
		} finally {
			if (mine === seq) loading = false;
		}
	}

	function pick(c: Candidate, i: number) {
		const close = candidates.filter((x, j) => j !== i && x.score > c.score - 0.03).length > 0;
		const status: PickedAddress['status'] = c.type === 'housenumber' && c.score >= 0.6 && !close ? 'ok' : 'ambiguous';
		value = {
			label: c.label,
			lat: c.lat,
			lng: c.lng,
			status,
			score: c.score,
			reason: status === 'ambiguous' ? (c.type !== 'housenumber' ? 'Position approximative (rue ou commune) : vérifiez le point sur la carte.' : 'Adresse ambiguë : vérifiez le point.') : undefined
		};
		query = c.label;
		open = false;
		onpick?.(value);
	}

	function onKey(e: KeyboardEvent) {
		if (!open || candidates.length === 0) return;
		if (e.key === 'ArrowDown') {
			activeIndex = (activeIndex + 1) % candidates.length;
			e.preventDefault();
		} else if (e.key === 'ArrowUp') {
			activeIndex = (activeIndex - 1 + candidates.length) % candidates.length;
			e.preventDefault();
		} else if (e.key === 'Enter' && activeIndex >= 0) {
			pick(candidates[activeIndex], activeIndex);
			e.preventDefault();
		} else if (e.key === 'Escape') {
			open = false;
		}
	}
</script>

<div class="field addr">
	<label for={id}>{label}</label>
	{#if hint}<span class="hint" id="{id}-hint">{hint}</span>{/if}
	<input
		{id}
		type="text"
		role="combobox"
		autocomplete="off"
		aria-autocomplete="list"
		aria-expanded={open && candidates.length > 0}
		aria-controls="{id}-list"
		aria-activedescendant={activeIndex >= 0 ? `${id}-opt-${activeIndex}` : undefined}
		aria-describedby={hint ? `${id}-hint` : undefined}
		{required}
		bind:value={query}
		oninput={onInput}
		onkeydown={onKey}
		onblur={() => setTimeout(() => (open = false), 150)}
		placeholder="N°, rue, code postal, ville"
	/>
	{#if open && (candidates.length > 0 || loading || info)}
		<ul class="list" id="{id}-list" role="listbox">
			{#if loading}<li class="muted small" role="presentation">Recherche…</li>{/if}
			{#each candidates as c, i (c.label + i)}
				<li
					id="{id}-opt-{i}"
					role="option"
					aria-selected={i === activeIndex}
					class:active={i === activeIndex}
					onmousedown={(e) => {
						e.preventDefault();
						pick(c, i);
					}}
				>
					{c.label}
					{#if c.type !== 'housenumber'}<span class="tag warn">approximatif</span>{/if}
				</li>
			{/each}
			{#if info}<li class="small info" role="presentation">{info}</li>{/if}
		</ul>
	{/if}
	{#if value}
		<span class="small picked">
			{#if value.status === 'ok'}
				<span class="tag ok">Adresse trouvée</span>
			{:else if value.status === 'manual'}
				<span class="tag eau">Point placé à la main</span>
			{:else}
				<span class="tag warn">À vérifier</span> {value.reason}
			{/if}
		</span>
	{/if}
</div>

<style>
	.addr {
		position: relative;
	}
	.list {
		position: absolute;
		top: 100%;
		left: 0;
		right: 0;
		z-index: 1200;
		list-style: none;
		margin: 0.2rem 0 0;
		padding: 0.25rem;
		background: var(--surface);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-s);
		box-shadow: var(--shadow-pop);
		max-height: 18rem;
		overflow: auto;
	}
	.list li {
		padding: 0.5rem 0.6rem;
		border-radius: 4px;
		cursor: pointer;
	}
	.list li[role='option']:hover,
	.list li.active {
		background: var(--eau-soft);
	}
	.info {
		color: var(--warn);
		cursor: default !important;
	}
	.picked {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		flex-wrap: wrap;
	}
</style>
