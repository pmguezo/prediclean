<script lang="ts">
	let status = $state<null | { configured: boolean; source: string | null; updatedAt: string | null; approved: string[]; freeNow: string[] | null; checkError: string | null; allowDataCollection: boolean }>(null);
	let key = $state('');
	let msg = $state('');
	async function load() {
		status = await (await fetch('/api/ai/key')).json();
	}
	$effect(() => {
		load();
	});
	async function put(body: Record<string, unknown>) {
		msg = '';
		const res = await fetch('/api/ai/key', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		const j = await res.json();
		if (!res.ok) msg = j.message;
		else {
			key = '';
			msg = 'Enregistré.';
			await load();
		}
	}
</script>

<section class="panel">
	<h2>Assistance IA (facultative)</h2>
	<p class="small">
		Trois aides : remplir un passage à partir d’un descriptif, proposer des quantités de fournitures à partir de votre catalogue, reformuler un e-mail de prospection.
		Tout le reste (trajets, prix minimum, prévisions) fonctionne sans IA.
	</p>
	<p class="small muted">
		Seuls des modèles gratuits approuvés sont utilisés ({status?.approved.join(', ') ?? '…'}). Leur gratuité est vérifiée avant chaque appel ; s’ils deviennent payants ou indisponibles,
		l’appel est annulé. Les textes envoyés sont anonymisés (e-mails, téléphones et numéros retirés) et ne contiennent ni nom de contact ni adresse de client.
	</p>
	{#if status}
		<p>
			{#if status.configured}<span class="tag ok">Clé enregistrée{status.source === 'server' ? ' (serveur)' : ''}</span>{:else}<span class="tag">Pas de clé : assistance désactivée</span>{/if}
			{#if status.freeNow}<span class="tag eau">Modèles gratuits disponibles aujourd’hui : {status.freeNow.length}</span>{/if}
			{#if status.checkError}<span class="tag warn">Vérification impossible : {status.checkError}</span>{/if}
		</p>
		<form class="row" onsubmit={(e) => { e.preventDefault(); put({ key }); }}>
			<input type="password" autocomplete="off" aria-label="Clé OpenRouter" placeholder="sk-or-… (votre clé OpenRouter gratuite)" bind:value={key} style="flex:1 1 18rem" />
			<button class="btn" type="submit" disabled={!key}>Enregistrer la clé</button>
			{#if status.configured && status.source === 'workspace'}<button class="btn ghost" type="button" onclick={() => put({ key: null })}>Supprimer la clé</button>{/if}
		</form>
		<label class="check small"><input type="checkbox" checked={status.allowDataCollection} onchange={(e) => put({ allowDataCollection: (e.target as HTMLInputElement).checked })} />
			Autoriser le fournisseur gratuit à conserver les textes anonymisés envoyés (certains modèles gratuits l’exigent).</label>
	{/if}
	{#if msg}<p class="small" role="status">{msg}</p>{/if}
</section>

<style>
	.check {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		font-weight: 500;
		margin-top: 0.6rem;
	}
</style>
