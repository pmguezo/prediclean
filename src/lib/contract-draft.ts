import type { ContractDraft } from './components/ContractFields.svelte';
import { todayParis } from './domain/dates.ts';

export function newDraft(defaultSupplies: number | null = null): ContractDraft {
	const today = todayParis();
	return {
		kind: 'weekly',
		date: today,
		weekdays: [4],
		intervalWeeks: 1,
		nth: 1,
		nthWeekday: 1,
		start_date: today,
		end_date: '',
		duration_min: 60,
		window_start: 7 * 60,
		window_end: 19 * 60,
		fixed: false,
		fixed_start: 8 * 60,
		billing_mode: 'per_visit',
		price_cents: null,
		price_free: false,
		proration: 'full',
		supplies_cents: defaultSupplies,
		parking_cents: 0
	};
}

/** Convert the form draft to the API contract payload. */
export function draftToContract(d: ContractDraft) {
	const recurrence =
		d.kind === 'once'
			? { kind: 'once', date: d.date }
			: d.kind === 'weekly'
				? { kind: 'weekly', weekdays: d.weekdays, intervalWeeks: Number(d.intervalWeeks) || 1 }
				: { kind: 'monthly_nth', nth: Number(d.nth), weekday: Number(d.nthWeekday) };
	return {
		recurrence,
		start_date: d.kind === 'once' ? d.date : d.start_date,
		end_date: d.kind === 'once' ? d.date : d.end_date || null,
		duration_min: Number(d.duration_min),
		window_start: d.window_start,
		window_end: d.window_end,
		fixed_start: d.fixed ? d.fixed_start : null,
		preferred_start: null,
		billing_mode: d.billing_mode,
		price_cents: d.price_free ? 0 : d.price_cents,
		price_status: d.price_free ? 'free' : d.price_cents === null ? 'missing' : 'set',
		proration: d.proration,
		supplies_cents: d.supplies_cents,
		parking_cents: d.parking_cents ?? 0
	};
}
