<script lang="ts">
	let status = $state<null | {
		configured: boolean;
		source: string | null;
		updatedAt: string | null;
		models: string[];
		available: { id: string; inPerM: number; outPerM: number }[] | null;
		checkError: string | null;
		spend: { spentCents: number; capCents: number };
		allowDataCollection: boolean;
	}>(null);
	const euros = (c: number) => (c / 100).toFixed(2).replace('.', ',') + ' €';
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
		Quatre aides : remplir un passage à partir d’un descriptif, transformer une liste collée (e-mail, tableau) en clients à importer, proposer des quantités de fournitures
		à partir de votre catalogue, reformuler un e-mail de prospection. Tout le reste (trajets, prix minimum, prévisions) fonctionne sans IA.
	</p>
	<p class="small muted">
		Modèle utilisé : {status?.models[0] ?? '…'}{#if status && status.models.length > 1}, puis {status.models.slice(1).join(', ')} en secours{/if}. Le prix est vérifié avant chaque appel et la dépense
		est plafonnée chaque mois. Les e-mails, téléphones et numéros SIRET sont retirés des textes envoyés, et rien n’est enregistré sans votre validation.
	</p>
	{#if status}
		<p>
			{#if status.configured}<span class="tag ok">Clé enregistrée{status.source === 'server' ? ' (serveur)' : ''}</span>{:else}<span class="tag">Pas de clé : assistance désactivée</span>{/if}
			<span class="tag eau">Dépense du mois : {euros(status.spend.spentCents)} sur {euros(status.spend.capCents)}</span>
			{#if status.available && status.available.length === 0}<span class="tag warn">Aucun modèle configuré n’est proposé aujourd’hui</span>{/if}
			{#if status.checkError}<span class="tag warn">Vérification impossible : {status.checkError}</span>{/if}
		</p>
		<form class="row" onsubmit={(e) => { e.preventDefault(); put({ key }); }}>
			<input type="password" autocomplete="off" aria-label="Clé OpenRouter" placeholder="sk-or-… (votre clé OpenRouter)" bind:value={key} style="flex:1 1 18rem" />
			<button class="btn" type="submit" disabled={!key}>Enregistrer la clé</button>
			{#if status.configured && status.source === 'workspace'}<button class="btn ghost" type="button" onclick={() => put({ key: null })}>Supprimer la clé</button>{/if}
		</form>
		<label class="check small"><input type="checkbox" checked={status.allowDataCollection} onchange={(e) => put({ allowDataCollection: (e.target as HTMLInputElement).checked })} />
			Autoriser les fournisseurs qui conservent les textes envoyés (utile seulement pour des modèles gratuits).</label>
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
