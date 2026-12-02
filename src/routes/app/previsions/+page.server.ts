import { listScenarios } from '#lib/server/scenarios.ts';
import { activeContracts } from '#lib/server/round.ts';
import { all } from '#lib/server/db/index.ts';
import { describeRecurrence } from '#lib/domain/recurrence.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const b = locals.businessId!;
	const scenarios = listScenarios(b);
	const contracts = activeContracts(b).map((c) => ({
		id: c.id, site: c.site_name, customer: c.customer_name, recurrence: describeRecurrence(JSON.parse(c.recurrence)), price_cents: c.price_cents,
		billing_mode: c.billing_mode, duration_min: c.duration_min, start_date: c.start_date, end_date: c.end_date
	}));
	const scenarioItems = all<{ scenario_id: number; kind: string; contract_id: number; label: string; from_date: string | null; price_cents: number | null; billing_mode: string | null; recurrence: string | null }>(
		`SELECT c.scenario_id, 'ajout' AS kind, c.id AS contract_id, s.name AS label, c.start_date AS from_date, c.price_cents, c.billing_mode, c.recurrence
		   FROM contract c JOIN site s ON s.id = c.site_id WHERE c.business_id = ? AND c.scenario_id IS NOT NULL
		 UNION ALL
		 SELECT r.scenario_id, 'retrait', r.contract_id, s.name, r.from_date, NULL, NULL, NULL
		   FROM scenario_removal r JOIN contract c ON c.id = r.contract_id JOIN site s ON s.id = c.site_id WHERE c.business_id = ?
		 UNION ALL
		 SELECT t.scenario_id, 'modification', t.contract_id, s.name, t.effective_from, json_extract(t.data, '$.price_cents'), json_extract(t.data, '$.billing_mode'), NULL
		   FROM scenario_term t JOIN contract c ON c.id = t.contract_id JOIN site s ON s.id = c.site_id WHERE c.business_id = ?`,
		b, b, b
	).map((i) => ({ ...i, recurrenceText: i.recurrence ? describeRecurrence(JSON.parse(i.recurrence)) : null }));
	return { scenarios, contracts, scenarioItems };
};
