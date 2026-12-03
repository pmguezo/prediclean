import { json, error } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { profileDataAt, saveTaxSetup } from '#lib/server/econ.ts';
import { DEFAULT_TAX_SETUP, estimateHouseholdRate, microRatesAt, type TaxSetup } from '#lib/domain/economics.ts';
import * as L from '#lib/domain/legal.ts';
import { todayParis, isValidDate } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

const REFS = [L.MICRO_SOCIAL_BIC_SERVICES, L.MICRO_ACRE, L.MICRO_CFP, L.MICRO_CHAMBER, L.MICRO_VL, L.MICRO_ABATEMENT, L.INCOME_TAX_SCALE, L.VAT_FRANCHISE_THRESHOLDS, L.VAT_CROSSING, L.MICRO_CEILING_SERVICES, L.CFE_RULES, L.MICRO_TURNOVER_BASIS, L.MICRO_EMPLOYER].map((r) => ({ label: r.label, source: r.source, checked: r.checked, note: r.note ?? null }));

export const GET: RequestHandler = ({ locals }) => {
	const p = profileDataAt(bid(locals));
	const tax = { ...DEFAULT_TAX_SETUP, ...(p.tax ?? {}) };
	return json({ tax, saved: !!p.tax, rates: microRatesAt(tax, todayParis()), unbillableShareBp: p.unbillableShareBp, references: REFS });
};

/** { preview: true, tax } returns the rates without saving; { estimate: {...} } helps with the household rate. */
export const POST: RequestHandler = async ({ locals, request }) => {
	bid(locals);
	const x = await body<{ tax?: Partial<TaxSetup>; estimate?: { parts: number; otherTaxableCents: number; microTurnoverCents: number } }>(request);
	if (x.estimate) {
		const parts = Number(x.estimate.parts);
		if (!(parts >= 1 && parts <= 10)) error(400, 'Nombre de parts invalide');
		return json(estimateHouseholdRate({ parts, otherTaxableCents: Math.max(0, Math.round(Number(x.estimate.otherTaxableCents) || 0)), microTurnoverCents: Math.max(0, Math.round(Number(x.estimate.microTurnoverCents) || 0)), date: todayParis() }));
	}
	return json(microRatesAt({ ...DEFAULT_TAX_SETUP, ...(x.tax ?? {}) } as TaxSetup, todayParis()));
};

export const PUT: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	if (locals.role !== 'owner') error(403, 'Réservé au dirigeant');
	const x = await body<{ tax: Partial<TaxSetup>; effectiveFrom?: string; reason?: string | null }>(request);
	return json(guard(() => saveTaxSetup(b, x.tax ?? {}, { effectiveFrom: x.effectiveFrom && isValidDate(x.effectiveFrom) ? x.effectiveFrom : undefined, reason: x.reason, actor: locals.user?.id ?? null })));
};
