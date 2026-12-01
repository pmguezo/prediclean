import { betterAuth } from 'better-auth';
import { getDb } from './db/index.ts';

// Only these Better Auth endpoints are reachable from the outside (see hooks.server.ts).
// Everything that could create or modify an account is closed.
export const ALLOWED_AUTH_PATHS = new Set(['/sign-in/email', '/sign-out', '/get-session']);

const DISABLED_PATHS = [
	'/sign-up/email',
	'/sign-in/social',
	'/sign-in/anonymous',
	'/callback/:id',
	'/link-social',
	'/unlink-account',
	'/update-user',
	'/delete-user',
	'/change-email',
	'/change-password',
	'/set-password',
	'/request-password-reset',
	'/forget-password',
	'/reset-password',
	'/reset-password/:token',
	'/send-verification-email',
	'/verify-email',
	'/list-accounts',
	'/refresh-token',
	'/get-access-token',
	'/account-info'
];

function createAuth() {
	const secret = process.env.BETTER_AUTH_SECRET;
	if (!secret && process.env.NODE_ENV === 'production') throw new Error('BETTER_AUTH_SECRET manquant');
	const baseURL = process.env.ORIGIN ?? 'http://localhost:5173';
	return betterAuth({
		appName: 'Prediclean',
		baseURL,
		basePath: '/api/auth',
		secret: secret ?? 'dev-only-secret-not-for-production-use-000000',
		database: getDb(),
		trustedOrigins: [baseURL],
		emailAndPassword: {
			enabled: true,
			disableSignUp: true,
			minPasswordLength: 12,
			maxPasswordLength: 256,
			autoSignIn: false
		},
		socialProviders: {},
		disabledPaths: DISABLED_PATHS,
		session: {
			expiresIn: 60 * 60 * 24 * 14,
			updateAge: 60 * 60 * 24,
			cookieCache: { enabled: false }
		},
		rateLimit: {
			enabled: process.env.AUTH_RATE_LIMIT !== 'off',
			storage: 'database',
			window: 60,
			max: 60,
			customRules: {
				'/sign-in/email': { window: 15 * 60, max: 8 }
			}
		},
		advanced: {
			useSecureCookies: baseURL.startsWith('https://'),
			cookiePrefix: 'prediclean',
			defaultCookieAttributes: { sameSite: 'lax', httpOnly: true },
			ipAddress: { ipAddressHeaders: ['x-forwarded-for'] }
		},
		telemetry: { enabled: false }
	});
}

let auth: ReturnType<typeof createAuth> | null = null;
export function getAuth() {
	if (!auth) auth = createAuth();
	return auth;
}
