// Landing-page cases: the three example businesses of src/lib/fixtures/examples.ts (the same data
// as the seeded example workspaces) run through the app's own engines in the visitor's browser.
// No account, no server call, no provider: legs are precomputed road-like estimates.
import { evaluateInsertions, simulateDay, type DayInput, type DaySchedule, type Leg, type Loc, type Stop } from '#lib/domain/schedule.ts';
import { DEFAULT_TAX_SETUP, jobEconomics, microRatesAt, netFloorPrice, ownerVsSubcontract, threePrices, workedMinutes, type EconProfile, type TaxSetup } from '#lib/domain/economics.ts';
import { fillTemplate, DEFAULT_TEMPLATES } from '#lib/domain/templates.ts';
import { EXAMPLES, type ExampleBusiness, type ExSite } from '#lib/fixtures/examples.ts';
import type { BusinessProfile } from '#lib/domain/profiles.ts';

export const DEMO_NOTE = 'Exemple entièrement fictif : immeubles, syndics, personnes et tournées inventés, trajets estimés pour la démonstration.';
/** reference date of the examples (rates in force that day) */
export const REF_DATE = '2027-01-11';
const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi'];
export const weekdayLabel = (wd: number) => WEEKDAYS[wd - 1] ?? '';

const loc = (key: string, lat: number, lng: number, label: string): Loc => ({ key, lat, lng, label });

/** Road-like distance (×1,32) at 27 km/h plus 3 min: deterministic, labelled as an estimate. */
export function demoLeg(a: Loc, b: Loc): Leg {
	if (a.key === b.key) return { minutes: 0, meters: 0, source: 'test', uncertain: false };
	const R = 6371;
	const dLat = ((b.lat - a.lat) * Math.PI) / 180;
	const dLng = ((b.lng - a.lng) * Math.PI) / 180;
	const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
	const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(s))) * 1.32;
	return { minutes: Math.round((km / 27) * 60 + 3), meters: Math.round(km * 1000), source: 'test', uncertain: false, note: 'trajet estimé de l’exemple' };
}

export interface Resource {
	id: string;
	name: string;
	kind: 'owner' | 'person' | 'crew' | 'partner';
	color: string;
	/** hourly loaded cost (people and crews: sum of members) */
	hourlyCents: number;
	rateCents?: number;
	coordinationMin?: number;
}

export interface WeekVisit {
	id: string;
	site: ExSite;
	label: string;
	loc: Loc;
	weekday: number;
	resource: string;
	duration: number;
	windowStart: number;
	windowEnd: number;
	fixed: number | null;
	revenueCents: number;
}

export interface Case {
	profile: BusinessProfile;
	ex: ExampleBusiness;
	home: Loc;
	econ: EconProfile;
	tax: TaxSetup;
	goalCents: number;
	resources: Resource[];
	visits: WeekVisit[];
	prospects: (ExSite & { loc: Loc; buyerName: string; buyerKind: string })[];
}

const COLORS = ['#0f6e6a', '#6b3fa0', '#b34d1e', '#1a5fd0', '#8a5a00', '#b0306a', '#2f7d32'];

function econOf(ex: ExampleBusiness, tax: TaxSetup): EconProfile {
	const r = microRatesAt(tax, REF_DATE);
	const fixed = tax.cfeAnnualCents + tax.insuranceAnnualCents + tax.otherFixedAnnualCents;
	const billable = 45 * 35 * (1 - ex.unbillableShareBp / 10000);
	return {
		ownerTargetHourlyCents: tax.netHourlyGoalCents ? Math.round(tax.netHourlyGoalCents / (1 - ex.unbillableShareBp / 10000)) : ex.hourlyValueCents,
		turnoverChargeBp: r.totalBp,
		turnoverParts: r.parts.length ? r.parts : undefined,
		reserveBp: 0,
		vehiclePerKmCents: ex.vehiclePerKmCents,
		fixedPerOwnerHourCents: Math.round(fixed / billable),
		fixedPerVisitCents: 0,
		unbilledShareBp: ex.unbillableShareBp,
		ownerCompInPayroll: ex.profile === 'equipe'
	};
}

const cache = new Map<BusinessProfile, Case>();

/** The case of a profile (computed once). Equipe shows a readable part of the company: 3 crews and 3 agents. */
export function caseFor(p: BusinessProfile): Case {
	const hit = cache.get(p);
	if (hit) return hit;
	const ex = EXAMPLES[p];
	const tax = { ...DEFAULT_TAX_SETUP, ...ex.tax } as TaxSetup;
	const home = loc('home', ex.home.lat, ex.home.lng, ex.home.label);
	const people = new Map(ex.people.map((x) => [x.key, x]));
	const resources: Resource[] = [];
	if (p !== 'equipe') resources.push({ id: 'owner', name: ex.owner, kind: 'owner', color: COLORS[0], hourlyCents: 0 });
	for (const c of ex.crews.slice(0, 3)) resources.push({ id: `crew:${c.key}`, name: c.name, kind: 'crew', color: COLORS[resources.length % COLORS.length], hourlyCents: c.members.reduce((t, m) => t + (people.get(m)?.hourlyCostCents ?? 0), 0) });
	if (p === 'equipe') for (const k of ['a9', 'a10', 'a11']) {
		const x = people.get(k)!;
		resources.push({ id: `p:${k}`, name: x.name, kind: 'person', color: COLORS[resources.length % COLORS.length], hourlyCents: x.hourlyCostCents ?? 0 });
	}
	for (const x of ex.people.filter((x) => x.kind === 'subcontractor').slice(0, 1)) resources.push({ id: `sub:${x.key}`, name: x.name, kind: 'partner', color: '#566072', hourlyCents: 0, rateCents: x.visitRateCents, coordinationMin: x.coordinationMin });
	const sites = new Map(ex.sites.map((s) => [s.key, s]));
	const visits: WeekVisit[] = [];
	for (const [i, c] of ex.contracts.entries()) {
		if (c.recurrence.kind !== 'weekly' || c.recurrence.intervalWeeks !== 1) continue;
		const resource = c.crew ? `crew:${c.crew}` : c.person ? `p:${c.person}` : p === 'equipe' ? null : 'owner';
		if (!resource || !resources.some((r) => r.id === resource)) continue;
		const s = sites.get(c.site)!;
		const days = c.recurrence.weekdays;
		const perVisit = c.billing === 'monthly' ? Math.round((c.priceCents * 12) / (52 * days.length)) : c.priceCents;
		for (const wd of days)
			visits.push({ id: `v${i}-${wd}`, site: s, label: c.label ? `${s.name} · ${c.label}` : s.name, loc: loc(s.key, s.lat, s.lng, s.name), weekday: wd, resource, duration: c.duration, windowStart: c.windowStart, windowEnd: c.windowEnd, fixed: c.fixedStart ?? null, revenueCents: perVisit });
	}
	// a partner already does one visit in the renfort week (the « confié » case)
	if (p === 'renfort') {
		const v = visits.find((x) => x.site.key === 'portboyer');
		if (v) v.resource = resources.find((r) => r.kind === 'partner')!.id;
	}
	const buyers = new Map(ex.buyers.map((b) => [b.key, b]));
	const out: Case = {
		profile: p,
		ex,
		home,
		econ: econOf(ex, tax),
		tax,
		goalCents: tax.netHourlyGoalCents ?? Math.round(ex.hourlyValueCents * (1 - ex.unbillableShareBp / 10000)),
		resources,
		visits,
		prospects: ex.prospects.map((s) => ({ ...s, loc: loc(s.key, s.lat, s.lng, s.name), buyerName: buyers.get(s.buyer)?.name ?? '', buyerKind: buyers.get(s.buyer)?.kind ?? 'syndic' }))
	};
	cache.set(p, out);
	return out;
}

/** A resource's day (stops ordered by window), simulated with the app's day engine. */
export function dayInput(c: Case, resource: string, weekday: number, extra: Stop[] = []): DayInput {
	const stops: Stop[] = c.visits
		.filter((v) => v.resource === resource && v.weekday === weekday)
		.map((v): Stop => ({ id: v.id, kind: 'visit', label: v.label, loc: v.loc, duration: v.duration, windowStart: v.windowStart, windowEnd: v.windowEnd, fixedStart: v.fixed, locked: v.fixed !== null, status: 'confirmed', plannedStart: v.fixed }));
	const all = [...stops, ...extra].sort((a, b) => (a.plannedStart ?? a.windowStart) - (b.plannedStart ?? b.windowStart));
	return { date: REF_DATE, startLoc: c.home, endLoc: c.home, dayStart: c.ex.dayStart, dayEnd: c.ex.dayEnd, bufferMin: 5, working: true, stops: all };
}

export interface WeekDay {
	weekday: number;
	resource: Resource;
	schedule: DaySchedule;
}

/** The whole week, per resource (partners are not routed: they organise their own day). */
export function week(c: Case): WeekDay[] {
	const out: WeekDay[] = [];
	for (const r of c.resources) {
		if (r.kind === 'partner') continue;
		for (let wd = 1; wd <= 5; wd++) {
			const d = dayInput(c, r.id, wd);
			if (d.stops.length) out.push({ weekday: wd, resource: r, schedule: simulateDay(d, demoLeg) });
		}
	}
	return out;
}

export interface Slot {
	resource: Resource;
	weekday: number;
	start: number;
	deltaTravelMin: number;
	deltaMeters: number;
	prevLabel: string;
	nextLabel: string;
	schedule: DaySchedule;
}

/** Best feasible slot in the week for a building, across the resources that do visits themselves. */
export function bestSlot(c: Case, target: { loc: Loc; label: string }, duration: number): Slot | null {
	let best: Slot | null = null;
	for (const r of c.resources) {
		if (r.kind === 'partner') continue;
		for (let wd = 1; wd <= 5; wd++) {
			const cand: Stop = { id: 'cand', kind: 'visit', label: target.label, loc: target.loc, duration, windowStart: 420, windowEnd: 1080, status: 'proposed' };
			const ev = evaluateInsertions(dayInput(c, r.id, wd), cand, demoLeg);
			const o = ev.options.filter((x) => x.feasible).sort((a, b) => a.deltaTravelMin - b.deltaTravelMin)[0];
			if (o && (!best || o.deltaTravelMin < best.deltaTravelMin)) best = { resource: r, weekday: wd, start: o.start, deltaTravelMin: o.deltaTravelMin, deltaMeters: o.deltaMeters, prevLabel: o.prevLabel, nextLabel: o.nextLabel, schedule: o.schedule };
		}
	}
	return best;
}

export const VISITS_PER_MONTH = 52 / 12;

/** Quote outcome for the profile, on the same engine as the app's quote panel. */
export function quoteOutcome(c: Case, slot: Slot, duration: number, priceCents: number, suppliesCents = c.ex.defaultSuppliesCents) {
	const minutes = Math.max(0, slot.deltaTravelMin) + duration;
	const job = { revenueCents: null, ownerMinutes: minutes, vehicleMeters: Math.max(0, slot.deltaMeters), suppliesCents };
	const floor = netFloorPrice(c.econ, job, c.goalCents);
	const at = jobEconomics(c.econ, { ...job, revenueCents: priceCents });
	const partner = c.resources.find((r) => r.kind === 'partner');
	const handOver =
		c.profile === 'renfort' && partner?.rateCents
			? ownerVsSubcontract(c.econ, { revenueCents: priceCents, own: { ownerMinutes: minutes, directCents: Math.round((c.econ.vehiclePerKmCents * job.vehicleMeters) / 1000) + suppliesCents }, sub: { priceCents: partner.rateCents, coordinationMinutes: partner.coordinationMin ?? 10 }, fixedShareCents: 0 })
			: null;
	const crewCost = c.profile === 'equipe' ? slot.resource.hourlyCents : 0;
	const crew = c.profile === 'equipe' ? jobEconomics(c.econ, { revenueCents: priceCents, ownerMinutes: 0, employees: [{ minutes, hourlyCostCents: crewCost }], vehicleMeters: job.vehicleMeters, suppliesCents }) : null;
	// equipe: the app's « prix qui rémunère le travail » with loaded payroll and the company's margin
	const crewFloor = c.profile === 'equipe' ? threePrices({ ...c.econ, reserveBp: c.ex.targetMarginBp }, { revenueCents: null, ownerMinutes: 0, employees: [{ minutes, hourlyCostCents: crewCost }], vehicleMeters: job.vehicleMeters, suppliesCents }).work.reservePriceCents : null;
	return {
		minutes,
		workedMinutes: workedMinutes(c.econ, minutes),
		floorCents: c.profile === 'equipe' ? crewFloor! : floor,
		at,
		netPerMonthCents: Math.round((at.forOwnerTimeCents ?? 0) * VISITS_PER_MONTH),
		handOver,
		partner,
		crew,
		crewMinutes: minutes * (slot.resource.kind === 'crew' ? 2 : 1)
	};
}

/** The first-contact message, filled with the real figures; what is unknown stays visible. */
export function messageFor(c: Case, prospect: Case['prospects'][number], slot: Slot | null, priceCents: number | null, contactName: string | null) {
	const t = DEFAULT_TEMPLATES[prospect.buyerKind === 'entreprise' ? 1 : 0];
	const values = {
		destinataire: contactName,
		immeuble: prospect.name,
		adresse_site: prospect.address,
		ville: prospect.address.split(',').pop()?.trim().replace(/^\d{5}\s*/, '') ?? null,
		jour: slot ? weekdayLabel(slot.weekday) : null,
		creneau: slot ? (slot.start < 720 ? 'le matin' : 'l’après-midi') : null,
		prix: priceCents ? `${(priceCents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €` : null,
		lots: prospect.lots ? String(prospect.lots) : null,
		mon_nom: c.ex.signature,
		mon_entreprise: c.profile === 'equipe' ? 'Entreprise Exemple Propreté (fictive)' : `${c.ex.owner.replace(' (exemple)', '')} Propreté (exemple)`,
		mon_telephone: null
	};
	const body = c.profile === 'solo' ? t.body : t.body.replace("agent d'entretien indépendant", c.profile === 'equipe' ? 'responsable commercial' : "agent d'entretien");
	const s = fillTemplate(t.subject, values);
	const b = fillTemplate(body, values);
	return { subject: s.text, body: b.text, missing: [...new Set([...s.missing, ...b.missing])] };
}
