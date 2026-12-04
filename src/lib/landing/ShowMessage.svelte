<script lang="ts">
	// Showcase 4: a first message built from the app's default template, with the real figures; what is unknown stays visible.
	import Frame from './Frame.svelte';
	import { landing } from './profile.svelte.ts';
	import { caseFor, bestSlot, quoteOutcome, messageFor } from './cases.ts';

	const profile = $derived(landing.current ?? 'solo');
	const c = $derived(caseFor(profile));
	const STEPS = ['Le modèle rempli', 'À compléter', 'Votre texte'];
	let step = $state(0);
	let contact = $state('');
	let phone = $state('');
	let edited = $state<string | null>(null);
	$effect(() => {
		void landing.epoch;
		step = 0;
		contact = '';
		phone = '';
		edited = null;
	});
	const prospect = $derived(c.prospects.find((p) => p.key === landing.prospect) ?? c.prospects[0]);
	const slot = $derived(bestSlot(c, { loc: prospect.loc, label: prospect.name }, 60));
	const price = $derived(slot ? Math.ceil(quoteOutcome(c, slot, 60, 100).floorCents / 100) * 100 + 300 : null);
	const msg = $derived.by(() => {
		const m = messageFor(c, prospect, slot, price, contact.trim() || null);
		return { ...m, body: phone.trim() ? m.body.replace('{{mon_telephone}}', phone.trim()) : m.body, missing: phone.trim() ? m.missing.filter((x) => x !== 'mon_telephone') : m.missing };
	});
	const LABELS: Record<string, string> = { destinataire: 'nom du gestionnaire', mon_telephone: 'votre téléphone', jour: 'jour', prix: 'prix', lots: 'nombre de lots' };
	// show unresolved placeholders as visible gaps
	const parts = $derived((edited ?? msg.body).split(/(\{\{[a-z_]+\}\})/g));
</script>

<Frame steps={STEPS} bind:step title="le modèle de message">
	<div class="pad">
		<p class="small"><strong>Objet :</strong> {msg.subject}</p>
		{#if step < 2}
			<div class="mail" aria-label="Message">
				{#each parts as p, i (i)}{#if /^\{\{/.test(p)}<mark class="gap">{LABELS[p.slice(2, -2)] ?? p.slice(2, -2)} ?</mark>{:else}{p}{/if}{/each}
			</div>
		{:else}
			<label class="small" for="m-t">Modifiez librement : le texte reste le vôtre</label>
			<textarea id="m-t" rows="14" value={edited ?? msg.body} oninput={(e) => (edited = e.currentTarget.value)}></textarea>
		{/if}
		{#if step === 0}
			<p class="small">Jour, créneau et prix viennent de la simulation du devis de {prospect.name} ; la phrase « je passe déjà près de chez vous » n’apparaît que si c’est vrai.</p>
			<button class="btn primary" onclick={() => (step = 1)}>Ce qui manque</button>
		{:else if step === 1}
			<p class="small">{msg.missing.length ? `Il manque : ${msg.missing.map((m) => LABELS[m] ?? m).join(', ')}. Rien n’est inventé : le message ne part pas tant que ces champs restent vides.` : 'Plus rien ne manque.'}</p>
			<div class="grid">
				<div class="field"><label for="m-c">Nom du gestionnaire</label><input id="m-c" type="text" bind:value={contact} placeholder="Madame, Monsieur…" /></div>
				<div class="field"><label for="m-p">Votre téléphone</label><input id="m-p" type="tel" bind:value={phone} placeholder="06 00 00 00 00" /></div>
			</div>
			<button class="btn primary" onclick={() => (step = 2)}>Relire et modifier</button>
		{:else}
			<p class="small muted">Dans l’application, le message part de votre propre messagerie ; Prediclean garde la trace de l’envoi et de la relance.</p>
		{/if}
	</div>
</Frame>

<style>
	.pad {
		padding: 1rem;
		min-height: 18rem;
	}
	.mail {
		white-space: pre-wrap;
		background: var(--surface-2);
		border-radius: var(--radius-s);
		padding: 0.8rem;
		font-size: var(--step--1);
		max-height: 22rem;
		overflow: auto;
	}
	.gap {
		background: var(--marker-soft);
		border: 1px dashed var(--marker-ink);
		border-radius: 3px;
		padding: 0 0.2rem;
		color: var(--marker-ink);
		font-weight: 700;
	}
	textarea {
		width: 100%;
		font: inherit;
		font-size: var(--step--1);
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
		gap: 0.6rem;
	}
</style>
