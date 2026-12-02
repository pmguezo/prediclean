<script lang="ts">
	import { untrack } from 'svelte';
	import TimeInput from '#lib/components/TimeInput.svelte';
	import { formatDateFr, minutesToHHMM, todayParis, WEEKDAY_LABELS } from '#lib/domain/dates.ts';

	type Interval = { start: number; end: number };
	type Brk = { label: string; start: number; end: number; duration: number };
	type Day = { weekday: number; intervals: Interval[]; breaks: Brk[] };
	type Affected = { contractId: number; site: string; date: string; reason: string; suggestedDate: string | null };

	let info = $state.raw<null | {
		workers: { id: number; name: string; is_owner: number }[];
		workerId: number;
		patterns: { effectiveFrom: string; days: Day[] }[];
		overrides: { date: string; intervals: string; reason: string | null }[];
		absences: { id: number; start_date: string; end_date: string; label: string; worker_id: number | null }[];
	}>(null);
	let workerId = $state<number | null>(null);
	let days = $state<Day[]>([]);
	let effectiveFrom = $state(todayParis());
	let copyFrom = $state(1);
	let copyTo = $state<number[]>([]);
	let msg = $state('');
	let err = $state('');
	let busy = $state(false);
	let pending = $state<null | { title: string; change: Record<string, unknown>; affected: Affected[]; choice: Record<string, { action: 'keep' | 'move' | 'skip'; newDate: string | null }> }>(null);
	// one-off change and absence forms
	let ovDate = $state(todayParis());
	let ovOff = $state(true);
	let ovIntervals = $state<Interval[]>([{ start: 420, end: 720 }]);
	let ovReason = $state('');
	let abStart = $state(todayParis());
	let abEnd = $state(todayParis());
	let abLabel = $state('Congés');

	const solo = $derived((info?.workers.length ?? 0) <= 1);

	function blank(): Day[] {
		return [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, intervals: [], breaks: [] }));
	}
	async function load() {
		const res = await fetch(`/api/availability${workerId ? `?worker=${workerId}` : ''}`);
		info = await res.json();
		workerId = info!.workerId;
		const today = todayParis();
		const current = [...info!.patterns].reverse().find((p) => p.effectiveFrom <= today) ?? info!.patterns[0];
		const d = blank();
		for (const x of current?.days ?? []) d[x.weekday - 1] = { weekday: x.weekday, intervals: x.intervals, breaks: x.breaks };
		if (!current) for (const wd of [1, 2, 3, 4, 5]) d[wd - 1].intervals = [{ start: 420, end: 1110 }];
		days = d;
	}
	$effect(() => {
		void workerId;
		untrack(load);
	});

	function addInterval(i: number) {
		const last = days[i].intervals.at(-1);
		days[i].intervals = [...days[i].intervals, last ? { start: Math.min(1380, last.end + 60), end: Math.min(1440, last.end + 180) } : { start: 420, end: 720 }];
	}
	function splitShift(i: number) {
		days[i].intervals = [{ start: 360, end: 540 }, { start: 1020, end: 1200 }];
	}
	function copy() {
		const src = days[copyFrom - 1];
		for (const wd of copyTo) if (wd !== copyFrom) days[wd - 1] = { weekday: wd, intervals: src.intervals.map((x) => ({ ...x })), breaks: src.breaks.map((x) => ({ ...x })) };
		msg = `Horaires du ${WEEKDAY_LABELS[copyFrom - 1]} copiés sur ${copyTo.filter((d) => d !== copyFrom).length} jour(s). Vérifiez puis enregistrez.`;
	}
	function addBreak(i: number) {
		days[i].breaks = [...days[i].breaks, { label: 'Déjeuner', start: 720, end: 840, duration: 45 }];
	}

	async function preview(title: string, change: Record<string, unknown>) {
		busy = true;
		err = '';
		msg = '';
		try {
			const res = await fetch('/api/availability', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'preview', change: { workerId, ...change } }) });
			const j = await res.json();
			if (!res.ok) {
				err = j.message ?? 'Vérification impossible';
				return;
			}
			const choice: Record<string, { action: 'keep' | 'move' | 'skip'; newDate: string | null }> = {};
			for (const a of j.affected as Affected[]) choice[`${a.contractId}|${a.date}`] = { action: a.suggestedDate ? 'move' : 'keep', newDate: a.suggestedDate };
			pending = { title, change, affected: j.affected, choice };
		} finally {
			busy = false;
		}
	}
	async function confirmChange() {
		if (!pending) return;
		busy = true;
		const actions = pending.affected.map((a) => ({ contractId: a.contractId, date: a.date, ...pending!.choice[`${a.contractId}|${a.date}`] }));
		const res = await fetch('/api/availability', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'apply', change: { workerId, ...pending.change }, actions }) });
		const j = await res.json();
		busy = false;
		if (!res.ok) {
			err = j.message ?? 'Enregistrement impossible';
			return;
		}
		msg = `${pending.title} enregistré.${j.moved ? ` ${j.moved} passage(s) déplacé(s).` : ''}${j.skipped ? ` ${j.skipped} passage(s) annulé(s).` : ''}`;
		pending = null;
		await load();
	}
	async function remove(url: string) {
		await fetch(url, { method: 'DELETE' });
		await load();
	}
</script>

<svelte:head><title>Disponibilités · Prediclean</title></svelte:head>

<h1>Disponibilités</h1>
<p class="muted lead">Vos horaires de travail par jour, avec plusieurs plages si besoin (par exemple 6 h – 9 h et 17 h – 20 h). Les trajets comptent dans les plages. Avant d’enregistrer, Prediclean vous montre les passages concernés.</p>

{#if info && !solo}
	<div class="field narrow">
		<label for="who">Personne</label>
		<select id="who" bind:value={workerId}>{#each info.workers as w (w.id)}<option value={w.id}>{w.name}{w.is_owner ? ' (vous)' : ''}</option>{/each}</select>
	</div>
{/if}
{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}

{#if pending}
	<section class="panel pending" aria-live="polite">
		<h2>{pending.title} : passages concernés</h2>
		{#if pending.affected.length === 0}
			<p>Aucun passage n’est touché sur les 8 prochaines semaines.</p>
		{:else}
			<p class="small">Choisissez pour chacun : le garder (il apparaîtra en conflit), le déplacer, ou l’annuler pour cette date.</p>
			<table class="data small">
				<thead><tr><th>Date</th><th>Site</th><th>Pourquoi</th><th>Décision</th></tr></thead>
				<tbody>
					{#each pending.affected as a (a.contractId + a.date)}
						{@const k = `${a.contractId}|${a.date}`}
						<tr>
							<td>{formatDateFr(a.date)}</td>
							<td>{a.site}</td>
							<td>{a.reason}</td>
							<td>
								<select aria-label="Décision pour {a.site} le {a.date}" bind:value={pending.choice[k].action}>
									<option value="move">Déplacer</option>
									<option value="skip">Annuler ce passage</option>
									<option value="keep">Garder (conflit)</option>
								</select>
								{#if pending.choice[k].action === 'move'}<input type="date" aria-label="Nouvelle date" bind:value={pending.choice[k].newDate} />{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
		<div class="row">
			<button class="btn primary" disabled={busy} onclick={confirmChange}>Enregistrer</button>
			<button class="btn" onclick={() => (pending = null)}>Annuler</button>
		</div>
	</section>
{/if}

<section class="panel">
	<h2>Semaine type</h2>
	<div class="grid">
		{#each days as d, i (d.weekday)}
			<div class="day" class:off={d.intervals.length === 0}>
				<strong class="cap">{WEEKDAY_LABELS[i]}</strong>
				{#if d.intervals.length === 0}<span class="muted small">repos</span>{/if}
				{#each d.intervals as iv, j (j)}
					<div class="iv">
						<TimeInput id="iv-{i}-{j}-s" label="De" bind:minutes={iv.start} />
						<TimeInput id="iv-{i}-{j}-e" label="à" bind:minutes={iv.end} />
						<button class="btn small ghost" aria-label="Retirer cette plage" onclick={() => (days[i].intervals = d.intervals.filter((_, k) => k !== j))}>✕</button>
					</div>
				{/each}
				{#each d.breaks as br, j (j)}
					<p class="small brk">Pause {br.duration} min entre {minutesToHHMM(br.start)} et {minutesToHHMM(br.end)} <button class="btn small ghost" onclick={() => (days[i].breaks = d.breaks.filter((_, k) => k !== j))}>retirer</button></p>
				{/each}
				<div class="acts">
					<button class="btn small" onclick={() => addInterval(i)}>+ plage</button>
					<button class="btn small ghost" onclick={() => splitShift(i)}>6–9 h et 17–20 h</button>
					{#if d.intervals.length}<button class="btn small ghost" onclick={() => addBreak(i)}>+ pause</button>{/if}
					{#if d.intervals.length}<button class="btn small ghost" onclick={() => (days[i].intervals = [])}>repos</button>{/if}
				</div>
			</div>
		{/each}
	</div>
	<fieldset class="copy">
		<legend>Mêmes horaires sur plusieurs jours</legend>
		<label for="cp-from" class="small">Copier le</label>
		<select id="cp-from" bind:value={copyFrom}>{#each WEEKDAY_LABELS as l, i (l)}<option value={i + 1}>{l}</option>{/each}</select>
		<span class="small">sur :</span>
		{#each WEEKDAY_LABELS as l, i (l)}<label class="chip"><input type="checkbox" value={i + 1} bind:group={copyTo} /> {l.slice(0, 3)}</label>{/each}
		<button class="btn small" onclick={copy} disabled={copyTo.length === 0}>Copier</button>
	</fieldset>
	<div class="row save">
		<div class="field"><label for="eff">À partir du</label><input id="eff" type="date" bind:value={effectiveFrom} /></div>
		<button class="btn primary" disabled={busy} onclick={() => preview('Semaine type', { pattern: { effectiveFrom, days } })}>Vérifier et enregistrer</button>
	</div>
	{#if info && info.patterns.length > 1}
		<details class="small"><summary>Versions précédentes</summary>
			<ul>{#each info.patterns as p (p.effectiveFrom)}<li>À partir du {p.effectiveFrom === '2000-01-01' ? 'début' : formatDateFr(p.effectiveFrom)} : {p.days.filter((x) => x.intervals.length).map((x) => `${WEEKDAY_LABELS[x.weekday - 1].slice(0, 3)} ${x.intervals.map((iv) => `${minutesToHHMM(iv.start)}–${minutesToHHMM(iv.end)}`).join(' + ')}`).join(' · ')}</li>{/each}</ul>
		</details>
	{/if}
</section>

<div class="two">
	<section class="panel">
		<h2>Un jour différent</h2>
		<p class="small muted">Repos exceptionnel ou horaires différents pour une seule date.</p>
		<div class="field"><label for="ov-d">Date</label><input id="ov-d" type="date" bind:value={ovDate} /></div>
		<label class="check"><input type="checkbox" bind:checked={ovOff} /> Je ne travaille pas ce jour-là</label>
		{#if !ovOff}
			{#each ovIntervals as iv, j (j)}
				<div class="iv"><TimeInput id="ov-{j}-s" label="De" bind:minutes={iv.start} /><TimeInput id="ov-{j}-e" label="à" bind:minutes={iv.end} /></div>
			{/each}
			<button class="btn small" onclick={() => (ovIntervals = [...ovIntervals, { start: 1020, end: 1200 }])}>+ plage</button>
		{/if}
		<div class="field"><label for="ov-r">Motif</label><input id="ov-r" type="text" bind:value={ovReason} /></div>
		<button class="btn" disabled={busy} onclick={() => preview(`Exception du ${formatDateFr(ovDate)}`, { override: { date: ovDate, intervals: ovOff ? [] : ovIntervals, reason: ovReason || null } })}>Vérifier et enregistrer</button>
		{#if info?.overrides.length}
			<ul class="small list">{#each info.overrides as o (o.date)}<li>{formatDateFr(o.date)} : {JSON.parse(o.intervals).length ? JSON.parse(o.intervals).map((iv: Interval) => `${minutesToHHMM(iv.start)}–${minutesToHHMM(iv.end)}`).join(' + ') : 'repos'}{o.reason ? ` (${o.reason})` : ''} <button class="btn small ghost" onclick={() => remove(`/api/availability?worker=${workerId}&date=${o.date}`)}>retirer</button></li>{/each}</ul>
		{/if}
	</section>
	<section class="panel">
		<h2>Absences et congés</h2>
		<div class="grid-2">
			<div class="field"><label for="ab-s">Du</label><input id="ab-s" type="date" bind:value={abStart} /></div>
			<div class="field"><label for="ab-e">Au</label><input id="ab-e" type="date" bind:value={abEnd} /></div>
		</div>
		<div class="field"><label for="ab-l">Motif</label><input id="ab-l" type="text" bind:value={abLabel} /></div>
		<button class="btn" disabled={busy} onclick={() => preview(`Absence du ${formatDateFr(abStart)}`, { absence: { start: abStart, end: abEnd < abStart ? abStart : abEnd, label: abLabel } })}>Vérifier et enregistrer</button>
		{#if info?.absences.length}
			<ul class="small list">{#each info.absences as a (a.id)}<li>{formatDateFr(a.start_date)}{a.end_date !== a.start_date ? ` → ${formatDateFr(a.end_date)}` : ''} : {a.label}{a.worker_id === null ? ' (toute l’entreprise)' : ''} <button class="btn small ghost" onclick={() => remove(`/api/availability?absence=${a.id}`)}>retirer</button></li>{/each}</ul>
		{/if}
	</section>
</div>

<style>
	.lead {
		max-width: 72ch;
	}
	.narrow {
		max-width: 18rem;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 15rem), 1fr));
		gap: 0.75rem;
	}
	.day {
		border: 1px solid var(--line);
		border-radius: var(--radius-m);
		padding: 0.6rem;
		display: grid;
		gap: 0.3rem;
		align-content: start;
	}
	.day.off {
		background: var(--surface-2);
	}
	.iv {
		display: grid;
		grid-template-columns: 1fr 1fr auto;
		gap: 0.4rem;
		align-items: end;
	}
	.iv :global(.field) {
		margin: 0;
	}
	.acts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.brk {
		margin: 0;
	}
	.copy {
		border: 0;
		padding: 0;
		margin: 1rem 0 0;
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: center;
	}
	.copy select {
		width: auto;
	}
	.chip {
		display: inline-flex;
		gap: 0.25rem;
		align-items: center;
		font-weight: 500;
		text-transform: capitalize;
	}
	.save {
		align-items: end;
		margin-top: 1rem;
	}
	.two {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
		gap: 1rem;
		margin-top: 1rem;
	}
	.pending {
		border-left: 6px solid var(--marker);
		margin-bottom: 1rem;
	}
	.list {
		padding-left: 1rem;
	}
	.check {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		font-weight: 500;
		margin-bottom: 0.6rem;
	}
</style>
