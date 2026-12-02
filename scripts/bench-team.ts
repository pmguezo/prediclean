// Benchmark of the larger case: a fictional 20-person company (160 sites by default), measured through
// the same entry points as the app. Fresh temp database, providers offline unless BENCH_PROVIDERS=1.
//   node --max-old-space-size=3000 scripts/bench-team.ts [sites=160] [out.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sites = Number(process.argv[2] ?? 160);
const out = process.argv[3];
if (process.env.BENCH_PROVIDERS !== '1') process.env.PROVIDERS_OFFLINE = '1';
process.env.JOBS = 'off';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prediclean-bench-team-'));
process.env.DATABASE_PATH = path.join(dir, 'bench.db');

const { getDb, run } = await import('../src/lib/server/db/index.ts');
const { updateSettings } = await import('../src/lib/server/settings.ts');
const { seedCompany20 } = await import('../src/lib/server/seeds.ts');
const { dayResources, replacementProposals, assignVisit } = await import('../src/lib/server/team.ts');
const { ledger, measures } = await import('../src/lib/server/ledger.ts');
const { roundView } = await import('../src/lib/server/roundview.ts');
const { compare, applyAction } = await import('../src/lib/server/scenariolab.ts');
const { checkRecurring } = await import('../src/lib/server/simulate.ts');
const { pilotageHome } = await import('../src/lib/server/pilotage.ts');
const { plannedVisits } = await import('../src/lib/server/round.ts');
const { addDays, startOfWeek, todayParis } = await import('../src/lib/domain/dates.ts');

getDb();
const b = Number(run(`INSERT INTO business (name, is_demo) VALUES ('Bench équipe (fictif)', 2)`).lastInsertRowid);
run(`INSERT INTO worker (business_id, name, is_owner, kind) VALUES (?, 'Dirigeant (fictif)', 1, 'owner')`, b);
run(`INSERT INTO settings (business_id) VALUES (?)`, b);
updateSettings(b, { onboarded: true, base: { label: 'Dépôt fictif', lat: 47.215, lng: -1.56 }, end: { label: 'Dépôt fictif', lat: 47.215, lng: -1.56 } });
const t0 = performance.now();
seedCompany20(b, todayParis(), sites);
const seedMs = Math.round(performance.now() - t0);

const monday = addDays(startOfWeek(todayParis()), 7);
const thursday = addDays(monday, 3);
const results: { name: string; ms: number[]; note?: string }[] = [];
async function time(name: string, fn: () => unknown, reps = 3, note?: string) {
	const ms: number[] = [];
	let r: unknown;
	for (let i = 0; i < reps; i++) {
		const s = performance.now();
		r = await fn();
		ms.push(Math.round((performance.now() - s) * 10) / 10);
	}
	results.push({ name, ms, note });
	console.log(`${name.padEnd(44)} cold ${String(ms[0]).padStart(8)} ms   warm ${ms.slice(1).join(' / ')} ms${note ? '   ' + note : ''}`);
	return r;
}

const visitsWeek = plannedVisits(b, monday, addDays(monday, 6)).length;
await time('jour : toutes les tournées (20 personnes)', () => dayResources(b, thursday));
await time('semaine : calendrier (roundView 7 j)', () => roundView(b, monday, addDays(monday, 6)));
await time('mois : grand livre', () => measures(ledger(b, monday, addDays(monday, 29)).records));
await time('année : projection (grand livre 365 j)', () => measures(ledger(b, monday, addDays(monday, 364)).records), 2);
await time('Pilotage : vue du mois', () => pilotageHome(b, monday), 2);
const days = dayResources(b, thursday);
const someone = days.find((d) => !d.crewId && d.visits.length > 1)!;
const target = days.find((d) => !d.crewId && d.workerId !== someone.workerId && d.visits.length)!;
await time('réaffectation : contrôle d’une affectation', () => {
	try {
		assignVisit(b, someone.visits[0].contract.id, thursday, { workerId: target.workerId }, { force: false });
	} catch {
		/* refusal is a valid outcome */
	}
}, 3);
const props = (await time('absence du jeudi : propositions', () => replacementProposals(b, someone.workerId!, thursday, thursday), 2)) as { method: string; feasible: boolean }[];
await time('devis récurrent (2 j/sem., 26 sem.)', () => checkRecurring(b, { target: { lat: 47.2, lng: -1.57, label: 'Prospect fictif' }, durationMin: 60, windowStart: 420, windowEnd: 1020, from: monday, to: monday, recurrence: { kind: 'weekly', weekdays: [2, 4], intervalWeeks: 1 }, startDate: monday, horizonWeeks: 26 }), 2);
const sc = applyAction(b, { kind: 'reprice', contractId: someone.visits[0].contract.id, priceCents: 9900, from: monday }).scenarioId;
await time('comparaison de scénario sur l’année', () => compare(b, [sc], 'year', monday), 2);

const report = {
	at: new Date().toISOString(),
	host: os.hostname(),
	cpus: os.cpus().length,
	node: process.version,
	providers: process.env.PROVIDERS_OFFLINE === '1' ? 'offline (estimations)' : 'en ligne',
	dataset: { people: 20, sites, visitsPerWeek: visitsWeek, seedMs },
	solver: props[0]?.method,
	results
};
console.log(JSON.stringify({ dataset: report.dataset, solver: report.solver }));
if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2));
fs.rmSync(dir, { recursive: true, force: true });
