// Batch contact enrichment for public buyers in the local index (run outside request paths).
//   node --env-file=.env scripts/enrich-contacts.ts [--syndics] [--etabs 120] [--force] [--db path]
//
// Starts with distinct professional syndics (ranked by number of managed copropriétés) so a few
// dozen verified discoveries cover thousands of buildings, then optionally enriches regional
// offices and business centres. Strictly honours robots.txt and stores provenance in buyer_contact.
import { all, openDb, setDb } from '../src/lib/server/db/index.ts';
import { discover } from '../src/lib/server/contacts.ts';

const args = process.argv.slice(2);
const has = (flag: string) => args.includes(`--${flag}`);
const opt = (name: string) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : undefined;
};

const dbPath = opt('db');
const force = has('force');
const runSyndics = has('syndics') || (!has('etabs'));
const etabsLimit = Number(opt('etabs') ?? (has('syndics') ? 0 : 120));
const concurrency = Math.max(1, Math.min(6, Number(opt('concurrency') ?? 4)));

if (dbPath) process.env.DATABASE_PATH = dbPath;
process.env.JOBS = 'off';

const db = openDb(dbPath, { backupBeforeMigrate: false });
setDb(db);

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

const targets: { siret: string; name: string; kind: string; weight: number }[] = [];
const seen = new Set<string>();

if (runSyndics) {
	const syndics = all<{ siret: string; name: string; copros: number }>(
		`SELECT e.siret, e.name, count(c.id) AS copros
		 FROM pub_copro c
		 JOIN pub_etab e ON e.siret = c.syndic_siret
		 LEFT JOIN contact_lookup l ON l.siret = e.siret
		 WHERE c.syndic_siret IS NOT NULL
		   AND (? = 1 OR l.siret IS NULL OR l.at < datetime('now', '-30 days'))
		 GROUP BY e.siret
		 ORDER BY copros DESC`,
		force ? 1 : 0
	);
	for (const s of syndics) {
		if (seen.has(s.siret)) continue;
		seen.add(s.siret);
		targets.push({ siret: s.siret, name: s.name, kind: 'syndic', weight: s.copros });
	}
}

if (etabsLimit > 0) {
	const etabs = all<{ siret: string; name: string; category: string }>(
		`SELECT e.siret, e.name, e.category
		 FROM pub_etab e
		 LEFT JOIN contact_lookup l ON l.siret = e.siret
		 WHERE e.in_region = 1
		   AND e.category IN ('centre_affaires', 'bureaux')
		   AND (e.etat IS NULL OR e.etat = 'A')
		   AND upper(e.name) NOT LIKE 'SCI %'
		   AND e.name != 'Nom non diffusé'
		   AND (? = 1 OR l.siret IS NULL OR l.at < datetime('now', '-30 days'))
		 ORDER BY CASE e.category WHEN 'centre_affaires' THEN 0 ELSE 1 END,
		          e.is_hq DESC, e.id
		 LIMIT ?`,
		force ? 1 : 0,
		etabsLimit
	);
	for (const e of etabs) {
		if (seen.has(e.siret)) continue;
		seen.add(e.siret);
		targets.push({ siret: e.siret, name: e.name, kind: e.category, weight: 1 });
	}
}

log(`Enrichissement : ${targets.length} établissement(s) à traiter (concurrence ${concurrency})`);

let idx = 0;
let foundCount = 0;
let phonesCount = 0;
let emailsCount = 0;
let coprosCovered = 0;

async function worker() {
	while (idx < targets.length) {
		const i = idx++;
		const t = targets[i];
		try {
			const d = await discover(t.siret, { skipOverpass: true });
			const hasPhone = d.found.some((f) => f.channel === 'phone');
			const hasEmail = d.found.some((f) => f.channel === 'email');
			if (hasPhone || hasEmail) {
				foundCount++;
				if (hasPhone) phonesCount++;
				if (hasEmail) emailsCount++;
				if (t.kind === 'syndic') coprosCovered += t.weight;
			}
			if ((i + 1) % 20 === 0 || i + 1 === targets.length || hasPhone || hasEmail) {
				log(`[${i + 1}/${targets.length}] ${t.kind.padEnd(15)} ${d.status.padEnd(11)} ${hasPhone ? 'tel ' : ''}${hasEmail ? 'mail ' : ''}| ${t.name.slice(0, 42)}${d.website ? ` (${d.website})` : ''}`);
			}
		} catch (e) {
			log(`[${i + 1}/${targets.length}] ERR ${t.name}: ${(e as Error).message}`);
		}
	}
}

await Promise.all(Array.from({ length: concurrency }, () => worker()));
log(`Terminé : ${foundCount}/${targets.length} avec téléphone ou e-mail (${phonesCount} tél, ${emailsCount} e-mail ; ${coprosCovered} copropriétés couvertes par ces syndics).`);
