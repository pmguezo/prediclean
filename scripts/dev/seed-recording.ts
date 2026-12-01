// Fictional dataset for the landing-page clips (never used in production data).
//   DATA_DIR=/tmp/rec TESTER_EMAIL=... node scripts/tester.ts provision
//   DATA_DIR=/tmp/rec node scripts/dev/seed-recording.ts
import { openDb, setDb } from '../../src/lib/server/db/index.ts';
import { seedDemoRound } from '../../src/lib/server/demo.ts';
import { todayParis } from '../../src/lib/domain/dates.ts';

const db = openDb();
setDb(db);
const b = (db.prepare(`SELECT id FROM business WHERE is_demo = 0 ORDER BY id LIMIT 1`).get() as { id: number }).id;
db.prepare(
	`UPDATE settings SET onboarded = 1, base_label = 'Domicile (fictif)', base_lat = 47.2268, base_lng = -1.5752, end_label = 'Domicile (fictif)', end_lat = 47.2268, end_lng = -1.5752,
	 sender_name = 'Camille Exemple', sender_company = 'Net & Clair (fictif)', sender_phone = '06 00 00 00 00' WHERE business_id = ?`
).run(b);
if (!(db.prepare(`SELECT 1 FROM site WHERE business_id = ?`).get(b))) seedDemoRound(b);

// fictional public records around Saint-Félix / Erdre
const today = todayParis();
db.prepare(`DELETE FROM pub_copro`).run();
db.prepare(`DELETE FROM pub_copro_rtree`).run();
db.prepare(`DELETE FROM pub_etab`).run();
db.prepare(`DELETE FROM pub_etab_rtree`).run();
const syndics = [
	{ siret: '00000000100011', name: 'CABINET HORIZON SYNDIC (FICTIF)', addr: '3 RUE IMAGINAIRE', pc: '44000', city: 'NANTES', lat: 47.2196, lng: -1.5571, inr: 1 },
	{ siret: '00000000200012', name: 'GESTION DES DEUX RIVES (FICTIF)', addr: '8 QUAI INVENTÉ', pc: '44000', city: 'NANTES', lat: 47.2135, lng: -1.5512, inr: 1 },
	{ siret: '00000000300013', name: 'ATLANTIQUE COPRO CONSEIL (FICTIF)', addr: '12 AVENUE FICTIVE', pc: '35000', city: 'RENNES', lat: 48.1105, lng: -1.6789, inr: 0 }
];
const ie = db.prepare(
	`INSERT INTO pub_etab (siret, siren, name, naf, category, employees_band, is_hq, address, postcode, city, commune, lat, lng, geo_precision, diffusion, in_region, source_date, seen_at, etat)
	 VALUES (?, ?, ?, '68.32A', 'syndic', '11', 1, ?, ?, ?, ?, ?, ?, 'fictif', 'O', ?, ?, datetime('now'), 'A') RETURNING id`
);
const re = db.prepare(`INSERT INTO pub_etab_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)`);
for (const s of syndics) {
	const { id } = ie.get(s.siret, s.siret.slice(0, 9), s.name, s.addr, s.pc, s.city, s.pc === '44000' ? '44109' : '35238', s.lat, s.lng, s.inr, today) as { id: number };
	re.run(id, s.lng, s.lng, s.lat, s.lat);
}
const names = ['Les Glycines', 'Le Clos des Tilleuls', 'Résidence Erdre', 'Les Jardins de Félix', 'Le Belvédère', 'Les Hortensias', 'Villa Marine', 'Le Parc Fleuri', 'Les Mûriers', 'Le Cèdre', 'Les Ormeaux', 'Le Quai Vert', 'Les Peupliers', 'La Roseraie', 'Le Moulin', 'Les Acacias', 'Le Square', 'Les Lilas'];
const ic = db.prepare(
	`INSERT INTO pub_copro (rnic_id, name, address, postcode, city, commune, lat, lng, syndic_type, syndic_name, syndic_siret, syndic_city, mandate, mandate_end, lots_total, lots_main, lots_housing, lots_parking, construction, last_update, source_date, seen_at)
	 VALUES (?, ?, ?, '44000', 'Nantes', '44109', ?, ?, ?, ?, ?, ?, 'Mandat en cours', '2027-06-30', ?, ?, ?, ?, 'De 1975 à 1993', '2026-10-15', ?, datetime('now')) RETURNING id`
);
const rc = db.prepare(`INSERT INTO pub_copro_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)`);
let seed = 7;
const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
names.forEach((n, i) => {
	const lat = 47.226 + rnd() * 0.016;
	const lng = -1.561 + rnd() * 0.024;
	const s = syndics[i % 3];
	const pro = i % 7 !== 6;
	const lots = 12 + Math.round(rnd() * 90);
	const { id } = ic.get(
		`ZZ${String(1000000 + i)}`, `${n} (fictive)`, `${10 + i} rue Fictive`, lat, lng, pro ? 'professionnel' : 'bénévole', pro ? s.name : null, pro ? s.siret : null, pro ? s.city : null,
		lots, Math.round(lots * 0.6), Math.round(lots * 0.55), Math.round(lots * 0.3), today
	) as { id: number };
	rc.run(id, lng, lng, lat, lat);
});
db.prepare(`DELETE FROM source_meta`).run();
db.prepare(
	`INSERT INTO source_meta (source, label, source_date, imported_at, rows, url, licence, scope, mapping_version) VALUES ('rnic', 'Données fictives de démonstration', ?, datetime('now'), ?, '', 'démonstration', 'fictif', 'v1-2026-12-01')`
).run(today, names.length);
console.log('seeded recording dataset for business', b);
