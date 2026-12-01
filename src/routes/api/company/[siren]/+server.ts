import { json } from '@sveltejs/kit';
import { companyInfo } from '#lib/server/company.ts';
import { syndicPortfolio } from '#lib/server/prospecting.ts';
import { all } from '#lib/server/db/index.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	const r = await companyInfo(params.siren);
	const establishments = all<{ siret: string; name: string; address: string | null; postcode: string | null; city: string | null; category: string }>(
		`SELECT siret, name, address, postcode, city, category FROM pub_etab WHERE siren = ? LIMIT 20`,
		params.siren
	);
	const portfolio = establishments.map((e) => ({ siret: e.siret, ...syndicPortfolio(e.siret) }));
	return json({ ...r, establishments, portfolio });
};
