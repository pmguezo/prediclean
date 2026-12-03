import { json, error } from '@sveltejs/kit';
import { ensureDemoWorkspace, ensureSoloDemoWorkspace, ensureTeamDemoWorkspace } from '#lib/server/demo.ts';
import { ensureExampleWorkspace } from '#lib/server/examples.ts';
import { deleteBusiness } from '#lib/server/workspace.ts';
import { currentProfile } from '#lib/server/profile.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals, cookies, url }) => {
	const body = (await request.json().catch(() => ({}))) as { mode?: string };
	// an example workspace can be put back as it was (fictional data only)
	if (body.mode === 'reset') {
		if (!locals.isDemo || !locals.businessId || locals.role !== 'owner') error(400, 'Seul un espace d’exemple peut être remis à zéro');
		const p = currentProfile(locals.businessId);
		deleteBusiness(locals.businessId);
		ensureExampleWorkspace(locals.user!.id, p);
		return json({ ok: true, mode: 'reset' });
	}
	if (body.mode !== 'demo' && body.mode !== 'real' && body.mode !== 'team' && body.mode !== 'solo') error(400, 'Mode inconnu');
	if (locals.role !== 'owner' && locals.realBusinessId !== null && body.mode !== 'real') error(403, 'Réservé au dirigeant');
	if (body.mode === 'demo') ensureDemoWorkspace(locals.user!.id);
	if (body.mode === 'team') ensureTeamDemoWorkspace(locals.user!.id);
	if (body.mode === 'solo') ensureSoloDemoWorkspace(locals.user!.id);
	cookies.set('prediclean_ctx', body.mode, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		maxAge: 60 * 60 * 24 * 30
	});
	return json({ ok: true, mode: body.mode });
};
