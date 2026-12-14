<script lang="ts">
	import { goto } from '$app/navigation';
	import SettingsForm from '#lib/components/SettingsForm.svelte';
	import ProfileChoice from '#lib/components/ProfileChoice.svelte';
	import TaxSetupForm from '#lib/components/TaxSetupForm.svelte';
	import MoneyInput from '#lib/components/MoneyInput.svelte';
	import { PROFILES, isProfile, type BusinessProfile } from '#lib/domain/profiles.ts';
	import { DEFAULT_NEW_TOOLS, TOOL_IDS, TOOLS, type ToolId } from '#lib/domain/tools.ts';
	import { formatEur } from '#lib/domain/money.ts';
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();

	const ob = $derived(data.onboarding);
	const step = $derived(data.step);
	const index = $derived(ob.steps.findIndex((s) => s.id === step));
	let err = $state<string | null>(null);
	let busy = $state(false);

	// step 1: profile + initial toolkit selection
	function landingChoice(): BusinessProfile | null {
		try {
			const v = localStorage.getItem('prediclean:profil');
			return isProfile(v) ? v : null;
		} catch {
			return null;
		}
	}
	let choice = $state<BusinessProfile | null>(null);
	let fromLanding = $state(false);
	let pickedTools = $state<ToolId[]>([...DEFAULT_NEW_TOOLS]);
	$effect(() => {
		if (data.profileStatus !== 'unset' || choice) return;
		const v = landingChoice();
		if (v) {
			choice = v;
			fromLanding = true;
		}
	});

	function togglePick(id: ToolId) {
		if (pickedTools.includes(id)) {
			if (pickedTools.length > 1) pickedTools = pickedTools.filter((x) => x !== id);
		} else {
			pickedTools = [...pickedTools, id];
		}
	}

	async function post(url: string, payload: object) {
		busy = true;
		err = null;
		try {
			const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
			const j = await r.json().catch(() => ({}));
			if (!r.ok) {
				err = j.message ?? 'Action impossible';
				return null;
			}
			return j;
		} finally {
			busy = false;
		}
	}
	async function after(stepId: string, action: 'done' | 'skip', extra: Record<string, unknown> = {}) {
		const j = await post('/api/onboarding', { step: stepId, action, ...extra });
		if (!j) return;
		if (!j.next) await goto('/app', { invalidateAll: true });
		else await goto(`/app/bienvenue?etape=${j.next}`, { invalidateAll: true });
	}
	async function chooseProfile(startRightAway = false) {
		if (!choice) return;
		if (data.profileStatus === 'unset') {
			const ok = await post('/api/profile', { action: 'confirm', profile: choice });
			if (!ok) return;
		}
		if (startRightAway) {
			const j = await post('/api/onboarding', { action: 'finish', tools: pickedTools });
			if (j) await goto('/app', { invalidateAll: true });
			return;
		}
		await after('profil', 'done', { tools: pickedTools });
	}
	async function finishNow() {
		const j = await post('/api/onboarding', { action: 'finish' });
		if (j) await goto('/app', { invalidateAll: true });
	}
	async function lookAround() {
		const mode = { solo: 'solo', renfort: 'demo', equipe: 'team' }[choice ?? 'solo'];
		await fetch('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) });
		await goto('/app', { invalidateAll: true });
	}

	// objectif
	let monthly = $state<number | null>(180_000);
	let weeks = $state(45);
	let hours = $state(35);
	const perHour = $derived(monthly && weeks && hours ? Math.round((monthly * 12) / (weeks * hours)) : null);
	async function saveGoal(e: SubmitEvent) {
		e.preventDefault();
		const j = await post('/api/onboarding', { goal: { monthlyNetCents: monthly, weeksWorked: weeks, hoursPerWeek: hours } });
		if (j) await after('objectif', 'done');
	}

	// renfort: first partner or occasional help
	let rf = $state({ name: '', kind: 'subcontractor' as 'subcontractor' | 'employee', rate: null as number | null, hourly: null as number | null });
	async function saveRenfort(e: SubmitEvent) {
		e.preventDefault();
		const j = await post('/api/team', { kind: 'person', person: { name: rf.name, kind: rf.kind, occasional: rf.kind === 'employee', visit_rate_cents: rf.kind === 'subcontractor' ? rf.rate : null, hourly_cost_cents: rf.kind === 'employee' ? rf.hourly : null, coordination_min: 10 } });
		if (j) await after('renfort', 'done');
	}

	// equipe: people pasted from a spreadsheet
	let pasted = $state('');
	let imported = $state<{ added: string[]; errors: string[] } | null>(null);
	async function savePeople(e: SubmitEvent) {
		e.preventDefault();
		const j = await post('/api/onboarding', { people: pasted });
		if (!j) return;
		imported = j.imported;
		if (j.imported?.added.length && !j.imported.errors.length) await after('personnes', 'done');
	}
</script>

<svelte:head><title>Bienvenue · Prediclean</title></svelte:head>

<div class="wrap">
	<header class="intro">
		<h1>{step === 'profil' || !step ? `Bienvenue, ${data.user.name}` : ob.steps[index]?.label}</h1>
		{#if step && index >= 0}
			<ol class="progress" aria-label="Étapes">
				{#each ob.steps as s, i (s.id)}
					<li class:done={s.done} class:skipped={s.skipped} class:on={s.id === step}>
						<a href="?etape={s.id}" aria-current={s.id === step ? 'step' : undefined}><span class="n">{i + 1}</span><span class="t">{s.label}</span></a>
					</li>
				{/each}
			</ol>
			<p class="small muted">Étape {index + 1} sur {ob.steps.length}. Rien n’est obligatoire après la première étape : vous pouvez commencer tout de suite et affiner plus tard.</p>
		{/if}
	</header>

	{#if err}<p class="notice danger" role="alert">{err}</p>{/if}

	{#if step === 'profil'}
		<p class="lead">Commencez léger : choisissez comment vous travaillez et les outils que vous voulez voir dans votre menu.</p>
		{#if fromLanding && choice}<p class="small notice">Présélectionné d’après votre choix sur la page d’accueil : « {PROFILES[choice].short} ».</p>{/if}
		<ProfileChoice bind:value={choice} legend="1. Votre façon de travailler" />

		<fieldset class="toolkit">
			<legend>2. Quels outils voulez-vous activer pour démarrer ?</legend>
			<p class="small muted">Vous pourrez en ajouter ou en masquer en un clic à tout moment — rien n’est jamais perdu.</p>
			<div class="tool-grid">
				{#each TOOL_IDS as id (id)}
					{@const t = TOOLS[id]}
					<label class="tool-card" class:on={pickedTools.includes(id)}>
						<input type="checkbox" checked={pickedTools.includes(id)} onchange={() => togglePick(id)} />
						<span>
							<strong>{t.label}</strong>
							{#if t.recommended}<span class="tag eau">conseillé</span>{/if}
							<br /><span class="small muted">{t.description}</span>
						</span>
					</label>
				{/each}
			</div>
		</fieldset>

		<div class="acts">
			<button class="btn primary" disabled={!choice || busy} onclick={() => chooseProfile(false)}>Continuer (régler mon départ)</button>
			<button class="btn" disabled={!choice || busy} onclick={() => chooseProfile(true)}>Accéder tout de suite à mes outils</button>
			<button class="btn ghost" disabled={!choice} onclick={lookAround}>Voir un exemple {choice ? `« ${PROFILES[choice].short} »` : ''}</button>
		</div>
	{:else if step === 'journee'}
		<p class="lead">Indiquez simplement d’où vous partez et vos horaires habituels : cela suffit pour calculer vos tournées et trajets.</p>
		<SettingsForm settings={data.settings} mode="onboarding" step onsaved={() => after('journee', 'done')} />
	{:else if step === 'statut' || step === 'masse'}
		<p class="lead">
			{step === 'statut' ? 'Facultatif : sert uniquement si vous voulez voir ce qui vous reste net après cotisations et impôt.' : 'Forme de l’entreprise et rémunération du dirigeant. Le coût chargé de chaque salarié se règle dans Équipe.'}
		</p>
		<TaxSetupForm profile={data.profile} compact onsaved={() => after(step!, 'done')} />
	{:else if step === 'objectif'}
		<form class="narrow" onsubmit={saveGoal}>
			<p class="lead">Combien voulez-vous qu’il vous reste chaque mois, une fois tout payé (cotisations, impôt, frais) ?</p>
			<MoneyInput id="ob-m" label="Ce qui doit vous rester par mois" unit="€ net" bind:cents={monthly} />
			<div class="grid-2">
				<div class="field"><label for="ob-w">Semaines travaillées par an</label><input id="ob-w" type="number" min="1" max="52" bind:value={weeks} /></div>
				<div class="field"><label for="ob-h">Heures par semaine, trajets et administratif compris</label><input id="ob-h" type="number" min="1" max="70" bind:value={hours} /></div>
			</div>
			{#if perHour}<p class="result">Soit <strong>{formatEur(perHour)} net par heure travaillée</strong>. Vos devis vous diront le prix à annoncer pour y arriver.</p>{/if}
			<button class="btn primary" type="submit" disabled={busy}>Enregistrer et continuer</button>
		</form>
	{:else if step === 'renfort'}
		<form class="narrow" onsubmit={saveRenfort}>
			<p class="lead">À qui confiez-vous une partie du travail, et comment le payez-vous ?</p>
			<div class="field"><label for="rf-n">Nom</label><input id="rf-n" type="text" required bind:value={rf.name} /></div>
			<fieldset class="field">
				<legend>C’est</legend>
				<label class="opt"><input type="radio" bind:group={rf.kind} value="subcontractor" /> Un partenaire sous-traitant (il facture ses passages)</label>
				<label class="opt"><input type="radio" bind:group={rf.kind} value="employee" /> Une personne que j’embauche ponctuellement</label>
			</fieldset>
			{#if rf.kind === 'subcontractor'}
				<MoneyInput id="rf-r" label="Prix payé par passage" unit="€ HT" bind:cents={rf.rate} />
			{:else}
				<MoneyInput id="rf-h" label="Coût horaire chargé (salaire et cotisations)" unit="€ / h" bind:cents={rf.hourly} />
				<p class="small muted">Vous devenez employeur : déclaration préalable à l’embauche, puis cotisations patronales. Ces salaires ne se déduisent pas de votre chiffre d’affaires de micro-entrepreneur.</p>
			{/if}
			<button class="btn primary" type="submit" disabled={busy}>Enregistrer et continuer</button>
		</form>
	{:else if step === 'personnes'}
		<form class="narrow" onsubmit={savePeople}>
			<p class="lead">Collez vos salariés depuis un tableur : une ligne par personne, « nom ; coût horaire chargé ; heures payées par semaine ».</p>
			<div class="field">
				<label for="pp">Vos salariés</label>
				<textarea id="pp" rows="8" bind:value={pasted} placeholder={'Agent A ; 21,50 ; 35\nAgent B ; 20,80 ; 24'}></textarea>
			</div>
			{#if imported}
				<p class="small">{imported.added.length} personne(s) ajoutée(s).</p>
				{#each imported.errors as e (e)}<p class="small notice warn">{e}</p>{/each}
			{/if}
			<button class="btn primary" type="submit" disabled={busy || !pasted.trim()}>Importer et continuer</button>
			<p class="small muted">Vous pouvez aussi les ajouter une à une dans <a href="/app/equipe">Équipe</a>, et importer vos sites et contrats depuis <a href="/app/import">un tableau</a>.</p>
		</form>
	{:else if step === 'equipes'}
		<div class="narrow">
			<p class="lead">Qui roule ensemble, dans quel véhicule ? Les équipes se composent dans la page Équipe : un nom, un conducteur, des membres, un véhicule.</p>
			<div class="acts">
				<a class="btn" href="/app/equipe">Ouvrir Équipe</a>
				<button class="btn primary" disabled={busy} onclick={() => after('equipes', 'done')}>C’est fait, continuer</button>
			</div>
		</div>
	{:else}
		<p>Tout est prêt. <a href="/app">Aller à ma boîte à outils</a></p>
	{/if}

	{#if step && step !== 'profil'}
		<div class="skip row">
			<button class="btn ghost" disabled={busy} onclick={() => after(step!, 'skip')}>Passer cette étape</button>
			<button class="btn" disabled={busy} onclick={finishNow}>Terminer et ouvrir mes outils maintenant</button>
		</div>
	{/if}
</div>

<style>
	.wrap {
		max-width: 54rem;
	}
	.lead,
	.intro p {
		max-width: 70ch;
	}
	.progress {
		list-style: none;
		padding: 0;
		margin: 0.6rem 0;
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}
	.progress a {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.3rem 0.6rem;
		border: 1px solid var(--line);
		border-radius: 999px;
		text-decoration: none;
		color: var(--ink-2);
		font-size: var(--step--1);
		min-height: 36px;
	}
	.progress .n {
		font-weight: 800;
	}
	.progress li.on a {
		border-color: var(--eau);
		background: var(--eau-soft);
		color: var(--eau-strong);
	}
	.progress li.done a {
		background: var(--ok-soft);
	}
	.progress li.skipped a {
		border-style: dashed;
	}
	@media (max-width: 600px) {
		.progress li:not(.on) .t {
			display: none;
		}
	}
	.toolkit {
		border: 0;
		padding: 0;
		margin: 1.25rem 0 0;
	}
	.toolkit legend {
		font-weight: 700;
		margin-bottom: 0.2rem;
	}
	.tool-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
		gap: 0.55rem;
		margin-top: 0.5rem;
	}
	.tool-card {
		display: flex;
		gap: 0.55rem;
		align-items: flex-start;
		padding: 0.7rem 0.8rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-m);
		background: var(--surface);
		cursor: pointer;
	}
	.tool-card.on {
		border-color: var(--eau);
		background: var(--eau-soft);
	}
	.tool-card input {
		margin-top: 0.25rem;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 1rem;
	}
	.narrow {
		display: grid;
		gap: 0.8rem;
		max-width: 42rem;
	}
	fieldset.field {
		border: 0;
		padding: 0;
	}
	.opt {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		min-height: 40px;
	}
	.result {
		background: var(--eau-soft);
		border-radius: var(--radius-m);
		padding: 0.6rem 0.8rem;
	}
	.skip {
		margin-top: 1.5rem;
		border-top: 1px solid var(--line);
		padding-top: 1rem;
	}
	textarea {
		width: 100%;
		font: inherit;
	}
</style>
