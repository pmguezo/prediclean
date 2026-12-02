import { error } from '@sveltejs/kit';
import { bid, intParam } from '#lib/server/http.ts';
import { quotePdf, specPdf } from '#lib/server/pdf.ts';
import { ValidationError } from '#lib/server/errors.ts';
import type { RequestHandler } from './$types';

/** ?doc=devis|cahier&rev=N — PDF from an issued revision, downloaded under the user's control. */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const b = bid(locals);
	try {
		const r = url.searchParams.get('doc') === 'cahier' ? await specPdf(b, intParam(params.id)) : await quotePdf(b, intParam(params.id), Number(url.searchParams.get('rev')) || undefined);
		return new Response(new Uint8Array(r.pdf), {
			headers: {
				'content-type': 'application/pdf',
				'content-disposition': `${url.searchParams.get('inline') ? 'inline' : 'attachment'}; filename="${r.filename}"`,
				'cache-control': 'private, no-store'
			}
		});
	} catch (e) {
		if (e instanceof ValidationError) error(400, e.message);
		throw e;
	}
};
