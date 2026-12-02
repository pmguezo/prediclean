import { json, error } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { bundleQuote, syndicBuildings } from '#lib/server/bundle.ts';
import { ValidationError } from '#lib/server/errors.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const siret = url.searchParams.get('siret') ?? '';
	const wd = Number(url.searchParams.get('weekday')) || 1;
	if (!/^\d{14}$/.test(siret)) error(400, 'SIRET invalide');
	return json(syndicBuildings(bid(locals), siret, wd, Number(url.searchParams.get('km')) || 3));
};
export const POST: RequestHandler = async ({ locals, request }) => {
	const p = await body<{ siret: string; rnicIds: string[]; weekday: number; durationMin: number }>(request);
	try {
		return json(await bundleQuote(bid(locals), p.siret, p.rnicIds, { weekday: p.weekday, durationMin: Math.max(15, Math.min(240, Number(p.durationMin) || 45)) }));
	} catch (e) {
		if (e instanceof ValidationError) error(400, e.message);
		throw e;
	}
};
