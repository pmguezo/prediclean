// People, vehicles, crews, owner-provisioned access, assignments, subcontract offers and
// replacement proposals. Every write is scoped by business; roles are enforced in hooks.server.ts
// and again here where a person acts on their own records.
import crypto from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { all, one, run, tx } from './db/index.ts';
import { ValidationError, ConflictError } from './errors.ts';
import { audit } from './terms.ts';
import { plannedVisits } from './round.ts';
import { routeDays, workersOf, crewsOf } from './ledger.ts';
import { availabilityFor } from './round.ts';
import { getSettings } from './settings.ts';
import { travelFn } from './geo/travel.ts';
import { addDays, isValidDate, todayParis, type ISODate } from '#lib/domain/dates.ts';
import { LABOUR_RULES } from '#lib/domain/legal.ts';

export type Role = 'owner' | 'planner' | 'employee' | 'subcontractor';

// ------------------------------------------------------------ people, vehicles, crews

export interface PersonInput {
	name: string;
	kind: 'employee' | 'subcontractor' | 'owner';
	hourly_cost_cents?: number | null;
	visit_rate_cents?: number | null;
	coordination_min?: number;
	paid_hours_week?: number | null;
	can_drive?: boolean;
	skills?: string[];
	email?: string | null;
	phone?: string | null;
	base?: { label: string; lat: number; lng: number } | null;
	vehicle_id?: number | null;
	active?: boolean;
	/** hired for occasional work (renfort profile) */
	occasional?: boolean;
}

function cleanPerson(p: PersonInput) {
	if (!p.name?.trim()) throw new ValidationError('Nom manquant.');
	if (!['employee', 'subcontractor', 'owner'].includes(p.kind)) throw new ValidationError('Type de personne inconnu.');
	const n = (v: unknown, lo: number, hi: number, label: string) => {
		if (v === null || v === undefined || v === '') return null;
		const x = Number(v);
		if (!Number.isFinite(x) || x < lo || x > hi) throw new ValidationError(`${label} invalide.`);
		return x;
	};
	return {
		name: p.name.trim().slice(0, 80),
		kind: p.kind,
		hourly: n(p.hourly_cost_cents, 0, 50000, 'Coût horaire'),
		rate: n(p.visit_rate_cents, 0, 500000, 'Prix par passage'),
		coord: Math.round(n(p.coordination_min, 0, 240, 'Coordination') ?? 0),
		paid: n(p.paid_hours_week, 0, 48, 'Heures payées'),
		drive: p.can_drive === false ? 0 : 1,
		skills: JSON.stringify((p.skills ?? []).map((s) => String(s).slice(0, 40)).slice(0, 20)),
		email: p.email?.trim().slice(0, 200) || null,
		phone: p.phone?.trim().slice(0, 40) || null,
		occasional: p.kind === 'employee' && p.occasional ? 1 : 0
	};
}

export function addPerson(b: number, p: PersonInput) {
	const c = cleanPerson(p);
	if (c.kind === 'owner') throw new ValidationError('Le dirigeant existe déjà.');
	return run(
		`INSERT INTO worker (business_id, name, is_owner, kind, hourly_cost_cents, visit_rate_cents, coordination_min, paid_hours_week, can_drive, skills, email, phone, base_label, base_lat, base_lng, vehicle_id, active, occasional)
		 VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
		b, c.name, c.kind, c.hourly, c.rate, c.coord, c.paid, c.drive, c.skills, c.email, c.phone, p.base?.label ?? null, p.base?.lat ?? null, p.base?.lng ?? null, p.vehicle_id ?? null, c.occasional
	).lastInsertRowid as number;
}

export function updatePerson(b: number, id: number, p: PersonInput) {
	const cur = one<{ kind: string }>(`SELECT kind FROM worker WHERE id = ? AND business_id = ?`, id, b);
	if (!cur) throw new ValidationError('Personne introuvable.');
	const c = cleanPerson({ ...p, kind: cur.kind === 'owner' ? 'owner' : p.kind });
	run(
		`UPDATE worker SET name = ?, kind = ?, hourly_cost_cents = ?, visit_rate_cents = ?, coordination_min = ?, paid_hours_week = ?, can_drive = ?, skills = ?, email = ?, phone = ?,
		   base_label = ?, base_lat = ?, base_lng = ?, vehicle_id = ?, active = ?, occasional = ? WHERE id = ? AND business_id = ?`,
		c.name, c.kind, c.hourly, c.rate, c.coord, c.paid, c.drive, c.skills, c.email, c.phone, p.base?.label ?? null, p.base?.lat ?? null, p.base?.lng ?? null, p.vehicle_id ?? null,
		p.active === false ? 0 : 1, c.occasional, id, b
	);
}

export function team(b: number) {
	const people = all<{ id: number; name: string; kind: string; is_owner: number; hourly_cost_cents: number | null; visit_rate_cents: number | null; coordination_min: number; paid_hours_week: number | null; can_drive: number; skills: string; email: string | null; phone: string | null; base_label: string | null; base_lat: number | null; base_lng: number | null; vehicle_id: number | null; active: number; occasional: number; hidden_by_switch: number | null }>(
		`SELECT occasional, hidden_by_switch, id, name, kind, is_owner, hourly_cost_cents, visit_rate_cents, coordination_min, paid_hours_week, can_drive, skills, email, phone, base_label, base_lat, base_lng, vehicle_id, active FROM worker WHERE business_id = ? ORDER BY is_owner DESC, kind, name`,
		b
	).map((p) => ({ ...p, skills: JSON.parse(p.skills || '[]') as string[] }));
	const access = all<{ worker_id: number | null; role: string; email: string; revoked_at: string | null }>(
		`SELECT m.worker_id, m.role, u.email, m.revoked_at FROM membership m JOIN "user" u ON u.id = m.user_id WHERE m.business_id = ?`,
		b
	);
	const vehicles = all<{ id: number; name: string; cost_per_km_cents: number | null; seats: number; active: number }>(`SELECT id, name, cost_per_km_cents, seats, active FROM vehicle WHERE business_id = ? ORDER BY name`, b);
	const crews = [...crewsOf(b).values()];
	return { people, access, vehicles, crews };
}

export function addVehicle(b: number, v: { name: string; cost_per_km_cents?: number | null; seats?: number }) {
	if (!v.name?.trim()) throw new ValidationError('Nom du véhicule manquant.');
	return run(`INSERT INTO vehicle (business_id, name, cost_per_km_cents, seats) VALUES (?, ?, ?, ?)`, b, v.name.trim().slice(0, 60), v.cost_per_km_cents ?? null, Math.max(1, Math.min(9, Math.round(v.seats ?? 2)))).lastInsertRowid as number;
}

export function saveCrew(b: number, c: { id?: number | null; name: string; vehicle_id?: number | null; driver_worker_id: number; members: number[]; meeting?: { label: string; lat: number; lng: number } | null }) {
	if (!c.name?.trim()) throw new ValidationError('Nom de l’équipe manquant.');
	const ws = workersOf(b);
	const members = [...new Set(c.members.map(Number))];
	if (members.length < 2) throw new ValidationError('Une équipe compte au moins deux personnes.');
	for (const m of members) if (!ws.has(m) || ws.get(m)!.kind === 'subcontractor') throw new ValidationError('Membre inconnu ou sous-traitant.');
	const driver = one<{ can_drive: number }>(`SELECT can_drive FROM worker WHERE id = ? AND business_id = ?`, c.driver_worker_id, b);
	if (!driver || !members.includes(c.driver_worker_id)) throw new ValidationError('Le conducteur doit faire partie de l’équipe.');
	if (!driver.can_drive) throw new ValidationError('Ce conducteur n’est pas autorisé à conduire.');
	if (c.vehicle_id) {
		const v = one<{ seats: number }>(`SELECT seats FROM vehicle WHERE id = ? AND business_id = ?`, c.vehicle_id, b);
		if (!v) throw new ValidationError('Véhicule introuvable.');
		if (v.seats < members.length) throw new ValidationError(`Le véhicule n’a que ${v.seats} places.`);
	}
	return tx(() => {
		let id = c.id ?? null;
		if (id) {
			if (!one(`SELECT 1 FROM crew WHERE id = ? AND business_id = ?`, id, b)) throw new ValidationError('Équipe introuvable.');
			run(`UPDATE crew SET name = ?, vehicle_id = ?, driver_worker_id = ?, meeting_label = ?, meeting_lat = ?, meeting_lng = ? WHERE id = ?`, c.name.trim(), c.vehicle_id ?? null, c.driver_worker_id, c.meeting?.label ?? null, c.meeting?.lat ?? null, c.meeting?.lng ?? null, id);
			run(`DELETE FROM crew_member WHERE crew_id = ?`, id);
		} else {
			id = run(
				`INSERT INTO crew (business_id, name, vehicle_id, driver_worker_id, meeting_label, meeting_lat, meeting_lng) VALUES (?, ?, ?, ?, ?, ?, ?)`,
				b, c.name.trim().slice(0, 60), c.vehicle_id ?? null, c.driver_worker_id, c.meeting?.label ?? null, c.meeting?.lat ?? null, c.meeting?.lng ?? null
			).lastInsertRowid as number;
		}
		for (const m of members) run(`INSERT INTO crew_member (crew_id, worker_id) VALUES (?, ?)`, id, m);
		return id;
	});
}

// ------------------------------------------------------------ owner-provisioned access

function generatePassword(): string {
	const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
	return Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('')).join('-');
}

/** Give a person access with a role. Returns a one-time password shown to the owner only. */
export async function grantAccess(b: number, workerId: number, role: Exclude<Role, 'owner'>, email: string, actor: string | null) {
	if (!['planner', 'employee', 'subcontractor'].includes(role)) throw new ValidationError('Rôle inconnu.');
	const e = email.trim().toLowerCase();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new ValidationError('Adresse e-mail invalide.');
	const w = one<{ id: number; name: string; kind: string }>(`SELECT id, name, kind FROM worker WHERE id = ? AND business_id = ?`, workerId, b);
	if (!w) throw new ValidationError('Personne introuvable.');
	if (w.kind === 'owner') throw new ValidationError('Le dirigeant a déjà son accès.');
	if (role === 'subcontractor' && w.kind !== 'subcontractor') throw new ValidationError('Le rôle sous-traitant est réservé aux partenaires.');
	if (role !== 'subcontractor' && w.kind === 'subcontractor') throw new ValidationError('Un partenaire n’a accès qu’à ses offres et missions.');
	const password = generatePassword();
	const hash = await hashPassword(password);
	return tx(() => {
		let user = one<{ id: string }>(`SELECT id FROM "user" WHERE email = ?`, e);
		const now = new Date().toISOString();
		if (user) {
			const other = one(`SELECT 1 FROM membership WHERE user_id = ? AND business_id != ? AND revoked_at IS NULL`, user.id, b);
			if (other) throw new ConflictError('Cette adresse a déjà un accès à un autre espace.');
			run(`UPDATE account SET password = ?, updatedAt = ? WHERE userId = ? AND providerId = 'credential'`, hash, now, user.id);
		} else {
			const id = crypto.randomUUID();
			run(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`, id, w.name, e, now, now);
			run(`INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, 'credential', ?, ?, ?, ?)`, crypto.randomUUID(), id, id, hash, now, now);
			user = { id };
		}
		run(
			`INSERT INTO membership (user_id, business_id, role, worker_id, created_at, revoked_at) VALUES (?, ?, ?, ?, datetime('now'), NULL)
			 ON CONFLICT(user_id, business_id) DO UPDATE SET role = excluded.role, worker_id = excluded.worker_id, revoked_at = NULL`,
			user.id, b, role, workerId
		);
		run(`DELETE FROM session WHERE userId = ?`, user.id);
		audit(b, { entity: 'access', entityId: workerId, action: 'granted', new: { role, email: e.replace(/^(.{2}).*@/, '$1***@') }, actor });
		return { email: e, password, role };
	});
}

export function revokeAccess(b: number, workerId: number, actor: string | null) {
	return tx(() => {
		const m = all<{ user_id: string }>(`SELECT user_id FROM membership WHERE business_id = ? AND worker_id = ? AND role != 'owner'`, b, workerId);
		for (const x of m) {
			run(`UPDATE membership SET revoked_at = datetime('now') WHERE user_id = ? AND business_id = ?`, x.user_id, b);
			run(`DELETE FROM session WHERE userId = ?`, x.user_id);
		}
		audit(b, { entity: 'access', entityId: workerId, action: 'revoked', actor });
		return { revoked: m.length };
	});
}

// ------------------------------------------------------------ assignment with validation

export interface AssignTarget {
	workerId?: number | null;
	crewId?: number | null;
}

/** Day routes for a date, optionally with one visit reassigned (preview). */
export function dayResources(b: number, date: ISODate, change?: { contractId: number; to: AssignTarget }) {
	let visits = plannedVisits(b, date, date);
	if (change) visits = visits.map((v) => (v.contract.id === change.contractId ? { ...v, workerId: change.to.crewId ? v.workerId : (change.to.workerId ?? null), crewId: change.to.crewId ?? null } : v));
	return routeDays(b, visits, null, travelFn(b));
}

/**
 * Reassign one visit to a person or a crew. Refused when it creates a new conflict (overlap,
 * unavailable member, missing skill) unless the owner explicitly forces it.
 */
export function assignVisit(b: number, contractId: number, date: ISODate, to: AssignTarget, opts: { force?: boolean; actor?: string | null } = {}) {
	if (!isValidDate(date)) throw new ValidationError('Date invalide.');
	const pv = plannedVisits(b, date, date).find((v) => v.contract.id === contractId);
	if (!pv) throw new ValidationError('Passage introuvable ce jour-là.');
	const ws = workersOf(b);
	if (to.workerId && !ws.has(to.workerId)) throw new ValidationError('Personne introuvable.');
	if (to.crewId && !crewsOf(b).has(to.crewId)) throw new ValidationError('Équipe introuvable.');
	const skill = pv.term.required_skill;
	if (skill && to.workerId && !(all<{ skills: string }>(`SELECT skills FROM worker WHERE id = ?`, to.workerId)[0]?.skills ?? '[]').includes(skill))
		throw new ValidationError(`Compétence requise : ${skill}.`);
	const before = dayResources(b, date);
	const after = dayResources(b, date, { contractId, to });
	const newConflicts = after.flatMap((d) => d.conflicts).filter((c) => !before.some((x) => x.conflicts.includes(c)));
	if (newConflicts.length && !opts.force) throw new ConflictError(`Affectation refusée : ${newConflicts[0]}`, { conflicts: newConflicts });
	return tx(() => {
		const row = one<{ id: number }>(`SELECT id FROM visit WHERE contract_id = ? AND date = ?`, contractId, date);
		if (row) run(`UPDATE visit SET worker_id = ?, crew_id = ? WHERE id = ?`, to.crewId ? null : (to.workerId ?? null), to.crewId ?? null, row.id);
		else run(`INSERT INTO visit (business_id, contract_id, date, worker_id, crew_id) VALUES (?, ?, ?, ?, ?)`, b, contractId, date, to.crewId ? null : (to.workerId ?? null), to.crewId ?? null);
		audit(b, { entity: 'visit', entityId: contractId, action: 'assigned', effectiveDate: date, new: to, reason: newConflicts.length ? `forcé malgré : ${newConflicts.join(' ; ')}` : null, actor: opts.actor });
		return { ok: true, conflicts: newConflicts };
	});
}

// ------------------------------------------------------------ subcontract offers

export function createOffer(b: number, o: { contractId: number; date: ISODate; workerId: number; priceCents?: number | null; message?: string | null }) {
	const w = one<{ kind: string; visit_rate_cents: number | null }>(`SELECT kind, visit_rate_cents FROM worker WHERE id = ? AND business_id = ?`, o.workerId, b);
	if (!w || w.kind !== 'subcontractor') throw new ValidationError('Une offre s’adresse à un partenaire sous-traitant.');
	if (!plannedVisits(b, o.date, o.date).some((v) => v.contract.id === o.contractId)) throw new ValidationError('Passage introuvable ce jour-là.');
	if (one(`SELECT 1 FROM offer WHERE contract_id = ? AND date = ? AND status = 'accepted'`, o.contractId, o.date)) throw new ConflictError('Ce passage est déjà accepté par un partenaire.');
	if (one(`SELECT 1 FROM offer WHERE contract_id = ? AND date = ? AND worker_id = ? AND status = 'pending'`, o.contractId, o.date, o.workerId)) throw new ConflictError('Une offre est déjà en attente pour ce partenaire.');
	return run(`INSERT INTO offer (business_id, contract_id, date, worker_id, price_cents, message) VALUES (?, ?, ?, ?, ?, ?)`, b, o.contractId, o.date, o.workerId, o.priceCents ?? w.visit_rate_cents, o.message?.slice(0, 500) ?? null).lastInsertRowid as number;
}

/** Partner accepts or declines. Acceptance is revalidated in one transaction; a second acceptance loses. */
export function respondOffer(b: number, offerId: number, workerId: number, accept: boolean, actor: string | null) {
	return tx(() => {
		const o = one<{ id: number; contract_id: number; date: string; worker_id: number; status: string }>(`SELECT id, contract_id, date, worker_id, status FROM offer WHERE id = ? AND business_id = ?`, offerId, b);
		if (!o || o.worker_id !== workerId) throw new ValidationError('Offre introuvable.');
		if (o.status !== 'pending') throw new ConflictError(o.status === 'accepted' ? 'Offre déjà acceptée.' : 'Cette offre n’est plus disponible.');
		if (!accept) {
			run(`UPDATE offer SET status = 'declined', responded_at = datetime('now'), responded_by = ? WHERE id = ?`, actor, o.id);
			return { status: 'declined' as const };
		}
		if (one(`SELECT 1 FROM offer WHERE contract_id = ? AND date = ? AND status = 'accepted'`, o.contract_id, o.date)) {
			run(`UPDATE offer SET status = 'superseded', responded_at = datetime('now') WHERE id = ?`, o.id);
			throw new ConflictError('Un autre partenaire a accepté ce passage juste avant vous.');
		}
		if (o.date < todayParis()) throw new ConflictError('Ce passage a déjà eu lieu.');
		run(`UPDATE offer SET status = 'accepted', responded_at = datetime('now'), responded_by = ? WHERE id = ?`, actor, o.id);
		run(`UPDATE offer SET status = 'superseded' WHERE contract_id = ? AND date = ? AND status = 'pending' AND id != ?`, o.contract_id, o.date, o.id);
		const row = one<{ id: number }>(`SELECT id FROM visit WHERE contract_id = ? AND date = ?`, o.contract_id, o.date);
		if (row) run(`UPDATE visit SET worker_id = ?, crew_id = NULL WHERE id = ?`, workerId, row.id);
		else run(`INSERT INTO visit (business_id, contract_id, date, worker_id) VALUES (?, ?, ?, ?)`, b, o.contract_id, o.date, workerId);
		return { status: 'accepted' as const };
	});
}

/** Withdraw an offer (or an accepted mission): the visit returns to the owner's planning explicitly. */
export function withdrawOffer(b: number, offerId: number, actor: string | null) {
	return tx(() => {
		const o = one<{ id: number; contract_id: number; date: string; status: string; worker_id: number }>(`SELECT id, contract_id, date, status, worker_id FROM offer WHERE id = ? AND business_id = ?`, offerId, b);
		if (!o) throw new ValidationError('Offre introuvable.');
		if (!['pending', 'accepted'].includes(o.status)) throw new ConflictError('Offre déjà clôturée.');
		run(`UPDATE offer SET status = 'withdrawn', responded_at = datetime('now'), responded_by = ? WHERE id = ?`, actor, o.id);
		if (o.status === 'accepted') run(`UPDATE visit SET worker_id = NULL WHERE contract_id = ? AND date = ? AND worker_id = ?`, o.contract_id, o.date, o.worker_id);
		return { ok: true, wasAccepted: o.status === 'accepted' };
	});
}

export function offersFor(b: number, filter: { workerId?: number | null; from?: ISODate } = {}) {
	return all<{ id: number; contract_id: number; date: string; worker_id: number; worker: string; price_cents: number | null; status: string; message: string | null; site: string; address: string; duration_min: number; access_notes: string | null }>(
		`SELECT o.id, o.contract_id, o.date, o.worker_id, w.name worker, o.price_cents, o.status, o.message, s.name site, s.address, c.duration_min,
		   CASE WHEN o.status = 'accepted' THEN s.access_notes ELSE NULL END access_notes
		 FROM offer o JOIN worker w ON w.id = o.worker_id JOIN contract c ON c.id = o.contract_id JOIN site s ON s.id = c.site_id
		 WHERE o.business_id = ? AND (? IS NULL OR o.worker_id = ?) AND o.date >= ? ORDER BY o.date, o.id`,
		b, filter.workerId ?? null, filter.workerId ?? null, filter.from ?? addDays(todayParis(), -7)
	);
}

// ------------------------------------------------------------ replacement proposals

export interface Proposal {
	label: string;
	moves: { contractId: number; site: string; date: ISODate; to: AssignTarget; toName: string }[];
	unplaced: { contractId: number; site: string; date: ISODate; reason: string }[];
	addedTravelMin: number;
	addedLabourCents: number;
	subcontractCents: number;
	lostRevenueCents: number;
	feasible: boolean;
	method: string;
}

/**
 * Two alternatives after an absence (or for unassigned work): (1) colleagues take the visits,
 * cheapest added travel first, honouring availability, skills, locks and the enabled labour rules;
 * (2) partners (subcontractors) take them at their rate. Bounded greedy search: feasible, not
 * claimed optimal.
 */
export function replacementProposals(b: number, absentWorkerId: number, from: ISODate, to: ISODate): Proposal[] {
	const s = getSettings(b);
	const rules = JSON.parse((one<{ labour_rules: string }>(`SELECT labour_rules FROM settings WHERE business_id = ?`, b)?.labour_rules) ?? '{}') as { dailyMax?: boolean; dailyRest?: boolean };
	const ws = workersOf(b);
	const avail = availabilityFor(b, s);
	const travel = travelFn(b);
	const all0 = plannedVisits(b, from, to);
	const ownerId = [...ws.values()].find((w) => w.kind === 'owner')?.id ?? null;
	const affected = all0.filter((v) => (v.workerId ?? ownerId) === absentWorkerId && !v.crewId && (!v.visit || v.visit.status === 'planned'));
	const colleagues = [...ws.values()].filter((w) => w.id !== absentWorkerId && w.kind !== 'subcontractor');
	const partners = [...ws.values()].filter((w) => w.kind === 'subcontractor');
	const t0 = performance.now();
	// alternative 1: colleagues, greedy cheapest insertion with full re-validation
	const p1: Proposal = { label: 'Les collègues reprennent les passages', moves: [], unplaced: [], addedTravelMin: 0, addedLabourCents: 0, subcontractCents: 0, lostRevenueCents: 0, feasible: true, method: '' };
	let current = all0;
	const routeOf = (vs: typeof all0, date: ISODate) => routeDays(b, vs.filter((v) => v.date === date), null, travel);
	for (const v of affected) {
		if (v.visit?.locked) {
			p1.unplaced.push({ contractId: v.contract.id, site: v.contract.site_name, date: v.date, reason: 'Passage verrouillé à une personne' });
			continue;
		}
		const base = routeOf(current, v.date);
		const baseTravel = base.reduce((t, d) => t + d.travelMin, 0);
		let best: { w: number; travel: number; vs: typeof all0 } | null = null;
		for (const w of colleagues) {
			if (!avail(w.id, v.date).working) continue;
			if (v.term.required_skill && !(all<{ skills: string }>(`SELECT skills FROM worker WHERE id = ?`, w.id)[0]?.skills ?? '').includes(v.term.required_skill)) continue;
			const vs = current.map((x) => (x.key === v.key ? { ...x, workerId: w.id, crewId: null } : x));
			const days = routeOf(vs, v.date);
			if (days.some((d) => !d.feasible && d.members.includes(w.id))) continue;
			if (rules.dailyMax) {
				const mine = days.filter((d) => d.members.includes(w.id)).reduce((t, d) => t + (d.returnAt - d.depart), 0);
				if (mine > LABOUR_RULES.dailyMaxMinutes.value) continue;
			}
			const tr = days.reduce((t, d) => t + d.travelMin, 0) - baseTravel;
			if (!best || tr < best.travel) best = { w: w.id, travel: tr, vs };
		}
		if (best) {
			current = best.vs;
			p1.moves.push({ contractId: v.contract.id, site: v.contract.site_name, date: v.date, to: { workerId: best.w }, toName: ws.get(best.w)!.name });
			p1.addedTravelMin += best.travel;
			const w = ws.get(best.w)!;
			p1.addedLabourCents += w.kind === 'employee' ? Math.round(((w.hourly_cost_cents ?? 0) * (v.term.duration_min + Math.max(0, best.travel))) / 60) : 0;
		} else p1.unplaced.push({ contractId: v.contract.id, site: v.contract.site_name, date: v.date, reason: 'Aucun collègue disponible sans conflit' });
	}
	p1.feasible = p1.unplaced.length === 0;
	p1.method = `recherche gloutonne bornée (${affected.length} passage(s), ${colleagues.length} collègue(s)), ${Math.round(performance.now() - t0)} ms ; solution faisable, pas forcément optimale`;
	// alternative 2: partners at their rate (offers to send), or skip
	const p2: Proposal = { label: 'Proposer les passages à un partenaire', moves: [], unplaced: [], addedTravelMin: 0, addedLabourCents: 0, subcontractCents: 0, lostRevenueCents: 0, feasible: true, method: 'offres à envoyer : le partenaire accepte ou refuse ; tant qu’il n’a pas accepté, c’est une capacité provisoire' };
	for (const v of affected) {
		const p = partners.sort((a, c) => (a.visit_rate_cents ?? 1e9) - (c.visit_rate_cents ?? 1e9))[0];
		if (!p) {
			p2.unplaced.push({ contractId: v.contract.id, site: v.contract.site_name, date: v.date, reason: 'Aucun partenaire enregistré' });
			continue;
		}
		p2.moves.push({ contractId: v.contract.id, site: v.contract.site_name, date: v.date, to: { workerId: p.id }, toName: p.name });
		p2.subcontractCents += p.visit_rate_cents ?? Math.round(((p.hourly_cost_cents ?? 0) * v.term.duration_min) / 60);
	}
	p2.feasible = p2.unplaced.length === 0;
	return [p1, p2];
}

/** Publish a proposal: assignments (colleagues) or offers (partners), all in one transaction. */
export function publishProposal(b: number, p: Proposal, actor: string | null) {
	const ws = workersOf(b);
	return tx(() => {
		let assigned = 0;
		let offered = 0;
		for (const m of p.moves) {
			const w = m.to.workerId ? ws.get(m.to.workerId) : null;
			if (w?.kind === 'subcontractor') {
				createOffer(b, { contractId: m.contractId, date: m.date, workerId: w.id });
				offered++;
			} else {
				assignVisit(b, m.contractId, m.date, m.to, { actor });
				assigned++;
			}
		}
		return { assigned, offered };
	});
}
