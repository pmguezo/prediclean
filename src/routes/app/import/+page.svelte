<script lang="ts">
	import Papa from 'papaparse';
	import { goto } from '$app/navigation';

	type Target = 'customer' | 'kind' | 'email' | 'phone' | 'site' | 'street' | 'postcode' | 'city' | 'days' | 'start' | 'duration' | 'price' | 'billing' | 'startDate' | 'endDate' | '';
	const TARGETS: { key: Target; label: string; guess: RegExp }[] = [
		{ key: 'customer', label: 'Client (syndic, entreprise)', guess: /client|syndic|soci[eé]t[eé]|donneur/i },
		{ key: 'kind', label: 'Type de client', guess: /^type/i },
		{ key: 'email', label: 'E-mail', guess: /mail/i },
		{ key: 'phone', label: 'Téléphone', guess: /t[eé]l|phone|portable/i },
		{ key: 'site', label: 'Nom du site', guess: /site|immeuble|r[eé]sidence|nom/i },
		{ key: 'street', label: 'Adresse (rue)', guess: /adresse|rue|voie/i },
		{ key: 'postcode', label: 'Code postal', guess: /postal|cp\b/i },
		{ key: 'city', label: 'Ville', guess: /ville|commune/i },
		{ key: 'days', label: 'Jours de passage', guess: /jour/i },
		{ key: 'start', label: 'Heure de passage', guess: /heure|horaire/i },
		{ key: 'duration', label: 'Durée (min ou h)', guess: /dur[eé]e|temps/i },
		{ key: 'price', label: 'Prix HT', guess: /prix|tarif|montant/i },
		{ key: 'billing', label: 'Facturation (passage / heure / mois)', guess: /factur/i },
		{ key: 'startDate', label: 'Début du contrat (AAAA-MM-JJ ou JJ/MM/AAAA)', guess: /d[eé]but/i },
		{ key: 'endDate', label: 'Fin du contrat (facultatif)', guess: /^fin/i }
	];
	let fileName = $state('');
	let headers = $state<string[]>([]);
	let rows = $state.raw<Record<string, string>[]>([]);
	let mapping = $state<Record<string, Target>>({});
	let checked = $state.raw<null | { status: string; label: string | null; lat: number | null; lng: number | null; reason: string | null; duplicateOf: { id: number; name: string; address: string } | null }[]>(null);
	let include = $state<boolean[]>([]);
	let busy = $state(false);
	let msg = $state('');
	let err = $state('');

	function loadRows(h: string[], data: Record<string, string>[]) {
		headers = h;
		rows = data.slice(0, 300);
		const m: Record<string, Target> = {};
		const used = new Set<Target>();
		for (const x of headers) {
			const t = TARGETS.find((y) => !used.has(y.key) && y.guess.test(x));
			m[x] = t?.key ?? '';
			if (t) used.add(t.key);
		}
		mapping = m;
	}

	// Pasted free text (e-mail, PDF copy) structured by the AI assistant, then the same preview and checks as a CSV.
	let pasted = $state('');
	let aiBusy = $state(false);
	let aiNote = $state('');
	async function structure() {
		aiBusy = true;
		aiNote = '';
		err = '';
		checked = null;
		try {
			const res = await fetch('/api/ai/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: pasted }) });
			const j = await res.json();
			if (!res.ok) {
				err = j.unavailable ?? j.message ?? 'Échec de l’assistance.';
				return;
			}
			if (!j.rows.length) {
				err = 'Aucun site reconnu dans ce texte.';
				return;
			}
			fileName = 'Texte collé';
			loadRows(j.columns, j.rows);
			aiNote = `${j.rows.length} site(s) repérés par l’assistance (${j.model}). Relisez chaque ligne : les cases vides sont des informations absentes du texte, à compléter après l’import.`;
		} catch {
			err = 'Assistance injoignable. Réessayez ou passez par un fichier CSV.';
		} finally {
			aiBusy = false;
		}
	}

	function onFile(e: Event) {
		const f = (e.target as HTMLInputElement).files?.[0];
		if (!f) return;
		fileName = f.name;
		checked = null;
		Papa.parse<Record<string, string>>(f, {
			header: true,
			skipEmptyLines: true,
			transformHeader: (h) => h.trim(),
			complete: (res) => {
				loadRows(res.meta.fields ?? [], res.data);
				err = res.data.length > 300 ? 'Seules les 300 premières lignes sont prises en compte.' : '';
			},
			error: () => (err = 'Fichier illisible : enregistrez-le au format CSV (séparateur virgule ou point-virgule).')
		});
	}
	const col = (t: Target) => Object.entries(mapping).find(([, v]) => v === t)?.[0];
	const val = (r: Record<string, string>, t: Target) => {
		const c = col(t);
		return c ? (r[c] ?? '').trim() : '';
	};
	const DAYS: [RegExp, number][] = [[/lun/i, 1], [/mar/i, 2], [/mer/i, 3], [/jeu/i, 4], [/ven/i, 5], [/sam/i, 6], [/dim/i, 7]];
	function parseDays(s: string) {
		return DAYS.filter(([re]) => re.test(s)).map(([, d]) => d);
	}
	function parseTime(s: string) {
		const m = /(\d{1,2})\s*[h:]\s*(\d{2})?/i.exec(s);
		return m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : null;
	}
	function parseDuration(s: string) {
		if (!s) return null;
		const h = /(\d+(?:[.,]\d+)?)\s*h(?:\s*(\d{1,2}))?/i.exec(s);
		if (h) return Math.round(Number(h[1].replace(',', '.')) * 60 + Number(h[2] ?? 0));
		const n = Number(s.replace(',', '.').replace(/[^\d.]/g, ''));
		return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
	}
	/** empty → price to be defined (never 0); "gratuit" → intentionally free */
	function parsePrice(s: string): { cents: number | null; free: boolean; bad: boolean } {
		if (/gratuit|offert/i.test(s)) return { cents: 0, free: true, bad: false };
		if (!s.trim()) return { cents: null, free: false, bad: false };
		const n = Number(s.replace(/\s|€/g, '').replace(',', '.'));
		if (!Number.isFinite(n) || n < 0) return { cents: null, free: false, bad: true };
		if (n === 0) return { cents: null, free: false, bad: true };
		return { cents: Math.round(n * 100), free: false, bad: false };
	}
	function parseDate(s: string): string | null {
		const t = s.trim();
		if (!t) return null;
		if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
		const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
		return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
	}
	function priceLabel(s: string) {
		const p = parsePrice(s);
		return p.free ? 'offert' : p.bad ? `${s} (0 ou illisible : à définir)` : p.cents === null ? 'à définir' : s;
	}
	let result = $state<null | { customers: number; sites: number; contracts: number; missingPrice: number; skipped: { row: number; reason: string; duplicateOf: { id: number; name: string } | null }[] }>(null);
	const address = (r: Record<string, string>) => [val(r, 'street'), val(r, 'postcode'), val(r, 'city')].filter(Boolean).join(' ');

	async function check() {
		busy = true;
		err = '';
		try {
			const res = await fetch('/api/import/geocode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: rows.map((r) => ({ address: address(r) })) }) });
			checked = await res.json();
			// duplicates within the file
			const seen = new Map<string, number>();
			include = checked!.map((c, i) => {
				const k = c.lat !== null ? `${c.lat.toFixed(4)},${c.lng!.toFixed(4)}|${val(rows[i], 'site').toLowerCase()}` : `${i}`;
				const dupInFile = seen.has(k);
				seen.set(k, i);
				return !c.duplicateOf && !dupInFile;
			});
		} finally {
			busy = false;
		}
	}
	async function commit() {
		busy = true;
		err = '';
		const payload = rows
			.map((r, i) => ({ r, i }))
			.filter(({ i }) => include[i])
			.map(({ r, i }) => {
				const b = val(r, 'billing').toLowerCase();
				return {
					customer: val(r, 'customer'),
					kind: /entreprise|bureau/i.test(val(r, 'kind')) ? 'entreprise' : val(r, 'kind') ? 'syndic' : undefined,
					email: val(r, 'email'),
					phone: val(r, 'phone'),
					site: val(r, 'site') || address(r),
					address: checked![i].label ?? address(r),
					lat: checked![i].lat,
					lng: checked![i].lng,
					geocodeStatus: checked![i].status,
					weekdays: parseDays(val(r, 'days')),
					startMin: parseTime(val(r, 'start')),
					duration: parseDuration(val(r, 'duration')),
					priceCents: parsePrice(val(r, 'price')).cents,
					free: parsePrice(val(r, 'price')).free,
					billing: /mois|mens/.test(b) ? 'monthly' : /heure|h\b/.test(b) ? 'hourly' : 'per_visit',
					startDate: parseDate(val(r, 'startDate')),
					endDate: parseDate(val(r, 'endDate')),
					// a row the owner re-ticked although it looked like an existing site
					allowDuplicate: !!checked![i].duplicateOf
				};
			});
		try {
			const res = await fetch('/api/import/commit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: payload }) });
			const j = await res.json();
			if (!res.ok) err = j.message;
			else {
				result = j;
				msg = `Import terminé : ${j.customers} client(s), ${j.sites} site(s), ${j.contracts} contrat(s) de passages.${j.missingPrice ? ` ${j.missingPrice} contrat(s) sans prix : complétez-les depuis la fiche du site, vos prévisions les signalent.` : ''}`;
				rows = [];
				checked = null;
			}
		} finally {
			busy = false;
		}
	}
	const STATUS: Record<string, [string, string]> = {
		ok: ['ok', 'trouvée'],
		ambiguous: ['warn', 'à vérifier'],
		failed: ['danger', 'introuvable'],
		unavailable: ['warn', 'service indisponible']
	};
</script>

<svelte:head><title>Importer un tableau · Prediclean</title></svelte:head>
<h1>Importer un tableau</h1>
<p class="muted lead">Si vous suivez déjà vos clients dans un tableur, enregistrez-le en CSV et importez-le : vous choisissez quelle colonne correspond à quoi, vous voyez un aperçu, et les sites déjà présents sont signalés.</p>
<p class="small"><a href="/exemple-import.csv" download>Télécharger un exemple de fichier CSV</a> (données fictives : jours, heure, durée, prix vide = « à définir », « gratuit » pour un passage offert, dates de début et de fin).</p>
{#if msg}<p class="notice ok" role="status">{msg} <a href="/app/clients">Voir mes clients</a></p>{/if}
{#if result?.skipped.length}
	<div class="notice warn" role="status">
		<p>{result.skipped.length} ligne(s) non importée(s) parce que le site existe déjà (vérifié au moment de l’import) :</p>
		<ul class="small">{#each result.skipped as k (k.row)}<li>Ligne {k.row} : {k.reason}{k.duplicateOf ? ` (${k.duplicateOf.name})` : ''}</li>{/each}</ul>
	</div>
{/if}
{#if err}<p class="notice warn" role="alert">{err}</p>{/if}

<section class="panel">
	<label class="btn" for="csv">Choisir un fichier CSV</label>
	<input id="csv" type="file" accept=".csv,text/csv" class="visually-hidden" onchange={onFile} />
	{#if fileName}<span class="small">{fileName} : {rows.length} ligne(s)</span>{/if}
	<details class="paste">
		<summary>Pas de tableau ? Collez plutôt une liste (e-mail, PDF, notes)</summary>
		<p class="small muted">
			L’assistance IA range le texte en colonnes, puis vous vérifiez l’aperçu comme pour un fichier. Les e-mails et téléphones sont retirés avant l’envoi ; les noms et adresses
			des sites sont envoyés au modèle pour être lus. Rien n’est importé sans votre validation.
		</p>
		<label for="paste-text" class="visually-hidden">Texte à structurer</label>
		<textarea id="paste-text" rows="8" maxlength="12000" bind:value={pasted} placeholder="Ex. : Résidence Les Tilleuls, 1 rue …, 44000 Nantes : jeudi 8 h, 1 h, 52 € HT le passage"></textarea>
		<button class="btn" type="button" onclick={structure} disabled={aiBusy || !pasted.trim()}>{aiBusy ? 'Lecture en cours…' : 'Ranger en colonnes avec l’IA'}</button>
	</details>
</section>
{#if aiNote}<p class="notice small" role="status">{aiNote}</p>{/if}

{#if headers.length}
	<section class="panel block">
		<h2>Correspondance des colonnes</h2>
		<div class="map">
			{#each headers as h (h)}
				<div class="field">
					<label for="m-{h}">{h}</label>
					<select id="m-{h}" bind:value={mapping[h]}>
						<option value="">Ignorer</option>
						{#each TARGETS as t (t.key)}<option value={t.key}>{t.label}</option>{/each}
					</select>
				</div>
			{/each}
		</div>
		{#if !col('street') && !col('city')}<p class="notice warn small">Indiquez au moins la colonne de l’adresse pour localiser les sites.</p>{/if}
		<button class="btn primary" onclick={check} disabled={busy || (!col('street') && !col('city'))}>{busy ? 'Vérification des adresses…' : 'Vérifier les adresses et les doublons'}</button>
	</section>

	<section class="panel block">
		<h2>Aperçu</h2>
		<div class="scroll">
			<table class="data small">
				<thead><tr>{#if checked}<th>Importer</th>{/if}<th>Client</th><th>Site</th><th>Adresse</th><th>Jours</th><th>Heure</th><th>Durée</th><th>Prix</th>{#if checked}<th>Localisation</th>{/if}</tr></thead>
				<tbody>
					{#each rows.slice(0, checked ? 300 : 10) as r, i (i)}
						<tr class:dup={checked && !include[i]}>
							{#if checked}<td><input type="checkbox" bind:checked={include[i]} aria-label="Importer la ligne {i + 1}" /></td>{/if}
							<td>{val(r, 'customer')}</td>
							<td>{val(r, 'site')}</td>
							<td>{address(r)}</td>
							<td>{parseDays(val(r, 'days')).map((d) => ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'][d - 1]).join(', ')}</td>
							<td>{val(r, 'start')}</td>
							<td>{parseDuration(val(r, 'duration')) ?? ''}{parseDuration(val(r, 'duration')) ? ' min' : ''}</td>
							<td>{priceLabel(val(r, 'price'))}</td>
							{#if checked}
								<td>
									<span class="tag {STATUS[checked[i].status]?.[0]}">{STATUS[checked[i].status]?.[1] ?? checked[i].status}</span>
									{#if checked[i].duplicateOf}<br /><span class="tag danger">déjà présent : {checked[i].duplicateOf?.name}</span>{/if}
									{#if checked[i].reason}<br /><span class="muted">{checked[i].reason}</span>{/if}
								</td>
							{/if}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		{#if checked}
			<p class="small">Les lignes déjà présentes (même adresse ou point à moins de 25 m) et les lignes en double dans le fichier sont décochées ; si vous en recochez une, elle sera importée comme un nouveau site. Un prix vide reste « à définir » (jamais 0 €). Les adresses « à vérifier » sont importées et signalées : corrigez leur point depuis la fiche du site.</p>
			<button class="btn primary" onclick={commit} disabled={busy}>Importer {include.filter(Boolean).length} ligne(s)</button>
			<button class="btn" onclick={() => goto('/app/clients')}>Annuler</button>
		{/if}
	</section>
{/if}

<style>
	.lead {
		max-width: 70ch;
	}
	.block {
		margin-top: 1rem;
	}
	.map {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
		gap: 0 1rem;
	}
	.scroll {
		overflow-x: auto;
	}
	tr.dup td {
		opacity: 0.6;
	}
	.paste {
		margin-top: 0.8rem;
	}
	.paste summary {
		cursor: pointer;
		font-weight: 500;
	}
	.paste textarea {
		width: 100%;
		margin: 0.4rem 0;
	}
</style>
