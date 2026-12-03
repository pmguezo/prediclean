import { onboardingState } from '#lib/server/onboarding.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const st = onboardingState(locals.businessId!);
	const asked = url.searchParams.get('etape');
	const step = st.steps.find((s) => s.id === asked)?.id ?? st.next;
	return { onboarding: st, step };
};
