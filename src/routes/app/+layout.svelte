<script lang="ts">
	import { page } from '$app/state';
	import { goto, invalidateAll } from '$app/navigation';
	import { wording, PROFILES } from '#lib/domain/profiles.ts';
	import { TOOL_IDS, TOOLS, type ToolId } from '#lib/domain/tools.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
	let moreOpen = $state(false);
	let toolsOpen = $state(false);
	let savingTools = $state(false);
	let toolsErr = $state('');

	const w = $derived(wording(data.profile));
	const enabled = $derived(new Set<ToolId>(data.enabledTools));

	type Section = {
		tool: ToolId | null;
		href: string;
		label: string;
		icon: string;
		match: string[];
		sub: { href: string; label: string }[];
	};

	const allSections = $derived<Section[]>([
		{
			tool: 'tournee',
			href: '/app/tournee',
			label: 'Tournée',
			icon: 'route',
			match: ['/app/tournee', '/app/aujourdhui', '/app/cloture', '/app/planning', '/app/clients', '/app/sites', '/app/import', '/app/equipe'],
			sub: [
				{ href: '/app/tournee', label: w.weekNav },
				{ href: '/app/aujourdhui', label: 'Aujourd’hui' },
				{ href: '/app/clients', label: 'Clients et sites' },
				{ href: '/app/planning/disponibilites', label: 'Disponibilités' },
				{ href: '/app/import', label: 'Importer un tableau' },
				...(data.profile === 'solo'
					? []
					: [
							...(data.profile === 'renfort' || data.hasPartners || data.teamSize > 1 ? [{ href: '/app/equipe/affectations', label: w.assignmentsNav }] : []),
							{ href: '/app/equipe', label: w.teamNav }
						])
			]
		},
		{
			tool: 'prospection',
			href: '/app/carte',
			label: 'Prospection',
			icon: 'search',
			match: ['/app/carte', '/app/prospects', '/app/modeles'],
			sub: [
				{ href: '/app/carte', label: 'Carte & recherche' },
				{ href: '/app/prospects', label: 'Prospects' },
				{ href: '/app/modeles', label: 'Modèles de message' }
			]
		},
		{
			tool: 'devis',
			href: '/app/simuler',
			label: 'Devis',
			icon: 'quote',
			match: ['/app/simuler', '/app/devis'],
			sub: [
				{ href: '/app/simuler', label: 'Simuler un devis' },
				{ href: '/app/devis', label: 'Mes devis' }
			]
		},
		{
			tool: 'suivi',
			href: '/app/pilotage',
			label: data.profile === 'solo' ? 'Mes revenus' : 'Pilotage',
			icon: 'euro',
			match: ['/app/pilotage', '/app/previsions'],
			sub: [
				{ href: '/app/pilotage', label: data.profile === 'solo' ? 'Le mois' : data.profile === 'renfort' ? 'Le mois : ce qui me reste' : 'Le mois' },
				{ href: '/app/pilotage/facturation', label: w.billingNav },
				{ href: '/app/pilotage/tresorerie', label: 'Trésorerie' },
				{ href: '/app/pilotage/portefeuille', label: data.profile === 'solo' ? 'Mes contrats' : 'Portefeuille' },
				{ href: '/app/pilotage/hypotheses', label: data.profile === 'solo' ? 'Mon statut et mes objectifs' : 'Mon profil économique' },
				{ href: '/app/previsions', label: 'Détail des prévisions' }
			]
		},
		{
			tool: 'scenarios',
			href: '/app/pilotage/scenarios',
			label: data.profile === 'solo' ? 'Et si… ?' : 'Scénarios',
			icon: 'lab',
			match: ['/app/pilotage/scenarios'],
			sub: []
		}
	]);

	// Filter sections by enabled tools for owners
	const sections = $derived(allSections.filter((s) => !s.tool || enabled.has(s.tool)));

	// other roles get only their own space
	const own = $derived(
		data.role === 'employee'
			? [{ tool: null, href: '/app/moi', label: 'Mes passages', icon: 'today', match: ['/app/moi'], sub: [] as { href: string; label: string }[] }]
			: data.role === 'subcontractor'
				? [{ tool: null, href: '/app/partenaire', label: 'Mes offres et missions', icon: 'today', match: ['/app/partenaire'], sub: [] as { href: string; label: string }[] }]
				: data.role === 'planner'
					? [
							{ tool: null, href: '/app/aujourdhui', label: 'Aujourd’hui', icon: 'today', match: ['/app/aujourdhui', '/app/cloture'], sub: [] as { href: string; label: string }[] },
							{ tool: null, href: '/app/tournee', label: 'Planning', icon: 'route', match: ['/app/tournee', '/app/planning', '/app/equipe'], sub: [{ href: '/app/tournee', label: 'Semaine et tournées' }, { href: '/app/planning/disponibilites', label: 'Disponibilités' }, { href: '/app/equipe/affectations', label: 'Affectations et offres' }] }
						]
					: sections
	);
	const primary = $derived(own);
	const secondary = [
		{ href: '/app', label: 'Boîte à outils' },
		{ href: '/app/reglages', label: 'Réglages' }
	];

	function active(href: string) {
		const p = page.url.pathname;
		return href === '/app' ? p === '/app' : p === href || p.startsWith(href + '/');
	}
	function subActive(subs: { href: string }[], href: string) {
		const best = subs.filter((s) => active(s.href)).sort((a, b) => b.href.length - a.href.length)[0];
		return best?.href === href;
	}
	function sectionActive(sct: Section) {
		const p = page.url.pathname;
		// Keep /app/pilotage/scenarios matched to the Scénarios section, not Suivi
		if (sct.tool === 'suivi' && (p === '/app/pilotage/scenarios' || p.startsWith('/app/pilotage/scenarios/'))) return false;
		return sct.match.some((m) => p === m || p.startsWith(m + '/'));
	}

	async function toggleTool(id: ToolId) {
		toolsErr = '';
		const next = new Set(data.enabledTools);
		if (next.has(id)) {
			if (next.size <= 1) {
				toolsErr = 'Gardez au moins un outil actif.';
				return;
			}
			next.delete(id);
		} else {
			next.add(id);
		}
		savingTools = true;
		try {
			const r = await fetch('/api/settings', {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ enabledTools: [...next] })
			});
			if (!r.ok) {
				toolsErr = (await r.json().catch(() => ({}))).message ?? 'Modification impossible.';
				return;
			}
			await invalidateAll();
		} finally {
			savingTools = false;
		}
	}

	async function enableToolNow(id: ToolId) {
		if (!data.enabledTools.includes(id)) await toggleTool(id);
	}

	const EXAMPLE_MODES: { mode: 'solo' | 'demo' | 'team'; profile: 'solo' | 'renfort' | 'equipe' }[] = [
		{ mode: 'solo', profile: 'solo' },
		{ mode: 'demo', profile: 'renfort' },
		{ mode: 'team', profile: 'equipe' }
	];
	async function setContext(mode: 'real' | 'demo' | 'team' | 'solo') {
		await fetch('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) });
		moreOpen = false;
		await goto('/app', { refreshAll: true });
	}

	async function resetExample() {
		if (!confirm('Remettre cet exemple comme au départ ? Vos essais dans l’exemple seront effacés ; vos vraies données ne sont pas touchées.')) return;
		await fetch('/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'reset' }) });
		await goto('/app', { invalidateAll: true });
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
		{:else if name === 'today'}
			<rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /><path d="m9 15 2 2 4-4" />
		{:else if name === 'route'}
			<circle cx="6" cy="18" r="2.2" /><circle cx="18" cy="6" r="2.2" /><path d="M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7" />
		{:else if name === 'quote'}
			<path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5M9 13h6M9 17h4" />
		{:else if name === 'lab'}
			<path d="M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3" />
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
			<span class="demo-flag" role="status">Exemple fictif « {data.profileInfo.short} » : vos vraies données ne sont pas touchées</span>
		{/if}
		<div class="top-actions">
			{#if data.isDemo}
				<button class="btn small ghost" onclick={resetExample} title="Efface vos essais dans cet exemple et le remet comme au départ">Remettre à zéro</button>
				<button class="btn small" onclick={() => setContext('real')}>Revenir à mes données</button>
			{:else}
				{#if data.role === 'owner'}
					<details class="examples">
						<summary class="btn small ghost">Voir un exemple</summary>
						<ul role="list">
							{#each EXAMPLE_MODES as e (e.mode)}
								<li><button class="btn small ghost" title={PROFILES[e.profile].label} onclick={() => setContext(e.mode)}>{PROFILES[e.profile].short}{e.profile === data.profile ? ' (comme vous)' : ''}</button></li>
							{/each}
						</ul>
					</details>
				{/if}
			{/if}
			<button class="btn small ghost" onclick={logout}>Se déconnecter</button>
		</div>
	</header>

	<nav class="rail" aria-label="Navigation principale">
		{#if data.role === 'owner'}
			{#if enabled.has('tournee')}
				<a class="btn primary quick" href="/app/tournee?composer=1">+ Composer une tournée</a>
			{:else if enabled.has('devis')}
				<a class="btn primary quick" href="/app/simuler">Simuler un devis</a>
			{/if}
		{/if}
		<ul class="primary">
			{#each own as item (item.href)}
				<li>
					<a href={item.href} aria-current={sectionActive(item) ? 'page' : undefined}>
						{@render icon(item.icon)}<span>{item.label}</span>
					</a>
					{#if item.sub.length && sectionActive(item)}
						<ul class="sub">
							{#each item.sub as sub (sub.href)}<li><a href={sub.href} aria-current={subActive(item.sub, sub.href) ? 'page' : undefined}>{sub.label}</a></li>{/each}
						</ul>
					{/if}
				</li>
			{/each}
		</ul>
		{#if data.role === 'owner'}
			<ul class="secondary">
				{#each secondary as item (item.href)}
					<li><a href={item.href} aria-current={active(item.href) ? 'page' : undefined}>{item.label}</a></li>
				{/each}
				<li>
					<button class="tool-trigger" aria-expanded={toolsOpen} onclick={() => (toolsOpen = !toolsOpen)}>
						Mes outils ({data.enabledTools.length}/{TOOL_IDS.length})
					</button>
				</li>
			</ul>
			{#if toolsOpen}
				<div class="tool-drawer" role="region" aria-label="Choisir mes outils">
					<p class="small muted">Activez uniquement ce dont vous avez besoin. Désactiver un outil ne supprime aucune donnée.</p>
					{#each TOOL_IDS as id (id)}
						<label class="tool-opt">
							<input type="checkbox" checked={enabled.has(id)} disabled={savingTools} onchange={() => toggleTool(id)} />
							<span><strong>{TOOLS[id].label}</strong></span>
						</label>
					{/each}
					{#if toolsErr}<p class="small notice danger">{toolsErr}</p>{/if}
				</div>
			{/if}
		{/if}
	</nav>

	<main id="contenu" tabindex="-1">
		{#if data.hidden}
			<section class="panel card hidden-module" aria-labelledby="h-hidden">
				<h1 id="h-hidden">Cette page n’est pas dans votre profil</h1>
				<p>
					« {data.hidden.label} » ne fait pas partie du profil <strong title={data.profileInfo.label}>{data.profileInfo.short}</strong>, alors nous ne l’affichons pas. Rien n’a été supprimé.
				</p>
				<p><a class="btn primary" href="/app/profil">Changer de profil</a> <a class="btn ghost" href="/app">Revenir à l’accueil</a></p>
			</section>
		{:else}
			{#if data.inactiveTool}
				<div class="panel inactive-banner" role="status">
					<div>
						<strong>L’outil « {data.inactiveTool.label} » est actuellement masqué de votre menu.</strong>
						<p class="small muted" style="margin:0.15rem 0 0">{data.inactiveTool.description}</p>
					</div>
					<button class="btn small primary" disabled={savingTools} onclick={() => enableToolNow(data.inactiveTool!.id)}>Afficher dans mon menu</button>
				</div>
			{/if}
			{@render children()}
		{/if}
	</main>

	<nav class="tabbar" aria-label="Accès rapide" style="grid-template-columns: repeat({Math.min(primary.length, 4) + 1}, 1fr)">
		{#each primary.slice(0, 4) as item (item.href)}
			<a href={item.href} aria-current={sectionActive(item) ? 'page' : undefined}>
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
				{#if data.role === 'owner' && enabled.has('tournee')}<li><a href="/app/tournee?composer=1" onclick={() => (moreOpen = false)}><strong>+ Composer une tournée</strong></a></li>{/if}
				{#if data.role === 'owner' && enabled.has('devis')}<li><a href="/app/simuler" onclick={() => (moreOpen = false)}>Simuler un devis</a></li>{/if}
				{#each own.flatMap((x) => (x.sub.length ? x.sub : [{ href: x.href, label: x.label }])) as item (item.href)}
					<li><a href={item.href} onclick={() => (moreOpen = false)}>{item.label}</a></li>
				{/each}
				{#if data.role === 'owner'}
					{#each secondary as item (item.href)}
						<li><a href={item.href} onclick={() => (moreOpen = false)}>{item.label}</a></li>
					{/each}
				{/if}
			</ul>
		</div>
	{/if}
</div>

<style>
	.shell {
		min-height: 100dvh;
		display: grid;
		grid-template-columns: 15.5rem 1fr;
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
		align-items: center;
	}
	.examples {
		position: relative;
	}
	.examples summary {
		list-style: none;
		cursor: pointer;
	}
	.examples summary::-webkit-details-marker {
		display: none;
	}
	.examples ul {
		position: absolute;
		right: 0;
		top: calc(100% + 0.3rem);
		z-index: 1200;
		margin: 0;
		padding: 0.3rem;
		list-style: none;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		box-shadow: var(--shadow-pop);
		min-width: 12rem;
	}
	.examples li button {
		width: 100%;
		text-align: left;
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
	.primary > li > a {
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
	.primary > li > a:hover {
		background: var(--surface-2);
	}
	.primary > li > a[aria-current='page'] {
		background: var(--eau);
		border-color: var(--eau);
		color: #fff;
	}
	.quick {
		display: block;
		text-align: center;
		margin-bottom: 0.8rem;
	}
	.sub {
		margin: -0.1rem 0 0.4rem 1.1rem !important;
		border-left: 2px solid var(--eau-soft);
		padding-left: 0.4rem !important;
	}
	.sub a {
		display: block;
		padding: 0.3rem 0.6rem;
		color: var(--ink-2);
		text-decoration: none;
		border-radius: var(--radius-s);
		font-size: var(--step--1);
	}
	.sub a[aria-current='page'] {
		color: var(--eau-strong);
		font-weight: 700;
		background: var(--eau-soft);
	}
	.secondary {
		margin-top: 1.25rem !important;
		border-top: 1px solid var(--line);
		padding-top: 0.75rem !important;
	}
	.secondary a,
	.tool-trigger {
		display: block;
		width: 100%;
		text-align: left;
		padding: 0.45rem 0.75rem;
		color: var(--ink-2);
		text-decoration: none;
		border-radius: var(--radius-s);
		background: none;
		border: 0;
		font: inherit;
		cursor: pointer;
	}
	.tool-trigger:hover {
		background: var(--surface-2);
		color: var(--ink);
	}
	.secondary a[aria-current='page'] {
		color: var(--eau-strong);
		font-weight: 700;
		background: var(--eau-soft);
	}
	.tool-drawer {
		margin-top: 0.5rem;
		padding: 0.65rem;
		border: 1px solid var(--line);
		border-radius: var(--radius-s);
		background: var(--surface-2);
		display: grid;
		gap: 0.35rem;
	}
	.tool-opt {
		display: flex;
		gap: 0.45rem;
		align-items: center;
		font-size: var(--step--1);
		cursor: pointer;
	}
	.inactive-banner {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		border-left: 5px solid var(--eau);
		margin-bottom: 1rem;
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
	.hidden-module {
		max-width: 40rem;
	}
	@media (max-width: 860px) {
		.shell {
			grid-template-columns: minmax(0, 1fr);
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
			grid-template-columns: repeat(5, 1fr);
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
			max-height: 70dvh;
			overflow: auto;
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
		.top {
			position: static;
			flex-wrap: wrap;
			row-gap: 0.3rem;
			padding: 0.4rem 0.75rem;
		}
		.top-actions {
			flex-wrap: wrap;
			justify-content: flex-end;
		}
		.top-actions .btn {
			padding: 0.2rem 0.5rem;
		}
	}
</style>
