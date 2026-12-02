import { json, error } from '@sveltejs/kit';
import { ensureDemoWorkspace, ensureTeamDemoWorkspace } from '#lib/server/demo.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, cookies, url }) => {
	const body = (await request.json().catch(() => ({}))) as { mode?: string };
	if (body.mode !== 'demo' && body.mode !== 'real' && body.mode !== 'team') error(400, 'Mode inconnu');
	if (locals.role !== 'owner' && locals.realBusinessId !== null && body.mode !== 'real') error(403, 'Réservé au dirigeant');
	if (body.mode === 'demo') ensureDemoWorkspace(locals.user!.id);
	if (body.mode === 'team') ensureTeamDemoWorkspace(locals.user!.id);
	cookies.set('prediclean_ctx', body.mode, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		maxAge: 60 * 60 * 24 * 30
	});
	return json({ ok: true, mode: body.mode });
};
