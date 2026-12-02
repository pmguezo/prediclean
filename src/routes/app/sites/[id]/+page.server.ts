import { error } from '@sveltejs/kit';
import { all, one } from '#lib/server/db/index.ts';
import { plannedVisits } from '#lib/server/round.ts';
import { describeRecurrence, type Recurrence } from '#lib/domain/recurrence.ts';
import { addDays, todayParis } from '#lib/domain/dates.ts';
import { visitRevenue } from '#lib/server/visits.ts';
import { termAt, termsByContract } from '#lib/server/terms.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, params }) => {
	const b = locals.businessId!;
	const id = Number(params.id);
	const site = one<Record<string, unknown> & { id: number; name: string; address: string; lat: number | null; lng: number | null; customer_id: number | null; geocode_status: string; archived_at: string | null; access_notes: string | null }>(
		`SELECT * FROM site WHERE id = ? AND business_id = ?`, id, b
	);
	if (!site) error(404, 'Site introuvable');
	const customer = site.customer_id ? one<{ id: number; name: string; email: string | null; phone: string | null; address: string | null }>(`SELECT id, name, email, phone, address FROM customer WHERE id = ?`, site.customer_id) : null;
	const contracts = all<{
		id: number; recurrence: string; scenario_id: number | null; scenario_name: string | null; status: string; duration_min: number;
		fixed_start: number | null; window_start: number; window_end: number; price_cents: number; billing_mode: string; start_date: string; end_date: string | null;
	}>(
		`SELECT c.*, s.name AS scenario_name FROM contract c LEFT JOIN scenario s ON s.id = c.scenario_id WHERE c.site_id = ? AND c.business_id = ? ORDER BY c.scenario_id IS NOT NULL, c.id`, id, b
	).map((c) => ({ ...c, recurrenceText: describeRecurrence(JSON.parse(c.recurrence) as Recurrence) }));
	const termRows = termsByContract(contracts.map((c) => c.id));
	const today0 = todayParis();
	const contractsWithTerms = contracts.map((c) => {
		const terms = (termRows.get(c.id) ?? []).map((t) => ({ ...t, recurrenceText: describeRecurrence(t.recurrence) }));
		const current = termAt(termRows.get(c.id), today0);
		return { ...c, terms, current: current ? { ...current, recurrenceText: describeRecurrence(current.recurrence) } : null };
	});
	const today = todayParis();
	const upcoming = plannedVisits(b, today, addDays(today, 56)).filter((v) => v.contract.site_id === id).slice(0, 16)
		.map((v) => ({ key: v.key, contractId: v.contract.id, date: v.date, originalDate: v.originalDate, moved: v.moved, locked: !!v.visit?.locked, planned: v.visit?.planned_start ?? null }));
	const past = all<{
		id: number; contract_id: number; date: string; status: string; est_minutes: number | null; actual_minutes: number | null; actual_revenue_cents: number | null;
	}>(
		`SELECT v.* FROM visit v JOIN contract c ON c.id = v.contract_id WHERE c.site_id = ? AND v.business_id = ? AND v.date < ? ORDER BY v.date DESC LIMIT 12`, id, b, today
	);
	// past planned visits not yet recorded (last 4 weeks)
	const toRecord = plannedVisits(b, addDays(today, -28), addDays(today, -1)).filter((v) => v.contract.site_id === id && (!v.visit || v.visit.status === 'planned'))
		.map((v) => ({ contractId: v.contract.id, date: v.date, duration: v.term.duration_min, revenue: visitRevenue(b, v.contract.id, v.date).cents }));
	const exceptions = all<{ contract_id: number; date: string; kind: string; new_date: string | null; note: string | null }>(
		`SELECT e.contract_id, e.date, e.kind, e.new_date, e.note FROM contract_exception e JOIN contract c ON c.id = e.contract_id WHERE c.site_id = ? AND c.business_id = ? ORDER BY e.date`, id, b
	);
	const prospect = one<{ id: number; status: string }>(`SELECT id, status FROM prospect WHERE site_id = ? AND business_id = ?`, id, b);
	return { site, customer, contracts: contractsWithTerms, upcoming, past, toRecord, exceptions, prospect, today };
};
