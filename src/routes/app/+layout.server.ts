import { redirect } from '@sveltejs/kit';
import { getSettings } from '#lib/server/settings.ts';
import { one } from '#lib/server/db/index.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, url }) => {
	const businessId = locals.businessId!;
	const settings = getSettings(businessId);
	if (locals.role === 'owner' && !settings.onboarded && !locals.isDemo && !url.pathname.startsWith('/app/bienvenue')) {
		redirect(303, '/app/bienvenue');
	}
	return {
		user: { name: locals.user!.name },
		isDemo: locals.isDemo,
		hasDemo: locals.demoBusinessId !== null,
		role: locals.role,
		workerId: locals.workerId,
		teamSize: (one<{ n: number }>(`SELECT count(*) n FROM worker WHERE business_id = ? AND active = 1 AND kind != 'subcontractor'`, businessId)?.n ?? 1),
		settings: locals.role === 'owner' ? settings : { ...settings, hourlyValueCents: 0, overheadPerHourCents: 0, overheadPerVisitCents: 0, targetMarginBp: 0, identity: { ...settings.identity, siret: null } }
	};
};
