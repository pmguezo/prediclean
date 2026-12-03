import { profileHistory, profileState } from '#lib/server/profile.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const b = locals.businessId!;
	return { state: profileState(b), history: profileHistory(b) };
};
