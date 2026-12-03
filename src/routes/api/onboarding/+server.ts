import { json, error } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { importPeople, markStep, onboardingState, saveIncomeGoal, type StepId } from '#lib/server/onboarding.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(onboardingState(bid(locals)));

export const POST: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	if (locals.role !== 'owner') error(403, 'Réservé au dirigeant');
	const x = await body<{ step?: StepId; action?: 'done' | 'skip'; goal?: { monthlyNetCents: number; weeksWorked: number; hoursPerWeek: number }; people?: string }>(request);
	return json(
		guard(() => {
			if (x.goal) saveIncomeGoal(b, x.goal);
			const imported = typeof x.people === 'string' ? importPeople(b, x.people) : null;
			const state = x.step && x.action ? markStep(b, x.step, x.action) : onboardingState(b);
			return { ...state, imported };
		})
	);
};
