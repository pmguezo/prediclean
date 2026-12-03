import { todayParis, addDays } from '#lib/domain/dates.ts';
import { scheduleDay } from '#lib/server/round.ts';
import { all, one } from '#lib/server/db/index.ts';
import { onboardingState } from '#lib/server/onboarding.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const b = locals.businessId!;
	const today = todayParis();
	const days = [0, 1, 2].map((i) => {
		const d = addDays(today, i);
		const r = scheduleDay(b, d);
		return {
			date: d,
			working: r.input.working,
			offReason: r.input.offReason ?? null,
			visits: r.schedule.items
				.filter((it) => it.stop.kind === 'visit')
				.map((it) => ({ label: it.stop.label, start: it.start, end: it.end, locked: !!it.stop.locked })),
			travelMin: r.schedule.travelMin,
			meters: r.schedule.meters,
			uncertain: r.schedule.uncertainLegs,
			conflicts: r.schedule.conflicts.map((c) => c.message)
		};
	});
	const counts = one<{ sites: number; customers: number; contracts: number }>(
		`SELECT (SELECT count(*) FROM site WHERE business_id = ? AND archived_at IS NULL) sites,
		        (SELECT count(*) FROM customer WHERE business_id = ? AND archived_at IS NULL) customers,
		        (SELECT count(*) FROM contract WHERE business_id = ? AND scenario_id IS NULL AND status = 'confirmed' AND archived_at IS NULL) contracts`,
		b, b, b
	)!;
	const prospects = all<{ id: number; title: string; status: string; updated_at: string }>(
		`SELECT id, title, status, updated_at FROM prospect WHERE business_id = ? AND status NOT IN ('ecarte','client','refus') ORDER BY updated_at DESC LIMIT 5`,
		b
	);
	return {
		todo: locals.role === 'owner' && !locals.isDemo ? onboardingState(b).todo : [], days, counts, prospects, today };
};
