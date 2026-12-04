<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { formatEur, formatMinutes, formatSignedMinutes, formatKm } from '#lib/domain/money.ts';
	import { formatDateFr, minutesToHHMM } from '#lib/domain/dates.ts';
	import { describeRecurrence, type Recurrence } from '#lib/domain/recurrence.ts';
	import { PRORATION_LABELS, type ProrationRule } from '#lib/domain/billing.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const q = $derived(data.quote);
	let busy = $state(false);
	let err = $state('');
	let msg = $state('');
	let validUntil = $state('');
	let refuseReason = $state('');
	let scenarioChoice = $state('new');
	const keys: Record<string, string> = {};

	const STATUS: Record<string, string> = { draft: 'Brouillon', sent: 'Envoyé', accepted: 'Accepté', refused: 'Refusé', expired: 'Expiré' };
	const MODE: Record<string, string> = { per_visit: 'par passage', hourly: 'de l’heure sur place', monthly: 'par mois' };

	async function act(action: string, extra: Record<string, unknown> = {}, idem = false) {
		busy = true;
		err = '';
		msg = '';
		try {
			if (idem) keys[action] ??= crypto.randomUUID();
			const res = await fetch(`/api/quotes/${q.id}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', ...(idem ? { 'idempotency-key': keys[action] } : {}) },
				body: JSON.stringify({ action, rev: q.rev, ...extra })
			});
			const j = await res.json().catch(() => ({}));
			if (!res.ok) {
				err = j.message ?? 'Action impossible';
				return;
			}
			delete keys[action];
			if (action === 'sign') msg = j.already ? 'Déjà signé : aucun doublon créé.' : 'Chantier ajouté à votre tournée confirmée.';
			if (action === 'scenario') msg = 'Ajouté au scénario.';
			await invalidateAll();
		} catch {
			err = 'Connexion perdue : réessayez, rien ne sera créé en double.';
		} finally {
			busy = false;
		}
	}
	const resimulate = $derived(
		q.siteId ? `/app/simuler?site=${q.siteId}&devis=${q.id}` : q.target?.lat ? `/app/simuler?lat=${q.target.lat}&lng=${q.target.lng}&label=${encodeURIComponent(q.target.label ?? '')}&devis=${q.id}` : `/app/simuler?devis=${q.id}`
	);
</script>

<svelte:head><title>Devis {q.ref} · Prediclean</title></svelte:head>

<p class="small"><a href="/app/devis">← Tous les devis</a></p>
<div class="bar">
	<h1>{q.title} <span class="muted small">{q.ref}, version {q.rev}</span></h1>
	<span class="tag">{STATUS[q.status]}</span>
</div>
{#if q.status === 'sent' && q.validUntil}<p class="small">Envoyé le {q.sentAt?.slice(0, 10).split('-').reverse().join('/')}, valable jusqu’au {formatDateFr(q.validUntil)}.</p>{/if}
{#if q.status === 'expired'}<p class="notice warn">La date de validité ({formatDateFr(q.validUntil!)}) est passée. Relancez le client ou créez une nouvelle version.</p>{/if}
{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}

<section class="panel">
	<h2>Prestations de cette version</h2>
	{#if q.revision.lines.length === 0}
		<p>Aucune prestation pour l’instant. <a href={resimulate}>Simuler un créneau</a> pour compléter ce devis.</p>
	{/if}
	{#each q.revision.lines as l (l.key)}
		<div class="line">
			<p><strong>{l.label ?? describeRecurrence(l.recurrence as Recurrence)}</strong>, {formatMinutes(l.duration_min)} sur place{l.fixed_start !== null ? `, à ${minutesToHHMM(l.fixed_start)}` : l.preferred_start !== null ? `, vers ${minutesToHHMM(l.preferred_start)}` : ''}. À partir du {formatDateFr(l.start_date)}{l.end_date ? ` jusqu’au ${formatDateFr(l.end_date)}` : ''}.</p>
			<p>
				Prix :
				{#if l.price_status === 'free'}<strong>offert (0 €)</strong>
				{:else if l.price_status === 'missing'}<span class="tag warn">prix à définir</span>
				{:else}<strong>{formatEur(l.price_cents ?? 0)} HT {MODE[l.billing_mode]}</strong>{/if}
				{#if l.billing_mode === 'monthly'}<br /><span class="small muted">{PRORATION_LABELS[l.proration as ProrationRule]}</span>{/if}
			</p>
			{#if l.floor}
				<p class="small">
					Prix minimum recalculé par le serveur : <strong>{formatEur(l.floor.floorCents)}</strong> par passage (coût total {formatEur(l.floor.totalCostCents)}).
					{#if l.facts}Trajet en plus {formatSignedMinutes(l.facts.deltaTravelMin)}, {formatKm(l.facts.deltaMeters)}, simulée le {formatDateFr(l.facts.date)}{l.facts.uncertain ? ' (trajet estimé)' : ''}.{/if}
				</p>
				<details class="small">
					<summary>Détail du prix minimum</summary>
					<table class="data small"><tbody>
						{#each l.floor.lines as c (c.key)}<tr><td>{c.label} <span class="muted">{c.detail}</span></td><td class="r num">{formatEur(c.cents)}</td></tr>{/each}
					</tbody></table>
				</details>
			{/if}
			{#if l.floorNote}<p class="small muted">{l.floorNote}</p>{/if}
		</div>
	{/each}
</section>

{#if q.revisions.some((r) => r.state === 'issued')}
	<section class="panel">
		<h2>Documents</h2>
		<p class="small muted">Générés à partir de la dernière version émise (figée). Vous les envoyez vous-même : rien n’est expédié par Prediclean.</p>
		<div class="actions">
			<a class="btn" href="/api/quotes/{q.id}/pdf?rev={[...q.revisions].reverse().find((r) => r.state === 'issued')?.rev}">Devis PDF</a>
			{#if q.siteId}<a class="btn" href="/api/quotes/{q.id}/pdf?doc=cahier">Cahier des charges PDF</a>{/if}
		</div>
	</section>
{/if}

<section class="panel">
	<h2>Que voulez-vous faire ?</h2>
	{#if q.status === 'accepted'}
		<p>Ce devis est accepté{q.acceptedAt ? ` depuis le ${q.acceptedAt.slice(0, 10).split('-').reverse().join('/')}` : ''}. Il est dans votre tournée ({q.contracts.length} contrat(s)).</p>
	{:else}
		<div class="actions">
			<a class="btn" href={resimulate}>Modifier (nouvelle simulation)</a>
			{#if q.status === 'draft'}
				<span class="inline">
					<label class="small" for="d-valid">Valable jusqu’au</label>
					<input id="d-valid" type="date" bind:value={validUntil} />
					<button class="btn" disabled={busy} onclick={() => act('sent', { validUntil: validUntil || null })}>Je l’ai envoyé</button>
				</span>
			{/if}
			{#if q.status === 'sent' || q.status === 'expired'}
				<button class="btn" disabled={busy} onclick={() => act('revision')}>Créer une nouvelle version</button>
			{/if}
			{#if q.status !== 'refused'}
				<button class="btn primary" disabled={busy || q.revision.lines.length === 0} onclick={() => confirm('Ajouter ce chantier à votre tournée confirmée ?') && act('sign', {}, true)}>Le client a signé : ajouter à ma tournée</button>
				<span class="inline">
					<label class="visually-hidden" for="d-scen">Scénario</label>
					<select id="d-scen" bind:value={scenarioChoice}>
						<option value="new">Nouveau scénario</option>
						{#each data.scenarios as s (s.id)}<option value={String(s.id)}>{s.name}</option>{/each}
					</select>
					<button class="btn marker" disabled={busy || q.revision.lines.length === 0} onclick={() => act('scenario', scenarioChoice === 'new' ? {} : { scenarioId: Number(scenarioChoice) }, true)}>Ajouter au scénario</button>
				</span>
				<span class="inline">
					<label class="visually-hidden" for="d-ref">Motif du refus</label>
					<input id="d-ref" type="text" placeholder="Motif du refus (facultatif)" bind:value={refuseReason} />
					<button class="btn ghost" disabled={busy} onclick={() => act('refused', { reason: refuseReason })}>Refusé par le client</button>
				</span>
			{:else}
				<button class="btn" disabled={busy} onclick={() => act('reopen')}>Rouvrir</button>
			{/if}
		</div>
	{/if}
</section>

<section class="panel">
	<h2>Versions</h2>
	<table class="data small">
		<thead><tr><th>Version</th><th>État</th><th>Créée</th><th>Émise</th><th class="r">Prix</th><th class="r">Plancher</th></tr></thead>
		<tbody>
			{#each q.revisions as r (r.rev)}
				<tr>
					<td>v{r.rev}{r.rev === q.rev ? ' (actuelle)' : ''}</td>
					<td>{r.state === 'issued' ? 'figée' : 'brouillon'}</td>
					<td>{r.createdAt.slice(0, 10).split('-').reverse().join('/')}</td>
					<td>{r.issuedAt ? r.issuedAt.slice(0, 10).split('-').reverse().join('/') : '–'}</td>
					<td class="r num">{r.priceStatus === 'free' ? 'offert' : r.priceCents === null ? 'à définir' : formatEur(r.priceCents)}</td>
					<td class="r num">{r.floorCents !== null ? formatEur(r.floorCents) : '–'}</td>
				</tr>
			{/each}
		</tbody>
	</table>
	{#if q.revision.assumptions?.used}
		<details class="small">
			<summary>Hypothèses figées dans cette version</summary>
			<p>
				Valeur de l’heure {formatEur(q.revision.assumptions.used.hourlyValueCents)} HT, véhicule {(q.revision.assumptions.used.vehicleCostPerKmCents / 100).toLocaleString('fr-FR')} €/km,
				réserve {(q.revision.assumptions.used.targetMarginBp / 100).toLocaleString('fr-FR')} % du prix, frais généraux {formatEur(q.revision.assumptions.used.overheadPerHourCents)}/h et {formatEur(q.revision.assumptions.used.overheadPerVisitCents)}/passage.
			</p>
		</details>
	{/if}
</section>

<style>
	.bar {
		display: flex;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.panel {
		margin-top: 1rem;
	}
	.line {
		border-top: 1px solid var(--line);
		padding-top: 0.6rem;
		margin-top: 0.6rem;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
		align-items: center;
	}
	.inline {
		display: inline-flex;
		gap: 0.4rem;
		align-items: center;
		flex-wrap: wrap;
	}
	.inline input,
	.inline select {
		width: auto;
	}
</style>
