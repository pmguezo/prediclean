import { json, error } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { AiUnavailable, structureImport } from '#lib/server/ai.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const b = await body<{ text: string }>(request);
	if (!b.text?.trim()) error(400, 'Texte vide');
	if (b.text.length > 12000) error(400, 'Texte trop long : collez au plus 12 000 caractères à la fois (environ 60 sites).');
	try {
		return json(await structureImport(bid(locals), b.text));
	} catch (e) {
		if (e instanceof AiUnavailable) return json({ unavailable: e.message }, { status: 503 });
		throw e;
	}
};
