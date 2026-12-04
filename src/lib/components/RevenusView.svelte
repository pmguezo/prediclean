<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { formatEur } from '#lib/domain/money.ts';
	import type { BusinessProfile } from '#lib/domain/profiles.ts';

	type Line = { key: string; label: string; cents: number; detail?: string; sign: number };
	type Path = { lines: Line[]; revenueCents: number; remainsCents: number; perWorkedHourCents: number | null; workedMinutes: number; ownerMinutes: number; notes: string[] };
	interface Props {
		profile: BusinessProfile;
		r: {
			month: string;
			will: Path;
			received: Path;
			receivedCents: number;
			could: Path;
			quotes: { id: number; ref: string | null; title: string; status: string; visits: number; revenueCents: number }[];
			would: Path | null;
			wouldName: string | null;
			scenarios: { id: number; name: string }[];
			goalPerWorkedHourCents: number | null;
			confidence: string[];
			tax: { regime: string; ownerContribBp?: number | null; ownerTaxBp?: number | null } | null;
		};
		year: { year: number; months: { month: string; revenueCents: number; remainsCents: number; perWorkedHourCents: number | null }[]; total: Path; alerts: { key: string; level: string; message: string }[] } | null;
		others?: { name: string; kind: string; cents: number; visits: number }[];
	}
	let { profile, r, year, others = [] }: Props = $props();

	const hours = (m: number) => `${(Math.round(m / 6) / 10).toLocaleString('fr-FR')} h`;
	const perH = (c: number | null) => (c === null ? '–' : `${formatEur(c)} / h`);
	const monthName = (m: string, style: 'long' | 'short' = 'long') => new Intl.DateTimeFormat('fr-FR', { month: style, timeZone: 'UTC' }).format(new Date(m + '-01T00:00:00Z'));
	const STATUS: Record<string, string> = { draft: 'brouillon', sent: 'envoyé' };
	let tab = $state<'will' | 'received'>('will');
	const shown = $derived(tab === 'will' ? r.will : r.received);
	const company = $derived(r.tax?.regime === 'societe');
	const ownerAfter = $derived(company ? Math.round(r.will.remainsCents * (1 - ((r.tax?.ownerContribBp ?? 0) + (r.tax?.ownerTaxBp ?? 0)) / 10000)) : null);
	const maxYear = $derived(year ? Math.max(1, ...year.months.map((m) => Math.abs(m.remainsCents))) : 1);

	function pickScenario(e: Event) {
		const v = (e.currentTarget as HTMLSelectElement).value;
		const q = new URLSearchParams(page.url.search);
		if (v) q.set('scenario', v);
		else q.delete('scenario');
		goto(`?${q}`);
	}
</script>

<section class="panel card wide levels" aria-labelledby="h-levels">
	<h2 id="h-levels">{profile === 'solo' ? 'Ce qui vous restera en' : profile === 'renfort' ? 'Ce qui vous restera, une fois les autres payés, en' : 'Ce qui restera à l’entreprise en'} {monthName(r.month)}</h2>
	<div class="three">
		<div class="lvl">
			<span class="lbl">Ce que je vais gagner</span>
			<strong class="num">{formatEur(r.will.remainsCents)}</strong>
			<span class="small">{#if r.will.perWorkedHourCents !== null}{perH(r.will.perWorkedHourCents)} travaillée ·{' '}{/if}contrats signés, comme prévu</span>
		</div>
		<div class="lvl">
			<span class="lbl">Ce que je pourrais gagner</span>
			<strong class="num">{formatEur(r.could.remainsCents)}</strong>
			<span class="small">
				{#if r.quotes.length}avec {r.quotes.length} devis en cours : {r.quotes.map((q) => `${q.ref ?? q.title} (${STATUS[q.status] ?? q.status}, ${formatEur(q.revenueCents)})`).join(', ')}{:else}aucun devis en cours ce mois-ci{/if}
			</span>
		</div>
		<div class="lvl">
			<span class="lbl">Ce que je gagnerais</span>
			{#if r.would}
				<strong class="num">{formatEur(r.would.remainsCents)}</strong>
				<span class="small">{#if r.would.perWorkedHourCents !== null}{perH(r.would.perWorkedHourCents)} ·{' '}{/if}si « {r.wouldName} »</span>
			{:else}
				<span class="small">Un nouveau chantier, un prix qui change, un client en moins, une demi-journée de plus…</span>
			{/if}
			{#if r.scenarios.length}
				<label class="small" for="rv-sc">Scénario</label>
				<select id="rv-sc" onchange={pickScenario} value={page.url.searchParams.get('scenario') ?? ''}>
					<option value="">—</option>
					{#each r.scenarios as s (s.id)}<option value={String(s.id)}>{s.name}</option>{/each}
				</select>
			{/if}
			<a class="small" href="/app/pilotage/scenarios">{r.scenarios.length ? 'Préparer un autre scénario' : 'Préparer un scénario'}</a>
		</div>
	</div>
	{#if r.goalPerWorkedHourCents && r.will.perWorkedHourCents !== null}
		<p class="small" class:neg={r.will.perWorkedHourCents < r.goalPerWorkedHourCents}>
			Votre objectif : {formatEur(r.goalPerWorkedHourCents)} net par heure travaillée. {r.will.perWorkedHourCents >= r.goalPerWorkedHourCents ? 'Atteint ce mois-ci.' : `Il manque ${formatEur(Math.round(((r.goalPerWorkedHourCents - r.will.perWorkedHourCents) * r.will.workedMinutes) / 60))} ce mois-ci.`}
		</p>
	{/if}
	{#each r.confidence as c (c)}<p class="small notice warn">{c}</p>{/each}
</section>

<section class="panel card wide" aria-labelledby="h-path">
	<h2 id="h-path">Du chiffre d’affaires à {profile === 'equipe' ? 'ce qui reste' : 'votre poche'}</h2>
	<div class="seg" role="tablist" aria-label="Base de calcul">
		<button role="tab" aria-selected={tab === 'will'} class:on={tab === 'will'} onclick={() => (tab = 'will')}>Travail du mois</button>
		<button role="tab" aria-selected={tab === 'received'} class:on={tab === 'received'} onclick={() => (tab = 'received')}>Encaissé dans le mois</button>
	</div>
	<p class="small muted">
		{#if tab === 'will'}Ce que vous gagnez par le travail du mois, payé ou non.{:else}Ce qui arrive sur votre compte ce mois-ci ({formatEur(r.receivedCents)}) : c’est sur cette somme que l’Urssaf calcule vos cotisations.{/if}
	</p>
	<table class="data path">
		<tbody>
			{#each shown.lines as l (l.key)}
				<tr class:total={l.key === 'remains'} class:rev={l.key === 'revenue'}>
					<td>{l.label}{#if l.detail}<br /><span class="small muted">{l.detail}</span>{/if}</td>
					<td class="r num">{l.sign < 0 ? '− ' : ''}{formatEur(l.cents)}</td>
				</tr>
			{/each}
			<tr><td>Heures travaillées (trajets et temps non facturé compris)</td><td class="r num">{hours(shown.workedMinutes)}</td></tr>
			<tr><td><strong>Par heure travaillée</strong></td><td class="r num"><strong>{perH(shown.perWorkedHourCents)}</strong></td></tr>
		</tbody>
	</table>
	{#if company && ownerAfter !== null}
		<p>Pour vous personnellement, après vos cotisations de dirigeant et votre impôt : environ <strong>{formatEur(ownerAfter)}</strong> <span class="small muted">(estimation simplifiée, à valider avec votre comptable)</span>.</p>
	{/if}
	{#each shown.notes as n (n)}<p class="small muted">{n}</p>{/each}
	{#if profile === 'renfort' && !company}
		<p class="small">En micro-entreprise, vos cotisations portent sur tout le chiffre d’affaires encaissé, y compris la part que vous reversez à vos partenaires.</p>
	{/if}
	<p class="small muted">Estimations de gestion, pas une déclaration fiscale ni une comptabilité. <a href="/app/pilotage/hypotheses">Statut, taux et objectifs</a></p>
</section>

{#if others.length}
	<section class="panel card" aria-labelledby="h-others">
		<h2 id="h-others">Payé aux autres ce mois-ci</h2>
		<table class="data small">
			<thead><tr><th>Qui</th><th class="r">Passages</th><th class="r">Montant</th></tr></thead>
			<tbody>{#each others as o (o.name)}<tr><td>{o.name} <span class="muted">({o.kind})</span></td><td class="r num">{o.visits}</td><td class="r num">{formatEur(o.cents)}</td></tr>{/each}</tbody>
		</table>
	</section>
{/if}

{#if year}
	<section class="panel card wide" aria-labelledby="h-year">
		<h2 id="h-year">L’année {year.year}</h2>
		<p>
			Chiffre d’affaires prévu {formatEur(year.total.revenueCents)} ; ce qui vous reste : <strong>{formatEur(year.total.remainsCents)}</strong>{#if year.total.perWorkedHourCents !== null}, soit {perH(year.total.perWorkedHourCents)} travaillée{/if}.
		</p>
		{#each year.alerts as a (a.key)}<p class="notice {a.level === 'crossed' ? 'danger' : 'warn'} small">{a.message}</p>{/each}
		<ol class="bars" aria-label="Ce qui reste, mois par mois">
			{#each year.months as m (m.month)}
				<li>
					<span class="m">{monthName(m.month, 'short')}</span>
					<span class="b"><span class:neg={m.remainsCents < 0} style="width:{(Math.abs(m.remainsCents) / maxYear) * 100}%"></span></span>
					<span class="num v">{formatEur(m.remainsCents)}</span>
				</li>
			{/each}
		</ol>
		<details>
			<summary class="small">Le détail de l’année</summary>
			<table class="data small">
				<tbody>{#each year.total.lines as l (l.key)}<tr class:total={l.key === 'remains'}><td>{l.label}</td><td class="r num">{l.sign < 0 ? '− ' : ''}{formatEur(l.cents)}</td></tr>{/each}</tbody>
			</table>
		</details>
	</section>
{/if}

<style>
	.wide {
		grid-column: 1 / -1;
	}
	.three {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
		gap: 0.75rem;
		margin-bottom: 0.75rem;
	}
	.lvl {
		display: grid;
		gap: 0.2rem;
		align-content: start;
		padding: 0.7rem 0.8rem;
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		background: var(--surface);
	}
	.lvl:first-child {
		border-color: var(--eau);
		box-shadow: inset 0 0 0 1px var(--eau);
	}
	.lvl:last-child {
		background: var(--marker-soft);
	}
	.lbl {
		font-weight: 700;
		color: var(--ink-2);
	}
	.lvl strong {
		font-size: var(--step-2);
	}
	.seg {
		display: inline-flex;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-s);
		overflow: hidden;
		margin: 0.2rem 0 0.4rem;
	}
	.seg button {
		border: 0;
		background: var(--surface);
		padding: 0.5rem 0.8rem;
		font: inherit;
		font-weight: 650;
		min-height: 44px;
		cursor: pointer;
	}
	.seg button.on {
		background: var(--eau);
		color: #fff;
	}
	.path {
		max-width: 40rem;
	}
	tr.total td {
		font-weight: 800;
		border-top: 2px solid var(--ink);
	}
	tr.rev td {
		font-weight: 700;
	}
	.neg {
		color: var(--danger);
	}
	.bars {
		list-style: none;
		padding: 0;
		margin: 0.6rem 0;
		display: grid;
		gap: 0.2rem;
		max-width: 40rem;
	}
	.bars li {
		display: grid;
		grid-template-columns: 3rem 1fr 6.5rem;
		gap: 0.5rem;
		align-items: center;
		font-size: var(--step--1);
	}
	.bars .b {
		height: 0.7rem;
		background: var(--surface-2);
		border-radius: 999px;
		overflow: hidden;
	}
	.bars .b span {
		display: block;
		height: 100%;
		background: var(--eau);
	}
	.bars .b span.neg {
		background: var(--danger);
	}
	.v {
		text-align: right;
	}
	select {
		max-width: 100%;
	}
</style>
