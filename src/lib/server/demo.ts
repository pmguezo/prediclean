// Separate demo workspace with a small, clearly fictional round. It never shares
// records with the tester's real workspace (different business_id everywhere).
import { one, run, tx } from './db/index.ts';
import { seedTemplates } from './workspace.ts';
import { addDays, startOfWeek, todayParis } from '#lib/domain/dates.ts';
import { seedCompany20, seedFictionalWeek } from './seeds.ts';

export const DEMO_PREFIX = 'Exemple';

export function ensureDemoWorkspace(userId: string): number {
	const existing = one<{ id: number }>(
		`SELECT b.id FROM membership m JOIN business b ON b.id = m.business_id WHERE m.user_id = ? AND b.is_demo = 1 LIMIT 1`,
		userId
	);
	if (existing) {
		seedFictionalWeek(existing.id);
		return existing.id;
	}
	return tx(() => {
		const b = run(`INSERT INTO business (name, is_demo, profile, profile_status) VALUES ('Tournée d''exemple', 1, 'renfort', 'confirmed')`).lastInsertRowid as number;
		run(`INSERT INTO profile_version (business_id, effective_from, profile, source, reason) VALUES (?, '2000-01-01', 'renfort', 'exemple', 'Espace d’exemple')`, b);
		run(`INSERT INTO membership (user_id, business_id, role) VALUES (?, ?, 'owner')`, userId, b);
		run(`INSERT INTO worker (business_id, name, is_owner) VALUES (?, 'Camille (exemple)', 1)`, b);
		run(
			`INSERT INTO settings (business_id, onboarded, base_label, base_lat, base_lng, working_days, day_start, day_end, hourly_value_cents, target_margin_bp, default_supplies_cents)
			 VALUES (?, 1, 'Domicile (exemple) – Nantes, Hauts-Pavés', 47.2268, -1.5752, '[1,2,3,4,5]', 420, 1110, 2400, 2000, 600)`,
			b
		);
		seedTemplates(b);
		seedDemoRound(b);
		seedFictionalWeek(b);
		return b;
	});
}

/** A second fictional workspace: a 20-person company (team features, larger case). */
export function ensureTeamDemoWorkspace(userId: string): number {
	const existing = one<{ id: number }>(
		`SELECT b.id FROM membership m JOIN business b ON b.id = m.business_id WHERE m.user_id = ? AND b.is_demo = 2 LIMIT 1`,
		userId
	);
	if (existing) return existing.id;
	const b = tx(() => {
		const id = run(`INSERT INTO business (name, is_demo, profile, profile_status) VALUES ('Entreprise exemple (20 personnes)', 2, 'equipe', 'confirmed')`).lastInsertRowid as number;
			run(`INSERT INTO profile_version (business_id, effective_from, profile, source, reason) VALUES (?, '2000-01-01', 'equipe', 'exemple', 'Espace d’exemple')`, id);
		run(`INSERT INTO worker (business_id, name, is_owner, kind) VALUES (?, 'Dirigeant (exemple)', 1, 'owner')`, id);
		const w = one<{ id: number }>(`SELECT id FROM worker WHERE business_id = ?`, id)!.id;
		run(`INSERT INTO membership (user_id, business_id, role, worker_id) VALUES (?, ?, 'owner', ?)`, userId, id, w);
		run(
			`INSERT INTO settings (business_id, onboarded, base_label, base_lat, base_lng, working_days, day_start, day_end, hourly_value_cents, target_margin_bp, default_supplies_cents, legal_name, vat_regime)
			 VALUES (?, 1, 'Dépôt (exemple)', 47.215, -1.56, '[1,2,3,4,5]', 420, 1080, 3200, 1000, 500, 'Entreprise Exemple Propreté (fictive)', 'assujetti')`,
			id
		);
		seedTemplates(id);
		return id;
	});
	seedCompany20(b);
	return b;
}

export function seedDemoRound(b: number, today = todayParis()) {
	const cust = (name: string, kind: string, address: string, lat: number, lng: number, email: string | null) =>
		run(
			`INSERT INTO customer (business_id, name, kind, address, lat, lng, email, source) VALUES (?, ?, ?, ?, ?, ?, ?, 'exemple')`,
			b, name, kind, address, lat, lng, email
		).lastInsertRowid as number;
	const site = (customerId: number, name: string, address: string, lat: number, lng: number) =>
		run(
			`INSERT INTO site (business_id, customer_id, name, address, lat, lng, geocode_status, source) VALUES (?, ?, ?, ?, ?, ?, 'ok', 'exemple')`,
			b, customerId, name, address, lat, lng
		).lastInsertRowid as number;

	const syndic = cust('Cabinet Exemple Gestion (fictif)', 'syndic', '2 rue Fictive, 44000 Nantes', 47.2141, -1.5566, 'contact@exemple.invalid');
	const office = cust('Société Exemple Conseil (fictive)', 'entreprise', '10 allée Imaginaire, 44300 Nantes', 47.2471, -1.5478, null);

	const a = site(syndic, 'Résidence Les Tilleuls (exemple)', 'Boulevard des Anglais, 44100 Nantes', 47.2269, -1.5853);
	const bb = site(syndic, 'Le Clos Verdi (exemple)', 'Rue Paul Bellamy, 44000 Nantes', 47.2236, -1.5592);
	const c = site(office, 'Bureaux Erdre (exemple)', 'Rue de la Bavière, 44300 Nantes', 47.2471, -1.5478);
	const d = site(syndic, 'Résidence Port-Boyer (exemple)', 'Rue du Port-Boyer, 44300 Nantes', 47.2399, -1.5355);

	const start = addDays(startOfWeek(today), -28);
	const contract = (siteId: number, rec: object, o: Record<string, number | string | null>) =>
		run(
			`INSERT INTO contract (business_id, site_id, status, recurrence, start_date, duration_min, window_start, window_end, fixed_start, preferred_start, billing_mode, price_cents, supplies_cents)
			 VALUES (?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			b, siteId, JSON.stringify(rec), start, o.duration, o.ws, o.we, o.fixed ?? null, o.pref ?? null, o.mode ?? 'per_visit', o.price, o.supplies ?? null
		).lastInsertRowid as number;

	const ca = contract(a, { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, { duration: 60, ws: 480, we: 600, fixed: 480, price: 5200 });
	contract(c, { kind: 'weekly', weekdays: [2, 4], intervalWeeks: 1 }, { duration: 90, ws: 600, we: 780, pref: 630, mode: 'monthly', price: 52000, supplies: 800 });
	contract(bb, { kind: 'weekly', weekdays: [4], intervalWeeks: 1 }, { duration: 45, ws: 840, we: 1020, pref: 840, price: 4000 });
	contract(d, { kind: 'weekly', weekdays: [1], intervalWeeks: 1 }, { duration: 90, ws: 540, we: 720, pref: 540, price: 6500 });

	// two past completed visits with actuals for the Thursday building
	for (const w of [1, 2]) {
		const date = addDays(startOfWeek(today), -7 * w + 3);
		run(
			`INSERT INTO visit (business_id, contract_id, date, planned_start, status, est_minutes, est_supplies_cents, est_revenue_cents,
			   actual_minutes, actual_meters, actual_supplies_cents, actual_other_cents, actual_revenue_cents, completed_at)
			 VALUES (?, ?, ?, 480, 'completed', 60, 600, 5200, ?, ?, ?, 0, 5200, datetime('now'))`,
			b, ca, date, w === 1 ? 70 : 58, w === 1 ? 9200 : 8100, w === 1 ? 750 : 600
		);
	}
	// a prospect to try the simulator on
	const prospectCust = cust('Syndic Exemple Atlantique (fictif)', 'syndic', '5 place Fictive, 44000 Nantes', 47.2172, -1.5536, 'bonjour@exemple.invalid');
	const p = site(prospectCust, 'Copropriété Saint-Félix (exemple)', 'Rue de Saint-Félix, 44300 Nantes', 47.2316, -1.5491);
	run(
		`INSERT INTO prospect (business_id, source, source_id, title, status, note, site_id, buyer_status) VALUES (?, 'manuel', ?, ?, 'a_contacter', 'Prospect fictif pour essayer le simulateur.', ?, 'resolved')`,
		b, `demo-${p}`, 'Copropriété Saint-Félix (exemple)', p
	);
	run(`INSERT INTO catalog_item (business_id, name, unit, unit_price_cents, price_date) VALUES (?, 'Nettoyant sols pH neutre 5 L', 'bidon', 1890, ?)`, b, today);
	run(`INSERT INTO catalog_item (business_id, name, unit, unit_price_cents, price_date) VALUES (?, 'Sacs poubelle 50 L (rouleau de 20)', 'rouleau', 450, ?)`, b, today);
	run(`INSERT INTO catalog_item (business_id, name, unit, unit_price_cents, price_date) VALUES (?, 'Microfibres (lot de 10)', 'lot', 1200, ?)`, b, today);
}
