import { describe, expect, it } from 'vitest';
import { freshDb, newBusiness } from './testkit.ts';
import { run } from './db/index.ts';
import { search } from './prospecting.ts';
import { saveManualContact } from './contacts.ts';

describe('prospecting optional filters and contact summaries', () => {
	it('filters professional-syndic copros, expiring mandates, lot ranges, public buyers and known contacts', () => {
		freshDb();
		const b = newBusiness();
		// Seed 2 syndics + 1 public buyer + 3 copros inside Nantes bbox
		const e1 = run(
			`INSERT INTO pub_etab (siret, siren, name, category, address, postcode, city, lat, lng, in_region, source_date, seen_at)
			 VALUES ('30935834900095', '309358349', 'CABINET THIERRY', 'syndic', '1 rue X', '44000', 'NANTES', 47.218, -1.554, 1, '2026-12-01', '2026-12-01')`
		).lastInsertRowid as number;
		run(`INSERT INTO pub_etab_rtree VALUES (?, -1.554, -1.554, 47.218, 47.218)`, e1);

		const ePub = run(
			`INSERT INTO pub_etab (siret, siren, name, naf, legal_form, category, address, postcode, city, lat, lng, in_region, source_date, seen_at)
			 VALUES ('21440109300015', '214401093', 'MAIRIE DE NANTES', '84.11Z', '7210', 'bureaux', '2 rue Hôtel de Ville', '44000', 'NANTES', 47.219, -1.553, 1, '2026-12-01', '2026-12-01')`
		).lastInsertRowid as number;
		run(`INSERT INTO pub_etab_rtree VALUES (?, -1.553, -1.553, 47.219, 47.219)`, ePub);

		const cPro = run(
			`INSERT INTO pub_copro (rnic_id, name, address, postcode, city, lat, lng, syndic_type, syndic_name, syndic_siret, mandate, mandate_end, lots_total, source_date, seen_at)
			 VALUES ('AA1', 'Résidence Pro', '10 rue A', '44000', 'NANTES', 47.218, -1.555, 'professionnel', 'CABINET THIERRY', '30935834900095', 'Mandat en cours', '2027-06-01', 42, '2026-12-01', '2026-12-01')`
		).lastInsertRowid as number;
		run(`INSERT INTO pub_copro_rtree VALUES (?, -1.555, -1.555, 47.218, 47.218)`, cPro);

		const cBenevole = run(
			`INSERT INTO pub_copro (rnic_id, name, address, postcode, city, lat, lng, syndic_type, mandate, lots_total, source_date, seen_at)
			 VALUES ('AA2', 'Petite Bénévole', '12 rue B', '44000', 'NANTES', 47.218, -1.556, 'bénévole', 'Mandat en cours', 6, '2026-12-01', '2026-12-01')`
		).lastInsertRowid as number;
		run(`INSERT INTO pub_copro_rtree VALUES (?, -1.556, -1.556, 47.218, 47.218)`, cBenevole);

		saveManualContact(b, '30935834900095', { channel: 'phone', value: '0240477851' });

		const area = [{ id: 'a1', name: 'Nantes', kind: 'radius' as const, lat: 47.218, lng: -1.554, km: 2 }];

		// onlyProSyndic hides bénévole
		const r1 = search(b, area, { categories: ['copro', 'bureaux'], onlyProSyndic: true, excludePublic: true });
		expect(r1.copros.map((c) => c.rnicId)).toEqual(['AA1']);
		expect(r1.stats.hiddenWithoutSyndic).toBe(1);
		expect(r1.copros[0].contacts?.phone).toBe('02 40 47 78 51');
		expect(r1.etabs).toHaveLength(0); // public buyer excluded

		// mandateFilter expiring_12m matches 2027-06-01
		const r2 = search(b, area, { categories: ['copro'], onlyProSyndic: true, mandateFilter: 'expiring_12m', onlyWithContacts: true });
		expect(r2.copros).toHaveLength(1);

		// maxLots excludes 42-lot building
		const r3 = search(b, area, { categories: ['copro'], maxLots: 20 });
		expect(r3.copros.map((c) => c.rnicId)).toEqual(['AA2']);
	});
});
