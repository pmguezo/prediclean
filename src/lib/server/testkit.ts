// Test helpers: an isolated in-memory workspace with explicit travel inputs.
// Used by *.spec.ts only (no provider calls: PROVIDERS_OFFLINE=1).
import { openDb, setDb, run } from './db/index.ts';
import { updateSettings, type SettingsPatch } from './settings.ts';
import { makeLoc } from './geo/travel.ts';

process.env.PROVIDERS_OFFLINE = '1';
process.env.JOBS = 'off';

export type P = { lat: number; lng: number };

export function freshDb() {
	const db = openDb(':memory:');
	setDb(db);
	return db;
}

export function newBusiness(name = 'Test', patch: SettingsPatch = {}, home: P = { lat: 47.2, lng: -1.6 }): number {
	const b = Number(run(`INSERT INTO business (name) VALUES (?)`, name).lastInsertRowid);
	run(`INSERT INTO worker (business_id, name, is_owner) VALUES (?, 'Moi', 1)`, b);
	run(`INSERT INTO settings (business_id) VALUES (?)`, b);
	updateSettings(b, {
		onboarded: true,
		base: { label: 'Maison', ...home },
		end: { label: 'Maison', ...home },
		workingDays: [1, 2, 3, 4, 5],
		dayStart: 420,
		dayEnd: 1140,
		breaks: [],
		bufferMin: 0,
		hourlyValueCents: 2400,
		vehicleComponents: { fuelPerKmCents: 0, maintenancePerKmCents: 0, tyresPerKmCents: 0, depreciationPerKmCents: 0, insurancePerKmCents: 0, otherPerKmCents: 40 },
		targetMarginBp: 2000,
		defaultSuppliesCents: 600,
		overheadPerHourCents: 0,
		overheadPerVisitCents: 0,
		paidWaiting: false,
		...patch
	});
	return b;
}

/** Owner travel correction in one direction (minutes, km). */
export function override(b: number, from: P, to: P, minutes: number, km: number) {
	run(
		`INSERT OR REPLACE INTO travel_override (business_id, from_key, to_key, minutes, meters) VALUES (?, ?, ?, ?, ?)`,
		b, makeLoc(from.lat, from.lng).key, makeLoc(to.lat, to.lng).key, minutes, km * 1000
	);
}

/** Symmetric corrections for every pair in a small table. */
export function overrides(b: number, entries: [P, P, number, number][]) {
	for (const [a, c, m, km] of entries) {
		override(b, a, c, m, km);
		override(b, c, a, m, km);
	}
}
