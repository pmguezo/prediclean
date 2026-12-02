import { json, error } from '@sveltejs/kit';
import { bid, body } from '#lib/server/http.ts';
import { grantAccess, revokeAccess } from '#lib/server/team.ts';
import { ValidationError, ConflictError } from '#lib/server/errors.ts';
import type { RequestHandler } from './$types';

/** Owner only (hooks): grant returns a one-time password to hand over in person; revoke closes sessions. */
export const POST: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const p = await body<{ action: 'grant' | 'revoke'; workerId: number; role?: 'planner' | 'employee' | 'subcontractor'; email?: string }>(request);
	try {
		if (p.action === 'grant') return json(await grantAccess(b, p.workerId, p.role ?? 'employee', p.email ?? '', locals.user?.id ?? null));
		if (p.action === 'revoke') return json(revokeAccess(b, p.workerId, locals.user?.id ?? null));
	} catch (e) {
		if (e instanceof ValidationError) error(400, e.message);
		if (e instanceof ConflictError) error(409, e.message);
		throw e;
	}
	error(400, 'Action inconnue');
};
