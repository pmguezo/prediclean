// Timing benchmark on a fictional dataset (never real pilot data).
//   node --env-file=.env scripts/bench.ts [contracts=25] [out.json]
// Runs against a fresh database file in a temp dir, providers offline (estimates only)
// unless BENCH_PROVIDERS=1. Records dataset size and cold/warm timings.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const n = Number(process.argv[2] ?? 25);
const out = process.argv[3];
if (process.env.BENCH_PROVIDERS !== '1') process.env.PROVIDERS_OFFLINE = '1';
process.env.JOBS = 'off';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prediclean-bench-'));
process.env.DATABASE_PATH = path.join(dir, 'bench.db');

const { getDb, run } = await import('../src/lib/server/db/index.ts');
const { updateSettings } = await import('../src/lib/server/settings.ts');
const { createContract, createSite } = await import('../src/lib/server/records.ts');
const { roundView } = await import('../src/lib/server/roundview.ts');
const { forecast } = await import('../src/lib/server/forecast.ts');
const { simulate, checkRecurring } = await import('../src/lib/server/simulate.ts');

getDb();
const b = Number(run(`INSERT INTO business (name) VALUES ('Bench (fictif)')`).lastInsertRowid);
run(`INSERT INTO worker (business_id, name, is_owner) VALUES (?, 'Moi', 1)`, b);
run(`INSERT INTO settings (business_id) VALUES (?)`, b);
updateSettings(b, { onboarded: true, base: { label: 'Base fictive', lat: 47.2184, lng: -1.5536 }, end: { label: 'Base fictive', lat: 47.2184, lng: -1.5536 } });

// deterministic pseudo-random positions around Nantes
let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const sites: number[] = [];
for (let i = 0; i < n + 1; i++) {
	sites.push(createSite(b, { name: `Site fictif ${i + 1}`, address: `${i + 1} rue Fictive`, lat: 47.18 + rnd() * 0.09, lng: -1.62 + rnd() * 0.14 }));
}
for (let i = 0; i < n; i++) {
	const wd = (i % 5) + 1;
	createContract(b, {
		site_id: sites[i],
		recurrence: i === n - 1 ? { kind: 'monthly_nth', weekday: 2, nth: 1 } : { kind: 'weekly', weekdays: i % 7 === 0 ? [wd, ((wd + 2) % 5) + 1] : [wd], intervalWeeks: 1 },
		start_date: '2026-09-01',
		duration_min: 45 + (i % 4) * 15,
		window_start: 360,
		window_end: 1200,
		billing_mode: i % 6 === 0 ? 'monthly' : 'per_visit',
		price_cents: i % 6 === 0 ? 40000 : 5000
	});
}

const results: { name: string; ms: number[] }[] = [];
async function time(name: string, fn: () => unknown, reps = 3) {
	const ms: number[] = [];
	for (let r = 0; r < reps; r++) {
		const t0 = performance.now();
		await fn();
		ms.push(Math.round((performance.now() - t0) * 10) / 10);
	}
	results.push({ name, ms });
	console.log(`${name.padEnd(34)} cold ${String(ms[0]).padStart(8)} ms   warm ${ms.slice(1).join(' / ')} ms`);
}

await time('ouvrir un jour (roundView 1 j)', () => roundView(b, '2026-12-03', '2026-12-03'));
await time('ouvrir une semaine (roundView 7 j)', () => roundView(b, '2026-11-30', '2026-12-06'));
await time('prévision du mois', () => forecast(b, 'month', '2026-12-15', null));
await time('prévision de l’année', () => forecast(b, 'year', '2027-06-15', null), 2);
await time('simuler un devis (9 semaines)', () =>
	simulate(b, { siteId: sites[n], durationMin: 60, windowStart: 360, windowEnd: 1260, from: '2026-12-07', to: '2027-02-07' }), 2);
await time('devis récurrent (26 semaines)', () =>
	checkRecurring(b, { siteId: sites[n], durationMin: 60, windowStart: 360, windowEnd: 1260, from: '2026-12-07', to: '2026-12-07', recurrence: { kind: 'weekly', weekdays: [2, 4], intervalWeeks: 1 }, startDate: '2026-12-07', horizonWeeks: 26 }), 2);

const report = {
	at: new Date().toISOString(),
	host: os.hostname(),
	cpus: os.cpus().length,
	node: process.version,
	providers: process.env.PROVIDERS_OFFLINE === '1' ? 'offline (estimations)' : 'en ligne',
	dataset: { contracts: n, sites: n + 1 },
	results
};
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2));
fs.rmSync(dir, { recursive: true, force: true });
