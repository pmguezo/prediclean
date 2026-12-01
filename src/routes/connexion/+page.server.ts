import { fail, redirect } from '@sveltejs/kit';
import { getAuth } from '#lib/server/auth.ts';
import type { Actions, PageServerLoad } from './$types';

function safeNext(suite: string | null) {
	return suite && suite.startsWith('/app') && !suite.startsWith('//') ? suite : '/app';
}

export const load: PageServerLoad = ({ locals, url }) => {
	const suite = safeNext(url.searchParams.get('suite'));
	if (locals.user) redirect(303, suite);
	return { suite };
};

/** No-JavaScript fallback: same Better Auth sign-in endpoint (same throttling), cookies forwarded. */
export const actions: Actions = {
	default: async ({ request, cookies, url }) => {
		const form = await request.formData();
		const email = String(form.get('email') ?? '').trim();
		const password = String(form.get('password') ?? '');
		const res = await getAuth().api.signInEmail({ body: { email, password, rememberMe: true }, headers: request.headers, asResponse: true });
		if (!res.ok) return fail(res.status === 429 ? 429 : 400, { email, message: res.status === 429 ? 'Trop de tentatives. Patientez quelques minutes.' : 'Identifiant ou mot de passe incorrect.' });
		for (const raw of res.headers.getSetCookie()) {
			const [pair, ...attrs] = raw.split(';').map((s) => s.trim());
			const i = pair.indexOf('=');
			const opts: Record<string, string | boolean> = {};
			for (const a of attrs) {
				const [k, v] = a.split('=');
				opts[k.toLowerCase()] = v ?? true;
			}
			cookies.set(pair.slice(0, i), decodeURIComponent(pair.slice(i + 1)), {
				path: String(opts.path ?? '/'),
				httpOnly: !!opts.httponly,
				secure: !!opts.secure,
				sameSite: 'lax',
				maxAge: opts['max-age'] ? Number(opts['max-age']) : undefined
			});
		}
		redirect(303, safeNext(url.searchParams.get('suite')));
	}
};
