<script lang="ts">
	let {
		id,
		label,
		cents = $bindable(0),
		unit = '€',
		hint = '',
		allowEmpty = false,
		empty = $bindable(false),
		onchange,
		onfocus
	}: {
		id: string;
		label: string;
		cents?: number | null;
		unit?: string;
		hint?: string;
		allowEmpty?: boolean;
		empty?: boolean;
		onchange?: () => void;
		onfocus?: () => void;
	} = $props();

	const toText = (c: number | null | undefined) => (c === null || c === undefined ? '' : (c / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2, useGrouping: false }));
	let text = $state(toText(cents));
	let invalid = $state(false);
	let lastCents = cents;

	$effect(() => {
		// external change (e.g. reset) → refresh the text without fighting the user's typing
		if (cents !== lastCents) {
			lastCents = cents;
			text = toText(cents);
		}
	});

	function commit() {
		const t = text.replace(/\s|€/g, '').replace(',', '.');
		if (t === '') {
			invalid = !allowEmpty;
			if (allowEmpty) {
				empty = true;
				cents = null;
				lastCents = null;
				onchange?.();
			}
			return;
		}
		const n = Number(t);
		if (!Number.isFinite(n) || n < 0) {
			invalid = true;
			return;
		}
		invalid = false;
		empty = false;
		cents = Math.round(n * 100);
		lastCents = cents;
		onchange?.();
	}
</script>

<div class="field">
	<label for={id}>{label}</label>
	{#if hint}<span class="hint" id="{id}-hint">{hint}</span>{/if}
	<div class="unit-input">
		<input
			{id}
			type="text"
			inputmode="decimal"
			bind:value={text}
			oninput={commit}
			{onfocus}
			aria-invalid={invalid}
			aria-describedby={hint ? `${id}-hint` : undefined}
		/>
		<span class="unit">{unit}</span>
	</div>
	{#if invalid}<span class="small" style="color: var(--danger)">Saisissez un montant positif, par exemple 24,50.</span>{/if}
</div>
