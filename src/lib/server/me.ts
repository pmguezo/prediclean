// What a team member sees: only their own work, the access notes and tasks they need,
// never prices, customer contacts or other people's records.
import { all, one, run } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { dayResources, offersFor, respondOffer } from './team.ts';
import { upsertVisit } from './visits.ts';
import { audit } from './terms.ts';
import { isValidDate, todayParis, type ISODate } from '#lib/domain/dates.ts';

export function myDay(b: number, workerId: number, date: ISODate = todayParis()) {
	if (!isValidDate(date)) throw new ValidationError('Date invalide.');
	const routes = dayResources(b, date).filter((r) => r.members.includes(workerId));
	const siteIds = [...new Set(routes.flatMap((r) => r.visits.map((v) => v.contract.site_id)))];
	const sites = new Map(
		siteIds.length ? all<{ id: number; name: string; address: string; access_notes: string | null; lat: number | null; lng: number | null }>(`SELECT id, name, address, access_notes, lat, lng FROM site WHERE id IN (${siteIds.map(() => '?').join(',')})`, ...siteIds).map((s) => [s.id, s]) : []
	);
	const tasks = new Map(
		siteIds.length
			? all<{ site_id: number; data: string }>(`SELECT site_id, data FROM site_spec s WHERE site_id IN (${siteIds.map(() => '?').join(',')}) AND version = (SELECT max(version) FROM site_spec x WHERE x.site_id = s.site_id)`, ...siteIds).map((r) => [r.site_id, (JSON.parse(r.data).tasks ?? []) as { label: string }[]])
			: []
	);
	return {
		date,
		routes: routes.map((r) => ({
			crew: r.crewId !== null,
			depart: r.depart,
			returnAt: r.returnAt,
			conflicts: r.conflicts,
			visits: r.visits.map((v) => {
				const s = sites.get(v.contract.site_id)!;
				return { contractId: v.contract.id, site: s.name, address: s.address, lat: s.lat, lng: s.lng, access: s.access_notes, tasks: tasks.get(s.id) ?? [], duration: v.term.duration_min, status: v.visit?.status ?? 'planned', issue: v.visit?.issue ?? null };
			})
		}))
	};
}

function mine(b: number, workerId: number, contractId: number, date: ISODate) {
	const r = dayResources(b, date).find((x) => x.members.includes(workerId) && x.visits.some((v) => v.contract.id === contractId));
	if (!r) throw new ValidationError('Ce passage ne vous est pas confié.');
}

export function recordMyVisit(b: number, workerId: number, userId: string, p: { contractId: number; date: ISODate; outcome: 'completed' | 'partial' | 'missed'; minutes?: number | null; issue?: string | null }) {
	mine(b, workerId, p.contractId, p.date);
	if (p.date > todayParis()) throw new ValidationError('Ce passage n’a pas encore eu lieu.');
	const v = upsertVisit(b, { contract_id: p.contractId, date: p.date, status: p.outcome, actual_minutes: p.outcome === 'missed' ? 0 : (p.minutes ?? null) }) as { id: number };
	if (p.issue) {
		run(`UPDATE visit SET issue = ?, reported_by = ? WHERE id = ?`, p.issue.slice(0, 1000), userId, v.id);
		audit(b, { entity: 'visit', entityId: v.id, action: 'issue_reported', new: p.issue.slice(0, 200), actor: userId });
	}
	return { ok: true };
}

export function myOffers(b: number, workerId: number) {
	// partners see their offers and accepted missions only; access notes once accepted
	return offersFor(b, { workerId }).map((o) => ({ id: o.id, date: o.date, site: o.site, address: o.address, duration: o.duration_min, priceCents: o.price_cents, status: o.status, message: o.message, access: o.access_notes }));
}

export function answerOffer(b: number, workerId: number, userId: string, offerId: number, accept: boolean) {
	if (!one(`SELECT 1 FROM offer WHERE id = ? AND business_id = ? AND worker_id = ?`, offerId, b, workerId)) throw new ValidationError('Offre introuvable.');
	return respondOffer(b, offerId, workerId, accept, userId);
}
