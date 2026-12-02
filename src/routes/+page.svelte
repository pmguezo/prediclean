<script lang="ts">
	import type { Component } from 'svelte';

	// The two stories are real app components on bundled fictional data. They (and the map) load
	// only when the visitor scrolls near them, so the first screen stays light.
	let StoryQuote = $state<Component | null>(null);
	let StoryAbsence = $state<Component | null>(null);
	function lazy(node: HTMLElement, which: 'quote' | 'absence') {
		const io = new IntersectionObserver(
			async (es) => {
				if (!es.some((e) => e.isIntersecting)) return;
				io.disconnect();
				if (which === 'quote') StoryQuote = (await import('#lib/demo/StoryQuote.svelte')).default;
				else StoryAbsence = (await import('#lib/demo/StoryAbsence.svelte')).default;
			},
			{ rootMargin: '400px 0px' }
		);
		io.observe(node);
		return { destroy: () => io.disconnect() };
	}
</script>

<svelte:head>
	<title>Prediclean : le prix juste pour un nouveau chantier de ménage</title>
	<meta name="description" content="Outil pilote pour agents d’entretien : trouver un immeuble près de sa tournée, savoir quand y passer et quel prix minimum annoncer." />
</svelte:head>

<header class="top">
	<a class="brand" href="/">Prediclean</a>
	<a class="btn primary" href="/connexion">Se connecter</a>
</header>

<main>
	<section class="hero">
		<div class="copy">
			<h1>Un immeuble près de votre tournée ? Sachez quand y passer, qui le fait, et ce qu’il vous rapporte vraiment.</h1>
			<p class="lead">
				Pour l’agent d’entretien qui travaille seul, le patron qui sous-traite une partie de ses chantiers et la petite équipe de 2 à 20 personnes : trouver le bon
				chantier, le caser dans la semaine, le chiffrer, le faire, puis vérifier si le temps et l’argent sont au rendez-vous.
			</p>
			<div class="row">
				<a class="btn primary big" href="/connexion">Se connecter</a>
				<a class="btn big" href="#demo">Essayer l’exemple ici</a>
			</div>
			<p class="small muted">Pilote privé : l’accès est ouvert sur invitation, il n’y a pas d’inscription.</p>
		</div>
		<figure class="quote">
			<blockquote>
				Je peux venir jeudi matin. Cela ajoute 15 minutes à ma tournée. Avec ce que vaut mon heure, mes fournitures et la marge que je vise, mon minimum est de
				<strong>50 € HT</strong> par passage.
			</blockquote>
			<figcaption>Ce que vous pouvez répondre à un syndic, chiffres à l’appui.</figcaption>
		</figure>
	</section>

	<section class="calc">
		<h2>D’où vient le prix de 50 € HT</h2>
		<p>Exemple : le nouveau chantier se place entre deux immeubles déjà servis le jeudi. Le trajet direct de 12 minutes et 8 km est remplacé par deux trajets de 27 minutes et 18 km au total, et le ménage dure une heure.</p>
		<table class="data">
			<tbody>
				<tr><td>Route en plus : 15 min, et 60 min sur place, valorisées à 24 €/h</td><td class="r num">30,00 €</td></tr>
				<tr><td>Véhicule : 10 km en plus à 0,40 €/km</td><td class="r num">4,00 €</td></tr>
				<tr><td>Fournitures</td><td class="r num">6,00 €</td></tr>
				<tr class="sum"><td>Coût inclus</td><td class="r num">40,00 €</td></tr>
				<tr><td>Marge visée de 20 % du prix : 40 € ÷ (1 − 0,20)</td><td class="r num">+ 10,00 €</td></tr>
				<tr class="sum"><td>Prix minimum conseillé</td><td class="r num">50,00 € HT</td></tr>
			</tbody>
		</table>
		<p class="small">
			20 % de marge sur le prix, ce n’est pas 20 % ajoutés au coût : il faut majorer le coût de 25 %. À 55 € HT, il reste 15 € par passage une fois tout payé, y compris
			votre temps. Ce que l’exemple compte : votre temps à 24 € l’heure (trajet en plus et temps sur place), le véhicule à 0,40 € par km (carburant, entretien, pneus,
			usure, assurance) et 6 € de fournitures. Il ne compte ni charges sociales sur le chiffre d’affaires ni frais fixes : dans l’application, vous les ajoutez à vos
			hypothèses, et chacune reste datée avec le devis.
		</p>
	</section>

	<section id="demo" class="demo">
		<h2>Essayez : du quartier au prix, puis au mois</h2>
		<p class="lead small-lead">Une tournée fictive, un vrai calcul. Changez d’immeuble, de prix ou de message : tout se recalcule dans votre navigateur, sans compte et sans envoi.</p>
		<div class="slot" use:lazy={'quote'}>
			{#if StoryQuote}<StoryQuote />{:else}<p class="placeholder">Chargement de l’exemple…</p>{/if}
		</div>
		<h2 class="second">Jeudi, quelqu’un est absent</h2>
		<p class="lead small-lead">Deux façons de replacer ses passages, et ce que chacune coûte.</p>
		<div class="slot" use:lazy={'absence'}>
			{#if StoryAbsence}<StoryAbsence />{:else}<p class="placeholder">Chargement de l’exemple…</p>{/if}
		</div>
	</section>


</main>

<footer>
	<p class="small">
		Données publiques : Registre national d’immatriculation des copropriétés (ANAH) et base Sirene (INSEE), via data.gouv.fr, Licence Ouverte 2.0 ; API Recherche
		d’entreprises ; adresses, itinéraires et fonds de carte IGN Géoplateforme (Etalab 2.0) ; carte affichée avec Leaflet.
	</p>
</footer>

<style>
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.75rem clamp(1rem, 4vw, 3rem);
		border-bottom: 1px solid var(--line);
		background: var(--surface);
	}
	.brand {
		font-weight: 800;
		font-size: 1.25rem;
		color: var(--eau-strong);
		text-decoration: none;
	}
	main {
		max-width: 72rem;
		margin: 0 auto;
		padding: 0 clamp(1rem, 4vw, 3rem);
	}
	.hero {
		display: grid;
		grid-template-columns: 1.1fr 1fr;
		gap: clamp(1.5rem, 4vw, 3.5rem);
		align-items: center;
		padding: clamp(2rem, 6vw, 5rem) 0 clamp(2rem, 5vw, 4rem);
	}
	@media (max-width: 860px) {
		.hero {
			grid-template-columns: 1fr;
		}
	}
	h1 {
		font-size: clamp(1.9rem, 4.2vw, 3rem);
		line-height: 1.12;
		letter-spacing: -0.02em;
		max-width: 20ch;
	}
	.lead {
		font-size: var(--step-1);
		max-width: 52ch;
		color: var(--ink-2);
	}
	.big {
		min-height: 52px;
		padding: 0.6rem 1.4rem;
		font-size: 1.05rem;
	}
	.quote {
		margin: 0;
	}
	.quote blockquote {
		margin: 0;
		font-size: clamp(1.25rem, 2.4vw, 1.7rem);
		line-height: 1.4;
		font-weight: 650;
		padding: 1.4rem 1.5rem;
		background: var(--marker-soft);
		border-left: 10px solid var(--marker);
		border-radius: 0 var(--radius-m) var(--radius-m) 0;
	}
	.quote strong {
		background: var(--marker);
		padding: 0 0.25rem;
	}
	.quote figcaption {
		margin-top: 0.6rem;
		color: var(--ink-3);
	}
	.demo,
	.calc {
		padding: 2.5rem 0;
		border-top: 1px solid var(--line);
	}
	.slot {
		min-height: 22rem;
		margin: 1rem 0 2rem;
	}
	.placeholder {
		color: var(--ink-3);
		padding: 2rem;
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-m);
	}
	.second {
		margin-top: 1rem;
	}
	.small-lead {
		font-size: var(--step-0);
	}
	.calc table {
		max-width: 40rem;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		margin: 1rem 0;
	}
	.calc p {
		max-width: 70ch;
	}
	tr.sum td {
		font-weight: 800;
	}
	footer {
		border-top: 1px solid var(--line);
		padding: 1.5rem clamp(1rem, 4vw, 3rem) 2.5rem;
		color: var(--ink-3);
		max-width: 72rem;
		margin: 0 auto;
	}
</style>
