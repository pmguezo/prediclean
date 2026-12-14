<script lang="ts">
	import { untrack } from 'svelte';

	type C = { id: number; channel: string; value: string; source: string; source_url: string | null; found_at: string; branch_match: string; decision: string | null };
	let { siret, onuse, onloaded }: { siret: string; onuse: (c: { channel: string; value: string; source: string }) => void; onloaded?: (contacts: C[]) => void } = $props();
	let contacts = $state.raw<C[]>([]);
	let lookup = $state.raw<null | { at: string; status: string; website: string | null; detail: string | null }>(null);
	let website = $state('');
	let manualOpen = $state(false);
	let manualCh = $state<'phone' | 'email' | 'website'>('phone');
	let manualVal = $state('');
	let busy = $state(false);
	let err = $state('');

	const MATCH: Record<string, [string, string]> = { matched: ['agence vérifiée', 'ok'], head_office: ['siège', ''], ambiguous: ['agence incertaine', 'warn'], unknown: ['à vérifier', 'warn'], wrong: ['site douteux', 'danger'] };
	const CH: Record<string, string> = { email: 'E-mail', phone: 'Téléphone', form: 'Formulaire', website: 'Site web' };

	async function load() {
		const r = await fetch(`/api/contacts?siret=${siret}`);
		if (r.ok) {
			const j = await r.json();
			contacts = j.contacts;
			lookup = j.lookup;
			onloaded?.(j.contacts);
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
			if (!r.ok) err = j.message ?? 'Action impossible';
			await load();
		} finally {
			busy = false;
		}
	}
	async function saveManual(e: SubmitEvent) {
		e.preventDefault();
		if (!manualVal.trim()) return;
		const ch = manualCh;
		const val = manualVal.trim();
		await post({ action: 'manual', siret, channel: ch, value: val });
		if (!err) {
			onuse({ channel: ch, value: val, source: 'manual' });
			manualVal = '';
			manualOpen = false;
		}
	}
	const dateFr = (d: string) => d.slice(0, 10).split('-').reverse().join('/');
</script>

<div class="bc">
	<div class="row">
		<button class="btn small primary" disabled={busy} onclick={() => post({ action: 'discover', siret, website: website || null })}>
			{busy ? 'Recherche…' : contacts.length ? 'Actualiser sur le web' : 'Chercher les coordonnées'}
		</button>
		<input type="url" aria-label="Site web de l’agence (facultatif)" placeholder="Site web (si vous le connaissez)" bind:value={website} />
		<button class="btn small ghost" type="button" onclick={() => (manualOpen = !manualOpen)}>+ Saisir</button>
	</div>

	{#if manualOpen}
		<form class="manual row" onsubmit={saveManual}>
			<select aria-label="Type de coordonnée" bind:value={manualCh} style="width:auto">
				<option value="phone">Téléphone</option>
				<option value="email">E-mail pro</option>
				<option value="website">Site web</option>
			</select>
			<input type="text" aria-label="Valeur" bind:value={manualVal} placeholder={manualCh === 'phone' ? '02 40 …' : manualCh === 'email' ? 'contact@…' : 'https://…'} required />
			<button class="btn small primary" type="submit" disabled={busy}>Enregistrer pour ce décideur</button>
		</form>
	{/if}

	{#if err}<p class="small notice danger">{err}</p>{/if}

	{#if contacts.length}
		<ul>
			{#each contacts as c (c.id)}
				<li class:rejected={c.decision === 'rejected'}>
					<span>
						<strong>{CH[c.channel] ?? c.channel}</strong> :
						{#if c.channel === 'phone'}
							<a href="tel:{c.value.replace(/\s/g, '')}">{c.value}</a>
						{:else if c.channel === 'email'}
							<a href="mailto:{c.value}">{c.value}</a>
						{:else}
							<a href={c.value} target="_blank" rel="noopener">{c.value}</a>
						{/if}
					</span>
					<span class="tag {MATCH[c.branch_match]?.[1] ?? ''}">{MATCH[c.branch_match]?.[0] ?? c.branch_match}</span>
					<span class="small muted">
						{c.source === 'osm' ? 'OpenStreetMap' : c.source === 'website' ? 'site officiel' : 'saisi'}, {dateFr(c.found_at)}
						{#if c.source_url}· <a href={c.source_url} target="_blank" rel="noopener">source</a>{/if}
					</span>
					<span class="acts">
						{#if c.decision === 'approved'}<span class="tag ok">validé</span>{/if}
						{#if c.channel !== 'website' && c.decision !== 'approved'}<button class="btn small ghost" onclick={() => { post({ action: 'decide', id: c.id, decision: 'approved' }); onuse(c); }}>Utiliser</button>{/if}
						{#if c.decision !== 'rejected'}<button class="btn small ghost" onclick={() => post({ action: 'decide', id: c.id, decision: 'rejected' })}>Mauvaise agence</button>{/if}
						{#if c.channel === 'email' || c.channel === 'phone'}<button class="btn small ghost" onclick={() => confirm('Ne plus jamais utiliser cette coordonnée (opposition) ?') && post({ action: 'suppress', value: c.value, reason: 'opposition' })}>Opposition</button>{/if}
					</span>
				</li>
			{/each}
		</ul>
	{:else if lookup}
		<p class="small muted">
			Recherche du {dateFr(lookup.at)} : {lookup.status === 'no_website' ? 'pas de site trouvé automatiquement' : lookup.status === 'blocked' ? 'site fermé aux robots' : lookup.status === 'unreachable' ? 'site injoignable' : 'aucune coordonnée publiée'}.
			<a href="https://annuaire-entreprises.data.gouv.fr/etablissement/{siret}" target="_blank" rel="noopener">Voir la fiche Annuaire des Entreprises →</a>
		</p>
	{:else}
		<p class="small muted">
			Cliquez sur « Chercher les coordonnées » pour interroger le site officiel de l’entreprise (respect de robots.txt), ou consultez
			<a href="https://annuaire-entreprises.data.gouv.fr/etablissement/{siret}" target="_blank" rel="noopener">l’Annuaire des Entreprises</a>.
		</p>
	{/if}
</div>

<style>
	.bc ul {
		list-style: none;
		padding: 0;
		margin: 0.45rem 0;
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
	.manual {
		margin: 0.45rem 0;
		padding: 0.5rem;
		background: var(--surface-2);
		border-radius: var(--radius-s);
	}
	.acts {
		margin-left: auto;
	}
	.bc input {
		flex: 1 1 11rem;
		width: auto;
	}
</style>
