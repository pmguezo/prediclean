<script lang="ts">
	import type { Component } from 'svelte';
	import { onMount, tick } from 'svelte';
	import { PROFILES, PROFILE_IDS, type BusinessProfile } from '#lib/domain/profiles.ts';
	import { landing } from '#lib/landing/profile.svelte.ts';

	// The first screen is plain markup: no map, engine or fixture is loaded until a showcase comes
	// near the viewport or a profile is chosen. Each showcase is its own chunk.
	const LOADERS = {
		carte: () => import('#lib/landing/ShowProspect.svelte'),
		devis: () => import('#lib/landing/ShowQuote.svelte'),
		semaine: () => import('#lib/landing/ShowWeek.svelte'),
		message: () => import('#lib/landing/ShowMessage.svelte')
	};
	type Key = keyof typeof LOADERS;
	const loaded = $state<Partial<Record<Key, Component>>>({});
	async function load(k: Key) {
		if (loaded[k]) return;
		if (!landing.current) landing.current = 'solo';
		loaded[k] = (await LOADERS[k]()).default;
	}
	function lazy(node: HTMLElement, k: Key) {
		const io = new IntersectionObserver(
			(es) => {
				if (es.some((e) => e.isIntersecting)) {
					io.disconnect();
					load(k);
				}
			},
			{ rootMargin: '0px 0px 40px 0px' }
		);
		io.observe(node);
		return { destroy: () => io.disconnect() };
	}
	onMount(() => landing.init());

	async function choose(p: BusinessProfile) {
		landing.set(p);
		await load('carte');
		void load('devis');
		await tick();
		document.getElementById('carte')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
		document.getElementById('h-carte')?.focus({ preventScroll: true });
	}

	const SECTIONS: { key: Key; title: string; lead: string }[] = [
		{ key: 'carte', title: 'Trouver des immeubles à démarcher', lead: 'Autour d’un point, en temps de route, dans une zone dessinée ou près des tournées : la carte montre les copropriétés et les bureaux, et qui les gère.' },
		{ key: 'devis', title: 'Du bâtiment au prix', lead: 'Le meilleur créneau de la semaine, la route en plus, le prix minimum, puis ce que le chantier rapporte vraiment.' },
		{ key: 'semaine', title: 'La semaine et les tournées', lead: 'Le calendrier et la carte, toujours d’accord entre eux.' },
		{ key: 'message', title: 'Écrire au syndic', lead: 'Un modèle rempli avec vos vrais chiffres. Ce qui manque reste visible, rien n’est inventé.' }
	];
</script>

<svelte:head>
	<title>Prediclean : prospection, prévisions et planning pour le nettoyage</title>
	<meta name="description" content="Prediclean réunit la prospection, les prévisions, le planning et la gestion du temps des professionnels du nettoyage de copropriétés et de bureaux." />
</svelte:head>

<main>
	<section class="first" aria-labelledby="titre">
		<h1 id="titre">Prediclean</h1>
		<p class="tagline">La prospection, les prévisions, le planning et la gestion de votre temps, réunis au même endroit.</p>
		<a class="btn primary big" href="/connexion">Connexion</a>
		<div class="profiles">
			<p class="ask" id="ask">Voir l’exemple qui vous ressemble :</p>
			<div class="row3" role="group" aria-labelledby="ask">
				{#each PROFILE_IDS as id (id)}
					<button class="btn pbtn" class:on={landing.current === id} aria-pressed={landing.current === id} title={PROFILES[id].label} onclick={() => choose(id)}>{PROFILES[id].short}</button>
				{/each}
			</div>
			<p class="full small" aria-live="polite">{landing.current ? PROFILES[landing.current].label : 'Seul·e, avec des renforts ponctuels, ou avec des salariés.'}</p>
		</div>
		<p class="small muted pilot">Accès sur invitation, sans inscription. Les exemples sont fictifs et tournent dans votre navigateur : rien n’est envoyé.</p>
	</section>

	{#each SECTIONS as s (s.key)}
		{@const C = loaded[s.key]}
		<section id={s.key} class="show" aria-labelledby="h-{s.key}">
			<h2 id="h-{s.key}" tabindex="-1">{s.title}</h2>
			<p class="lead">{s.lead}</p>
			<div class="slot slot-{s.key}" use:lazy={s.key}>
				{#if C}<C />{:else}<div class="placeholder" aria-hidden="true"></div>{/if}
			</div>
		</section>
	{/each}
</main>

<footer>
	<p class="small">
		Données publiques : Registre national d’immatriculation des copropriétés (ANAH) et base Sirene (INSEE), via data.gouv.fr, Licence Ouverte 2.0 ; API Recherche
		d’entreprises ; adresses, itinéraires et fonds de carte IGN Géoplateforme (Etalab 2.0) ; carte affichée avec Leaflet. Taux de cotisations et d’impôt : Urssaf,
		impots.gouv.fr et service-public.fr, vérifiés le 3 décembre 2026.
	</p>
</footer>

<style>
	main {
		max-width: 72rem;
		margin: 0 auto;
		padding: 0 clamp(1rem, 4vw, 3rem);
	}
	.first {
		min-height: 100svh;
		display: grid;
		align-content: center;
		justify-items: center;
		text-align: center;
		gap: 1rem;
		padding: 2.5rem 0 2rem;
	}
	h1 {
		margin: 0;
		font-weight: 800;
		font-size: clamp(3rem, 13vw, 6rem);
		line-height: 1;
		letter-spacing: -0.03em;
		color: var(--eau-strong);
	}
	.tagline {
		margin: 0;
		font-size: clamp(1.15rem, 3.6vw, 1.6rem);
		line-height: 1.35;
		max-width: 34ch;
		color: var(--ink-2);
	}
	.big {
		min-height: 52px;
		padding: 0.6rem 2.2rem;
		font-size: 1.1rem;
	}
	.profiles {
		width: 100%;
		max-width: 36rem;
		display: grid;
		gap: 0.4rem;
		margin-top: 0.8rem;
	}
	.ask {
		margin: 0;
		font-weight: 700;
	}
	.row3 {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-m);
		overflow: hidden;
		background: var(--surface);
	}
	.pbtn {
		border: 0;
		border-radius: 0;
		min-height: 52px;
		padding: 0.5rem 0.3rem;
		font-size: clamp(0.85rem, 3.6vw, 1rem);
		white-space: normal;
		line-height: 1.15;
		background: var(--surface);
	}
	.pbtn + .pbtn {
		border-left: 1px solid var(--line-strong);
	}
	.pbtn.on {
		background: var(--eau);
		color: #fff;
	}
	.full {
		margin: 0;
		color: var(--ink-2);
		min-height: 2.6em;
	}
	.pilot {
		max-width: 50ch;
	}
	.show {
		padding: 2.5rem 0 1rem;
		border-top: 1px solid var(--line);
	}
	.show h2 {
		margin-bottom: 0.3rem;
	}
	.show h2:focus {
		outline: none;
	}
	.lead {
		max-width: 65ch;
		color: var(--ink-2);
	}
	/* space reserved for each showcase so nothing moves when it mounts */
	.slot-carte {
		min-height: 37rem;
	}
	.slot-devis,
	.slot-message {
		min-height: 25rem;
	}
	.slot-semaine {
		min-height: 40rem;
	}
	.placeholder {
		height: 100%;
		min-height: inherit;
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-m);
		background: var(--surface);
	}
	@media (max-width: 760px) {
		.slot-carte {
			min-height: calc(min(78svh, 36rem) + 7.5rem);
		}
		.slot-semaine {
			min-height: 40rem;
		}
	}
	footer {
		border-top: 1px solid var(--line);
		padding: 1.5rem clamp(1rem, 4vw, 3rem) 2.5rem;
		color: var(--ink-3);
		max-width: 72rem;
		margin: 1.5rem auto 0;
	}
</style>
