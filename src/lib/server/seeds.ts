// Fictional, repeatable datasets (never real people or records), from the shared fixtures.
import { all } from './db/index.ts';
import { seedExample } from './examples.ts';
import { companyFixture } from '#lib/fixtures/examples.ts';
import { todayParis, type ISODate } from '#lib/domain/dates.ts';

/** A fictional 20-person company (benchmark of the larger case and the equipe example). */
export function seedCompany20(b: number, today: ISODate = todayParis(), sites = 160) {
	seedExample(b, companyFixture(sites), { today, startWeeksBack: 5 });
	return { people: all(`SELECT id FROM worker WHERE business_id = ?`, b).length };
}
