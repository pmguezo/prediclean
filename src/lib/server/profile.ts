// Business profile: current value, effective-dated history, and the reviewed switch.
// A switch never deletes anything: people and crews the new profile does not use are archived with
// a pointer to the switch, their future visits are reassigned or kept, and a switch back restores them.
import { all, one, run, tx } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { audit, changeTerms, termAt, termsByContract } from './terms.ts';
import { plannedVisits } from './round.ts';
import { ownerWorker } from './workspace.ts';
import { addDays, isValidDate, todayParis, type ISODate } from '#lib/domain/dates.ts';
import { PROFILES, isProfile, profileDelta, type BusinessProfile } from '#lib/domain/profiles.ts';

export type ProfileStatus = 'unset' | 'proposed' | 'confirmed';

export interface ProfileState {
	profile: BusinessProfile | null;
	status: ProfileStatus;
	reason: string | null;
}

export function profileState(b: number): ProfileState {
	const r = one<{ profile: string | null; profile_status: ProfileStatus; profile_reason: string | null }>(`SELECT profile, profile_status, profile_reason FROM business WHERE id = ?`, b);
	return { profile: r && isProfile(r.profile) ? r.profile : null, status: r?.profile_status ?? 'unset', reason: r?.profile_reason ?? null };
}

/** The profile used for presentation now; an unset profile reads as solo until onboarding asks. */
export function currentProfile(b: number): BusinessProfile {
	return profileState(b).profile ?? 'solo';
}

/** The profile in force on a date (effective-dated history, falling back to the current value). */
export function profileAt(b: number, date: ISODate): BusinessProfile {
	const v = one<{ profile: string }>(`SELECT profile FROM profile_version WHERE business_id = ? AND effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1`, b, date);
	return v && isProfile(v.profile) ? v.profile : currentProfile(b);
}

export function profileHistory(b: number) {
	return all<{ id: number; effective_from: string; profile: BusinessProfile; source: string; reason: string | null; created_at: string }>(
		`SELECT id, effective_from, profile, source, reason, created_at FROM profile_version WHERE business_id = ? ORDER BY effective_from, id`,
		b
	);
}

/** Set the profile without a switch review: first choice at onboarding, or confirming the migration's proposal. */
export function setInitialProfile(b: number, p: BusinessProfile, opts: { source: 'onboarding' | 'confirmation'; actor?: string | null }) {
	if (!isProfile(p)) throw new ValidationError('Profil inconnu.');
	const st = profileState(b);
	if (st.status === 'confirmed' && profileHistory(b).length) throw new ValidationError('Le profil est déjà choisi : utilisez le changement de profil dans les réglages.');
	tx(() => {
		run(`UPDATE business SET profile = ?, profile_status = 'confirmed', profile_reason = NULL WHERE id = ?`, p, b);
		// it describes the business as it has always been, so it applies to the whole history
		run(`INSERT INTO profile_version (business_id, effective_from, profile, source, actor) VALUES (?, '2000-01-01', ?, ?, ?)`, b, p, opts.source, opts.actor ?? null);
		audit(b, { entity: 'business', entityId: b, action: 'profile_set', new: { profile: p, source: opts.source }, actor: opts.actor });
	});
	return profileState(b);
}

// ------------------------------------------------------------------ the reviewed switch

export type PersonAction = 'keep' | 'occasional' | 'partner' | 'archive_reassign' | 'archive_unassigned' | 'restore';

export interface SwitchItem {
	key: string;
	kind: 'person' | 'crew' | 'restore' | 'need';
	label: string;
	detail: string;
	/** future visits (next 8 weeks) involved */
	futureVisits: number;
	options: { id: PersonAction; label: string; leavesOrphans?: boolean }[];
	default: PersonAction;
	workerId?: number;
	crewId?: number;
	versionId?: number;
}

export interface SwitchPlan {
	from: BusinessProfile;
	to: BusinessProfile;
	effectiveFrom: ISODate;
	adds: string[];
	hides: string[];
	needs: string[];
	items: SwitchItem[];
	/** future visits that would have nobody with the default choices (should be 0) */
	orphansWithDefaults: number;
	keeps: string[];
}

const HORIZON_DAYS = 56;

interface WorkerRow {
	id: number;
	name: string;
	kind: 'owner' | 'employee' | 'subcontractor';
	occasional: number;
	active: number;
	hidden_by_switch: number | null;
}

function futureLoad(b: number, from: ISODate) {
	const vs = plannedVisits(b, from, addDays(from, HORIZON_DAYS - 1)).filter((v) => !v.visit || v.visit.status === 'planned');
	const byWorker = new Map<number, number>();
	const byCrew = new Map<number, number>();
	for (const v of vs) {
		if (v.crewId) byCrew.set(v.crewId, (byCrew.get(v.crewId) ?? 0) + 1);
		else if (v.workerId) byWorker.set(v.workerId, (byWorker.get(v.workerId) ?? 0) + 1);
	}
	return { byWorker, byCrew };
}

const n = (k: number, one: string, many: string) => `${k} ${k > 1 ? many : one}`;

export function planSwitch(b: number, to: BusinessProfile, effectiveFrom: ISODate = todayParis()): SwitchPlan {
	if (!isProfile(to)) throw new ValidationError('Profil inconnu.');
	if (!isValidDate(effectiveFrom)) throw new ValidationError('Date d’effet invalide.');
	const from = currentProfile(b);
	const delta = profileDelta(from, to);
	const people = all<WorkerRow>(`SELECT id, name, kind, occasional, active, hidden_by_switch FROM worker WHERE business_id = ? AND kind != 'owner'`, b);
	const crews = all<{ id: number; name: string; active: number; hidden_by_switch: number | null }>(`SELECT id, name, active, hidden_by_switch FROM crew WHERE business_id = ?`, b);
	const load = futureLoad(b, effectiveFrom);
	const items: SwitchItem[] = [];
	const keeps: string[] = [];

	const activePeople = people.filter((p) => p.active);
	const employees = activePeople.filter((p) => p.kind === 'employee');
	const partners = activePeople.filter((p) => p.kind === 'subcontractor');

	if (to === 'solo') {
		for (const p of activePeople) {
			const fv = load.byWorker.get(p.id) ?? 0;
			items.push({
				key: `person:${p.id}`,
				kind: 'person',
				workerId: p.id,
				label: p.name,
				detail: `${p.kind === 'subcontractor' ? 'Partenaire' : p.occasional ? 'Renfort ponctuel' : 'Salarié'}${fv ? ` · ${n(fv, 'passage prévu', 'passages prévus')} dans les 8 semaines` : ' · aucun passage prévu'}`,
				futureVisits: fv,
				options: [
					{ id: 'archive_reassign', label: fv ? 'Archiver et me réattribuer ses passages' : 'Archiver (rien n’est supprimé)' },
					{ id: 'archive_unassigned', label: 'Archiver et laisser ses passages sans personne', leavesOrphans: fv > 0 }
				],
				default: 'archive_reassign'
			});
		}
		for (const c of crews.filter((c) => c.active)) {
			const fv = load.byCrew.get(c.id) ?? 0;
			items.push({
				key: `crew:${c.id}`,
				kind: 'crew',
				crewId: c.id,
				label: c.name,
				detail: fv ? `Équipe · ${n(fv, 'passage prévu', 'passages prévus')} dans les 8 semaines` : 'Équipe · aucun passage prévu',
				futureVisits: fv,
				options: [
					{ id: 'archive_reassign', label: fv ? 'Archiver et me réattribuer ses passages' : 'Archiver' },
					{ id: 'archive_unassigned', label: 'Archiver et laisser ses passages sans personne', leavesOrphans: fv > 0 }
				],
				default: 'archive_reassign'
			});
		}
	} else if (to === 'renfort') {
		for (const p of employees.filter((e) => !e.occasional)) {
			const fv = load.byWorker.get(p.id) ?? 0;
			items.push({
				key: `person:${p.id}`,
				kind: 'person',
				workerId: p.id,
				label: p.name,
				detail: `Salarié${fv ? ` · ${n(fv, 'passage prévu', 'passages prévus')} dans les 8 semaines` : ''}`,
				futureVisits: fv,
				options: [
					{ id: 'occasional', label: 'Le garder comme renfort ponctuel (ses passages ne bougent pas)' },
					{ id: 'partner', label: 'Le convertir en partenaire (sous-traitant)' },
					{ id: 'archive_reassign', label: fv ? 'Archiver et me réattribuer ses passages' : 'Archiver' }
				],
				default: 'occasional'
			});
		}
		for (const c of crews.filter((c) => c.active)) keeps.push(`L’équipe « ${c.name} » reste utilisable pour planifier vos renforts.`);
		for (const p of partners) keeps.push(`${p.name} reste votre partenaire.`);
	} else {
		for (const p of employees.filter((e) => e.occasional)) keeps.push(`${p.name} reste dans l’équipe (marqué renfort ponctuel).`);
		for (const p of partners) keeps.push(`${p.name} reste votre partenaire : les offres de passages restent disponibles.`);
	}

	// people or crews archived by an earlier switch that the new profile can show again
	if (to !== 'solo') {
		const versions = new Map<number, { people: WorkerRow[]; crews: typeof crews }>();
		for (const p of people.filter((p) => !p.active && p.hidden_by_switch)) {
			const v = versions.get(p.hidden_by_switch!) ?? { people: [], crews: [] };
			v.people.push(p);
			versions.set(p.hidden_by_switch!, v);
		}
		for (const c of crews.filter((c) => !c.active && c.hidden_by_switch)) {
			const v = versions.get(c.hidden_by_switch!) ?? { people: [], crews: [] };
			v.crews.push(c);
			versions.set(c.hidden_by_switch!, v);
		}
		for (const [vid, v] of versions) {
			const at = one<{ effective_from: string; resolution: string | null }>(`SELECT effective_from, resolution FROM profile_version WHERE id = ?`, vid);
			const res = at?.resolution ? (JSON.parse(at.resolution) as Resolution) : null;
			const moved = res?.reassigned.length ?? 0;
			items.push({
				key: `restore:${vid}`,
				kind: 'restore',
				versionId: vid,
				label: `Retrouver ${[...v.people.map((p) => p.name), ...v.crews.map((c) => `l’équipe ${c.name}`)].join(', ')}`,
				detail: `Archivés lors du passage au profil « ${PROFILES.solo.short} » le ${at?.effective_from ?? '?'}${moved ? `, avec ${n(moved, 'contrat à leur rendre', 'contrats à leur rendre')} à partir du ${effectiveFrom}` : ''}.`,
				futureVisits: 0,
				options: [
					{ id: 'restore', label: moved ? 'Les réactiver et leur rendre leurs passages' : 'Les réactiver' },
					{ id: 'keep', label: 'Les laisser archivés' }
				],
				default: 'restore'
			});
		}
	}

	if (to === 'equipe' && employees.length === 0) items.push({ key: 'need:people', kind: 'need', label: 'Ajoutez votre première personne', detail: 'Depuis Équipe, une par une, ou en important un tableau.', futureVisits: 0, options: [], default: 'keep' });
	if (to === 'renfort' && partners.length === 0 && employees.length === 0)
		items.push({ key: 'need:partner', kind: 'need', label: 'Ajoutez un partenaire ou un renfort ponctuel', detail: 'Depuis « Partenaires et renforts » : son nom et comment vous le payez (prix par passage ou coût horaire).', futureVisits: 0, options: [], default: 'keep' });

	const orphans = items.reduce((t, i) => t + (i.options.find((o) => o.id === i.default)?.leavesOrphans ? i.futureVisits : 0), 0);
	return { from, to, effectiveFrom, adds: delta.adds, hides: delta.hides, needs: delta.needs, items, orphansWithDefaults: orphans, keeps };
}

interface Resolution {
	archivedWorkers: number[];
	archivedCrews: number[];
	converted: { workerId: number; from: string; to: string; occasional: number }[];
	/** contracts whose assignment moved to the owner: what they had before */
	reassigned: { contractId: number; workerId: number | null; crewId: number | null }[];
	/** one-off visit assignments moved to the owner */
	visits: { visitId: number; workerId: number | null; crewId: number | null }[];
	restoredFrom: number[];
}

export interface SwitchChoice {
	key: string;
	action: PersonAction;
}

export function applySwitch(
	b: number,
	to: BusinessProfile,
	choices: SwitchChoice[],
	opts: { effectiveFrom?: ISODate; actor?: string | null; acceptOrphans?: boolean } = {}
) {
	const from = opts.effectiveFrom ?? todayParis();
	const plan = planSwitch(b, to, from);
	if (plan.from === to && profileState(b).status === 'confirmed') throw new ValidationError('C’est déjà votre profil.');
	const pick = new Map(choices.map((c) => [c.key, c.action]));
	const chosen = plan.items.map((i) => {
		const a = pick.get(i.key) ?? i.default;
		if (i.options.length && !i.options.some((o) => o.id === a)) throw new ValidationError(`Choix impossible pour ${i.label}.`);
		return { item: i, action: a };
	});
	const orphans = chosen.reduce((t, c) => t + (c.item.options.find((o) => o.id === c.action)?.leavesOrphans ? c.item.futureVisits : 0), 0);
	if (orphans > 0 && !opts.acceptOrphans)
		throw new ValidationError(`${n(orphans, 'passage prévu se retrouverait', 'passages prévus se retrouveraient')} sans personne pour le faire. Choisissez « me réattribuer ses passages » ou confirmez en connaissance de cause.`, 'orphans');

	return tx(() => {
		const vid = Number(run(`INSERT INTO profile_version (business_id, effective_from, profile, source, reason, actor) VALUES (?, ?, ?, 'switch', ?, ?)`, b, from, to, `Changement de profil : ${PROFILES[plan.from].short} → ${PROFILES[to].short}`, opts.actor ?? null).lastInsertRowid);
		const res: Resolution = { archivedWorkers: [], archivedCrews: [], converted: [], reassigned: [], visits: [], restoredFrom: [] };
		const owner = ownerWorker(b).id;
		const reassignTo = (match: { workerIds: number[]; crewIds: number[] }) => {
			const ids = all<{ id: number }>(`SELECT id FROM contract WHERE business_id = ? AND scenario_id IS NULL AND (end_date IS NULL OR end_date >= ?)`, b, from).map((r) => r.id);
			const terms = termsByContract(ids);
			for (const id of ids) {
				const list = terms.get(id) ?? [];
				// the term in force at the date and any later ones
				const relevant = [termAt(list, from), ...list.filter((t) => t.effective_from > from)].filter(Boolean);
				const hit = relevant.find((t) => (t!.crew_id && match.crewIds.includes(t!.crew_id)) || (!t!.crew_id && t!.worker_id && match.workerIds.includes(t!.worker_id)));
				if (!hit) continue;
				res.reassigned.push({ contractId: id, workerId: hit.worker_id ?? null, crewId: hit.crew_id ?? null });
				changeTerms(b, id, { worker_id: owner, crew_id: null }, { effectiveFrom: from, source: 'profil', reason: 'Changement de profil : passages réattribués au dirigeant', actor: opts.actor });
				// later versions that still name the archived resource
				for (const t of list.filter((t) => t.effective_from > from)) {
					if ((t.crew_id && match.crewIds.includes(t.crew_id)) || (!t.crew_id && t.worker_id && match.workerIds.includes(t.worker_id)))
						run(`UPDATE contract_term SET worker_id = ?, crew_id = NULL WHERE id = ?`, owner, t.id);
				}
				run(`UPDATE contract SET worker_id = ? WHERE id = ? AND (worker_id IS NULL OR worker_id IN (${match.workerIds.map(() => '?').join(',') || 'NULL'}))`, owner, id, ...match.workerIds);
			}
			const vs = all<{ id: number; worker_id: number | null; crew_id: number | null }>(
				`SELECT id, worker_id, crew_id FROM visit WHERE business_id = ? AND date >= ? AND status = 'planned' AND (worker_id IN (${match.workerIds.map(() => '?').join(',') || 'NULL'}) OR crew_id IN (${match.crewIds.map(() => '?').join(',') || 'NULL'}))`,
				b, from, ...match.workerIds, ...match.crewIds
			);
			for (const v of vs) {
				res.visits.push({ visitId: v.id, workerId: v.worker_id, crewId: v.crew_id });
				run(`UPDATE visit SET worker_id = ?, crew_id = NULL WHERE id = ?`, owner, v.id);
			}
		};

		const reassignWorkers: number[] = [];
		const reassignCrews: number[] = [];
		for (const { item, action } of chosen) {
			if (item.kind === 'person' && item.workerId) {
				const w = item.workerId;
				const cur = one<WorkerRow>(`SELECT id, name, kind, occasional, active, hidden_by_switch FROM worker WHERE id = ? AND business_id = ?`, w, b)!;
				if (action === 'archive_reassign' || action === 'archive_unassigned') {
					run(`UPDATE worker SET active = 0, hidden_by_switch = ? WHERE id = ?`, vid, w);
					res.archivedWorkers.push(w);
					if (action === 'archive_reassign') reassignWorkers.push(w);
				} else if (action === 'occasional') {
					res.converted.push({ workerId: w, from: cur.kind, to: 'employee', occasional: cur.occasional });
					run(`UPDATE worker SET occasional = 1 WHERE id = ?`, w);
				} else if (action === 'partner') {
					res.converted.push({ workerId: w, from: cur.kind, to: 'subcontractor', occasional: cur.occasional });
					run(`UPDATE worker SET kind = 'subcontractor' WHERE id = ?`, w);
				}
			} else if (item.kind === 'crew' && item.crewId) {
				if (action === 'archive_reassign' || action === 'archive_unassigned') {
					run(`UPDATE crew SET active = 0, hidden_by_switch = ? WHERE id = ?`, vid, item.crewId);
					res.archivedCrews.push(item.crewId);
					if (action === 'archive_reassign') reassignCrews.push(item.crewId);
				}
			} else if (item.kind === 'restore' && item.versionId && action === 'restore') {
				const prev = one<{ resolution: string | null }>(`SELECT resolution FROM profile_version WHERE id = ? AND business_id = ?`, item.versionId, b);
				const r = prev?.resolution ? (JSON.parse(prev.resolution) as Resolution) : null;
				run(`UPDATE worker SET active = 1, hidden_by_switch = NULL WHERE business_id = ? AND hidden_by_switch = ?`, b, item.versionId);
				run(`UPDATE crew SET active = 1, hidden_by_switch = NULL WHERE business_id = ? AND hidden_by_switch = ?`, b, item.versionId);
				for (const c of r?.reassigned ?? []) {
					const exists = one(`SELECT 1 FROM contract WHERE id = ? AND business_id = ? AND (end_date IS NULL OR end_date >= ?)`, c.contractId, b, from);
					if (exists) changeTerms(b, c.contractId, { worker_id: c.workerId, crew_id: c.crewId }, { effectiveFrom: from, source: 'profil', reason: 'Changement de profil : passages rendus', actor: opts.actor });
				}
				for (const v of r?.visits ?? []) run(`UPDATE visit SET worker_id = ?, crew_id = ? WHERE id = ? AND business_id = ? AND date >= ? AND status = 'planned'`, v.workerId, v.crewId, v.visitId, b, from);
				res.restoredFrom.push(item.versionId);
			}
		}
		if (reassignWorkers.length || reassignCrews.length) reassignTo({ workerIds: reassignWorkers, crewIds: reassignCrews });
		run(`UPDATE profile_version SET resolution = ? WHERE id = ?`, JSON.stringify(res), vid);
		run(`UPDATE business SET profile = ?, profile_status = 'confirmed', profile_reason = NULL WHERE id = ?`, to, b);
		audit(b, { entity: 'business', entityId: b, action: 'profile_switch', effectiveDate: from, old: { profile: plan.from }, new: { profile: to, resolution: res }, actor: opts.actor });
		return { versionId: vid, resolution: res, profile: to };
	});
}
