import { error } from '@sveltejs/kit';
import { ConflictError, ValidationError } from './errors.ts';
import { PricingError } from '#lib/domain/pricing.ts';

export function bid(locals: App.Locals): number {
	if (!locals.businessId) error(401, 'Connexion requise');
	return locals.businessId;
}

export async function body<T = Record<string, unknown>>(request: Request): Promise<T> {
	try {
		return (await request.json()) as T;
	} catch {
		error(400, 'Requête invalide');
	}
}

/** Convert domain validation errors into 400 responses with a French message. */
export function guard<T>(fn: () => T): T {
	try {
		return fn();
	} catch (e) {
		if (e instanceof ValidationError || e instanceof PricingError) error(400, e.message);
		if (e instanceof ConflictError) error(409, e.message);
		throw e;
	}
}

export function intParam(v: string | null | undefined, field = 'id'): number {
	const n = Number(v);
	if (!Number.isInteger(n) || n <= 0) error(400, `${field} invalide`);
	return n;
}
