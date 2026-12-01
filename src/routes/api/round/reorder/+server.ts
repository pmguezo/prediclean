import { json, error } from '@sveltejs/kit';
import { bid } from '#lib/server/http.ts';
import { reorderPreview } from '#lib/server/roundview.ts';
import { isValidDate } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ url, locals }) => {
	const date = url.searchParams.get('date') ?? '';
	if (!isValidDate(date)) error(400, 'Date invalide');
	return json(reorderPreview(bid(locals), date));
};
