<script lang="ts">
	import { untrack } from 'svelte';
	import Papa from 'papaparse';
	import MoneyInput from '#lib/components/MoneyInput.svelte';
	import { formatEur, formatSignedEur } from '#lib/domain/money.ts';
	import { formatDateFr, todayParis } from '#lib/domain/dates.ts';

	type Month = { month: string; receiptsActualCents: number; receiptsExpectedCents: number; outflows: Record<string, number>; outTotalCents: number; netCents: number; openingCents: number | null; closingCents: number | null };
	type Rec = { id: number | null; contractId: number; site: string; customer: string | null; period: string; amountHtCents: number; vatCents: number; amountTtcCents: number; billedOn: string | null; dueDate: string; paidCents: number; openCents: number; status: string };
	let data = $state.raw<null | { months: Month[]; receivables: Rec[]; missing: string[]; openingKnown: boolean; excluded: string; items: { id: number; label: string; category: string; direction: string; amount_cents: number; start_date: string; recurrence: string; end_date: string | null }[] }>(null);
	let msg = $state('');
	let err = $state('');
	let pay = $state<{ key: string; date: string; amount: number | null; ref: string } | null>(null);
	let due = $state<{ key: string; date: string } | null>(null);
	let item = $state({ label: '', category: 'fixed', amount: null as number | null, start: todayParis(), recurrence: 'monthly' });
	let opening = $state<number | null>(null);
	let openingDate = $state(todayParis().slice(0, 8) + '01');
	const CAT: Record<string, string> = { supplies: 'Fournitures', other: 'Parking, autres', vehicle: 'Véhicule (hors amortissement)', subcontract: 'Sous-traitance', payroll: 'Salaires', charges: 'Charges sur le CA', fixed: 'Frais fixes', tax: 'Impôts et taxes', purchase: 'Achats' };
	const STATUS: Record<string, string> = { projected: 'prévu (non facturé)', open: 'à encaisser', partial: 'partiellement payé', paid: 'payé' };

	async function load() {
		const r = await fetch(`/api/pilotage/cash?months=6`);
		data = await r.json();
	}
	$effect(() => {
		untrack(load);
	});
	async function call(url: string, method: string, body: unknown) {
		err = '';
		msg = '';
		const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		const j = await r.json().catch(() => ({}));
		if (!r.ok) {
			err = j.message ?? 'Action impossible';
			return null;
		}
		await load();
		return j;
	}
	async function savePay(r: Rec) {
		if (!pay || !pay.amount) return;
		const j = await call('/api/payments', 'POST', { contractId: r.contractId, period: r.period, date: pay.date, amountCents: pay.amount, externalRef: pay.ref || null });
		if (j) {
			msg = j.duplicate ? 'Ce paiement (même référence) était déjà enregistré.' : 'Paiement enregistré.';
			pay = null;
		}
	}
	async function saveDue(r: Rec) {
		if (!due) return;
		if (await call('/api/receivables', 'PATCH', { contractId: r.contractId, period: r.period, dueDate: due.date })) {
			msg = 'Échéance modifiée : seule la trésorerie change, pas le chiffre d’affaires.';
			due = null;
		}
	}
	async function addItem(e: SubmitEvent) {
		e.preventDefault();
		if (await call('/api/pilotage/cash', 'POST', { label: item.label, category: item.category, direction: 'out', amountCents: item.amount, startDate: item.start, recurrence: item.recurrence })) item = { ...item, label: '', amount: null };
	}
	async function delItem(id: number) {
		await fetch(`/api/pilotage/cash?id=${id}`, { method: 'DELETE' });
		await load();
	}
	async function saveOpening(e: SubmitEvent) {
		e.preventDefault();
		if (await call('/api/settings', 'PATCH', { openingBalance: { cents: opening, date: openingDate } })) msg = 'Solde de départ enregistré.';
	}
	function importCsv(e: Event) {
		const f = (e.target as HTMLInputElement).files?.[0];
		if (!f) return;
		Papa.parse<Record<string, string>>(f, {
			header: true,
			skipEmptyLines: true,
			complete: async (res) => {
				const rows = res.data.map((x) => ({
					contractId: Number(x.contrat ?? x.contract_id),
					period: String(x.periode ?? x.period ?? '').slice(0, 7),
					date: String(x.date_paiement ?? x.date ?? ''),
					amountCents: Math.round(Number(String(x.montant ?? x.amount ?? '').replace(',', '.').replace(/\s|€/g, '')) * 100),
					externalRef: x.reference ?? x.ref ?? null
				}));
				const j = await call('/api/payments', 'POST', { rows });
				if (j) msg = `${j.length} ligne(s) traitée(s) ; ${j.filter((x: { duplicate: boolean }) => x.duplicate).length} déjà connue(s).`;
			}
		});
	}
</script>

<svelte:head><title>Trésorerie · Prediclean</title></svelte:head>

<h1>Trésorerie prévisionnelle</h1>
<p class="muted lead">Date du passage, date de facturation, date de paiement prévue et encaissement réel sont distincts. Un export de facturation ne marque jamais un paiement comme reçu : seul un paiement que vous enregistrez le fait.</p>
{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}

{#if data}
	<section class="panel">
		<div class="scroll">
			<table class="data">
				<thead>
					<tr><th></th>{#each data.months as m (m.month)}<th class="r cap">{new Intl.DateTimeFormat('fr-FR', { month: 'long', timeZone: 'UTC' }).format(new Date(m.month + '-01T00:00:00Z'))}</th>{/each}</tr>
				</thead>
				<tbody>
					{#if data.openingKnown}<tr><td>Solde en début de mois</td>{#each data.months as m (m.month)}<td class="r num">{formatEur(m.openingCents ?? 0)}</td>{/each}</tr>{/if}
					<tr><td>Encaissé</td>{#each data.months as m (m.month)}<td class="r num">{formatEur(m.receiptsActualCents)}</td>{/each}</tr>
					<tr><td>Encaissements attendus</td>{#each data.months as m (m.month)}<td class="r num">{formatEur(m.receiptsExpectedCents)}</td>{/each}</tr>
					{#each Object.keys(CAT).filter((k) => data!.months.some((m) => m.outflows[k])) as k (k)}
						<tr><td>{CAT[k]}</td>{#each data.months as m (m.month)}<td class="r num">{m.outflows[k] ? `−${formatEur(m.outflows[k])}` : '–'}</td>{/each}</tr>
					{/each}
					<tr class="strong"><td>Mouvement net</td>{#each data.months as m (m.month)}<td class="r num">{formatSignedEur(m.netCents)}</td>{/each}</tr>
					{#if data.openingKnown}<tr class="strong"><td>Solde de fin</td>{#each data.months as m (m.month)}<td class="r num">{formatEur(m.closingCents ?? 0)}</td>{/each}</tr>{/if}
				</tbody>
			</table>
		</div>
		<p class="small muted">{data.excluded}</p>
		{#if data.missing.length}<p class="small notice warn">Mouvements manquants : {data.missing.join(' ; ')}.</p>{/if}
		{#if !data.openingKnown}
			<form class="row" onsubmit={saveOpening}>
				<MoneyInput id="op" label="Solde de départ (facultatif)" bind:cents={opening} allowEmpty />
				<div class="field"><label for="opd">au</label><input id="opd" type="date" bind:value={openingDate} /></div>
				<button class="btn small" type="submit">Afficher les soldes</button>
			</form>
		{/if}
	</section>

	<section class="panel block">
		<h2>À encaisser</h2>
		<div class="scroll">
			<table class="data small">
				<thead><tr><th>Mois de prestation</th><th>Chantier</th><th class="r">TTC</th><th class="r">Reçu</th><th class="r">Reste</th><th>Échéance</th><th>État</th><th></th></tr></thead>
				<tbody>
					{#each data.receivables as r (r.contractId + r.period)}
						{@const k = `${r.contractId}|${r.period}`}
						<tr>
							<td>{r.period}</td>
							<td>{r.site}</td>
							<td class="r num">{formatEur(r.amountTtcCents)}</td>
							<td class="r num">{formatEur(r.paidCents)}</td>
							<td class="r num">{formatEur(r.openCents)}</td>
							<td>{formatDateFr(r.dueDate, { day: 'numeric', month: 'short', year: 'numeric' })}</td>
							<td><span class="tag">{STATUS[r.status] ?? r.status}</span></td>
							<td class="acts">
								{#if r.openCents > 0}
									<button class="btn small" onclick={() => (pay = { key: k, date: todayParis(), amount: r.openCents, ref: '' })}>Paiement reçu</button>
									<button class="btn small ghost" onclick={() => (due = { key: k, date: r.dueDate })}>Échéance</button>
								{/if}
							</td>
						</tr>
						{#if pay?.key === k}
							<tr><td colspan="8">
								<div class="row">
									<div class="field"><label for="pd">Date</label><input id="pd" type="date" bind:value={pay.date} /></div>
									<MoneyInput id="pa" label="Montant reçu" bind:cents={pay.amount} />
									<div class="field"><label for="pr">Référence (virement, chèque)</label><input id="pr" type="text" bind:value={pay.ref} /></div>
									<button class="btn primary small" onclick={() => savePay(r)}>Enregistrer</button>
									<button class="btn small" onclick={() => (pay = null)}>Annuler</button>
								</div>
							</td></tr>
						{/if}
						{#if due?.key === k}
							<tr><td colspan="8"><div class="row"><div class="field"><label for="dd">Nouvelle échéance</label><input id="dd" type="date" bind:value={due.date} /></div><button class="btn primary small" onclick={() => saveDue(r)}>Enregistrer</button><button class="btn small" onclick={() => (due = null)}>Annuler</button></div></td></tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
		<p class="small">Importer des paiements (CSV, colonnes <code>contrat;periode;date_paiement;montant;reference</code>) : <input type="file" accept=".csv" onchange={importCsv} aria-label="Fichier CSV de paiements" /></p>
	</section>

	<section class="panel block">
		<h2>Dépenses à prévoir</h2>
		<p class="small muted">Frais fixes (assurance, téléphone, comptabilité, CFE…), impôts, autres sorties. La valeur de votre temps n’en fait pas partie.</p>
		<form class="row" onsubmit={addItem}>
			<div class="field"><label for="il">Libellé</label><input id="il" type="text" required bind:value={item.label} /></div>
			<div class="field"><label for="ic">Catégorie</label><select id="ic" bind:value={item.category}><option value="fixed">Frais fixes</option><option value="tax">Impôts et taxes</option><option value="payroll">Salaires</option><option value="subcontract">Sous-traitance</option><option value="purchase">Achats</option><option value="other">Autre</option></select></div>
			<MoneyInput id="ia" label="Montant" bind:cents={item.amount} />
			<div class="field"><label for="is">À partir du</label><input id="is" type="date" bind:value={item.start} /></div>
			<div class="field"><label for="ir">Fréquence</label><select id="ir" bind:value={item.recurrence}><option value="once">une fois</option><option value="monthly">chaque mois</option><option value="quarterly">chaque trimestre</option><option value="yearly">chaque année</option></select></div>
			<button class="btn" type="submit">Ajouter</button>
		</form>
		{#if data.items.length}
			<ul class="small">{#each data.items as i (i.id)}<li>{i.label} : {formatEur(i.amount_cents)} {i.recurrence === 'once' ? `le ${i.start_date}` : `${i.recurrence === 'monthly' ? 'par mois' : i.recurrence === 'quarterly' ? 'par trimestre' : 'par an'} dès le ${i.start_date}`} <button class="btn small ghost" onclick={() => delItem(i.id)}>retirer</button></li>{/each}</ul>
		{/if}
	</section>
{:else}
	<p aria-busy="true">Chargement…</p>
{/if}

<style>
	.lead {
		max-width: 72ch;
	}
	.scroll {
		overflow-x: auto;
	}
	.block {
		margin-top: 1rem;
	}
	tr.strong td {
		font-weight: 750;
	}
	.acts {
		white-space: nowrap;
	}
	.row {
		align-items: end;
	}
</style>
