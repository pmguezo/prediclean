<script lang="ts">
	// 24-hour text input (HH:MM), independent of the browser's locale.
	let {
		id,
		label,
		minutes = $bindable(0),
		hint = '',
		onchange
	}: { id: string; label: string; minutes?: number | null; hint?: string; onchange?: () => void } = $props();

	const toText = (m: number | null | undefined) =>
		m === null || m === undefined ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
	let text = $state(toText(minutes));
	let invalid = $state(false);
	let last = minutes;
	$effect(() => {
		if (minutes !== last) {
			last = minutes;
			text = toText(minutes);
		}
	});
	function commit() {
		const m = /^(\d{1,2})\s*[:hH]\s*(\d{2})?$/.exec(text.trim());
		const h = m ? Number(m[1]) : NaN;
		const mm = m ? Number(m[2] ?? 0) : NaN;
		if (!m || h > 24 || mm > 59 || (h === 24 && mm > 0)) {
			invalid = text.trim() !== '';
			return;
		}
		invalid = false;
		minutes = h * 60 + mm;
		last = minutes;
		onchange?.();
	}
</script>

<div class="field">
	<label for={id}>{label}</label>
	{#if hint}<span class="hint">{hint}</span>{/if}
	<input {id} type="text" inputmode="numeric" placeholder="HH:MM" maxlength="5" autocomplete="off" bind:value={text} oninput={commit} onblur={() => (text = invalid ? text : toText(minutes))} aria-invalid={invalid} />
	{#if invalid}<span class="small" style="color: var(--danger)">Heure au format 24 h, par exemple 08:30 ou 14:00.</span>{/if}
</div>
