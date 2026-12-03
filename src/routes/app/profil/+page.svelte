<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import ProfileChoice from '#lib/components/ProfileChoice.svelte';
	import { PROFILES, type BusinessProfile } from '#lib/domain/profiles.ts';
	import { todayParis } from '#lib/domain/dates.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	interface Item {
		key: string;
		kind: string;
		label: string;
		detail: string;
		futureVisits: number;
		options: { id: string; label: string; leavesOrphans?: boolean }[];
		default: string;
	}
	interface Plan {
		from: BusinessProfile;
		to: BusinessProfile;
		effectiveFrom: string;
		adds: string[];
		hides: string[];
		needs: string[];
		items: Item[];
		keeps: string[];
	}

	const proposed = $derived(data.state.status === 'proposed');
	// svelte-ignore state_referenced_locally
	let choice = $state<BusinessProfile | null>(data.state.status === 'proposed' ? data.state.profile : null);
	let effectiveFrom = $state(todayParis());
	let plan = $state<Plan | null>(null);
	let picks = $state<Record<string, string>>({});
	let acceptOrphans = $state(false);
	let busy = $state(false);
	let err = $state<string | null>(null);
	let done = $state<string | null>(null);

	const orphans = $derived(plan ? plan.items.reduce((t, i) => t + (i.options.find((o) => o.id === (picks[i.key] ?? i.default))?.leavesOrphans ? i.futureVisits : 0), 0) : 0);

	async function review() {
		err = null;
		plan = null;
		if (!choice || choice === data.profile) return;
		const r = await fetch(`/api/profile?to=${choice}&from=${effectiveFrom}`);
		if (!r.ok) {
			err = (await r.json().catch(() => ({ message: 'Erreur' }))).message;
			return;
		}
		plan = await r.json();
		picks = Object.fromEntries(plan!.items.filter((i) => i.options.length).map((i) => [i.key, i.default]));
		acceptOrphans = false;
	}

	async function post(payload: object) {
		busy = true;
		err = null;
		try {
			const r = await fetch('/api/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
			if (!r.ok) {
				err = (await r.json().catch(() => ({ message: 'Erreur' }))).message;
				return false;
			}
			return true;
		} finally {
			busy = false;
		}
	}

	async function confirm() {
		if (!choice) return;
		if (await post({ action: 'confirm', profile: choice })) await goto('/app', { invalidateAll: true });
	}

	async function apply() {
		if (!plan) return;
		const ok = await post({ action: 'switch', profile: plan.to, effectiveFrom, acceptOrphans, choices: Object.entries(picks).map(([key, action]) => ({ key, action })) });
		if (ok) {
			done = `Profil « ${PROFILES[plan.to].short} » appliqué à partir du ${effectiveFrom.split('-').reverse().join('/')}.`;
			plan = null;
			await invalidateAll();
		}
	}
</script>

<svelte:head><title>Profil de l’entreprise · Prediclean</title></svelte:head>

{#if proposed}
	<h1>Confirmez votre profil</h1>
	<p class="lead">
		Prediclean s’adapte maintenant à votre façon de travailler : menus, mots et calculs. D’après vos données, nous vous proposons
		<strong>{data.state.profile ? PROFILES[data.state.profile].short : ''}</strong>. {data.state.reason}
	</p>
	<div class="narrow">
		<ProfileChoice bind:value={choice} legend="Votre activité" />
		{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
		<p class="row"><button class="btn primary" disabled={!choice || busy} onclick={confirm}>Confirmer ce profil</button></p>
		<p class="small muted">Vous pourrez en changer à tout moment dans les réglages. Rien n’est supprimé quand vous changez de profil.</p>
	</div>
{:else}
	<h1>Profil de l’entreprise</h1>
	<p class="lead">
		Profil actuel : <strong>{data.profileInfo.short}</strong> <span class="muted">({data.profileInfo.label})</span>.
	</p>
	{#if data.isDemo}
		<p class="notice">Les espaces d’exemple gardent leur profil. Pour changer le vôtre, revenez à vos données.</p>
	{:else}
		{#if done}<p class="notice ok" role="status">{done}</p>{/if}
		<div class="narrow">
			<ProfileChoice bind:value={choice} current={data.profile} legend="Passer au profil" />
			<div class="row">
				<div class="field">
					<label for="eff">À partir du</label>
					<input id="eff" type="date" bind:value={effectiveFrom} min={todayParis()} />
				</div>
				<button class="btn" disabled={!choice || choice === data.profile} onclick={review}>Voir ce qui change</button>
			</div>
			<p class="small muted">Les chiffres passés ne changent pas : le profil s’applique à partir de cette date. Rien n’est supprimé.</p>
		</div>
		{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
		{#if plan}
			<section class="panel review" aria-labelledby="h-review">
				<h2 id="h-review">De « {PROFILES[plan.from].short} » à « {PROFILES[plan.to].short} »</h2>
				<div class="cols">
					<div>
						<h3>Ce qui s’ajoute</h3>
						<ul>{#each plan.adds as a (a)}<li>{a}</li>{/each}</ul>
					</div>
					<div>
						<h3>Ce qui sera masqué</h3>
						{#if plan.hides.length}<ul>{#each plan.hides as h (h)}<li>{h}</li>{/each}</ul><p class="small muted">Masqué ne veut pas dire supprimé : tout revient si vous changez à nouveau.</p>{:else}<p class="muted">Rien.</p>{/if}
					</div>
					<div>
						<h3>Ce qu’il vous faudra</h3>
						<ul>{#each plan.needs as x (x)}<li>{x}</li>{/each}</ul>
					</div>
				</div>
				{#if plan.items.length || plan.keeps.length}
					<h3>Vos données</h3>
					{#each plan.items.filter((i) => i.kind === 'need') as it (it.key)}
						<p class="notice"><strong>{it.label}.</strong> {it.detail}</p>
					{/each}
					{#each plan.items.filter((i) => i.kind !== 'need') as it (it.key)}
						<fieldset class="item">
							<legend><strong>{it.label}</strong> <span class="small muted">{it.detail}</span></legend>
							{#if it.options.length}
								{#each it.options as o (o.id)}
									<label class="opt">
										<input type="radio" name={it.key} value={o.id} bind:group={picks[it.key]} />
										{o.label}{#if o.id === it.default} <span class="tag eau">proposé</span>{/if}
									</label>
								{/each}
							{/if}
						</fieldset>
					{/each}
					{#if plan.keeps.length}<ul class="small">{#each plan.keeps as k (k)}<li>{k}</li>{/each}</ul>{/if}
				{/if}
				{#if orphans > 0}
					<div class="notice warn" role="alert">
						<p>Avec ces choix, <strong>{orphans} passage{orphans > 1 ? 's' : ''} prévu{orphans > 1 ? 's' : ''}</strong> dans les 8 semaines n’aurai{orphans > 1 ? 'ent' : 't'} plus personne pour le{orphans > 1 ? 's' : ''} faire. Choisissez « me réattribuer ses passages », ou confirmez :</p>
						<label class="opt"><input type="checkbox" bind:checked={acceptOrphans} /> Je les réattribuerai moi-même plus tard</label>
					</div>
				{/if}
				<p class="row">
					<button class="btn primary" disabled={busy || (orphans > 0 && !acceptOrphans)} onclick={apply}>Appliquer le changement</button>
					<button class="btn ghost" onclick={() => (plan = null)}>Annuler</button>
				</p>
			</section>
		{/if}
		{#if data.history.length > 1}
			<section class="block">
				<h2>Historique</h2>
				<ul class="small">
					{#each data.history as h (h.id)}<li>{h.effective_from === '2000-01-01' ? 'Depuis le début' : `À partir du ${h.effective_from.split('-').reverse().join('/')}`} : {PROFILES[h.profile].short}{h.reason ? ` · ${h.reason}` : ''}</li>{/each}
				</ul>
			</section>
		{/if}
	{/if}
{/if}

<style>
	.narrow {
		max-width: 42rem;
		display: grid;
		gap: 0.8rem;
	}
	.lead {
		max-width: 70ch;
	}
	.review {
		margin-top: 1.25rem;
		max-width: 60rem;
	}
	.cols {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
		gap: 1rem;
	}
	h3 {
		font-size: var(--step-0);
		margin: 0.6rem 0 0.3rem;
	}
	.item {
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: 0.6rem 0.8rem;
		margin: 0 0 0.6rem;
	}
	.item legend {
		padding: 0 0.3rem;
	}
	.opt {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		padding: 0.35rem 0;
		min-height: 44px;
	}
	.block {
		margin-top: 1.5rem;
	}
</style>
