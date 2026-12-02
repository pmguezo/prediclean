<script lang="ts">
	import { onDestroy } from 'svelte';
	import RouteMap, { type MapLeg, type MapStop } from '#lib/components/RouteMap.svelte';
	import { COPROS, DEMO_NOTE, HOME, ROUND, SYNDIC, draftFor, monthOutcome, simulateSlot } from './adapter.ts';
	import { StoryPlayer, observe } from './player.svelte.ts';
	import { formatEur, formatSignedEur, formatSignedMinutes, formatKm } from '#lib/domain/money.ts';
	import { minutesToHHMM } from '#lib/domain/dates.ts';

	const STEPS = ['Un quartier', 'Une copropriété', 'Son syndic', 'Le créneau et le prix', 'Le message', 'Le mois'];
	const player = new StoryPlayer(STEPS.length);
	onDestroy(() => player.destroy());

	let siteId = $state(COPROS[0].id);
	const copro = $derived(COPROS.find((c) => c.id === siteId)!);
	const slot = $derived(simulateSlot(copro));
	let price = $state<number | null>(null);
	const proposed = $derived(price ?? (slot ? Math.ceil(slot.floorCents / 100) * 100 + 500 : 0));
	const month = $derived(slot ? monthOutcome(slot, proposed, copro.duration) : null);
	let subject = $state('');
	let body = $state('');
	let edited = $state(false);
	$effect(() => {
		const d = draftFor(copro, slot, proposed);
		if (!edited) {
			subject = d.subject;
			body = d.body;
		}
	});
	function reset() {
		siteId = COPROS[0].id;
		price = null;
		edited = false;
		player.replay();
	}

	const mapStops = $derived.by((): MapStop[] => {
		const s: MapStop[] = [{ id: 'home', label: HOME.label!, lat: HOME.lat, lng: HOME.lng, order: null, kind: 'home' }];
		ROUND.forEach((r, i) => s.push({ id: r.id, label: r.loc.label!, lat: r.loc.lat, lng: r.loc.lng, order: i + 1, kind: 'visit' }));
		for (const c of COPROS) s.push({ id: c.id, label: `${c.name} · ${c.lots} lots`, lat: c.loc.lat, lng: c.loc.lng, order: null, kind: c.id === siteId && player.step >= 3 ? 'proposed' : 'prospect' });
		return s;
	});
	const mapLegs = $derived.by((): MapLeg[] => {
		if (!slot || player.step < 3) return [];
		const items = slot.day.items.filter((i) => i.stop.kind === 'visit');
		const legs: MapLeg[] = [];
		let prev: [number, number] = [HOME.lat, HOME.lng];
		for (const it of items) {
			const to: [number, number] = [it.stop.loc!.lat, it.stop.loc!.lng];
			legs.push({ from: prev, to, kind: it.stop.status === 'proposed' || prev[0] === copro.loc.lat ? 'new' : 'base' });
			prev = to;
		}
		legs.push({ from: prev, to: [HOME.lat, HOME.lng], kind: 'base' });
		return legs;
	});
</script>

<div class="story" use:observe={player} role="region" aria-label="Démonstration : trouver un chantier et le chiffrer">
	<ol class="steps" aria-label="Étapes">
		{#each STEPS as s, i (s)}
			<li><button class:on={player.step === i} class:done={player.step > i} aria-current={player.step === i ? 'step' : undefined} onclick={() => player.go(i)}>{i + 1}. {s}</button></li>
		{/each}
	</ol>
	<div class="controls">
		<button class="btn small" onclick={() => player.go(player.step - 1)} disabled={player.step === 0} aria-label="Étape précédente">‹</button>
		{#if player.playing}<button class="btn small" onclick={() => player.pause()}>Pause</button>{:else}<button class="btn small" onclick={() => player.play()}>Lecture</button>{/if}
		<button class="btn small" onclick={() => player.go(player.step + 1)} disabled={player.step === STEPS.length - 1} aria-label="Étape suivante">›</button>
		<button class="btn small ghost" onclick={reset}>Rejouer depuis le début</button>
	</div>

	<div class="stage">
		<div class="map">
			<RouteMap stops={mapStops} legs={mapLegs} center={[47.2305, -1.5620]} height="360px" label="Quartier fictif, tournée du jeudi et copropriétés" selected={player.step >= 1 ? siteId : null} onselect={(id) => { if (COPROS.some((c) => c.id === id)) { siteId = id; edited = false; player.go(Math.max(player.step, 1)); } }} />
		</div>
		<div class="panel-s" aria-live="polite">
			{#if player.step === 0}
				<h3>Un quartier près de votre tournée</h3>
				<p>Camille passe chaque jeudi dans ces trois lieux. Trois copropriétés du quartier n’ont pas encore de prestataire de ménage choisi.</p>
				<p class="small muted">Dans l’application, on dessine une zone ou on cherche dans la carte visible : copropriétés du registre national et bureaux de la base Sirene.</p>
			{:else if player.step === 1}
				<h3>{copro.name}</h3>
				<p>{copro.address} · <strong>{copro.lots} lots</strong></p>
				<label class="small" for="sq-site">Choisir un autre immeuble</label>
				<select id="sq-site" bind:value={siteId} onchange={() => (edited = false)}>{#each COPROS as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select>
			{:else if player.step === 2}
				<h3>Qui décide : {SYNDIC.name}</h3>
				<p>{SYNDIC.address} <span class="tag warn">hors de la zone</span></p>
				<p class="small">Le syndic n’est pas dans le quartier, mais il gère l’immeuble : la carte garde le lien entre le bâtiment et son décideur.</p>
			{:else if player.step === 3}
				<h3>Le créneau et le prix</h3>
				{#if slot}
					<p>Jeudi vers <strong>{minutesToHHMM(slot.start)}</strong>, entre {slot.prevLabel} et {slot.nextLabel} : <strong>{formatSignedMinutes(slot.deltaTravelMin)}</strong> de route, {formatKm(Math.max(0, slot.deltaMeters))}.</p>
					<dl class="prices">
						<div><dt>Coût supplémentaire à couvrir</dt><dd>{formatEur(slot.prices.incremental.priceCents)}</dd></div>
						<div><dt>Prix qui rémunère mon travail</dt><dd>{formatEur(slot.prices.work.reservePriceCents)}</dd></div>
						<div>
							<dt><label for="sq-price">Prix proposé au client (HT)</label></dt>
							<dd><input id="sq-price" type="number" min="0" step="1" value={proposed / 100} oninput={(e) => (price = Math.round(Number((e.target as HTMLInputElement).value) * 100))} /> €</dd>
						</div>
					</dl>
				{:else}<p>Aucun créneau possible ce jeudi pour cet immeuble.</p>{/if}
			{:else if player.step === 4}
				<h3>Le message, prêt à relire</h3>
				<label class="small" for="sq-subj">Objet</label>
				<input id="sq-subj" type="text" bind:value={subject} oninput={() => (edited = true)} />
				<label class="small" for="sq-body">Message</label>
				<textarea id="sq-body" rows="9" bind:value={body} oninput={() => (edited = true)}></textarea>
				<p class="small muted">Rien n’est envoyé depuis cette page. Dans l’application, vous ouvrez le brouillon dans votre messagerie et notez le contact vous-même.</p>
			{:else if month}
				<h3>Ce que change ce chantier sur le mois</h3>
				<table class="data small">
					<thead><tr><th></th><th class="r">Sans</th><th class="r">Avec</th></tr></thead>
					<tbody>
						<tr><td>Chiffre d’affaires HT</td><td class="r num">{formatEur(month.before.revenue)}</td><td class="r num">{formatEur(month.after.revenue)}</td></tr>
						<tr><td>Votre temps</td><td class="r num">{month.before.hours.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} h</td><td class="r num">{month.after.hours.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} h</td></tr>
						<tr><td>Par heure de votre temps</td><td class="r num">{formatEur(month.before.perHour ?? 0)}</td><td class="r num">{formatEur(month.after.perHour ?? 0)}</td></tr>
						<tr><td>Écart à votre objectif (24 €/h)</td><td class="r num">{formatSignedEur(month.before.gap)}</td><td class="r num">{formatSignedEur(month.after.gap)}</td></tr>
					</tbody>
				</table>
				<p class="small">Changez le prix à l’étape 4 ou l’immeuble à l’étape 2 : tout se recalcule ici, dans votre navigateur.</p>
			{/if}
		</div>
	</div>
	<p class="small muted note">{DEMO_NOTE}</p>
</div>

<style>
	.story {
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		background: var(--surface);
		padding: 1rem;
	}
	.steps {
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		padding: 0;
		margin: 0 0 0.6rem;
	}
	.steps button {
		border: 1px solid var(--line);
		background: var(--surface-2);
		border-radius: 999px;
		padding: 0.3rem 0.7rem;
		font: inherit;
		font-size: var(--step--1);
		cursor: pointer;
		color: var(--ink);
	}
	.steps button.done {
		background: var(--eau-soft);
	}
	.steps button.on {
		background: var(--eau);
		color: #fff;
		border-color: var(--eau);
	}
	.controls {
		display: flex;
		gap: 0.3rem;
		margin-bottom: 0.8rem;
		flex-wrap: wrap;
	}
	.stage {
		display: grid;
		grid-template-columns: 1.2fr 1fr;
		gap: 1rem;
	}
	@media (max-width: 760px) {
		.stage {
			grid-template-columns: 1fr;
		}
	}
	.panel-s {
		min-height: 18rem;
	}
	.prices div {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		border-bottom: 1px dotted var(--line);
		padding: 0.25rem 0;
		align-items: center;
	}
	.prices dd {
		margin: 0;
		font-weight: 750;
	}
	.prices input {
		width: 6rem;
	}
	textarea,
	.panel-s input[type='text'],
	.panel-s select {
		width: 100%;
	}
	.note {
		margin: 0.6rem 0 0;
	}
</style>
