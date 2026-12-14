import { redirect } from '@sveltejs/kit';
import { getSettings } from '#lib/server/settings.ts';
import { one } from '#lib/server/db/index.ts';
import { isHidden, hiddenModules, PROFILES } from '#lib/domain/profiles.ts';
import { isToolEnabled, toolForPath, TOOLS } from '#lib/domain/tools.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, url }) => {
	const businessId = locals.businessId!;
	const settings = getSettings(businessId);
	// Onboarding runs while the business is not set up: explicit state, never inferred from empty tables.
	const needsOnboarding = locals.role === 'owner' && !locals.isDemo && (!settings.onboarded || locals.profileStatus === 'unset');
	if (needsOnboarding && !url.pathname.startsWith('/app/bienvenue')) redirect(303, '/app/bienvenue');
	// A profile inferred by the v3 migration is confirmed by the owner at next login.
	if (!needsOnboarding && locals.role === 'owner' && locals.profileStatus === 'proposed' && !url.pathname.startsWith('/app/profil')) redirect(303, '/app/profil');
	const hidden = locals.role === 'owner' ? isHidden(locals.profile, url.pathname) : null;
	const pageTool = locals.role === 'owner' ? toolForPath(url.pathname) : null;
	const inactiveTool = pageTool && !isToolEnabled(settings.enabledTools, pageTool) ? TOOLS[pageTool] : null;
	return {
		user: { name: locals.user!.name },
		isDemo: locals.isDemo,
		hasDemo: locals.demoBusinessId !== null,
		role: locals.role,
		workerId: locals.workerId,
		profile: locals.profile,
		profileInfo: PROFILES[locals.profile],
		profileStatus: locals.profileStatus,
		hiddenModules: hiddenModules(locals.profile).map((m) => m.label),
		hidden: hidden ? { label: hidden.label } : null,
		enabledTools: settings.enabledTools,
		inactiveTool: inactiveTool ? { id: inactiveTool.id, label: inactiveTool.label, description: inactiveTool.description } : null,
		hasPartners: !!one(`SELECT 1 FROM worker WHERE business_id = ? AND active = 1 AND kind = 'subcontractor'`, businessId),
		teamSize: (one<{ n: number }>(`SELECT count(*) n FROM worker WHERE business_id = ? AND active = 1 AND kind != 'subcontractor'`, businessId)?.n ?? 1),
		settings: locals.role === 'owner' ? settings : { ...settings, hourlyValueCents: 0, overheadPerHourCents: 0, overheadPerVisitCents: 0, targetMarginBp: 0, identity: { ...settings.identity, siret: null } }
	};
};
