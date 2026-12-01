import { json } from '@sveltejs/kit';
import { lookup } from '#lib/server/company.ts';
import { getSettings } from '#lib/server/settings.ts';
import { bid } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, locals }) => {
	const s = getSettings(bid(locals));
	return json(await lookup(url.searchParams.get('q') ?? '', url.searchParams.get('dep') ?? s.regionDep));
};
