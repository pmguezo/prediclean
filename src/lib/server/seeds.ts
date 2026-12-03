// Fictional, repeatable datasets (never real people or records):
// - a fictional week for the solo demo: an owner with a split shift, a partner, two cleaners
//   sharing a van, a twice-weekly building, fixed bin duty, monthly deep cleaning, a Thursday absence
// - a representative 20-person company with a month of recurring visits (for the team demo and
//   the benchmark of the larger case)
import { all, one, run, tx } from './db/index.ts';
import { createContract, createCustomer, createSite } from './records.ts';
import { setWeeklyPattern } from './availability.ts';
import { addDays, startOfWeek, todayParis, type ISODate } from '#lib/domain/dates.ts';

function rng(seed: number) {
	let x = seed;
	return () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}

/** Adds the fictional week to a (demo) workspace. Idempotent: skipped when already present. */
export function seedFictionalWeek(b: number, today: ISODate = todayParis()) {
	if (one(`SELECT 1 FROM worker WHERE business_id = ? AND name LIKE 'Lina%'`, b)) return;
	tx(() => {
		const monday = startOfWeek(today);
		const owner = one<{ id: number }>(`SELECT id FROM worker WHERE business_id = ? AND kind = 'owner'`, b)!.id;
		// owner: split shift on Mondays, regular days otherwise
		setWeeklyPattern(b, owner, '2000-01-01', [
			{ weekday: 1, intervals: [{ start: 360, end: 540 }, { start: 1020, end: 1200 }] },
			...[2, 3, 4, 5].map((weekday) => ({ weekday, intervals: [{ start: 420, end: 1110 }], breaks: [{ label: 'Déjeuner', start: 720, end: 840, duration: 45 }] }))
		]);
		const lina = Number(run(`INSERT INTO worker (business_id, name, is_owner, kind, hourly_cost_cents, paid_hours_week, can_drive, occasional) VALUES (?, 'Lina (exemple)', 0, 'employee', 2050, 24, 1, 1)`, b).lastInsertRowid);
		const yanis = Number(run(`INSERT INTO worker (business_id, name, is_owner, kind, hourly_cost_cents, paid_hours_week, can_drive, occasional) VALUES (?, 'Yanis (exemple)', 0, 'employee', 1980, 24, 0, 1)`, b).lastInsertRowid);
		run(`INSERT INTO worker (business_id, name, is_owner, kind, visit_rate_cents, coordination_min) VALUES (?, 'Propreté Partenaire (exemple)', 0, 'subcontractor', 4800, 10)`, b);
		for (const w of [lina, yanis]) setWeeklyPattern(b, w, '2000-01-01', [2, 3, 4, 5].map((weekday) => ({ weekday, intervals: [{ start: 420, end: 780 }] })));
		const van = Number(run(`INSERT INTO vehicle (business_id, name, cost_per_km_cents, seats) VALUES (?, 'Utilitaire (exemple)', 45, 3)`, b).lastInsertRowid);
		const crew = Number(run(`INSERT INTO crew (business_id, name, vehicle_id, driver_worker_id, meeting_label, meeting_lat, meeting_lng) VALUES (?, 'Lina et Yanis', ?, ?, 'Dépôt (exemple)', 47.2268, -1.5752)`, b, van, lina).lastInsertRowid);
		run(`INSERT INTO crew_member (crew_id, worker_id) VALUES (?, ?), (?, ?)`, crew, lina, crew, yanis);
		const syndic = createCustomer(b, { name: 'Syndic Exemple Loire (fictif)', kind: 'syndic', source: 'exemple' });
		const s1 = createSite(b, { customer_id: syndic, name: 'Résidence Les Ormeaux (exemple)', address: 'Rue Fictive des Ormeaux, 44000 Nantes', lat: 47.2205, lng: -1.5645, source: 'exemple' });
		const s2 = createSite(b, { customer_id: syndic, name: 'Grand ensemble Erdre (exemple)', address: 'Quai Imaginaire, 44000 Nantes', lat: 47.2295, lng: -1.5505, source: 'exemple' });
		const start = addDays(monday, -28);
		// twice-weekly building + fixed bin duty + monthly deep cleaning (one offer, three lines)
		createContract(b, { site_id: s1, label: 'Parties communes', recurrence: { kind: 'weekly', weekdays: [2, 5], intervalWeeks: 1 }, start_date: start, duration_min: 75, window_start: 480, window_end: 900, price_cents: 6200, quote_line: 'main' });
		const bins = createContract(b, { site_id: s1, label: 'Sortie des conteneurs', recurrence: { kind: 'weekly', weekdays: [2], intervalWeeks: 1 }, start_date: start, duration_min: 15, window_start: 420, window_end: 450, fixed_start: 420, price_cents: 1200, supplies_cents: 0 });
		createContract(b, { site_id: s1, label: 'Nettoyage approfondi', recurrence: { kind: 'monthly_nth', nth: 1, weekday: 3 }, start_date: start, duration_min: 150, window_start: 480, window_end: 1080, price_cents: 18000 });
		// crew job: a large building done by the two cleaners in the van
		const big = createContract(b, { site_id: s2, label: 'Entretien en binôme', recurrence: { kind: 'weekly', weekdays: [3, 4], intervalWeeks: 1 }, start_date: start, duration_min: 120, window_start: 480, window_end: 780, billing_mode: 'monthly', price_cents: 98000, proration: 'calendar_days' });
		run(`UPDATE contract_term SET crew_id = ? WHERE contract_id = ?`, crew, big);
		void bins;
		// a Thursday absence of Yanis this week
		run(`INSERT INTO unavailability (business_id, worker_id, start_date, end_date, label) VALUES (?, ?, ?, ?, 'Absence (exemple)')`, b, yanis, addDays(monday, 3), addDays(monday, 3));
	});
}

const STREETS = ['rue des Lilas', 'avenue des Platanes', 'boulevard du Lac', 'rue de la Forge', 'allée des Cèdres', 'quai des Brumes', 'rue du Moulin', 'place des Tilleuls'];

/** A fictional 20-person company: owner, 15 employees, 2 planners/leads, 2 partners, 4 vans, 4 crews. */
export function seedCompany20(b: number, today: ISODate = todayParis(), sites = 160) {
	if (one(`SELECT 1 FROM worker WHERE business_id = ? AND name LIKE 'Agent 01%'`, b)) return;
	const rnd = rng(2026);
	tx(() => {
		const owner = one<{ id: number }>(`SELECT id FROM worker WHERE business_id = ? AND kind = 'owner'`, b)!.id;
		run(`UPDATE worker SET name = 'Dirigeant (exemple)' WHERE id = ?`, owner);
		const people: number[] = [];
		for (let i = 1; i <= 17; i++) {
			const id = Number(
				run(
					`INSERT INTO worker (business_id, name, is_owner, kind, hourly_cost_cents, paid_hours_week, can_drive, skills, base_lat, base_lng, base_label) VALUES (?, ?, 0, 'employee', ?, ?, ?, ?, ?, ?, ?)`,
					b, `Agent ${String(i).padStart(2, '0')} (exemple)`, 1950 + Math.round(rnd() * 400), [24, 28, 30, 35][i % 4], i % 3 === 0 ? 0 : 1,
					JSON.stringify(i % 5 === 0 ? ['vitrerie'] : i % 7 === 0 ? ['monobrosse'] : []), 47.17 + rnd() * 0.1, -1.63 + rnd() * 0.16, 'Domicile (exemple)'
				).lastInsertRowid
			);
			people.push(id);
			const split = i % 4 === 0;
			setWeeklyPattern(b, id, '2000-01-01', [1, 2, 3, 4, 5].map((weekday) => ({ weekday, intervals: split ? [{ start: 360, end: 570 }, { start: 1020, end: 1230 }] : [{ start: 420, end: 960 }], breaks: split ? [] : [{ label: 'Pause', start: 690, end: 810, duration: 30 }] })));
		}
		for (const n of ['Partenaire Nord (exemple)', 'Partenaire Sud (exemple)']) run(`INSERT INTO worker (business_id, name, is_owner, kind, visit_rate_cents, coordination_min) VALUES (?, ?, 0, 'subcontractor', ?, 10)`, b, n, 4200 + Math.round(rnd() * 1500));
		const crews: number[] = [];
		for (let c = 0; c < 4; c++) {
			const van = Number(run(`INSERT INTO vehicle (business_id, name, cost_per_km_cents, seats) VALUES (?, ?, 45, 3)`, b, `Utilitaire ${c + 1} (exemple)`).lastInsertRowid);
			const a = people[c * 2];
			const d = people[c * 2 + 1];
			const driver = [a, d].find((x) => one<{ can_drive: number }>(`SELECT can_drive FROM worker WHERE id = ?`, x)!.can_drive) ?? a;
			run(`UPDATE worker SET can_drive = 1 WHERE id = ?`, driver);
			const crew = Number(run(`INSERT INTO crew (business_id, name, vehicle_id, driver_worker_id, meeting_label, meeting_lat, meeting_lng) VALUES (?, ?, ?, ?, 'Dépôt (exemple)', 47.215, -1.56)`, b, `Équipe ${c + 1}`, van, driver).lastInsertRowid);
			run(`INSERT INTO crew_member (crew_id, worker_id) VALUES (?, ?), (?, ?)`, crew, a, crew, d);
			crews.push(crew);
		}
		const solo = people.slice(8);
		const custs = Array.from({ length: 24 }, (_, i) => createCustomer(b, { name: `${i % 3 ? 'Syndic' : 'Société'} Exemple ${i + 1} (fictif)`, kind: i % 3 ? 'syndic' : 'entreprise', source: 'exemple' }));
		const start = addDays(startOfWeek(today), -35);
		for (let i = 0; i < sites; i++) {
			const s = createSite(b, {
				customer_id: custs[i % custs.length],
				name: `Site ${String(i + 1).padStart(3, '0')} (exemple)`,
				address: `${1 + (i % 90)} ${STREETS[i % STREETS.length]} (fictif), Nantes`,
				lat: 47.17 + rnd() * 0.1,
				lng: -1.64 + rnd() * 0.17,
				source: 'exemple'
			});
			const wd = (i % 5) + 1;
			const twice = i % 6 === 0;
			const monthly = i % 5 === 0;
			const c = createContract(b, {
				site_id: s,
				recurrence: i % 17 === 0 ? { kind: 'monthly_nth', weekday: wd, nth: 1 } : { kind: 'weekly', weekdays: twice ? [wd, ((wd + 1) % 5) + 1] : [wd], intervalWeeks: i % 9 === 0 ? 2 : 1 },
				start_date: start,
				duration_min: i % 8 === 0 ? 60 : [45, 60, 75, 90, 120][i % 5],
				window_start: 420,
				window_end: i % 8 === 0 ? 960 : i % 4 === 0 ? 600 : 1020,
				billing_mode: monthly ? 'monthly' : 'per_visit',
				price_cents: monthly ? 35000 + Math.round(rnd() * 60000) : 4500 + Math.round(rnd() * 4000)
			});
			const crew = i % 8 === 0 ? crews[i % crews.length] : null;
			const worker = crew ? null : i % 23 === 0 ? null : solo[i % solo.length];
			run(`UPDATE contract_term SET worker_id = ?, crew_id = ? WHERE contract_id = ?`, worker, crew, c);
			run(`UPDATE contract SET worker_id = ? WHERE id = ?`, worker, c);
		}
	});
	return { people: all(`SELECT id FROM worker WHERE business_id = ?`, b).length };
}
