import type { Handle } from '@sveltejs/kit/hooks';
import { error, redirect } from '@sveltejs/kit';
import { building } from '$app/env';
import { ALLOWED_AUTH_PATHS, getAuth } from '#lib/server/auth.ts';
import { userBusinesses } from '#lib/server/workspace.ts';
import { startBackgroundJobs } from '#lib/server/jobs.ts';
import { profileState } from '#lib/server/profile.ts';

if (!building) startBackgroundJobs();

const PUBLIC_API = new Set(['/api/health']);

// Scope by role, enforced on the server for pages, APIs, files and exports. The owner sees
// everything; other roles only reach the paths listed here.
const SCOPE: Record<'planner' | 'employee' | 'subcontractor', { pages: string[]; apis: string[]; home: string }> = {
	planner: {
		home: '/app/tournee',
		pages: ['/app/aujourdhui', '/app/cloture', '/app/tournee', '/app/planning', '/app/equipe/affectations'],
		apis: ['/api/round', '/api/availability', '/api/day-close', '/api/visits', '/api/team/assign', '/api/team/offers', '/api/team/replacements', '/api/team/day', '/api/me']
	},
	employee: { home: '/app/moi', pages: ['/app/moi'], apis: ['/api/me'] },
	subcontractor: { home: '/app/partenaire', pages: ['/app/partenaire'], apis: ['/api/me'] }
};
const under = (p: string, prefixes: string[]) => prefixes.some((x) => p === x || p.startsWith(x + '/'));

export const handle: Handle = async ({ event, resolve }) => {
	const { pathname } = event.url;
	event.locals.user = null;
	event.locals.sessionId = null;
	event.locals.businessId = null;
	event.locals.realBusinessId = null;
	event.locals.demoBusinessId = null;
	event.locals.isDemo = false;
	event.locals.role = 'owner';
	event.locals.workerId = null;
	event.locals.profile = 'solo';
	event.locals.profileStatus = 'unset';

	if (pathname.startsWith('/api/auth/')) {
		const sub = pathname.slice('/api/auth'.length);
		// Only sign-in, sign-out and session lookup exist. No sign-up, invite, reset or OAuth route.
		if (!ALLOWED_AUTH_PATHS.has(sub)) {
			return new Response(JSON.stringify({ message: 'Not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
		}
		return getAuth().handler(event.request);
	}

	if (!building) {
		const session = await getAuth().api.getSession({ headers: event.request.headers });
		if (session) {
			event.locals.user = { id: session.user.id, email: session.user.email, name: session.user.name };
			event.locals.sessionId = session.session.id;
			const businesses = userBusinesses(session.user.id);
			const real = businesses.find((b) => !b.is_demo);
			const demo = businesses.find((b) => b.is_demo === 1);
			const teamDemo = businesses.find((b) => b.is_demo === 2);
			const soloDemo = businesses.find((b) => b.is_demo === 3);
			event.locals.realBusinessId = real?.id ?? businesses.find((b) => b.role !== 'owner')?.id ?? null;
			event.locals.demoBusinessId = demo?.id ?? null;
			const ctx = event.cookies.get('prediclean_ctx');
			const wantDemo = (ctx === 'demo' && !!demo) || (ctx === 'team' && !!teamDemo) || (ctx === 'solo' && !!soloDemo);
			// team members (non-owners) always work in the workspace that invited them
			const invited = businesses.find((b) => b.role !== 'owner');
			const cur = invited ?? (ctx === 'team' && teamDemo ? teamDemo : ctx === 'solo' && soloDemo ? soloDemo : wantDemo ? demo! : real);
			event.locals.businessId = cur?.id ?? null;
			event.locals.isDemo = invited ? false : wantDemo;
			event.locals.role = cur?.role ?? 'owner';
			event.locals.workerId = cur?.worker_id ?? null;
			if (cur) {
				const ps = profileState(cur.id);
				event.locals.profile = ps.profile ?? 'solo';
				event.locals.profileStatus = ps.status;
			}
		}
	}

	const isPrivatePage = pathname === '/app' || pathname.startsWith('/app/');
	const isPrivateApi = pathname.startsWith('/api/') && !PUBLIC_API.has(pathname);
	if ((isPrivatePage || isPrivateApi) && (!event.locals.user || !event.locals.businessId)) {
		if (isPrivateApi) error(401, 'Connexion requise');
		redirect(303, `/connexion?suite=${encodeURIComponent(pathname + event.url.search)}`);
	}

	if (event.locals.user && event.locals.role !== 'owner' && (isPrivatePage || isPrivateApi)) {
		const sc = SCOPE[event.locals.role];
		const allowed = isPrivatePage ? under(pathname, sc.pages) : under(pathname, sc.apis);
		if (!allowed) {
			if (isPrivateApi) error(403, 'Accès non autorisé pour votre rôle');
			redirect(303, sc.home);
		}
	}

	const response = await resolve(event);
	response.headers.set('X-Content-Type-Options', 'nosniff');
	response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	response.headers.set('X-Frame-Options', 'DENY');
	response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
	if (isPrivatePage || isPrivateApi) {
		response.headers.set('Cache-Control', 'private, no-store');
		response.headers.set('X-Robots-Tag', 'noindex, nofollow');
	}
	return response;
};
