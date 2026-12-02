import { json } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { deriveProfile, profileDataAt, saveProfile, type QuickSetup } from '#lib/server/econ.ts';
import { MICRO_SOCIAL_RATES, VAT_FRANCHISE_THRESHOLDS } from '#lib/domain/legal.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json({ profile: profileDataAt(bid(locals)), references: { micro: MICRO_SOCIAL_RATES, vat: VAT_FRANCHISE_THRESHOLDS } });

/** { preview: true } derives without saving; otherwise saves a dated version. */
export const PUT: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const p = await body<QuickSetup & { preview?: boolean; effectiveFrom?: string; reason?: string | null }>(request);
	return json(guard(() => (p.preview ? deriveProfile(p) : saveProfile(b, p, { effectiveFrom: p.effectiveFrom, reason: p.reason, actor: locals.user?.id ?? null }))));
};
