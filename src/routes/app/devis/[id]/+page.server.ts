import { error } from '@sveltejs/kit';
import { all } from '#lib/server/db/index.ts';
import { quoteView } from '#lib/server/quotes.ts';
import { ValidationError } from '#lib/server/errors.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, params }) => {
	const b = locals.businessId!;
	try {
		const quote = quoteView(b, Number(params.id));
		const scenarios = all<{ id: number; name: string }>(`SELECT id, name FROM scenario WHERE business_id = ? AND status = 'draft' ORDER BY id DESC`, b);
		return { quote, scenarios };
	} catch (e) {
		if (e instanceof ValidationError) error(404, 'Devis introuvable');
		throw e;
	}
};
