// Server-issued tokens: the client can hand back a simulation result, and the server can
// trust its route figures without recomputing them (HMAC over a canonical JSON payload).
import { createHmac, timingSafeEqual } from 'node:crypto';

function secret() {
	return process.env.BETTER_AUTH_SECRET ?? 'dev-only-secret-not-for-production-use-000000';
}

export function signPayload(p: unknown): string {
	const body = Buffer.from(JSON.stringify(p)).toString('base64url');
	const mac = createHmac('sha256', secret()).update(body).digest('base64url');
	return `${body}.${mac}`;
}

export function verifyPayload<T>(token: unknown): T | null {
	if (typeof token !== 'string' || !token.includes('.')) return null;
	const [body, mac] = token.split('.');
	const expect = createHmac('sha256', secret()).update(body).digest('base64url');
	const a = Buffer.from(mac);
	const b = Buffer.from(expect);
	if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
	try {
		return JSON.parse(Buffer.from(body, 'base64url').toString()) as T;
	} catch {
		return null;
	}
}
