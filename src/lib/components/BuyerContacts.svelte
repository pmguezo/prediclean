<script lang="ts">
	import { untrack } from 'svelte';

	type C = { id: number; channel: string; value: string; source: string; source_url: string | null; found_at: string; branch_match: string; decision: string | null };
	let { siret, onuse }: { siret: string; onuse: (c: { channel: string; value: string; source: string }) => void } = $props();
	let contacts = $state.raw<C[]>([]);
	let lookup = $state.raw<null | { at: string; status: string; website: string | null; detail: string | null }>(null);
	let website = $state('');
	let busy = $state(false);
	let err = $state('');
	const MATCH: Record<string, [string, string]> = { matched: ['agence vérifiée', 'ok'], head_office: ['siège', ''], ambiguous: ['agence incertaine', 'warn'], unknown: ['agence non vérifiée', 'warn'], wrong: ['site douteux', 'danger'] };
	const CH: Record<string, string> = { email: 'E-mail générique', phone: 'Téléphone', form: 'Formulaire', website: 'Site web' };
	async function load() {
		const r = await fetch(`/api/contacts?siret=${siret}`);
		if (r.ok) {
			const j = await r.json();
			contacts = j.contacts;
			lookup = j.lookup;
		}
	}
	$effect(() => {
		void siret;
		untrack(load);
	});
	async function post(payload: Record<string, unknown>) {
		busy = true;
		err = '';
		try {
			const r = await fetch('/api/contacts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
			const j = await r.json();
			if (!r.ok) err = j.message ?? 'Recherche impossible';
			await load();
		} finally {
			busy = false;
		}
	}
	const dateFr = (d: string) => d.slice(0, 10).split('-').reverse().join('/');
</script>

<div class="bc">
	<div class="row">
		<button class="btn small" disabled={busy} onclick={() => post({ action: 'discover', siret, website: website || null })}>{busy ? 'Recherche…' : 'Rechercher les coordonnées'}</button>
		<input type="url" aria-label="Site web de l’agence (facultatif)" placeholder="site web si vous le connaissez" bind:value={website} />
	</div>
	<p class="small muted">Sources : fiche Sirene de l’agence, OpenStreetMap (ODbL) et le site de l’agence (robots.txt respecté). Seuls des e-mails génériques, des numéros professionnels et des formulaires publiés sont relevés ; rien n’est envoyé.</p>
	{#if err}<p class="small notice danger">{err}</p>{/if}
	{#if lookup}<p class="small">Recherche du {dateFr(lookup.at)} : {lookup.status === 'found' ? 'coordonnées trouvées' : lookup.status === 'no_website' ? 'pas de site web trouvé' : lookup.status === 'blocked' ? 'site fermé aux robots' : lookup.status === 'unreachable' ? 'site injoignable' : 'aucune coordonnée publiée'}{lookup.detail ? ` — ${lookup.detail}` : ''}</p>{/if}
	{#if contacts.length}
		<ul>
			{#each contacts as c (c.id)}
				<li class:rejected={c.decision === 'rejected'}>
					<span><strong>{CH[c.channel] ?? c.channel}</strong> : {#if c.channel === 'form' || c.channel === 'website'}<a href={c.value} target="_blank" rel="noopener">{c.value}</a>{:else}{c.value}{/if}</span>
					<span class="tag {MATCH[c.branch_match]?.[1] ?? ''}">{MATCH[c.branch_match]?.[0] ?? c.branch_match}</span>
					<span class="small muted">{c.source === 'osm' ? 'OpenStreetMap' : c.source === 'website' ? 'site web' : 'saisi'}, {dateFr(c.found_at)}{#if c.source_url}{' '}· <a href={c.source_url} target="_blank" rel="noopener">source</a>{/if}</span>
					<span class="acts">
						{#if c.decision === 'approved'}<span class="tag ok">validé</span>{/if}
						{#if c.channel !== 'website' && c.decision !== 'approved'}<button class="btn small ghost" onclick={() => { post({ action: 'decide', id: c.id, decision: 'approved' }); onuse(c); }}>Vérifié : l’utiliser</button>{/if}
						{#if c.decision !== 'rejected'}<button class="btn small ghost" onclick={() => post({ action: 'decide', id: c.id, decision: 'rejected' })}>Pas la bonne agence</button>{/if}
						{#if c.channel === 'email' || c.channel === 'phone'}<button class="btn small ghost" onclick={() => confirm('Ne plus jamais utiliser cette coordonnée (opposition) ?') && post({ action: 'suppress', value: c.value, reason: 'opposition' })}>Opposition</button>{/if}
					</span>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.bc ul {
		list-style: none;
		padding: 0;
		margin: 0.4rem 0;
		display: grid;
		gap: 0.4rem;
	}
	.bc li {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 0.6rem;
		align-items: center;
		border-bottom: 1px dotted var(--line);
		padding-bottom: 0.3rem;
	}
	.bc li.rejected {
		opacity: 0.5;
	}
	.acts {
		margin-left: auto;
	}
	.bc input {
		flex: 1 1 12rem;
		width: auto;
	}
</style>
