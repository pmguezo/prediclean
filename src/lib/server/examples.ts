// Seeds an example workspace from the shared fixtures (src/lib/fixtures/examples.ts), the same
// data the landing page plays in the browser. Fictional only; idempotent.
import { all, one, run, tx } from './db/index.ts';
import { createContract, createCustomer, createSite } from './records.ts';
import { setWeeklyPattern } from './availability.ts';
import { updateSettings } from './settings.ts';
import { saveTaxSetup, profileDataAt, saveProfile } from './econ.ts';
import { seedTemplates } from './workspace.ts';
import { addDays, startOfWeek, todayParis, type ISODate } from '#lib/domain/dates.ts';
import { plannedVisits } from './round.ts';
import { EXAMPLES, type ExampleBusiness } from '#lib/fixtures/examples.ts';
import type { BusinessProfile } from '#lib/domain/profiles.ts';

/** Insert people, crews, buyers, sites, contracts and prospects of an example into business `b`. */
export function seedExample(b: number, ex: ExampleBusiness, opts: { today?: ISODate; startWeeksBack?: number; startDate?: ISODate } = {}) {
	const today = opts.today ?? todayParis();
	if (one(`SELECT 1 FROM site WHERE business_id = ? AND source = 'exemple' LIMIT 1`, b)) return false;
	tx(() => {
		const owner = one<{ id: number }>(`SELECT id FROM worker WHERE business_id = ? AND is_owner = 1 ORDER BY id LIMIT 1`, b)!.id;
		run(`UPDATE worker SET name = ?, kind = 'owner' WHERE id = ?`, ex.owner, owner);
		const people = new Map<string, number>();
		for (const p of ex.people) {
			const id = Number(
				run(
					`INSERT INTO worker (business_id, name, is_owner, kind, hourly_cost_cents, paid_hours_week, can_drive, visit_rate_cents, coordination_min, occasional, skills, base_lat, base_lng, base_label) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
					b, p.name, p.kind, p.hourlyCostCents ?? null, p.paidHoursWeek ?? null, p.canDrive === false ? 0 : 1, p.visitRateCents ?? null, p.coordinationMin ?? 0, p.occasional ? 1 : 0,
					JSON.stringify(p.skills ?? []), p.home?.[0] ?? null, p.home?.[1] ?? null, p.home ? 'Domicile (exemple)' : null
				).lastInsertRowid
			);
			people.set(p.key, id);
			if (p.kind === 'employee' && p.days)
				setWeeklyPattern(b, id, '2000-01-01', p.days.map((weekday) => ({
					weekday,
					intervals: p.split ? [{ start: 360, end: 570 }, { start: 1020, end: 1230 }] : [{ start: p.start ?? 420, end: p.end ?? 960 }],
					breaks: p.split || (p.end ?? 960) - (p.start ?? 420) < 420 ? [] : [{ label: 'Pause', start: 690, end: 810, duration: 30 }]
				})));
		}
		const crews = new Map<string, number>();
		for (const c of ex.crews) {
			const van = Number(run(`INSERT INTO vehicle (business_id, name, cost_per_km_cents, seats) VALUES (?, ?, 45, 3)`, b, c.vehicle).lastInsertRowid);
			const driver = people.get(c.driver)!;
			run(`UPDATE worker SET can_drive = 1 WHERE id = ?`, driver);
			const id = Number(run(`INSERT INTO crew (business_id, name, vehicle_id, driver_worker_id, meeting_label, meeting_lat, meeting_lng) VALUES (?, ?, ?, ?, ?, ?, ?)`, b, c.name, van, driver, ex.home.label, ex.home.lat, ex.home.lng).lastInsertRowid);
			for (const m of c.members) run(`INSERT INTO crew_member (crew_id, worker_id) VALUES (?, ?)`, id, people.get(m)!);
			crews.set(c.key, id);
		}
		const buyers = new Map<string, number>();
		for (const x of ex.buyers) {
			const id = createCustomer(b, { name: x.name, kind: x.kind, source: 'exemple' });
			run(`UPDATE customer SET address = ?, lat = ?, lng = ?, email = ? WHERE id = ?`, x.address, x.lat, x.lng, x.email, id);
			buyers.set(x.key, id);
		}
		const sites = new Map<string, number>();
		for (const s of [...ex.sites, ...ex.prospects]) sites.set(s.key, createSite(b, { customer_id: buyers.get(s.buyer) ?? null, name: s.name, address: s.address, lat: s.lat, lng: s.lng, source: 'exemple' }));
		const start = opts.startDate ?? addDays(startOfWeek(today), -7 * (opts.startWeeksBack ?? 4));
		for (const c of ex.contracts) {
			const id = createContract(b, {
				site_id: sites.get(c.site)!,
				label: c.label ?? null,
				recurrence: c.recurrence,
				start_date: start,
				duration_min: c.duration,
				window_start: c.windowStart,
				window_end: c.windowEnd,
				fixed_start: c.fixedStart ?? null,
				preferred_start: c.preferredStart ?? null,
				billing_mode: c.billing,
				price_cents: c.priceCents,
				supplies_cents: c.suppliesCents ?? null,
				proration: c.proration ?? 'full'
			});
			const worker = c.person ? people.get(c.person)! : null;
			const crew = c.crew ? crews.get(c.crew)! : null;
			if (worker || crew) {
				run(`UPDATE contract_term SET worker_id = ?, crew_id = ? WHERE contract_id = ?`, worker, crew, id);
				run(`UPDATE contract SET worker_id = ? WHERE id = ?`, worker, id);
			}
		}
		for (const p of ex.prospects)
			run(`INSERT INTO prospect (business_id, source, source_id, title, status, note, site_id, buyer_status) VALUES (?, 'manuel', ?, ?, 'a_contacter', 'Prospect fictif pour essayer le simulateur.', ?, 'resolved')`, b, `exemple-${p.key}`, p.name, sites.get(p.key)!);
	});
	return true;
}

/** Settings, economic profile and tax status of an example. */
function configure(b: number, ex: ExampleBusiness) {
	updateSettings(b, {
		onboarded: true,
		base: ex.home,
		workingDays: ex.workingDays,
		dayStart: ex.dayStart,
		dayEnd: ex.dayEnd,
		hourlyValueCents: ex.hourlyValueCents,
		targetMarginBp: ex.targetMarginBp,
		defaultSuppliesCents: ex.defaultSuppliesCents,
		vehicleComponents: { fuelPerKmCents: 0, maintenancePerKmCents: 0, tyresPerKmCents: 0, depreciationPerKmCents: 0, insurancePerKmCents: 0, otherPerKmCents: ex.vehiclePerKmCents },
		...(ex.profile === 'equipe' ? { identity: { legalName: 'Entreprise Exemple Propreté (fictive)', vatRegime: 'assujetti' as const } } : {})
	}, { effectiveFrom: '2000-01-01', reason: 'Exemple' });
	const cur = profileDataAt(b, '2000-01-01');
	saveProfile(b, { hourlyValueCents: ex.hourlyValueCents, weeksWorked: 45, hoursPerWeek: 35, unbillableShareBp: ex.unbillableShareBp, fixedAnnualCents: 0, turnoverChargeBp: 0, targetMarginBp: ex.targetMarginBp, paymentDelayDays: cur.paymentDelayDays }, { effectiveFrom: '2000-01-01', reason: 'Exemple' });
	saveTaxSetup(b, ex.tax, { effectiveFrom: '2000-01-01', reason: 'Exemple' });
}

/** Extra history that makes each example feel used: closed visits, an absence, a catalogue. */
function extras(b: number, ex: ExampleBusiness, today: ISODate) {
	const monday = startOfWeek(today);
	if (ex.profile === 'renfort') {
		const owner = one<{ id: number }>(`SELECT id FROM worker WHERE business_id = ? AND is_owner = 1`, b)!.id;
		setWeeklyPattern(b, owner, '2000-01-01', [
			{ weekday: 1, intervals: [{ start: 360, end: 540 }, { start: 1020, end: 1200 }] },
			...[2, 3, 4, 5].map((weekday) => ({ weekday, intervals: [{ start: 420, end: 1110 }], breaks: [{ label: 'Déjeuner', start: 720, end: 840, duration: 45 }] }))
		]);
		const yanis = one<{ id: number }>(`SELECT id FROM worker WHERE business_id = ? AND name = 'Yanis (exemple)'`, b);
		if (yanis) run(`INSERT INTO unavailability (business_id, worker_id, start_date, end_date, label) VALUES (?, ?, ?, ?, 'Absence (exemple)')`, b, yanis.id, addDays(monday, 3), addDays(monday, 3));
	}
	if (ex.profile !== 'equipe') {
		// a year that already happened: every past visit up to last week recorded as done, as planned
		const from = `${today.slice(0, 4)}-01-01`;
		const until = addDays(today, -8);
		if (until >= from)
			for (const v of plannedVisits(b, from, until))
				if (!v.visit) run(`INSERT OR IGNORE INTO visit (business_id, contract_id, date, status, completed_at) VALUES (?, ?, ?, 'completed', datetime('now'))`, b, v.contract.id, v.date);
		const first = ex.contracts[0];
		const c = one<{ id: number }>(`SELECT c.id FROM contract c JOIN site s ON s.id = c.site_id WHERE c.business_id = ? AND s.name = ? ORDER BY c.id LIMIT 1`, b, ex.sites.find((s) => s.key === first.site)!.name);
		const wd = first.recurrence.kind === 'weekly' ? first.recurrence.weekdays[0] : 1;
		for (const w of [1, 2]) {
			if (!c) break;
			const date = addDays(monday, -7 * w + wd - 1);
			run(`DELETE FROM visit WHERE contract_id = ? AND date = ?`, c.id, date);
			run(
				`INSERT INTO visit (business_id, contract_id, date, planned_start, status, est_minutes, est_supplies_cents, est_revenue_cents, actual_minutes, actual_meters, actual_supplies_cents, actual_other_cents, actual_revenue_cents, completed_at)
				 VALUES (?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, 0, ?, datetime('now'))`,
				b, c.id, date, first.fixedStart ?? first.preferredStart ?? first.windowStart, first.duration, ex.defaultSuppliesCents, first.priceCents, first.duration + (w === 1 ? 10 : -2), w === 1 ? 9200 : 8100, w === 1 ? 750 : 600, first.priceCents
			);
		}
		for (const [name, unit, price] of [['Nettoyant sols pH neutre 5 L', 'bidon', 1890], ['Sacs poubelle 50 L (rouleau de 20)', 'rouleau', 450], ['Microfibres (lot de 10)', 'lot', 1200]] as const)
			run(`INSERT INTO catalog_item (business_id, name, unit, unit_price_cents, price_date) VALUES (?, ?, ?, ?, ?)`, b, name, unit, price, today);
	}
}

/** The example workspace of a profile for this user (created on first use). */
export function ensureExampleWorkspace(userId: string, profile: BusinessProfile, today: ISODate = todayParis()): number {
	const ex = EXAMPLES[profile];
	const existing = one<{ id: number }>(`SELECT b.id FROM membership m JOIN business b ON b.id = m.business_id WHERE m.user_id = ? AND b.is_demo = ? LIMIT 1`, userId, ex.demoCode);
	if (existing) {
		// v2 example workspaces predate the tax status: give them the example's
		if (!profileDataAt(existing.id).tax) saveTaxSetup(existing.id, ex.tax, { effectiveFrom: '2000-01-01', reason: 'Exemple' });
		return existing.id;
	}
	const b = tx(() => {
		const id = Number(run(`INSERT INTO business (name, is_demo, profile, profile_status) VALUES (?, ?, ?, 'confirmed')`, ex.name, ex.demoCode, profile).lastInsertRowid);
		run(`INSERT INTO profile_version (business_id, effective_from, profile, source, reason) VALUES (?, '2000-01-01', ?, 'exemple', 'Espace d’exemple')`, id, profile);
		const w = Number(run(`INSERT INTO worker (business_id, name, is_owner, kind) VALUES (?, ?, 1, 'owner')`, id, ex.owner).lastInsertRowid);
		run(`INSERT INTO membership (user_id, business_id, role, worker_id) VALUES (?, ?, 'owner', ?)`, userId, id, w);
		run(`INSERT INTO settings (business_id) VALUES (?)`, id);
		seedTemplates(id);
		return id;
	});
	configure(b, ex);
	const jan = `${today.slice(0, 4)}-01-01`;
	const fourWeeks = addDays(startOfWeek(today), -28);
	seedExample(b, ex, { today, startWeeksBack: profile === 'equipe' ? 5 : 4, startDate: profile === 'equipe' ? undefined : jan < fourWeeks ? jan : fourWeeks });
	extras(b, ex, today);
	return b;
}

export function exampleWorkspaces(userId: string) {
	return all<{ id: number; is_demo: number }>(`SELECT b.id, b.is_demo FROM membership m JOIN business b ON b.id = m.business_id WHERE m.user_id = ? AND b.is_demo > 0`, userId);
}
