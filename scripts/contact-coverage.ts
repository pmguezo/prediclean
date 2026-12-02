// Measured coverage of « Rechercher les coordonnées » on 50 distinct Loire-Atlantique buyers
// (25 syndics, 25 offices), deterministic sample, on a COPY of the public index (no business data).
//   node scripts/contact-coverage.ts <copy-of-db> <out.json>
import fs from 'node:fs';
const [file, out] = process.argv.slice(2);
process.env.DATABASE_PATH = file;
process.env.JOBS = 'off';
const { openDb, setDb, all } = await import('../src/lib/server/db/index.ts');
setDb(openDb(file, { backupBeforeMigrate: false }));
const { discover } = await import('../src/lib/server/contacts.ts');
const pick = (cat: string) =>
	all<{ siret: string; siren: string; name: string; city: string }>(
		`SELECT siret, siren, name, city FROM pub_etab WHERE category = ? AND in_region = 1 AND lat IS NOT NULL AND diffusion = 'O' AND (etat IS NULL OR etat = 'A')
		 ORDER BY substr(siret, 9, 5) || siret`,
		cat
	);
const seen = new Set<string>();
const sample: { siret: string; name: string; kind: string }[] = [];
for (const [cat, kind] of [['syndic', 'syndic'], ['bureaux', 'bureau']] as const) {
	let n = 0;
	for (const r of pick(cat)) {
		if (seen.has(r.siren)) continue;
		seen.add(r.siren);
		sample.push({ siret: r.siret, name: r.name, kind });
		if (++n === 25) break;
	}
}
const rows = [];
for (const [i, s] of sample.entries()) {
	const t0 = Date.now();
	let d;
	try {
		d = await discover(s.siret);
	} catch (e) {
		d = { status: 'error', found: [], website: null, detail: (e as Error).message };
	}
	const good = (ch: string) => d.found.some((f: { channel: string; branchMatch: string }) => f.channel === ch && (f.branchMatch === 'matched' || f.branchMatch === 'head_office'));
	const any = (ch: string) => d.found.some((f: { channel: string }) => f.channel === ch);
	const wrong = d.found.length > 0 && d.found.filter((f: { channel: string }) => f.channel !== 'website').every((f: { branchMatch: string }) => f.branchMatch === 'wrong');
	const ambiguous = !wrong && d.found.some((f: { branchMatch: string; channel: string }) => f.channel !== 'website' && f.branchMatch === 'ambiguous') && !good('phone') && !good('email');
	const row = { i: i + 1, kind: s.kind, siret: s.siret, status: d.status, website: d.website, phone: good('phone'), phoneAny: any('phone'), email: good('email'), emailAny: any('email'), form: any('form'), wrong, ambiguous, ms: Date.now() - t0, detail: d.detail };
	rows.push(row);
	console.log(`${String(i + 1).padStart(2)} ${s.kind.padEnd(7)} ${d.status.padEnd(11)} tel:${row.phone ? 'O' : row.phoneAny ? '?' : '-'} mail:${row.email ? 'O' : row.emailAny ? '?' : '-'} form:${row.form ? 'O' : '-'} ${wrong ? 'MAUVAIS' : ''}${ambiguous ? 'AMBIGU' : ''}`);
}
const summarize = (rs: typeof rows) => ({
	n: rs.length,
	phoneCorrectBranch: rs.filter((r) => r.phone).length,
	genericEmail: rs.filter((r) => r.email).length,
	formOnly: rs.filter((r) => r.form && !r.phone && !r.email).length,
	ambiguous: rs.filter((r) => r.ambiguous).length,
	wrong: rs.filter((r) => r.wrong).length,
	unknown: rs.filter((r) => !r.phoneAny && !r.emailAny && !r.form).length,
	noWebsiteFound: rs.filter((r) => r.status === 'no_website').length,
	accessLimited: rs.filter((r) => r.status === 'blocked' || r.status === 'unreachable').length
});
const report = { at: new Date().toISOString(), method: 'SIRENE identity → OpenStreetMap (Overpass) website/phone/email near the branch → website pages (robots.txt honoured, ≤3 pages) → generic mailbox, business phone, contact form', all: summarize(rows), syndics: summarize(rows.filter((r) => r.kind === 'syndic')), offices: summarize(rows.filter((r) => r.kind === 'bureau')), rows: rows.map(({ siret, ...r }) => ({ ...r, siret: siret.slice(0, 9) + '…' })) };
fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ all: report.all, syndics: report.syndics, offices: report.offices }, null, 1));
