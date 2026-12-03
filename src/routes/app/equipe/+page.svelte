<script lang="ts">
	import { untrack } from 'svelte';
	import MoneyInput from '#lib/components/MoneyInput.svelte';
	import { formatEur } from '#lib/domain/money.ts';
	import { page } from '$app/state';

	// renfort: only partners and occasional help; equipe: everyone. Presentation only.
	const renfort = $derived(page.data.profile === 'renfort');

	type Person = { id: number; name: string; kind: string; is_owner: number; hourly_cost_cents: number | null; visit_rate_cents: number | null; coordination_min: number; paid_hours_week: number | null; can_drive: number; skills: string[]; email: string | null; active: number; occasional: number; hidden_by_switch: number | null };
	let t = $state.raw<null | { people: Person[]; access: { worker_id: number | null; role: string; email: string; revoked_at: string | null }[]; vehicles: { id: number; name: string; seats: number; cost_per_km_cents: number | null }[]; crews: { id: number; name: string; driver: number | null; members: number[]; vehicleId: number | null }[] }>(null);
	let form = $state<{ id: number | null; occasional: boolean; name: string; kind: string; hourly: number | null; rate: number | null; coord: number; paid: number | null; drive: boolean; skills: string }>({ id: null, occasional: false, name: '', kind: 'employee', hourly: null, rate: null, coord: 10, paid: null, drive: true, skills: '' });
	let veh = $state({ name: '', seats: 3, km: null as number | null });
	let crew = $state({ name: 'Binôme', driver: null as number | null, members: [] as number[], vehicle: null as number | null });
	let grant = $state<{ workerId: number; email: string; role: string } | null>(null);
	let secret = $state<{ email: string; password: string } | null>(null);
	let err = $state('');
	let msg = $state('');
	const KIND: Record<string, string> = { owner: 'Dirigeant', employee: 'Salarié', subcontractor: 'Partenaire (sous-traitant)' };
	const ROLE: Record<string, string> = { owner: 'dirigeant', planner: 'planificateur', employee: 'salarié', subcontractor: 'partenaire' };

	async function load() {
		t = await (await fetch('/api/team')).json();
	}
	$effect(() => {
		untrack(load);
	});
	async function post(url: string, payload: unknown) {
		err = '';
		msg = '';
		const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
		const j = await r.json().catch(() => ({}));
		if (!r.ok) {
			err = j.message ?? 'Action impossible';
			return null;
		}
		await load();
		return j;
	}
	async function savePerson(e: SubmitEvent) {
		e.preventDefault();
		const j = await post('/api/team', { kind: 'person', id: form.id, person: { name: form.name, kind: form.kind, occasional: renfort ? form.kind === 'employee' : form.occasional, hourly_cost_cents: form.hourly, visit_rate_cents: form.rate, coordination_min: Number(form.coord), paid_hours_week: form.paid, can_drive: form.drive, skills: form.skills.split(',').map((s) => s.trim()).filter(Boolean) } });
		if (j) {
			msg = 'Fiche enregistrée.';
			form = { id: null, occasional: false, name: '', kind: 'employee', hourly: null, rate: null, coord: 10, paid: null, drive: true, skills: '' };
		}
	}
	function edit(p: Person) {
		form = { id: p.id, occasional: !!p.occasional, name: p.name, kind: p.kind, hourly: p.hourly_cost_cents, rate: p.visit_rate_cents, coord: p.coordination_min, paid: p.paid_hours_week, drive: !!p.can_drive, skills: p.skills.join(', ') };
	}
	async function doGrant() {
		if (!grant) return;
		const j = await post('/api/team/access', { action: 'grant', workerId: grant.workerId, role: grant.role, email: grant.email });
		if (j) {
			secret = { email: j.email, password: j.password };
			grant = null;
		}
	}
	const access = (id: number) => t?.access.find((a) => a.worker_id === id && !a.revoked_at);
</script>

<svelte:head><title>{renfort ? 'Partenaires et renforts' : 'Équipe'} · Prediclean</title></svelte:head>

{#if renfort}
	<h1>Partenaires et renforts</h1>
	<p class="muted lead">Les partenaires à qui vous confiez des passages et les personnes que vous embauchez ponctuellement : comment vous les payez, et leurs accès. Chacun ne voit que ce qui le concerne.</p>
{:else}
	<h1>Équipe et partenaires</h1>
	<p class="muted lead">Les personnes qui font les passages, leurs coûts, les véhicules et les équipes qui roulent ensemble. Les accès sont créés par vous et peuvent être retirés à tout moment ; chacun ne voit que ce qui le concerne.</p>
{/if}
{#if err}<p class="notice danger" role="alert">{err}</p>{/if}
{#if msg}<p class="notice ok" role="status">{msg}</p>{/if}
{#if secret}
	<div class="notice warn" role="alert">
		<p><strong>Accès créé pour {secret.email}.</strong> Mot de passe à transmettre en main propre (il ne sera plus affiché) : <code class="pw">{secret.password}</code></p>
		<button class="btn small" onclick={() => (secret = null)}>C’est noté</button>
	</div>
{/if}

{#if t}
	<section class="panel">
		<h2>Personnes</h2>
		<div class="scroll">
			<table class="data">
				<thead><tr><th>Nom</th><th>Type</th><th class="r">Coût</th><th class="r">Heures payées</th><th>Conduit</th><th>Compétences</th><th>Accès</th><th></th></tr></thead>
				<tbody>
					{#each t.people.filter((p) => !p.hidden_by_switch && (!renfort || p.is_owner || p.kind === 'subcontractor' || p.occasional)) as p (p.id)}
						<tr class:inactive={!p.active}>
							<td>{p.name}</td>
							<td>{p.kind === 'employee' && p.occasional ? 'Renfort ponctuel' : (KIND[p.kind] ?? p.kind)}</td>
							<td class="r num">{p.kind === 'subcontractor' ? (p.visit_rate_cents ? `${formatEur(p.visit_rate_cents)} / passage` : '–') : p.hourly_cost_cents ? `${formatEur(p.hourly_cost_cents)} / h` : '–'}</td>
							<td class="r num">{p.paid_hours_week ?? '–'}</td>
							<td>{p.can_drive ? 'oui' : 'non'}</td>
							<td>{p.skills.join(', ')}</td>
							<td>
								{#if p.is_owner}vous{:else if access(p.id)}{ROLE[access(p.id)!.role]} <button class="btn small ghost" onclick={() => post('/api/team/access', { action: 'revoke', workerId: p.id })}>retirer</button>
								{:else}<button class="btn small ghost" onclick={() => (grant = { workerId: p.id, email: p.email ?? '', role: p.kind === 'subcontractor' ? 'subcontractor' : 'employee' })}>donner un accès</button>{/if}
							</td>
							<td>{#if !p.is_owner}<button class="btn small ghost" onclick={() => edit(p)}>modifier</button>{/if}</td>
						</tr>
						{#if grant?.workerId === p.id}
							<tr><td colspan="8">
								<div class="row">
									<div class="field"><label for="g-e">E-mail de connexion</label><input id="g-e" type="email" bind:value={grant.email} /></div>
									<div class="field"><label for="g-r">Rôle</label>
										<select id="g-r" bind:value={grant.role}>
											{#if p.kind === 'subcontractor'}<option value="subcontractor">Partenaire : ses offres et missions</option>
											{:else}<option value="employee">Salarié : ses passages, accès, tâches</option><option value="planner">Planificateur : plannings, affectations</option>{/if}
										</select>
									</div>
									<button class="btn primary small" onclick={doGrant}>Créer l’accès</button>
									<button class="btn small" onclick={() => (grant = null)}>Annuler</button>
								</div>
							</td></tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
		<form class="add" onsubmit={savePerson}>
			<h3>{form.id ? 'Modifier' : 'Ajouter'} une personne</h3>
			<div class="grid-2">
				<div class="field"><label for="p-n">Nom</label><input id="p-n" type="text" required bind:value={form.name} /></div>
				<div class="field"><label for="p-k">Type</label><select id="p-k" bind:value={form.kind}><option value="employee">{renfort ? 'Renfort ponctuel (salarié)' : 'Salarié'}</option><option value="subcontractor">Partenaire (sous-traitant)</option></select></div>
				{#if form.kind === 'employee'}
					<MoneyInput id="p-h" label="Coût horaire chargé" unit="€ / h" bind:cents={form.hourly} hint="Salaire + charges patronales, par heure payée" />
					<div class="field"><label for="p-ph">Heures payées par semaine</label><input id="p-ph" type="number" min="0" max="48" step="0.5" bind:value={form.paid} /></div>
					<label class="check"><input type="checkbox" bind:checked={form.drive} /> Peut conduire</label>
				{:else}
					<MoneyInput id="p-r" label="Prix tout compris par passage" bind:cents={form.rate} />
					<div class="field"><label for="p-c">Votre temps de coordination par passage</label><div class="unit-input"><input id="p-c" type="number" min="0" bind:value={form.coord} /><span class="unit">min</span></div></div>
				{/if}
				<div class="field"><label for="p-s">Compétences (séparées par des virgules)</label><input id="p-s" type="text" bind:value={form.skills} placeholder="vitrerie, monobrosse" /></div>
			</div>
			<button class="btn primary" type="submit">Enregistrer</button>
		</form>
		<p class="small muted">Les horaires de chacun se règlent dans <a href="/app/planning/disponibilites">Planning → Disponibilités</a>.</p>
	</section>

	<div class="two">
		<section class="panel">
			<h2>Véhicules</h2>
			<ul class="small">{#each t.vehicles as v (v.id)}<li>{v.name} — {v.seats} places{v.cost_per_km_cents ? `, ${(v.cost_per_km_cents / 100).toLocaleString('fr-FR')} €/km` : ''}</li>{/each}</ul>
			<form class="row" onsubmit={(e) => { e.preventDefault(); post('/api/team', { kind: 'vehicle', vehicle: { name: veh.name, seats: Number(veh.seats), cost_per_km_cents: veh.km } }); }}>
				<div class="field"><label for="v-n">Nom</label><input id="v-n" type="text" required bind:value={veh.name} /></div>
				<div class="field"><label for="v-s">Places</label><input id="v-s" type="number" min="1" max="9" bind:value={veh.seats} /></div>
				<button class="btn" type="submit">Ajouter</button>
			</form>
		</section>
		<section class="panel">
			<h2>Équipes (qui roulent ensemble)</h2>
			<ul class="small">{#each t.crews as c (c.id)}<li>{c.name} : {c.members.map((m) => t!.people.find((p) => p.id === m)?.name).join(', ')} — conduit par {t.people.find((p) => p.id === c.driver)?.name ?? '?'}</li>{/each}</ul>
			<form onsubmit={(e) => { e.preventDefault(); post('/api/team', { kind: 'crew', crew: { name: crew.name, driver_worker_id: crew.driver, members: crew.members, vehicle_id: crew.vehicle } }); }}>
				<div class="field"><label for="c-n">Nom</label><input id="c-n" type="text" bind:value={crew.name} /></div>
				<fieldset class="mem"><legend class="small">Membres</legend>{#each t.people.filter((p) => p.kind !== 'subcontractor') as p (p.id)}<label><input type="checkbox" value={p.id} bind:group={crew.members} /> {p.name}</label>{/each}</fieldset>
				<div class="grid-2">
					<div class="field"><label for="c-d">Conducteur</label><select id="c-d" bind:value={crew.driver}>{#each t.people.filter((p) => crew.members.includes(p.id) && p.can_drive) as p (p.id)}<option value={p.id}>{p.name}</option>{/each}</select></div>
					<div class="field"><label for="c-v">Véhicule</label><select id="c-v" bind:value={crew.vehicle}><option value={null}>—</option>{#each t.vehicles as v (v.id)}<option value={v.id}>{v.name}</option>{/each}</select></div>
				</div>
				<button class="btn" type="submit">Créer l’équipe</button>
				<p class="small muted">Deux personnes ne divisent pas automatiquement le temps par deux : la durée d’un passage confié à une équipe est celle que vous indiquez pour l’équipe, et chaque membre est compté pour tout le trajet.</p>
			</form>
		</section>
	</div>
{/if}

<style>
	.lead {
		max-width: 72ch;
	}
	.scroll {
		overflow-x: auto;
	}
	.add {
		border: 1px dashed var(--line-strong);
		border-radius: var(--radius-m);
		padding: 0.8rem;
		margin-top: 0.8rem;
	}
	.two {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
		gap: 1rem;
		margin-top: 1rem;
	}
	.check,
	.mem label {
		display: flex;
		gap: 0.4rem;
		align-items: center;
		font-weight: 500;
	}
	.mem {
		border: 0;
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
	}
	.pw {
		font-size: var(--step-1);
		background: var(--surface);
		padding: 0.1rem 0.4rem;
	}
	tr.inactive td {
		opacity: 0.5;
	}
	.row {
		align-items: end;
	}
</style>
