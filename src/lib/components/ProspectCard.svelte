<script lang="ts">
	import { goto } from '$app/navigation';
	import { untrack } from 'svelte';
	import type { CoproHit, EtabHit } from '#lib/server/prospecting.ts';
	import { EMPLOYEE_BANDS, CATEGORY_LABELS, type Category } from '#lib/domain/categories.ts';
	import { fillTemplate } from '#lib/domain/templates.ts';
	import BuyerContacts from './BuyerContacts.svelte';
	import SyndicBundle from './SyndicBundle.svelte';

	interface Template {
		id: number;
		name: string;
		subject: string;
		body: string;
	}
	let {
		hit,
		templates,
		sender,
		syndicStats,
		workingDays = [1, 2, 3, 4, 5],
		onsaved,
		onclose
	}: {
		hit: CoproHit | EtabHit;
		templates: Template[];
		sender: { name: string | null; company: string | null; phone: string | null; email: string | null; fallbackName: string };
		syndicStats: { copros: number; lots: number } | null;
		workingDays?: number[];
		onsaved: () => void;
		onclose: () => void;
	} = $props();

	const STATUSES: [string, string][] = [
		['nouveau', 'Nouveau'],
		['a_contacter', 'À contacter'],
		['contacte', 'Contacté'],
		['interesse', 'Intéressé'],
		['refus', 'Refus'],
		['client', 'Client'],
		['ecarte', 'Écarté']
	];

	const source = $derived(hit.type === 'copro' ? 'rnic' : 'sirene');
	const sourceId = $derived(hit.type === 'copro' ? hit.rnicId : hit.siret);
	const buyerSiren = $derived(hit.type === 'copro' ? (hit.syndic?.siret.slice(0, 9) ?? null) : hit.siren);
	const buyerSiret = $derived(hit.type === 'copro' ? (hit.syndic?.siret ?? null) : hit.siret);

	let prospectId = $state<number | null>(untrack(() => hit.prospect?.id ?? null));
	let status = $state(untrack(() => hit.prospect?.status ?? 'nouveau'));
	let note = $state(untrack(() => hit.prospect?.note ?? ''));
	let objections = $state('');
	let dnc = $state(untrack(() => !!hit.prospect?.do_not_contact));
	let qualification = $state(untrack(() => hit.prospect?.qualification ?? ''));
	let contactName = $state('');
	let contactEmail = $state(untrack(() => hit.contacts?.email ?? ''));
	let contactPhone = $state(untrack(() => hit.contacts?.phone ?? ''));
	let contactSource = $state(untrack(() => (hit.contacts?.phone || hit.contacts?.email ? 'base de coordonnées publiques' : '')));
	let log = $state<{ at: string; channel: string; outcome: string | null; note: string | null }[]>([]);
	let company = $state.raw<null | { info: { name: string; legalForm: string | null; employeesBand: string | null; employeesYear: string | null; dirigeants?: { name: string; role: string | null }[]; finances: { year: string; revenue: number | null; netIncome: number | null }[]; financesScope: string; hq: { address: string } | null; fetchedAt: string; source: string } | null; error: string | null; cached: boolean }>(null);
	let saving = $state(false);
	let msg = $state('');
	let err = $state('');
	let tplId = $state<number | null>(untrack(() => templates.find((t) => (hit.type === 'copro' ? /syndic/i.test(t.name) : /bureau/i.test(t.name)))?.id ?? templates[0]?.id ?? null));
	let draftOpened = $state(false);
	let recChannel = $state('email');
	let recOutcome = $state('');
	let aiBusy = $state(false);
	let aiMsg = $state('');
	async function rephrase() {
		if (!tpl) return;
		aiBusy = true;
		aiMsg = '';
		try {
			const res = await fetch('/api/ai/email', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ template: { subject: tpl.subject, body: tpl.body }, context: { type: hit.type === 'copro' ? 'copropriété' : 'bureaux', lots: hit.type === 'copro' ? hit.lots : null, day: null, slot: null, price: null } })
			});
			const j = await res.json();
			if (!res.ok) {
				aiMsg = j.unavailable ?? j.message ?? 'Assistance indisponible';
				return;
			}
			subjectText = fillTemplate(j.subject, values).text;
			bodyText = fillTemplate(j.body, values).text;
			aiMsg = `Proposition de ${j.model} : relisez avant d’envoyer.${j.optOutKept ? '' : ' Attention : la phrase de refus a disparu, ajoutez-la.'}${j.unknownPlaceholders.length ? ` Champs inconnus : ${j.unknownPlaceholders.join(', ')}.` : ''}`;
		} catch {
			aiMsg = 'Assistance indisponible : votre modèle reste utilisable.';
		} finally {
			aiBusy = false;
		}
	}

	// load existing annotation details and company figures
	$effect(() => {
		const id = prospectId;
		if (id) {
			fetch(`/api/prospects/${id}`)
				.then((r) => r.json())
				.then((j) => {
					objections = j.prospect.objections ?? '';
					contactName = j.prospect.contact_name ?? '';
					contactEmail = j.prospect.contact_email ?? '';
					contactPhone = j.prospect.contact_phone ?? '';
					contactSource = j.prospect.contact_source ?? '';
					log = j.log;
				});
		}
	});
	$effect(() => {
		const s = buyerSiren;
		company = null;
		if (s) fetch(`/api/company/${s}`).then((r) => r.json()).then((j) => (company = j));
	});

	let near = $state<{ weekday: number; km: number } | null>(null);
	$effect(() => {
		near = null;
		fetch(`/api/near-check?lat=${hit.lat}&lng=${hit.lng}`)
			.then((r) => (r.ok ? r.json() : null))
			.then((j) => (near = j))
			.catch(() => {});
	});
	const tpl = $derived(templates.find((t) => t.id === tplId) ?? null);
	const values = $derived({
		destinataire: contactName || (hit.type === 'copro' ? (hit.syndic?.name ?? hit.syndicName) : hit.name) || null,
		immeuble: hit.name,
		adresse_site: hit.address,
		ville: hit.address.split(' ').slice(-1)[0] ?? null,
		jour: null,
		creneau: null,
		prix: null,
		// only when it is true: a confirmed visit within 1.5 km in the next two weeks
		passage_proche: near ? `Je passe déjà chaque ${['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'][near.weekday - 1]} à moins de ${String(near.km).replace('.', ',')} km de votre immeuble.` : null,
		lots: hit.type === 'copro' && hit.lots ? String(hit.lots) : null,
		mon_nom: sender.name || sender.fallbackName,
		mon_entreprise: sender.company,
		mon_telephone: sender.phone
	});
	let subjectText = $state('');
	let bodyText = $state('');
	$effect(() => {
		if (!tpl) return;
		subjectText = fillTemplate(tpl.subject, values).text;
		bodyText = fillTemplate(tpl.body, values).text;
	});
	const missing = $derived([...new Set([...(subjectText.match(/\{\{\s*([a-z_]+)\s*\}\}/g) ?? []), ...(bodyText.match(/\{\{\s*([a-z_]+)\s*\}\}/g) ?? [])])]);

	async function save(extra: Record<string, unknown> = {}) {
		saving = true;
		err = '';
		try {
			const res = await fetch('/api/prospects', {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					source,
					source_id: sourceId,
					title: hit.name,
					status,
					note,
					objections,
					do_not_contact: dnc,
					qualification: qualification || null,
					buyer_siret: hit.type === 'copro' ? (hit.syndic?.siret ?? null) : hit.siret,
					buyer_status: hit.type === 'copro' ? hit.buyerStatus : 'resolved',
					contact_name: contactName,
					contact_email: contactEmail,
					contact_phone: contactPhone,
					contact_source: contactSource,
					...extra
				})
			});
			const j = await res.json();
			if (!res.ok) {
				err = j.message ?? 'Enregistrement impossible';
				return null;
			}
			prospectId = j.id;
			msg = 'Prospect enregistré.';
			onsaved();
			return j.id as number;
		} finally {
			saving = false;
		}
	}

	async function simulate() {
		const id = prospectId ?? (await save());
		if (id) goto(`/app/simuler?prospect=${id}`);
	}

	function addToRound() {
		const params = new URLSearchParams({
			composer: '1',
			addName: hit.name,
			addAddress: hit.address,
			addLat: String(hit.lat),
			addLng: String(hit.lng)
		});
		goto(`/app/tournee?${params.toString()}`);
	}

	const mailto = $derived(
		contactEmail ? `mailto:${encodeURIComponent(contactEmail)}?subject=${encodeURIComponent(subjectText)}&body=${encodeURIComponent(bodyText)}` : null
	);
	async function copy() {
		await navigator.clipboard.writeText(`${subjectText}\n\n${bodyText}`);
		msg = 'Texte copié. Collez-le dans votre messagerie.';
		draftOpened = true;
	}
	async function record(e: SubmitEvent) {
		e.preventDefault();
		const id = prospectId ?? (await save());
		if (!id) return;
		const res = await fetch(`/api/prospects/${id}/contact`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ channel: recChannel, outcome: recOutcome, note: subjectText, status: recOutcome === 'refus' ? 'refus' : recOutcome === 'interesse' ? 'interesse' : 'contacte' })
		});
		if (res.ok) {
			status = recOutcome === 'refus' ? 'refus' : recOutcome === 'interesse' ? 'interesse' : 'contacte';
			draftOpened = false;
			msg = 'Contact enregistré.';
			const j = await (await fetch(`/api/prospects/${id}`)).json();
			log = j.log;
			onsaved();
		}
	}
	const eurK = (v: number | null) => (v === null ? 'inconnu' : v === 0 ? '0 € déclaré (comptes souvent confidentiels)' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(v));
	const dateFr = (d: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : 'inconnue');
</script>

<article class="card" aria-labelledby="pc-title">
	<header>
		<h2 id="pc-title">{hit.name}</h2>
		<button class="btn small ghost close" onclick={onclose} aria-label="Fermer la fiche">Fermer</button>
	</header>
	{#if hit.type === 'copro'}
		<p class="tags"><span class="tag eau">Copropriété</span> {#each hit.matchKinds as k (k)}<span class="tag">{k}</span>{/each}</p>
	{:else}
		{#if hit.publicBuyer}<p class="notice warn small">Acheteur public : le ménage s’achète par marché public (avis d’appel à la concurrence), pas par prospection directe. Surveillez les annonces des marchés publics plutôt que d’écrire.</p>{/if}
		<p class="tags"><span class="tag eau">{CATEGORY_LABELS[hit.category as Category] ?? hit.category}</span> {#each hit.matchKinds as k (k)}<span class="tag">{k}</span>{/each}</p>
	{/if}

	<div class="two">
		<section class="place">
			<h3>Lieu d’intervention</h3>
			<p>{hit.address}</p>
			{#if hit.type === 'copro'}
				<dl>
					<dt>Lots</dt><dd>{hit.lots ?? 'inconnu'} au total{hit.lotsMain !== null ? `, dont ${hit.lotsMain} logements, bureaux ou commerces` : ''}</dd>
					<dt>Construction</dt><dd>{hit.construction || 'inconnue'}</dd>
					<dt>Registre</dt><dd>n° {hit.rnicId}, mis à jour le {dateFr(hit.lastUpdate)}</dd>
					<dt>Mandat du syndic</dt><dd>{hit.mandate ?? 'inconnu'}{hit.mandateEnd ? `, fin le ${dateFr(hit.mandateEnd)}` : ''}</dd>
				</dl>
			{:else}
				<dl>
					<dt>Effectif de l’établissement</dt><dd>{hit.employeesBand ? (EMPLOYEE_BANDS[hit.employeesBand] ?? hit.employeesBand) : 'inconnu'}{hit.employeesYear ? ` (${hit.employeesYear})` : ''}</dd>
					<dt>Activité (NAF)</dt><dd>{hit.naf ?? 'inconnue'}</dd>
					<dt>SIRET</dt><dd>{hit.siret}{hit.isHq ? ' (siège)' : ''}</dd>
				</dl>
			{/if}
			<a class="small" href="geo:{hit.lat},{hit.lng}?q={hit.lat},{hit.lng}">Ouvrir l’itinéraire vers le lieu d’intervention</a>
		</section>
		<section class="buyer">
			<h3>Adresse du décideur</h3>
			{#if hit.type === 'copro'}
				{#if hit.syndic}
					<p><strong>{hit.syndic.name}</strong> <span class="small">(syndic professionnel)</span></p>
					<p>{hit.syndic.address}</p>
					<p class="tags">
						{#if hit.syndic.inArea}<span class="tag ok">dans la zone</span>{:else}<span class="tag warn">hors de la zone</span>{/if}
						{#if !hit.syndic.inRegion}<span class="tag">hors département</span>{/if}
						{#if hit.syndic.etat === 'F'}<span class="tag danger">établissement fermé</span>{/if}
					</p>
					{#if syndicStats}<p class="small">Dans la zone recherchée : {syndicStats.copros} copropriété(s), {syndicStats.lots} lots gérés par ce syndic.</p>{/if}
					<SyndicBundle siret={hit.syndic.siret} workingDays={workingDays} />
				{:else if hit.buyerStatus === 'unresolved'}
					<p><strong>{hit.syndicName ?? 'Syndic professionnel'}</strong></p>
					<p class="notice warn small">Décideur non rattaché avec certitude : le registre déclare un syndic professionnel mais son établissement n’est pas identifié dans Sirene. Vérifiez avant de le contacter.</p>
				{:else}
					<p class="notice small">Syndic bénévole ou non connu : son identité n’est pas publiée. Contactez le conseil syndical sur place.</p>
				{/if}
			{:else}
				<p><strong>{hit.name}</strong></p>
				<p class="small">L’entreprise occupe ce lieu ; le décideur est souvent au siège.</p>
			{/if}
			{#if company?.info}
				<dl>
					{#if company.info.hq}<dt>Siège</dt><dd>{company.info.hq.address}</dd>{/if}
					{#if company.info.dirigeants?.length}
						<dt>Dirigeant(s)</dt>
						<dd>{company.info.dirigeants.map((d) => (d.role ? `${d.name} (${d.role})` : d.name)).join(' · ')}</dd>
					{/if}
					<dt>Chiffre d’affaires</dt>
					<dd>
						{#if company.info.finances.length}
							{#each company.info.finances.slice(0, 2) as f (f.year)}<span class="num">{eurK(f.revenue)} ({f.year})</span><br />{/each}
							<span class="small muted">{company.info.financesScope}. Ce n’est pas la valeur d’un contrat de ménage.</span>
						{:else}inconnu (comptes non publiés){/if}
					</dd>
				</dl>
				<p class="small muted">Source : {company.info.source}, consulté le {dateFr(company.info.fetchedAt)}{company.cached ? ' (copie locale)' : ''}.</p>
			{:else if company?.error}
				<p class="small muted">Chiffres de l’entreprise : {company.error}.</p>
			{/if}
			<h4>Coordonnées</h4>
			{#if contactPhone || contactEmail || hit.contacts?.website}
				<div class="quick-contacts row">
					{#if contactPhone}<a class="btn small primary" href="tel:{contactPhone.replace(/\s/g, '')}">Appeler {contactPhone}</a>{/if}
					{#if contactEmail}<a class="btn small" href="mailto:{contactEmail}">{contactEmail}</a>{/if}
					{#if hit.contacts?.website}<a class="btn small ghost" href={hit.contacts.website} target="_blank" rel="noopener">Site web ↗</a>{/if}
				</div>
			{/if}
			{#if buyerSiret}
				<BuyerContacts
					siret={buyerSiret}
					onloaded={(list) => {
						if (!contactPhone) {
							const ph = list.find((c) => c.channel === 'phone' && c.decision !== 'rejected' && c.branch_match !== 'wrong');
							if (ph) contactPhone = ph.value;
						}
						if (!contactEmail) {
							const em = list.find((c) => c.channel === 'email' && c.decision !== 'rejected' && c.branch_match !== 'wrong');
							if (em) contactEmail = em.value;
						}
					}}
					onuse={(c) => {
						if (c.channel === 'email') contactEmail = c.value;
						if (c.channel === 'phone') contactPhone = c.value;
						contactSource = `${c.source === 'osm' ? 'OpenStreetMap' : c.source === 'manual' ? 'saisi manuellement' : 'site officiel'}, vérifié le ${new Date().toLocaleDateString('fr-FR')}`;
					}}
				/>
			{:else if hit.type === 'copro'}
				<p class="small">Pas de décideur identifiable publiquement : passez par l’immeuble (lettre au conseil syndical déposée sur place, affichette avec l’accord du gardien). Notez l’action ci-dessous, sans données personnelles.</p>
				<button class="btn small" onclick={() => { recChannel = 'courrier'; recOutcome = ''; }}>Préparer une action au niveau de l’immeuble</button>
			{/if}
			<p class="small muted">Vérifiez toujours que la coordonnée est celle de l’agence qui gère ce lieu. Notez la source de ce que vous saisissez vous-même.</p>
			<div class="grid-2">
				<div class="field"><label for="pc-cn">Interlocuteur</label><input id="pc-cn" type="text" bind:value={contactName} /></div>
				<div class="field"><label for="pc-ce">E-mail professionnel</label><input id="pc-ce" type="email" bind:value={contactEmail} placeholder="inconnu" /></div>
				<div class="field"><label for="pc-cp">Téléphone</label><input id="pc-cp" type="tel" bind:value={contactPhone} placeholder="inconnu" /></div>
				<div class="field"><label for="pc-cs">Source de ces coordonnées</label><input id="pc-cs" type="text" bind:value={contactSource} placeholder="ex. site web, 02/12/2026" /></div>
			</div>
		</section>
	</div>

	<section>
		<h3>Suivi</h3>
		<div class="grid-2">
			<div class="field">
				<label for="pc-st">Statut</label>
				<select id="pc-st" bind:value={status}>{#each STATUSES as [v, l] (v)}<option value={v}>{l}</option>{/each}</select>
			</div>
			{#if hit.type === 'etab'}
				<div class="field">
					<label for="pc-q">Qualification</label>
					<select id="pc-q" bind:value={qualification}>
						<option value="">Selon l’activité déclarée</option>
						<option value="bureaux">Bureaux à entretenir</option>
						<option value="centre_affaires">Centre d’affaires / coworking</option>
						<option value="syndic">Syndic</option>
						<option value="non_pertinent">Pas pertinent</option>
					</select>
				</div>
			{/if}
		</div>
		<div class="field"><label for="pc-note">Note</label><textarea id="pc-note" bind:value={note} rows="2"></textarea></div>
		<div class="field"><label for="pc-obj">Objections entendues</label><input id="pc-obj" type="text" bind:value={objections} placeholder="ex. contrat en cours jusqu’en juin" /></div>
		<label class="check"><input type="checkbox" bind:checked={dnc} /> Ne pas démarcher (opposition exprimée)</label>
		<div class="row">
			<button class="btn" onclick={() => save()} disabled={saving}>{prospectId ? 'Enregistrer' : 'Enregistrer comme prospect'}</button>
			<button class="btn primary" onclick={simulate}>Simuler un devis</button>
			<button class="btn" onclick={addToRound}>+ Ajouter à ma tournée</button>
		</div>
		{#if msg}<p class="small" role="status">{msg}</p>{/if}
		{#if err}<p class="notice danger small" role="alert">{err}</p>{/if}
	</section>

	<section>
		<h3>Prendre contact</h3>
		{#if dnc}
			<p class="notice danger small">Ce prospect a demandé à ne plus être contacté : aucun message ne doit lui être envoyé.</p>
		{:else}
			<p class="small muted">
				Prospection entre professionnels (CNIL) : le message doit concerner son activité, vous identifier clairement et permettre de refuser simplement les
				prochains messages. L’envoi se fait depuis votre messagerie ou votre téléphone.
			</p>
			{#if templates.length}
				<div class="field">
					<label for="pc-tpl">Modèle</label>
					<select id="pc-tpl" bind:value={tplId}>{#each templates as t (t.id)}<option value={t.id}>{t.name}</option>{/each}</select>
				</div>
				<div class="field"><label for="pc-sub">Objet</label><input id="pc-sub" type="text" bind:value={subjectText} /></div>
				<div class="field"><label for="pc-body">Message</label><textarea id="pc-body" rows="9" bind:value={bodyText}></textarea></div>
				{#if missing.length}
					<p class="notice warn small">À compléter avant envoi : {missing.join(', ')}. <a href="/app/modeles">Compléter mes informations ou les modèles</a></p>
				{/if}
			{/if}
			<div class="row">
				{#if mailto}
					<a class="btn" href={mailto} onclick={() => (draftOpened = true)}>Ouvrir dans ma messagerie</a>
				{:else}
					<span class="tag warn">E-mail inconnu</span>
				{/if}
				{#if contactPhone}
					<a class="btn" href="tel:{contactPhone.replace(/\s/g, '')}" onclick={() => { recChannel = 'tel'; draftOpened = true; }}>Appeler {contactPhone}</a>
				{:else}
					<span class="tag warn">Téléphone inconnu</span>
				{/if}
				<button class="btn" onclick={copy}>Copier le texte</button>
				<button class="btn ghost" onclick={rephrase} disabled={aiBusy}>{aiBusy ? 'Rédaction…' : 'Reformuler (IA)'}</button>
			</div>
			{#if aiMsg}<p class="small" role="status">{aiMsg}</p>{/if}
			{#if draftOpened}
				<form class="rec" onsubmit={record}>
					<p class="small"><strong>Le message est-il parti ?</strong> Le statut ne change que si vous enregistrez le contact.</p>
					<div class="row">
						<select bind:value={recChannel} aria-label="Canal"><option value="email">E-mail</option><option value="tel">Téléphone</option><option value="courrier">Courrier</option><option value="visite">Visite</option></select>
						<select bind:value={recOutcome} aria-label="Résultat"><option value="">Envoyé, sans réponse</option><option value="interesse">Intéressé</option><option value="refus">Refus</option></select>
						<button class="btn small primary" type="submit">Enregistrer le contact</button>
					</div>
				</form>
			{/if}
		{/if}
		{#if log.length}
			<h4>Historique</h4>
			<ul class="small">{#each log as l, i (i)}<li>{dateFr(l.at)} · {l.channel}{l.outcome ? ` · ${l.outcome}` : ''}</li>{/each}</ul>
		{/if}
	</section>
</article>

<style>
	.card {
		display: grid;
		gap: 0.75rem;
	}
	header {
		display: flex;
		gap: 0.5rem;
		align-items: start;
	}
	header h2 {
		font-size: var(--step-1);
		margin: 0;
	}
	.close {
		margin-left: auto;
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		margin: 0;
	}
	.two {
		display: grid;
		gap: 0.75rem;
	}
	.place {
		border-left: 4px solid var(--eau);
		padding-left: 0.75rem;
	}
	.buyer {
		border-left: 4px solid var(--ink);
		padding-left: 0.75rem;
	}
	h3 {
		font-size: 1.05rem;
		margin: 0.25rem 0 0.4rem;
	}
	h4 {
		margin: 0.6rem 0 0.3rem;
	}
	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.15rem 0.75rem;
		margin: 0.4rem 0;
		font-size: var(--step--1);
	}
	dt {
		color: var(--ink-3);
	}
	dd {
		margin: 0;
	}
	.check {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		font-weight: 500;
		margin-bottom: 0.6rem;
	}
	.rec {
		margin-top: 0.6rem;
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-s);
		padding: 0.6rem;
	}
	.rec select {
		width: auto;
	}
	.quick-contacts {
		margin: 0.35rem 0 0.55rem;
	}
</style>
