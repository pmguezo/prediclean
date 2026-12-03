import { json, error } from '@sveltejs/kit';
import { applySwitch, planSwitch, profileState, setInitialProfile, type SwitchChoice } from '#lib/server/profile.ts';
import { bid, body, guard } from '#lib/server/http.ts';
import { isProfile } from '#lib/domain/profiles.ts';
import { isValidDate } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

/** The review of a switch: what it adds, hides and needs, with a proposed default per data line. */
export const GET: RequestHandler = ({ locals, url }) => {
	const to = url.searchParams.get('to');
	if (!isProfile(to)) error(400, 'Profil inconnu');
	const from = url.searchParams.get('from');
	return json(guard(() => planSwitch(bid(locals), to, from && isValidDate(from) ? from : undefined)));
};

export const POST: RequestHandler = async ({ request, locals }) => {
	const b = bid(locals);
	if (locals.role !== 'owner') error(403, 'Réservé au dirigeant');
	if (locals.isDemo) error(400, 'Les espaces d’exemple gardent leur profil. Changez de profil depuis votre propre espace.');
	const x = await body<{ action?: string; profile?: string; choices?: SwitchChoice[]; effectiveFrom?: string; acceptOrphans?: boolean }>(request);
	if (!isProfile(x.profile)) error(400, 'Profil inconnu');
	const actor = locals.user?.id ?? null;
	if (x.action === 'confirm') {
		const st = profileState(b);
		if (st.status === 'confirmed') error(400, 'Le profil est déjà confirmé.');
		return json(guard(() => setInitialProfile(b, x.profile as 'solo', { source: st.status === 'proposed' ? 'confirmation' : 'onboarding', actor })));
	}
	if (x.action === 'switch') {
		const from = x.effectiveFrom && isValidDate(x.effectiveFrom) ? x.effectiveFrom : undefined;
		return json(guard(() => applySwitch(b, x.profile as 'solo', Array.isArray(x.choices) ? x.choices : [], { effectiveFrom: from, actor, acceptOrphans: !!x.acceptOrphans })));
	}
	error(400, 'Action inconnue');
};
