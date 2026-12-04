<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import MoneyInput from '#lib/components/MoneyInput.svelte';
	import { formatDateFr } from '#lib/domain/dates.ts';
	import { formatEur, formatKm, formatMinutes } from '#lib/domain/money.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const day = $derived(data.day);
	const init = untrack(() => data);
	type Row = { contractId: number; label: string; outcome: 'done' | 'partial' | 'missed'; minutes: number; issue: string; planned: number };
	let rows = $state<Row[]>(
		init.day.stops.map((s) => ({
			contractId: s.contractId,
			label: s.label,
			outcome: s.status === 'missed' ? 'missed' : s.status === 'partial' ? 'partial' : 'done',
			minutes: s.actualMinutes ?? s.durationMin,
			issue: s.note ?? '',
			planned: s.durationMin
		}))
	);
	let useRealTravel = $state(false);
	let travelMinutes = $state(Math.round(init.day.travelMin));
	let useRealKm = $state(true);
	let km = $state(Math.round(init.day.meters / 100) / 10);
	let purchases = $state<{ label: string; cents: number | null }[]>([]);
	let handoffs = $state('');
	let notes = $state('');
	let reason = $state('');
	let busy = $state(false);
	let err = $state('');
	let result = $state.raw<null | { version: number; workerMinutes: number; travelMinutes: number; vehicleMeters: number; plannedTravelMinutes: number; plannedMeters: number; purchasesCents: number }>(null);
	let key = crypto.randomUUID();

	const siteMin = $derived(rows.reduce((t, r) => t + (r.outcome === 'missed' ? 0 : Number(r.minutes) || 0), 0));
	const correcting = $derived(!!day.closed);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		err = '';
		try {
			const res = await fetch('/api/day-close', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'idempotency-key': key },
				body: JSON.stringify({
					date: day.date,
					visits: rows.map((r) => ({ contractId: r.contractId, outcome: r.outcome, minutes: r.outcome === 'missed' ? 0 : Number(r.minutes), issue: r.issue || null })),
					travelMinutes: useRealTravel ? Number(travelMinutes) : null,
					vehicleKm: useRealKm ? Number(km) : null,
					purchases: purchases.filter((p) => p.cents !== null && p.cents > 0).map((p) => ({ label: p.label, cents: p.cents })),
					handoffs: handoffs || null,
					notes: notes || null,
					reason: correcting ? reason : null
				})
			});
			const j = await res.json();
			if (!res.ok) {
				err = j.message ?? 'Clôture impossible';
				return;
			}
			result = j;
			key = crypto.randomUUID();
		} catch {
			err = 'Connexion perdue : renvoyez le formulaire, la journée ne sera pas clôturée deux fois.';
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Clôturer la journée · Prediclean</title></svelte:head>

<p class="small"><a href="/app/aujourdhui?date={day.date}">← {formatDateFr(day.date)}</a></p>
<h1>{correcting ? 'Corriger la journée' : 'Clôturer la journée'} <span class="muted small cap">{formatDateFr(day.date)}</span></h1>
<p class="muted lead">Ce qui a été fait, le temps réel et les kilomètres du véhicule, retour compris. Les taux du jour sont figés : un changement de tarif plus tard ne modifiera pas cette journée.</p>

{#if result}
	<section class="panel ok-box" role="status">
		<h2>Journée clôturée (version {result.version})</h2>
		<p>
			Temps de travail : <strong>{formatMinutes(result.workerMinutes)}</strong> dont {formatMinutes(result.travelMinutes)} de route
			(prévu {formatMinutes(result.plannedTravelMinutes)}). Véhicule : <strong>{formatKm(result.vehicleMeters)}</strong> (prévu {formatKm(result.plannedMeters)}).
			{#if result.purchasesCents}Achats : {formatEur(result.purchasesCents)}.{/if}
		</p>
		<div class="row"><a class="btn primary" href="/app/aujourdhui">Retour à aujourd’hui</a><a class="btn" href="/app/previsions">Voir le réalisé</a></div>
	</section>
{:else if day.stops.length === 0}
	<p class="panel">Aucun passage prévu ce jour-là : rien à clôturer.</p>
{:else}
	{#if day.date > data.today}<p class="notice warn">Cette journée est à venir : elle ne peut pas encore être clôturée.</p>{/if}
	<form onsubmit={submit}>
		<section class="panel">
			<h2>Passages</h2>
			<div class="scroll">
				<table class="data">
					<thead><tr><th>Site</th><th>Fait ?</th><th class="r">Temps réel</th><th>Problème, remarque</th></tr></thead>
					<tbody>
						{#each rows as r (r.contractId)}
							<tr>
								<td>{r.label}<br /><span class="small muted">prévu {r.planned} min</span></td>
								<td>
									<select aria-label="Résultat pour {r.label}" bind:value={r.outcome}>
										<option value="done">Réalisé</option>
										<option value="partial">Partiel</option>
										<option value="missed">Non effectué</option>
									</select>
								</td>
								<td class="r">{#if r.outcome !== 'missed'}<div class="unit-input mins"><input type="number" min="0" max="720" aria-label="Minutes sur place à {r.label}" bind:value={r.minutes} /><span class="unit">min</span></div>{:else}–{/if}</td>
								<td><input type="text" aria-label="Remarque pour {r.label}" bind:value={r.issue} /></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="small">Sur place : {formatMinutes(siteMin)}.</p>
		</section>

		<section class="panel">
			<h2>Route et véhicule (retour compris)</h2>
			<div class="grid-2">
				<div>
					<label class="check"><input type="checkbox" bind:checked={useRealKm} /> J’ai relevé les kilomètres</label>
					{#if useRealKm}<div class="field"><label for="km">Kilomètres parcourus ce jour-là</label><div class="unit-input"><input id="km" type="number" min="0" step="0.1" bind:value={km} /><span class="unit">km</span></div></div>
					{:else}<p class="small muted">Estimation retenue : {formatKm(day.meters)} (marquée « estimé »).</p>{/if}
				</div>
				<div>
					<label class="check"><input type="checkbox" bind:checked={useRealTravel} /> Mon temps de route réel était différent</label>
					{#if useRealTravel}<div class="field"><label for="tm">Temps de route</label><div class="unit-input"><input id="tm" type="number" min="0" bind:value={travelMinutes} /><span class="unit">min</span></div></div>
					{:else}<p class="small muted">Prévu : {formatMinutes(day.travelMin)}, dont retour {day.returnLeg ? formatMinutes(day.returnLeg.minutes) : '0 min'}.</p>{/if}
				</div>
			</div>
			<p class="small muted">Le temps et les kilomètres de la journée sont répartis entre les passages faits au prorata de leurs trajets prévus, retour compris, au centime et à la minute près.</p>
		</section>

		<section class="panel">
			<h2>Achats et transmissions</h2>
			{#each purchases as p, i (i)}
				<div class="row">
					<div class="field"><label for="pl-{i}">Achat</label><input id="pl-{i}" type="text" bind:value={p.label} /></div>
					<MoneyInput id="pc-{i}" label="Montant" bind:cents={p.cents} allowEmpty />
					<button type="button" class="btn small ghost" onclick={() => (purchases = purchases.filter((_, k) => k !== i))}>retirer</button>
				</div>
			{/each}
			<button type="button" class="btn small" onclick={() => (purchases = [...purchases, { label: 'Fournitures', cents: null }])}>+ un achat</button>
			<div class="field"><label for="ho">À transmettre (client, prochain passage)</label><textarea id="ho" rows="2" bind:value={handoffs}></textarea></div>
			<div class="field"><label for="no">Notes</label><textarea id="no" rows="2" bind:value={notes}></textarea></div>
			{#if correcting}<div class="field"><label for="re">Motif de la correction (obligatoire)</label><input id="re" type="text" required bind:value={reason} /></div>{/if}
		</section>
		{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
		<button class="btn primary big" type="submit" disabled={busy || day.date > data.today}>{busy ? 'Clôture…' : correcting ? 'Enregistrer la correction' : 'Clôturer la journée'}</button>
	</form>
{/if}

{#if data.history.length}
	<section class="panel hist">
		<h2>Historique de cette journée</h2>
		<ul class="small">
			{#each data.history as h (h.version)}
				<li>Version {h.version}{h.superseded_at ? ' (remplacée)' : ''} du {h.closed_at.slice(0, 16).replace('T', ' ')} : {formatMinutes(h.worker_minutes ?? 0)} de travail, {formatKm(h.vehicle_meters ?? 0)} ({h.vehicle_meters_basis === 'actual' ? 'relevé' : 'estimé'}){h.reason ? `, motif : ${h.reason}` : ''}</li>
			{/each}
		</ul>
	</section>
{/if}
<p class="small"><button class="btn small ghost" onclick={() => goto(`/app/aujourdhui?date=${day.date}`)}>Annuler</button></p>

<style>
	/* right-aligned column: keep the minutes field under its right-aligned header */
	.mins {
		width: 8.5rem;
		margin-left: auto;
	}
	/* on a phone the table scrolls sideways: keep each control wide enough to use */
	td select {
		min-width: 9rem;
	}
	td input[type='text'] {
		min-width: 10rem;
	}
	.lead {
		max-width: 70ch;
	}
	section.panel {
		margin-bottom: 1rem;
	}
	.scroll {
		overflow-x: auto;
	}
	.unit-input input {
		width: 5.5rem;
	}
	.check {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		font-weight: 500;
	}
	.ok-box {
		border-left: 6px solid var(--ok);
	}
	.hist {
		margin-top: 1rem;
	}
	.row {
		align-items: end;
	}
	textarea {
		width: 100%;
	}
</style>
