<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { formatDateFr, todayParis } from '#lib/domain/dates.ts';
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();
	const COLS: [string, string][] = [['a_contacter', 'À contacter'], ['contacte', 'Contacté'], ['interesse', 'Intéressé'], ['client', 'Client']];
	const OTHER: Record<string, string> = { nouveau: 'Nouveau', refus: 'Refus', ecarte: 'Écarté' };
	const KIND: Record<string, string> = { rendez_vous: 'rendez-vous', appel_offres: 'appel d’offres', renouvellement: 'renouvellement', assemblee_generale: 'assemblée générale', autre: 'échéance' };
	const today = todayParis();
	let view = $state<'pipeline' | 'list'>('pipeline');
	let editing = $state<{ id: number; action: string; date: string } | null>(null);
	const byNext = (a: { next_action_date: string | null }, b: { next_action_date: string | null }) => (a.next_action_date ?? '9999').localeCompare(b.next_action_date ?? '9999');
	const due = $derived(data.prospects.filter((p) => p.next_action_date && p.next_action_date <= today && !['client', 'refus', 'ecarte'].includes(p.status)).sort(byNext));
	async function patch(id: number, body: Record<string, unknown>) {
		await fetch(`/api/prospects/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		editing = null;
		await invalidateAll();
	}
	const events = (s: string | null) => (s ?? '').split(';').filter(Boolean).map((x) => x.split('|'));
</script>

<svelte:head><title>Prospects · Prediclean</title></svelte:head>
<div class="bar">
	<h1>Prospects</h1>
	<div class="seg" role="group" aria-label="Affichage">
		<button class="btn small" aria-pressed={view === 'pipeline'} onclick={() => (view = 'pipeline')}>Suivi</button>
		<button class="btn small" aria-pressed={view === 'list'} onclick={() => (view = 'list')}>Liste</button>
	</div>
	<a class="btn" href="/app/carte">Trouver d’autres chantiers</a>
</div>
{#if due.length}
	<section class="panel due">
		<h2>À faire aujourd’hui ou en retard</h2>
		<ul>{#each due as p (p.id)}<li><a href="/app/prospects/{p.id}">{p.title}</a> : {p.next_action ?? 'relancer'} <span class="tag {p.next_action_date! < today ? 'danger' : 'warn'}">{formatDateFr(p.next_action_date!, { day: 'numeric', month: 'short' })}</span></li>{/each}</ul>
	</section>
{/if}
{#if data.prospects.length === 0}
	<p class="panel" style="margin-top:1rem">Aucun prospect. Ouvrez la carte, cherchez dans la zone visible et enregistrez les immeubles ou bureaux intéressants.</p>
{:else if view === 'pipeline'}
	<div class="pipe">
		{#each COLS as [st, label] (st)}
			{@const items = data.prospects.filter((p) => p.status === st || (st === 'a_contacter' && p.status === 'nouveau')).sort(byNext)}
			<section class="col" aria-label={label}>
				<h2>{label} <span class="muted small">{items.length}</span></h2>
				{#each items as p (p.id)}
					<article class="card">
						<a href="/app/prospects/{p.id}"><strong>{p.title}</strong></a>
						{#if p.do_not_contact}<span class="tag danger">ne pas démarcher</span>{/if}
						{#if editing?.id === p.id}
							<form onsubmit={(e) => { e.preventDefault(); patch(p.id, { next_action: editing!.action, next_action_date: editing!.date || null }); }}>
								<input type="text" aria-label="Prochaine action" bind:value={editing.action} placeholder="Relancer par téléphone" />
								<input type="date" aria-label="Date" bind:value={editing.date} />
								<button class="btn small primary" type="submit">OK</button>
							</form>
						{:else}
							<p class="small">
								{#if p.next_action}{p.next_action}{#if p.next_action_date}{' '}· <span class:late={p.next_action_date < today}>{formatDateFr(p.next_action_date, { day: 'numeric', month: 'short' })}</span>{/if}{:else}<span class="muted">pas de prochaine action</span>{/if}
								<button class="linklike" onclick={() => (editing = { id: p.id, action: p.next_action ?? '', date: p.next_action_date ?? '' })}>modifier</button>
							</p>
						{/if}
						{#each events(p.events) as [k, d, c] (k + d)}<p class="small">{KIND[k] ?? k} le {formatDateFr(d, { day: 'numeric', month: 'short' })} <span class="tag {c === 'verified' ? 'ok' : ''}">{c === 'verified' ? 'vérifié' : 'estimé'}</span></p>{/each}
						<div class="mv">
							{#each COLS.filter(([s]) => s !== p.status) as [s, l] (s)}<button class="btn small ghost" onclick={() => patch(p.id, { status: s })}>→ {l}</button>{/each}
						</div>
					</article>
				{/each}
			</section>
		{/each}
	</div>
	{@const others = data.prospects.filter((p) => ['refus', 'ecarte'].includes(p.status))}
	{#if others.length}<details class="panel" style="margin-top:1rem"><summary>Refus et écartés ({others.length})</summary><ul>{#each others as p (p.id)}<li><a href="/app/prospects/{p.id}">{p.title}</a> <span class="tag">{OTHER[p.status]}</span></li>{/each}</ul></details>{/if}
{:else}
	<table class="data panel" style="margin-top:1rem">
		<thead><tr><th>Prospect</th><th>Statut</th><th>Prochaine action</th><th>Dernier contact</th><th></th></tr></thead>
		<tbody>
			{#each [...data.prospects].sort(byNext) as p (p.id)}
				<tr>
					<td><a href="/app/prospects/{p.id}">{p.title}</a><br /><span class="small muted">{p.address ?? ''}</span></td>
					<td><span class="tag">{[...COLS, ...Object.entries(OTHER)].find(([s]) => s === p.status)?.[1] ?? p.status}</span></td>
					<td class="small">{p.next_action ?? '–'}{p.next_action_date ? ` · ${p.next_action_date}` : ''}</td>
					<td class="small">{p.last_contact_at?.slice(0, 10) ?? '–'}</td>
					<td><a class="btn small" href="/app/simuler?prospect={p.id}">Simuler</a></td>
				</tr>
			{/each}
		</tbody>
	</table>
{/if}

<style>
	.bar { display: flex; gap: 0.8rem; align-items: center; flex-wrap: wrap; }
	.bar h1 { margin: 0; }
	.bar > a.btn { margin-left: auto; }
	.seg [aria-pressed='true'] { background: var(--ink); color: #fff; }
	.due { margin-top: 1rem; border-left: 5px solid var(--marker); }
	.pipe { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: 0.8rem; margin-top: 1rem; align-items: start; }
	.col { background: var(--surface-2); border-radius: var(--radius-m); padding: 0.6rem; display: grid; gap: 0.5rem; }
	.col h2 { font-size: var(--step-0); margin: 0; }
	.card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-s); padding: 0.5rem; }
	.card p { margin: 0.25rem 0; }
	.card form { display: grid; gap: 0.3rem; margin: 0.3rem 0; }
	.late { color: var(--danger); font-weight: 700; }
	.mv { display: flex; flex-wrap: wrap; gap: 0.2rem; }
	.linklike { background: none; border: 0; color: var(--eau-strong); text-decoration: underline; cursor: pointer; font: inherit; font-size: var(--step--1); }
</style>
