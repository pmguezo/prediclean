import { redirect } from '@sveltejs/kit';
import { getSettings } from '#lib/server/settings.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, url }) => {
	const businessId = locals.businessId!;
	const settings = getSettings(businessId);
	if (!settings.onboarded && !locals.isDemo && !url.pathname.startsWith('/app/bienvenue')) {
		redirect(303, '/app/bienvenue');
	}
	return {
		user: { name: locals.user!.name },
		isDemo: locals.isDemo,
		hasDemo: locals.demoBusinessId !== null,
		settings
	};
};
