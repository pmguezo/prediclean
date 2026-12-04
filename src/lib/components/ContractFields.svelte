<script lang="ts">
	import TimeInput from './TimeInput.svelte';
	import MoneyInput from './MoneyInput.svelte';
	import { WEEKDAY_LABELS } from '#lib/domain/dates.ts';

	export interface ContractDraft {
		kind: 'once' | 'weekly' | 'monthly_nth';
		date: string;
		weekdays: number[];
		intervalWeeks: number;
		nth: number;
		nthWeekday: number;
		start_date: string;
		end_date: string;
		duration_min: number;
		window_start: number;
		window_end: number;
		fixed: boolean;
		fixed_start: number;
		billing_mode: 'per_visit' | 'hourly' | 'monthly';
		price_cents: number | null;
		price_free: boolean;
		proration: 'full' | 'calendar_days' | 'scheduled_visits';
		supplies_cents: number | null;
		parking_cents: number | null;
	}

	let { draft = $bindable(), idp = 'c' }: { draft: ContractDraft; idp?: string } = $props();

	function toggle(d: number) {
		draft.weekdays = draft.weekdays.includes(d) ? draft.weekdays.filter((x) => x !== d) : [...draft.weekdays, d].sort();
	}
</script>

<fieldset class="kind">
	<legend>Fréquence</legend>
	<label><input type="radio" bind:group={draft.kind} value="weekly" /> Toutes les semaines (ou toutes les N semaines)</label>
	<label><input type="radio" bind:group={draft.kind} value="monthly_nth" /> Une fois par mois</label>
	<label><input type="radio" bind:group={draft.kind} value="once" /> Une seule fois</label>
</fieldset>

{#if draft.kind === 'weekly'}
	<fieldset class="days">
		<legend>Jours de passage</legend>
		{#each WEEKDAY_LABELS as d, i (d)}
			<label class="day"><input type="checkbox" checked={draft.weekdays.includes(i + 1)} onchange={() => toggle(i + 1)} /> {d}</label>
		{/each}
	</fieldset>
	<div class="field narrow">
		<label for="{idp}-iv">Toutes les</label>
		<div class="unit-input"><input id="{idp}-iv" type="number" min="1" max="8" bind:value={draft.intervalWeeks} /><span class="unit">semaine(s)</span></div>
	</div>
{:else if draft.kind === 'monthly_nth'}
	<div class="grid-2">
		<div class="field">
			<label for="{idp}-nth">Le</label>
			<select id="{idp}-nth" bind:value={draft.nth}>
				<option value={1}>premier</option><option value={2}>deuxième</option><option value={3}>troisième</option><option value={4}>quatrième</option><option value={-1}>dernier</option>
			</select>
		</div>
		<div class="field">
			<label for="{idp}-nwd">Jour</label>
			<select id="{idp}-nwd" bind:value={draft.nthWeekday}>
				{#each WEEKDAY_LABELS as d, i (d)}<option value={i + 1}>{d}</option>{/each}
			</select>
		</div>
	</div>
{:else}
	<div class="field narrow"><label for="{idp}-date">Date</label><input id="{idp}-date" type="date" bind:value={draft.date} /></div>
{/if}

{#if draft.kind !== 'once'}
	<div class="grid-2">
		<div class="field"><label for="{idp}-sd">À partir du</label><input id="{idp}-sd" type="date" bind:value={draft.start_date} /></div>
		<div class="field"><label for="{idp}-ed">Jusqu’au (facultatif)</label><input id="{idp}-ed" type="date" bind:value={draft.end_date} /></div>
	</div>
{/if}

<div class="grid-2">
	<div class="field">
		<label for="{idp}-dur">Durée sur place</label>
		<div class="unit-input"><input id="{idp}-dur" type="number" min="5" max="720" step="5" bind:value={draft.duration_min} /><span class="unit">min</span></div>
	</div>
</div>
<div class="grid-2">
	<TimeInput id="{idp}-ws" label="Accès possible à partir de" bind:minutes={draft.window_start} />
	<TimeInput id="{idp}-we" label="Doit être terminé avant" bind:minutes={draft.window_end} />
</div>
<label class="check"><input type="checkbox" bind:checked={draft.fixed} /> Rendez-vous à heure fixe (le passage ne peut pas être déplacé)</label>
{#if draft.fixed}
	<div class="narrow"><TimeInput id="{idp}-fx" label="Heure du rendez-vous" bind:minutes={draft.fixed_start} /></div>
{/if}

<fieldset class="kind">
	<legend>Facturation</legend>
	<label><input type="radio" bind:group={draft.billing_mode} value="per_visit" /> Prix par passage</label>
	<label><input type="radio" bind:group={draft.billing_mode} value="hourly" /> Prix à l’heure</label>
	<label><input type="radio" bind:group={draft.billing_mode} value="monthly" /> Forfait mensuel</label>
</fieldset>
<label class="check"><input type="checkbox" bind:checked={draft.price_free} /> Passage offert (0 €)</label>
{#if draft.billing_mode === 'monthly'}
	<div class="field">
		<label for="{idp}-pro">Mois incomplets (début, fin, absences)</label>
		<select id="{idp}-pro" bind:value={draft.proration}>
			<option value="full">Forfait complet : montant entier pour chaque mois comptant au moins un passage</option>
			<option value="calendar_days">Prorata des jours du mois couverts par le contrat</option>
			<option value="scheduled_visits">Prorata des passages prévus par rapport au mois complet</option>
		</select>
	</div>
{/if}
<div class="grid-2">
	<MoneyInput
		id="{idp}-price"
		label={draft.billing_mode === 'per_visit' ? 'Prix HT par passage' : draft.billing_mode === 'hourly' ? 'Prix HT par heure sur place' : 'Forfait HT par mois'}
		unit={draft.billing_mode === 'per_visit' ? '€ HT' : draft.billing_mode === 'hourly' ? '€ HT / h' : '€ HT / mois'}
		bind:cents={draft.price_cents}
		allowEmpty
		hint="Laissez vide si le prix reste à définir (jamais compté à 0 €)"
	/>
	<MoneyInput id="{idp}-sup" label="Fournitures par passage" unit="€ HT" bind:cents={draft.supplies_cents} allowEmpty hint="Laissez vide pour reprendre la valeur de vos réglages" />
	<MoneyInput id="{idp}-park" label="Parking ou péage par passage" unit="€" bind:cents={draft.parking_cents} />
</div>

<style>
	.kind,
	.days {
		border: 0;
		padding: 0;
		margin: 0 0 1rem;
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem 1rem;
	}
	legend {
		font-weight: 600;
		margin-bottom: 0.4rem;
	}
	.kind label {
		font-weight: 500;
		display: flex;
		gap: 0.4rem;
		align-items: center;
	}
	.day {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.35rem 0.65rem;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		font-weight: 500;
		text-transform: capitalize;
	}
	.day:has(input:checked) {
		background: var(--eau-soft);
		border-color: var(--eau);
	}
	.narrow {
		max-width: 16rem;
	}
	.check {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		font-weight: 500;
		margin-bottom: 0.9rem;
	}
</style>
