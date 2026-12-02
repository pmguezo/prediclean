<script lang="ts">
	import { page } from '$app/state';
	import { goto, invalidateAll } from '$app/navigation';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	let moreOpen = $state(false);

	const primary = [
		{ href: '/app/carte', label: 'Trouver un chantier', icon: 'search' },
		{ href: '/app/simuler', label: 'Simuler un devis', icon: 'euro' },
		{ href: '/app/tournee', label: 'Voir ma tournée', icon: 'route' }
	];
	const secondary = [
		{ href: '/app', label: 'Accueil' },
		{ href: '/app/clients', label: 'Clients et sites' },
		{ href: '/app/prospects', label: 'Prospects' },
		{ href: '/app/devis', label: 'Devis' },
		{ href: '/app/previsions', label: 'Prévisions' },
		{ href: '/app/import', label: 'Importer un tableau' },
		{ href: '/app/modeles', label: 'Modèles de message' },
		{ href: '/app/reglages', label: 'Réglages' }
	];

	function active(href: string) {
		const p = page.url.pathname;
		return href === '/app' ? p === '/app' : p === href || p.startsWith(href + '/');
	}

	async function setContext(mode: 'real' | 'demo') {
		await fetch('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) });
		moreOpen = false;
		await goto('/app', { refreshAll: true });
	}

	async function logout() {
		await fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
		await invalidateAll();
		await goto('/');
	}
</script>

{#snippet icon(name: string)}
	<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
		{#if name === 'search'}
			<circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" />
		{:else if name === 'euro'}
			<path d="M17 6.5A7 7 0 1 0 17 17.5" /><path d="M4 10.5h9M4 13.5h9" />
		{:else if name === 'route'}
			<circle cx="6" cy="18" r="2.2" /><circle cx="18" cy="6" r="2.2" /><path d="M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7" />
		{:else}
			<circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" />
		{/if}
	</svg>
{/snippet}

<div class="shell" class:demo={data.isDemo}>
	<a class="skip" href="#contenu">Aller au contenu</a>
	<header class="top">
		<a class="brand" href="/app">Prediclean</a>
		{#if data.isDemo}
			<span class="demo-flag" role="status">Exemple fictif : vos vraies données ne sont pas touchées</span>
		{/if}
		<div class="top-actions">
			{#if data.isDemo}
				<button class="btn small" onclick={() => setContext('real')}>Revenir à mes données</button>
			{:else}
				<button class="btn small ghost" onclick={() => setContext('demo')}>Essayer l'exemple</button>
			{/if}
			<button class="btn small ghost" onclick={logout}>Se déconnecter</button>
		</div>
	</header>

	<nav class="rail" aria-label="Navigation principale">
		<ul class="primary">
			{#each primary as item (item.href)}
				<li>
					<a href={item.href} aria-current={active(item.href) ? 'page' : undefined}>
						{@render icon(item.icon)}<span>{item.label}</span>
					</a>
				</li>
			{/each}
		</ul>
		<ul class="secondary">
			{#each secondary as item (item.href)}
				<li><a href={item.href} aria-current={active(item.href) ? 'page' : undefined}>{item.label}</a></li>
			{/each}
		</ul>
	</nav>

	<main id="contenu" tabindex="-1">
		{@render children()}
	</main>

	<nav class="tabbar" aria-label="Accès rapide">
		{#each primary as item (item.href)}
			<a href={item.href} aria-current={active(item.href) ? 'page' : undefined}>
				{@render icon(item.icon)}<span>{item.label}</span>
			</a>
		{/each}
		<button aria-expanded={moreOpen} aria-controls="plus-menu" onclick={() => (moreOpen = !moreOpen)}>
			{@render icon('more')}<span>Plus</span>
		</button>
	</nav>
	{#if moreOpen}
		<div id="plus-menu" class="more" role="dialog" aria-label="Plus de pages">
			<ul>
				{#each secondary as item (item.href)}
					<li><a href={item.href} onclick={() => (moreOpen = false)}>{item.label}</a></li>
				{/each}
			</ul>
		</div>
	{/if}
</div>

<style>
	.shell {
		min-height: 100dvh;
		display: grid;
		grid-template-columns: 15rem 1fr;
		grid-template-rows: auto 1fr;
		grid-template-areas: 'top top' 'rail main';
	}
	.skip {
		position: absolute;
		left: -999px;
	}
	.skip:focus {
		left: 1rem;
		top: 0.5rem;
		z-index: 2000;
		background: var(--surface);
		padding: 0.5rem;
	}
	.top {
		grid-area: top;
		display: flex;
		align-items: center;
		gap: 1rem;
		padding: 0.4rem 1rem;
		border-bottom: 1px solid var(--line);
		background: var(--surface);
		position: sticky;
		top: 0;
		z-index: 1000;
	}
	.brand {
		font-weight: 800;
		font-size: 1.15rem;
		color: var(--eau-strong);
		text-decoration: none;
	}
	.demo-flag {
		background: var(--marker);
		color: var(--ink);
		font-weight: 700;
		padding: 0.2rem 0.6rem;
		border-radius: var(--radius-s);
		font-size: var(--step--1);
	}
	.top-actions {
		margin-left: auto;
		display: flex;
		gap: 0.25rem;
	}
	.rail {
		grid-area: rail;
		border-right: 1px solid var(--line);
		background: var(--surface);
		padding: 1rem 0.75rem;
		position: sticky;
		top: 3.2rem;
		height: calc(100dvh - 3.2rem);
		overflow: auto;
	}
	.rail ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.primary a {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding: 0.7rem 0.75rem;
		border-radius: var(--radius-s);
		color: var(--ink);
		text-decoration: none;
		font-weight: 700;
		margin-bottom: 0.3rem;
		border: 1px solid var(--line);
	}
	.primary a:hover {
		background: var(--surface-2);
	}
	.primary a[aria-current='page'] {
		background: var(--eau);
		border-color: var(--eau);
		color: #fff;
	}
	.secondary {
		margin-top: 1.25rem !important;
		border-top: 1px solid var(--line);
		padding-top: 0.75rem !important;
	}
	.secondary a {
		display: block;
		padding: 0.45rem 0.75rem;
		color: var(--ink-2);
		text-decoration: none;
		border-radius: var(--radius-s);
	}
	.secondary a[aria-current='page'] {
		color: var(--eau-strong);
		font-weight: 700;
		background: var(--eau-soft);
	}
	main {
		grid-area: main;
		padding: 1.25rem clamp(1rem, 3vw, 2rem) 2rem;
		min-width: 0;
	}
	main:focus {
		outline: none;
	}
	.tabbar,
	.more {
		display: none;
	}
	@media (max-width: 860px) {
		.shell {
			grid-template-columns: 1fr;
			grid-template-areas: 'top' 'main';
			padding-bottom: 4.6rem;
		}
		.rail {
			display: none;
		}
		.demo-flag {
			display: none;
		}
		.shell.demo .top {
			border-bottom: 4px solid var(--marker);
		}
		main {
			padding: 1rem 1rem 1.5rem;
		}
		.tabbar {
			display: grid;
			grid-template-columns: repeat(4, 1fr);
			position: fixed;
			bottom: 0;
			left: 0;
			right: 0;
			z-index: 1100;
			background: var(--surface);
			border-top: 1px solid var(--line);
			padding-bottom: env(safe-area-inset-bottom);
		}
		.tabbar a,
		.tabbar button {
			display: grid;
			justify-items: center;
			gap: 0.1rem;
			padding: 0.45rem 0.2rem;
			font-size: 0.72rem;
			font-weight: 650;
			line-height: 1.15;
			text-align: center;
			color: var(--ink-2);
			text-decoration: none;
			background: none;
			border: 0;
			min-height: 56px;
		}
		.tabbar a[aria-current='page'] {
			color: var(--eau-strong);
			box-shadow: inset 0 3px 0 var(--eau);
		}
		.more {
			display: block;
			position: fixed;
			bottom: 4.6rem;
			right: 0.5rem;
			left: 0.5rem;
			z-index: 1100;
			background: var(--surface);
			border: 1px solid var(--line);
			border-radius: var(--radius-m);
			box-shadow: var(--shadow-pop);
		}
		.more ul {
			list-style: none;
			margin: 0;
			padding: 0.4rem;
		}
		.more a {
			display: block;
			padding: 0.75rem;
			color: var(--ink);
			text-decoration: none;
		}
		.top-actions .btn {
			padding: 0.2rem 0.5rem;
		}
	}
</style>
