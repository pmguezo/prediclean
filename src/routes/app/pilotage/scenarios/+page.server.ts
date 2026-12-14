import { all } from '#lib/server/db/index.ts';
import { activeContracts } from '#lib/server/round.ts';
import { listScenarios, scenarioItems } from '#lib/server/scenarios.ts';
import { termAt, termsByContract } from '#lib/server/terms.ts';
import { describeRecurrence } from '#lib/domain/recurrence.ts';
import { todayParis } from '#lib/domain/dates.ts';
import { ACTIONS } from '#lib/server/scenariolab.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const b = locals.businessId!;
	const cs = activeContracts(b);
	const terms = termsByContract(cs.map((c) => c.id));
	const today = todayParis();
	const allScenarios = listScenarios(b);
	const drafts = allScenarios.filter((s) => s.status === 'draft').map((s) => ({ ...s, items: scenarioItems(b, s.id) }));
	const past = allScenarios.filter((s) => s.status !== 'draft').slice(0, 12);
	return {
		actions: ACTIONS,
		contracts: cs.map((c) => {
			const t = termAt(terms.get(c.id), today);
			return { id: c.id, site: c.site_name, customerId: c.customer_id, customer: c.customer_name, recurrence: t ? describeRecurrence(t.recurrence) : '', weekdays: t?.recurrence.kind === 'weekly' ? t.recurrence.weekdays : [], priceCents: t?.price_cents ?? null, mode: t?.billing_mode ?? 'per_visit' };
		}),
		scenarios: drafts,
		pastScenarios: past,
		quotes: all<{ id: number; ref: string; title: string }>(`SELECT id, ref, title FROM quote WHERE business_id = ? AND status IN ('draft', 'sent') ORDER BY id DESC LIMIT 50`, b),
		partners: all<{ id: number; name: string; visit_rate_cents: number | null; coordination_min: number }>(`SELECT id, name, visit_rate_cents, coordination_min FROM worker WHERE business_id = ? AND kind = 'subcontractor' AND active = 1`, b),
		today
	};
};
