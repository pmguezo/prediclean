import { one, run, tx } from './db/index.ts';
import { vehicleCostPerKm, type VehicleComponents } from '#lib/domain/pricing.ts';
import { assumptionResolver, recordAssumptions, type EconomicAssumptions } from './terms.ts';
import { todayParis } from '#lib/domain/dates.ts';
import { isToolId, parseEnabledTools, type ToolId } from '#lib/domain/tools.ts';

export interface BreakRule {
	label: string;
	/** window opens */
	start: number;
	/** window closes */
	end: number;
	duration: number;
}

export interface Settings {
	businessId: number;
	onboarded: boolean;
	regionName: string;
	regionLat: number;
	regionLng: number;
	regionZoom: number;
	regionDep: string;
	base: { label: string; lat: number; lng: number } | null;
	end: { label: string; lat: number; lng: number } | null;
	workingDays: number[];
	dayStart: number;
	dayEnd: number;
	breaks: BreakRule[];
	bufferMin: number;
	hourlyValueCents: number;
	vehicleComponents: VehicleComponents;
	vehicleCostPerKmCents: number;
	targetMarginBp: number;
	defaultSuppliesCents: number;
	overheadPerHourCents: number;
	overheadPerVisitCents: number;
	paidWaiting: boolean;
	sender: { name: string | null; company: string | null; phone: string | null; email: string | null };
	identity: {
		legalName: string | null;
		legalForm: string | null;
		siret: string | null;
		address: string | null;
		vatRegime: 'franchise' | 'assujetti';
		vatRateBp: number;
		vatNumber: string | null;
		insurance: string | null;
		quoteValidityDays: number;
		paymentTerms: string | null;
	};
	openingBalanceCents: number | null;
	openingBalanceDate: string | null;
	enabledTools: ToolId[];
	enabledToolsExplicit: boolean;
	updatedAt: string;
}

interface Row {
	business_id: number;
	onboarded: number;
	region_name: string;
	region_lat: number;
	region_lng: number;
	region_zoom: number;
	region_dep: string;
	base_label: string | null;
	base_lat: number | null;
	base_lng: number | null;
	end_label: string | null;
	end_lat: number | null;
	end_lng: number | null;
	working_days: string;
	day_start: number;
	day_end: number;
	breaks: string;
	buffer_min: number;
	hourly_value_cents: number;
	vehicle_components: string;
	vehicle_cost_per_km_cents: number;
	target_margin_bp: number;
	default_supplies_cents: number;
	overhead_per_hour_cents: number;
	overhead_per_visit_cents: number;
	paid_waiting: number;
	sender_name: string | null;
	sender_company: string | null;
	sender_phone: string | null;
	sender_email: string | null;
	legal_name: string | null;
	legal_form: string | null;
	siret: string | null;
	legal_address: string | null;
	vat_regime: string;
	vat_rate_bp: number;
	vat_number: string | null;
	insurance: string | null;
	quote_validity_days: number;
	payment_terms: string | null;
	opening_balance_cents: number | null;
	opening_balance_date: string | null;
	enabled_tools: string | null;
	updated_at: string;
}

export function getSettings(businessId: number): Settings {
	let r = one<Row>(`SELECT * FROM settings WHERE business_id = ?`, businessId);
	if (!r) {
		run(`INSERT INTO settings (business_id) VALUES (?)`, businessId);
		r = one<Row>(`SELECT * FROM settings WHERE business_id = ?`, businessId)!;
	}
	return {
		businessId,
		onboarded: !!r.onboarded,
		regionName: r.region_name,
		regionLat: r.region_lat,
		regionLng: r.region_lng,
		regionZoom: r.region_zoom,
		regionDep: r.region_dep,
		base: r.base_lat !== null && r.base_lng !== null ? { label: r.base_label ?? 'Départ', lat: r.base_lat, lng: r.base_lng } : null,
		end:
			r.end_lat !== null && r.end_lng !== null
				? { label: r.end_label ?? 'Retour', lat: r.end_lat, lng: r.end_lng }
				: r.base_lat !== null && r.base_lng !== null
					? { label: r.base_label ?? 'Retour', lat: r.base_lat, lng: r.base_lng }
					: null,
		workingDays: JSON.parse(r.working_days),
		dayStart: r.day_start,
		dayEnd: r.day_end,
		breaks: JSON.parse(r.breaks),
		bufferMin: r.buffer_min,
		hourlyValueCents: r.hourly_value_cents,
		vehicleComponents: JSON.parse(r.vehicle_components),
		vehicleCostPerKmCents: r.vehicle_cost_per_km_cents,
		targetMarginBp: r.target_margin_bp,
		defaultSuppliesCents: r.default_supplies_cents,
		overheadPerHourCents: r.overhead_per_hour_cents,
		overheadPerVisitCents: r.overhead_per_visit_cents,
		paidWaiting: !!r.paid_waiting,
		sender: { name: r.sender_name, company: r.sender_company, phone: r.sender_phone, email: r.sender_email },
		identity: {
			legalName: r.legal_name ?? null,
			legalForm: r.legal_form ?? null,
			siret: r.siret ?? null,
			address: r.legal_address ?? null,
			vatRegime: r.vat_regime === 'assujetti' ? 'assujetti' : 'franchise',
			vatRateBp: r.vat_rate_bp ?? 2000,
			vatNumber: r.vat_number ?? null,
			insurance: r.insurance ?? null,
			quoteValidityDays: r.quote_validity_days ?? 30,
			paymentTerms: r.payment_terms ?? null
		},
		openingBalanceCents: r.opening_balance_cents ?? null,
		openingBalanceDate: r.opening_balance_date ?? null,
		enabledTools: parseEnabledTools(r.enabled_tools),
		enabledToolsExplicit: r.enabled_tools !== null,
		updatedAt: r.updated_at
	};
}

export interface SettingsPatch {
	onboarded?: boolean;
	regionName?: string;
	regionLat?: number;
	regionLng?: number;
	regionZoom?: number;
	regionDep?: string;
	base?: { label: string; lat: number; lng: number } | null;
	end?: { label: string; lat: number; lng: number } | null;
	workingDays?: number[];
	dayStart?: number;
	dayEnd?: number;
	breaks?: BreakRule[];
	bufferMin?: number;
	hourlyValueCents?: number;
	vehicleComponents?: VehicleComponents;
	targetMarginBp?: number;
	defaultSuppliesCents?: number;
	overheadPerHourCents?: number;
	overheadPerVisitCents?: number;
	paidWaiting?: boolean;
	sender?: { name?: string | null; company?: string | null; phone?: string | null; email?: string | null };
	identity?: Partial<Settings['identity']>;
	openingBalance?: { cents: number | null; date: string | null };
	enabledTools?: ToolId[];
}

import { ValidationError } from './errors.ts';
export { ValidationError };

function intIn(v: unknown, lo: number, hi: number, field: string, label: string): number {
	const n = Number(v);
	if (!Number.isFinite(n) || n < lo || n > hi) throw new ValidationError(`${label} : valeur hors limites.`, field);
	return Math.round(n);
}

export function validatePatch(p: SettingsPatch): SettingsPatch {
	const out: SettingsPatch = { ...p };
	if (p.workingDays) {
		const d = [...new Set(p.workingDays.map(Number))].filter((x) => x >= 1 && x <= 7).sort();
		if (d.length === 0) throw new ValidationError('Choisissez au moins un jour travaillé.', 'workingDays');
		out.workingDays = d;
	}
	if (p.dayStart !== undefined) out.dayStart = intIn(p.dayStart, 0, 24 * 60, 'dayStart', 'Début de journée');
	if (p.dayEnd !== undefined) out.dayEnd = intIn(p.dayEnd, 0, 24 * 60, 'dayEnd', 'Fin de journée');
	if (out.dayStart !== undefined && out.dayEnd !== undefined && out.dayEnd <= out.dayStart)
		throw new ValidationError('La fin de journée doit être après le début.', 'dayEnd');
	if (p.breaks) {
		out.breaks = p.breaks.map((b, i) => {
			const start = intIn(b.start, 0, 1440, `breaks.${i}.start`, 'Début de la fenêtre de pause');
			const end = intIn(b.end, 0, 1440, `breaks.${i}.end`, 'Fin de la fenêtre de pause');
			const duration = intIn(b.duration, 0, 600, `breaks.${i}.duration`, 'Durée de la pause');
			if (end < start + duration) throw new ValidationError('La fenêtre de pause est plus courte que la pause.', `breaks.${i}`);
			return { label: String(b.label || 'Pause').slice(0, 60), start, end, duration };
		});
	}
	if (p.bufferMin !== undefined) out.bufferMin = intIn(p.bufferMin, 0, 120, 'bufferMin', 'Marge entre deux passages');
	if (p.hourlyValueCents !== undefined) out.hourlyValueCents = intIn(p.hourlyValueCents, 0, 100000, 'hourlyValueCents', 'Valeur de votre heure');
	if (p.targetMarginBp !== undefined) {
		const bp = Number(p.targetMarginBp);
		if (!Number.isFinite(bp) || bp < 0) throw new ValidationError('La marge cible ne peut pas être négative.', 'targetMarginBp');
		if (bp >= 10000) throw new ValidationError('Une marge de 100 % ou plus est impossible.', 'targetMarginBp');
		out.targetMarginBp = Math.round(bp);
	}
	if (p.defaultSuppliesCents !== undefined)
		out.defaultSuppliesCents = intIn(p.defaultSuppliesCents, 0, 100000, 'defaultSuppliesCents', 'Fournitures par défaut');
	if (p.overheadPerHourCents !== undefined)
		out.overheadPerHourCents = intIn(p.overheadPerHourCents, 0, 100000, 'overheadPerHourCents', 'Frais généraux par heure');
	if (p.overheadPerVisitCents !== undefined)
		out.overheadPerVisitCents = intIn(p.overheadPerVisitCents, 0, 100000, 'overheadPerVisitCents', 'Frais généraux par passage');
	if (p.identity) {
		const i = p.identity;
		if (i.siret && !/^\d{14}$/.test(String(i.siret).replace(/\s/g, ''))) throw new ValidationError('Le SIRET compte 14 chiffres.', 'identity.siret');
		if (i.vatRegime && !['franchise', 'assujetti'].includes(i.vatRegime)) throw new ValidationError('Régime de TVA inconnu.', 'identity.vatRegime');
		if (i.vatRateBp !== undefined && !(Number(i.vatRateBp) >= 0 && Number(i.vatRateBp) <= 3000)) throw new ValidationError('Taux de TVA invalide.', 'identity.vatRateBp');
		if (i.quoteValidityDays !== undefined && !(Number(i.quoteValidityDays) >= 1 && Number(i.quoteValidityDays) <= 365)) throw new ValidationError('Durée de validité invalide.', 'identity.quoteValidityDays');
	}
	if (p.vehicleComponents) {
		const c = p.vehicleComponents;
		const keys: (keyof VehicleComponents)[] = [
			'fuelPerKmCents',
			'maintenancePerKmCents',
			'tyresPerKmCents',
			'depreciationPerKmCents',
			'insurancePerKmCents',
			'otherPerKmCents'
		];
		const v = {} as VehicleComponents;
		for (const k of keys) {
			const n = Number(c[k] ?? 0);
			if (!Number.isFinite(n) || n < 0 || n > 1000) throw new ValidationError('Coût véhicule par km invalide.', `vehicleComponents.${k}`);
			v[k] = Math.round(n * 100) / 100;
		}
		out.vehicleComponents = v;
	}
	if (p.enabledTools !== undefined) {
		if (!Array.isArray(p.enabledTools)) throw new ValidationError('Liste d’outils invalide.', 'enabledTools');
		const tools = [...new Set(p.enabledTools.filter(isToolId))];
		if (tools.length === 0) throw new ValidationError('Gardez au moins un outil actif.', 'enabledTools');
		out.enabledTools = tools;
	}
	return out;
}

const COLS: Record<string, (p: SettingsPatch) => [string, unknown][]> = {
	onboarded: (p) => [['onboarded', p.onboarded ? 1 : 0]],
	regionName: (p) => [['region_name', p.regionName]],
	regionLat: (p) => [['region_lat', p.regionLat]],
	regionLng: (p) => [['region_lng', p.regionLng]],
	regionZoom: (p) => [['region_zoom', p.regionZoom]],
	regionDep: (p) => [['region_dep', p.regionDep]],
	base: (p) => [
		['base_label', p.base?.label ?? null],
		['base_lat', p.base?.lat ?? null],
		['base_lng', p.base?.lng ?? null]
	],
	end: (p) => [
		['end_label', p.end?.label ?? null],
		['end_lat', p.end?.lat ?? null],
		['end_lng', p.end?.lng ?? null]
	],
	workingDays: (p) => [['working_days', JSON.stringify(p.workingDays)]],
	dayStart: (p) => [['day_start', p.dayStart]],
	dayEnd: (p) => [['day_end', p.dayEnd]],
	breaks: (p) => [['breaks', JSON.stringify(p.breaks)]],
	bufferMin: (p) => [['buffer_min', p.bufferMin]],
	hourlyValueCents: (p) => [['hourly_value_cents', p.hourlyValueCents]],
	vehicleComponents: (p) => [
		['vehicle_components', JSON.stringify(p.vehicleComponents)],
		['vehicle_cost_per_km_cents', vehicleCostPerKm(p.vehicleComponents!)]
	],
	targetMarginBp: (p) => [['target_margin_bp', p.targetMarginBp]],
	defaultSuppliesCents: (p) => [['default_supplies_cents', p.defaultSuppliesCents]],
	overheadPerHourCents: (p) => [['overhead_per_hour_cents', p.overheadPerHourCents]],
	overheadPerVisitCents: (p) => [['overhead_per_visit_cents', p.overheadPerVisitCents]],
	paidWaiting: (p) => [['paid_waiting', p.paidWaiting ? 1 : 0]],
	openingBalance: (p) => [
		['opening_balance_cents', p.openingBalance?.cents === null || p.openingBalance?.cents === undefined ? null : Math.round(Number(p.openingBalance.cents))],
		['opening_balance_date', p.openingBalance?.date || null]
	],
	identity: (p) => {
		const i = p.identity!;
		const t = (v: unknown, n: number) => (v === undefined ? undefined : (String(v ?? '').trim().slice(0, n) || null));
		const out: [string, unknown][] = [];
		const add = (c: string, v: unknown) => v !== undefined && out.push([c, v]);
		add('legal_name', t(i.legalName, 160));
		add('legal_form', t(i.legalForm, 80));
		add('siret', i.siret === undefined ? undefined : String(i.siret ?? '').replace(/\s/g, '') || null);
		add('legal_address', t(i.address, 300));
		add('vat_regime', i.vatRegime);
		add('vat_rate_bp', i.vatRateBp === undefined ? undefined : Math.round(Number(i.vatRateBp)));
		add('vat_number', t(i.vatNumber, 40));
		add('insurance', t(i.insurance, 300));
		add('quote_validity_days', i.quoteValidityDays === undefined ? undefined : Math.round(Number(i.quoteValidityDays)));
		add('payment_terms', t(i.paymentTerms, 300));
		return out;
	},
	sender: (p) => [
		['sender_name', p.sender?.name?.trim().slice(0, 120) || null],
		['sender_company', p.sender?.company?.trim().slice(0, 120) || null],
		['sender_phone', p.sender?.phone?.trim().slice(0, 40) || null],
		['sender_email', p.sender?.email?.trim().slice(0, 200) || null]
	],
	enabledTools: (p) => [['enabled_tools', JSON.stringify(p.enabledTools)]]
};

export function economicSnapshot(s: Settings): EconomicAssumptions {
	return {
		hourlyValueCents: s.hourlyValueCents,
		vehicleCostPerKmCents: s.vehicleCostPerKmCents,
		vehicleComponents: s.vehicleComponents,
		targetMarginBp: s.targetMarginBp,
		defaultSuppliesCents: s.defaultSuppliesCents,
		overheadPerHourCents: s.overheadPerHourCents,
		overheadPerVisitCents: s.overheadPerVisitCents,
		paidWaiting: s.paidWaiting,
		bufferMin: s.bufferMin
	};
}

/**
 * Update settings. Economic assumptions are effective-dated: a change creates a new
 * version from `effectiveFrom` (default today); earlier dates keep their values.
 */
export function updateSettings(businessId: number, patch: SettingsPatch, opts: { effectiveFrom?: string; reason?: string | null; actor?: string | null } = {}): Settings {
	const p = validatePatch(patch);
	const before = getSettings(businessId);
	tx(() => {
		const sets: [string, unknown][] = [];
		for (const [k, f] of Object.entries(COLS)) {
			if (k in p && (p as Record<string, unknown>)[k] !== undefined) sets.push(...f(p));
		}
		if (sets.length === 0) return;
		run(
			`UPDATE settings SET ${sets.map(([c]) => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE business_id = ?`,
			...sets.map(([, v]) => v),
			businessId
		);
		const after = getSettings(businessId);
		for (const k of Object.keys(p) as (keyof Settings)[]) {
			const a = JSON.stringify(before[k]);
			const b = JSON.stringify(after[k]);
			if (a !== b) run(`INSERT INTO assumption_log (business_id, field, old_value, new_value) VALUES (?, ?, ?, ?)`, businessId, k, a, b);
		}
		const econBefore = JSON.stringify(economicSnapshot(before));
		const econAfter = economicSnapshot(after);
		const hasVersion = one(`SELECT 1 FROM assumption_version WHERE business_id = ?`, businessId);
		if (!hasVersion) recordAssumptions(businessId, econAfter, '2000-01-01', { source: 'initial', reason: 'Valeurs de départ', actor: opts.actor });
		else if (econBefore !== JSON.stringify(econAfter)) {
			const from = opts.effectiveFrom ?? todayParis();
			if (from < todayParis() && !opts.reason) throw new ValidationError('Une correction rétroactive des hypothèses demande un motif.', 'reason');
			const prev = assumptionResolver(businessId)(from).data;
			const changed = Object.fromEntries(Object.entries(econAfter).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((economicSnapshot(before) as Record<string, unknown>)[k])));
			recordAssumptions(businessId, { ...prev, ...changed } as EconomicAssumptions, from, { source: 'reglages', reason: opts.reason, actor: opts.actor });
		}
	});
	return getSettings(businessId);
}

/** The subset of settings that a quote freezes. */
export function pricingSnapshot(s: Settings) {
	return {
		hourlyValueCents: s.hourlyValueCents,
		vehicleCostPerKmCents: s.vehicleCostPerKmCents,
		vehicleComponents: s.vehicleComponents,
		targetMarginBp: s.targetMarginBp,
		defaultSuppliesCents: s.defaultSuppliesCents,
		overheadPerHourCents: s.overheadPerHourCents,
		overheadPerVisitCents: s.overheadPerVisitCents,
		paidWaiting: s.paidWaiting,
		bufferMin: s.bufferMin,
		at: s.updatedAt
	};
}
