// Scenarios as experiments the owner can run: started from a real action on a site, quote, round
// or contract; several changes combined; compared with the confirmed baseline side by side over a
// week, a month and a year; sensitivity on the inputs that can reverse a decision.
import { all, one, run, tx } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { createScenario, modifyInScenario, removeFromScenario } from './scenarios.ts';
import { addCashItem } from './cash.ts';
import { cashTimeline } from './cash.ts';
import { ledger, measures, type LedgerRecord, type Measures } from './ledger.ts';
import { capacity } from './capacity.ts';
import { econProfileAt } from './econ.ts';
import { ownerVsSubcontract, sensitivity, jobEconomics } from '#lib/domain/economics.ts';
import { addDays, endOfMonth, isValidDate, startOfMonth, startOfWeek, todayParis, type ISODate } from '#lib/domain/dates.ts';
import { termAt, termsByContract } from './terms.ts';
import * as quotesModule from './quotes.ts';

export type ActionKind = 'take_job' | 'self_or_sub' | 'move_round' | 'lose_client' | 'reprice' | 'add_hours' | 'expense' | 'alt_job';

export const ACTIONS: { kind: ActionKind; label: string; hint: string }[] = [
	{ kind: 'take_job', label: 'Prendre ce chantier', hint: 'À partir d’un devis ou d’un site simulé' },
	{ kind: 'self_or_sub', label: 'Le faire moi-même ou le sous-traiter', hint: 'Un contrat, un partenaire, son prix' },
	{ kind: 'move_round', label: 'Déplacer une tournée', hint: 'Changer le jour d’un contrat à partir d’une date' },
	{ kind: 'lose_client', label: 'Perdre un client', hint: 'Arrêter un contrat (ou tous ceux d’un client)' },
	{ kind: 'reprice', label: 'Revaloriser un contrat', hint: 'Nouveau prix à partir d’une date' },
	{ kind: 'add_hours', label: 'Ajouter des heures salariées', hint: 'Embaucher ou augmenter le temps de travail' }
];

export interface ActionInput {
	scenarioId?: number | null;
	name?: string | null;
	kind: ActionKind;
	from: ISODate;
	contractId?: number | null;
	customerId?: number | null;
	quoteId?: number | null;
	weekdays?: number[];
	priceCents?: number | null;
	subcontractor?: { workerId?: number | null; name?: string; visitRateCents?: number | null; hourlyCents?: number | null; coordinationMin?: number };
	hours?: { hoursPerWeek: number; hourlyCostCents: number; label?: string };
	expense?: { label: string; amountCents: number; recurrence: 'once' | 'monthly' | 'quarterly' | 'yearly' };
	altJob?: { label: string; revenueCentsPerMonth: number; minutesPerMonth: number };
}

/** Apply one action to a (new or existing) draft scenario. Several actions can be combined. */
export function applyAction(b: number, a: ActionInput) {
	if (!isValidDate(a.from)) throw new ValidationError('Date d’effet invalide.');
	return tx(() => {
		const label = ACTIONS.find((x) => x.kind === a.kind)?.label ?? a.kind;
		const sid = a.scenarioId ?? createScenario(b, a.name || label, { kind: a.kind, origin: { contractId: a.contractId ?? null, quoteId: a.quoteId ?? null, customerId: a.customerId ?? null } });
		const need = () => {
			if (!a.contractId) throw new ValidationError('Choisissez un contrat.');
			return a.contractId;
		};
		switch (a.kind) {
			case 'take_job': {
				if (!a.quoteId) throw new ValidationError('Choisissez un devis à prendre.');
				quotesModule.addQuoteToScenario(b, a.quoteId, { scenarioId: sid });
				break;
			}
			case 'reprice':
				if (a.priceCents === null || a.priceCents === undefined) throw new ValidationError('Indiquez le nouveau prix.');
				modifyInScenario(b, sid, need(), { price_cents: a.priceCents }, a.from, 'Revalorisation');
				break;
			case 'move_round': {
				const cid = need();
				if (!a.weekdays?.length) throw new ValidationError('Choisissez le(s) nouveau(x) jour(s).');
				const cur = termAt(termsByContract([cid]).get(cid), a.from);
				const iv = cur?.recurrence.kind === 'weekly' ? cur.recurrence.intervalWeeks : 1;
				modifyInScenario(b, sid, cid, { recurrence: { kind: 'weekly', weekdays: a.weekdays, intervalWeeks: iv } }, a.from, 'Tournée déplacée');
				break;
			}
			case 'lose_client': {
				const ids = a.customerId
					? all<{ id: number }>(`SELECT c.id FROM contract c JOIN site s ON s.id = c.site_id WHERE c.business_id = ? AND s.customer_id = ? AND c.scenario_id IS NULL AND c.status = 'confirmed'`, b, a.customerId).map((r) => r.id)
					: [need()];
				for (const id of ids) removeFromScenario(b, sid, id, a.from);
				break;
			}
			case 'self_or_sub': {
				const cid = need();
				let wid = a.subcontractor?.workerId ?? null;
				if (!wid) {
					const sc = a.subcontractor;
					if (!sc?.name?.trim()) throw new ValidationError('Nommez le partenaire (sous-traitant).');
					wid = run(
						`INSERT INTO worker (business_id, name, is_owner, kind, visit_rate_cents, hourly_cost_cents, coordination_min, active) VALUES (?, ?, 0, 'subcontractor', ?, ?, ?, 1)`,
						b, sc.name.trim().slice(0, 80), sc.visitRateCents ?? null, sc.hourlyCents ?? null, Math.max(0, Math.round(sc.coordinationMin ?? 10))
					).lastInsertRowid as number;
				} else if (!one(`SELECT 1 FROM worker WHERE id = ? AND business_id = ? AND kind = 'subcontractor'`, wid, b)) throw new ValidationError('Partenaire introuvable.');
				modifyInScenario(b, sid, cid, { worker_id: wid }, a.from, 'Sous-traité');
				break;
			}
			case 'add_hours': {
				const h = a.hours;
				if (!h || !(h.hoursPerWeek > 0) || !(h.hourlyCostCents > 0)) throw new ValidationError('Heures par semaine et coût horaire chargé requis.');
				run(`INSERT INTO scenario_change (scenario_id, kind, data) VALUES (?, 'hours', ?)`, sid, JSON.stringify({ ...h, from: a.from }));
				addCashItem(b, { label: h.label || 'Heures salariées', category: 'payroll', direction: 'out', amountCents: Math.round((h.hoursPerWeek * h.hourlyCostCents * 52) / 12), startDate: endOfMonth(a.from), recurrence: 'monthly', scenarioId: sid });
				break;
			}
			case 'expense': {
				const e = a.expense;
				if (!e?.label || !(e.amountCents > 0)) throw new ValidationError('Dépense incomplète.');
				run(`INSERT INTO scenario_change (scenario_id, kind, data) VALUES (?, 'expense', ?)`, sid, JSON.stringify({ ...e, from: a.from }));
				addCashItem(b, { label: e.label, category: 'other', direction: 'out', amountCents: e.amountCents, startDate: a.from, recurrence: e.recurrence, scenarioId: sid });
				break;
			}
			case 'alt_job': {
				const j = a.altJob;
				if (!j?.label || !(j.revenueCentsPerMonth > 0)) throw new ValidationError('Décrivez le travail qui remplacerait le temps libéré.');
				run(`INSERT INTO scenario_change (scenario_id, kind, data) VALUES (?, 'alt_job', ?)`, sid, JSON.stringify({ ...j, from: a.from }));
				break;
			}
		}
		return { scenarioId: sid };
	});
}


export interface Outcome {
	label: string;
	scenarioId: number | null;
	measures: Measures;
	receiptsCents: number;
	paymentsCents: number;
	extraCostsCents: number;
	altRevenueCents: number;
	altMinutes: number;
	addedHours: number;
	availableMin: number;
	usableGapMin: number;
	/** residual after the owner's target, including scenario-only costs and explicit alternative work */
	residualCents: number;
	conflictDays: number;
}

function periodOf(kind: 'week' | 'month' | 'year', anchor: ISODate) {
	if (kind === 'week') return { from: startOfWeek(anchor), to: addDays(startOfWeek(anchor), 6) };
	if (kind === 'month') return { from: startOfMonth(anchor), to: endOfMonth(anchor) };
	// twelve whole months, so that the ledger and the cash timeline share one computation
	const from = startOfMonth(anchor);
	let to = from;
	for (let i = 0; i < 11; i++) to = addDays(endOfMonth(to), 1);
	return { from, to: endOfMonth(to) };
}

function scenarioChanges(sid: number | null, from: ISODate, to: ISODate) {
	if (!sid) return { extra: 0, altRev: 0, altMin: 0, hours: 0 };
	let extra = 0;
	let altRev = 0;
	let altMin = 0;
	let hours = 0;
	const months = Math.max(1, Math.round(((new Date(to).getTime() - new Date(from).getTime()) / 86400000 + 1) / 30.44));
	for (const c of all<{ kind: string; data: string }>(`SELECT kind, data FROM scenario_change WHERE scenario_id = ?`, sid)) {
		const d = JSON.parse(c.data);
		if (d.from > to) continue;
		if (c.kind === 'expense') extra += d.recurrence === 'once' ? (d.from >= from ? d.amountCents : 0) : d.recurrence === 'monthly' ? d.amountCents * months : d.recurrence === 'quarterly' ? Math.round((d.amountCents * months) / 3) : Math.round((d.amountCents * months) / 12);
		if (c.kind === 'hours') {
			extra += Math.round(((d.hoursPerWeek * d.hourlyCostCents * 52) / 12) * months);
			hours += d.hoursPerWeek;
		}
		if (c.kind === 'alt_job') {
			altRev += d.revenueCentsPerMonth * months;
			altMin += d.minutesPerMonth * months;
		}
	}
	return { extra, altRev, altMin, hours };
}

export function outcome(b: number, scenarioId: number | null, kind: 'week' | 'month' | 'year', anchor: ISODate): Outcome {
	const { from, to } = periodOf(kind, anchor);
	// one ledger covering the cash look-back and the period (memoised, shared with the cash timeline)
	const l = ledger(b, startOfMonth(addDays(startOfMonth(from), -120)), endOfMonth(to), scenarioId);
	const inPeriod = l.records.filter((r) => r.date >= from && r.date <= to);
	const unattached = l.unattached.filter((u) => endOfMonth(`${u.month}-01`) >= from && endOfMonth(`${u.month}-01`) <= to).reduce((t, u) => t + u.cents, 0);
	const m = measures(inPeriod, 'all', unattached);
	const ch = scenarioChanges(scenarioId, from, to);
	const cash = cashTimeline(b, startOfMonth(from), kind === 'year' ? 12 : 1, scenarioId);
	const cap = kind === 'year' ? null : capacity(b, from, to, { scenarioId });
	const target = econProfileAt(b, from).ownerTargetHourlyCents;
	const name = scenarioId ? (one<{ name: string }>(`SELECT name FROM scenario WHERE id = ?`, scenarioId)?.name ?? 'Scénario') : 'Tournée confirmée';
	return {
		label: name,
		scenarioId,
		measures: m,
		receiptsCents: cash.months.reduce((t, x) => t + x.receiptsActualCents + x.receiptsExpectedCents, 0),
		paymentsCents: cash.months.reduce((t, x) => t + x.outTotalCents, 0),
		extraCostsCents: ch.extra,
		altRevenueCents: ch.altRev,
		altMinutes: ch.altMin,
		addedHours: ch.hours,
		availableMin: cap ? cap.rows.reduce((t, r) => t + r.availableMin, 0) + ch.hours * 60 * (kind === 'week' ? 1 : 4.33) : 0,
		usableGapMin: cap ? cap.rows.reduce((t, r) => t + r.usableGapMin, 0) : 0,
		residualCents: m.gapToTargetCents - ch.extra + ch.altRev - Math.round((target * ch.altMin) / 60),
		conflictDays: l.days.filter((d) => !d.feasible && d.date >= from && d.date <= to).length
	};
}

/** Baseline and alternatives side by side, with deltas and the main drivers in words. */
export function compare(b: number, scenarioIds: number[], kind: 'week' | 'month' | 'year', anchor: ISODate = todayParis()) {
	const base = outcome(b, null, kind, anchor);
	const alts = scenarioIds.slice(0, 3).map((id) => {
		const o = outcome(b, id, kind, anchor);
		const d = (f: (x: Outcome) => number) => f(o) - f(base);
		const drivers: string[] = [];
		const dv = o.measures.visits - base.measures.visits;
		if (dv) drivers.push(`${dv > 0 ? '+' : ''}${dv} passage(s)`);
		const dt = Math.round(o.measures.travelMin - base.measures.travelMin);
		if (Math.abs(dt) >= 5) drivers.push(`${dt > 0 ? '+' : '−'}${Math.abs(dt)} min de route (trajets ${dt > 0 ? 'en plus' : 'en moins'})`);
		const dsub = o.measures.directCents - base.measures.directCents;
		if (Math.abs(dsub) >= 100) drivers.push(`${dsub > 0 ? '+' : '−'}${(Math.abs(dsub) / 100).toFixed(0)} € de coûts directs (sous-traitance, fournitures, véhicule)`);
		if (o.extraCostsCents) drivers.push(`${(o.extraCostsCents / 100).toFixed(0)} € de dépenses ajoutées`);
		const dr = o.receiptsCents - base.receiptsCents;
		const de = o.measures.expectedEndCents - base.measures.expectedEndCents;
		if (dr !== de) drivers.push(`encaissements ${dr >= 0 ? '+' : '−'}${(Math.abs(dr) / 100).toFixed(0)} € sur la période contre ${de >= 0 ? '+' : '−'}${(Math.abs(de) / 100).toFixed(0)} € de CA (décalage de paiement)`);
		const dh = o.measures.ownerMinutes - base.measures.ownerMinutes;
		if (Math.abs(dh) >= 15) drivers.push(`${dh > 0 ? '+' : '−'}${Math.round(Math.abs(dh) / 6) / 10} h de votre temps`);
		if (o.altRevenueCents) drivers.push(`travail de remplacement compté : ${(o.altRevenueCents / 100).toFixed(0)} €`);
		else if (dh < -30) drivers.push('temps libéré : aucun travail de remplacement n’est compté tant que vous n’en ajoutez pas un');
		return {
			outcome: o,
			deltas: {
				earned: d((x) => x.measures.expectedEndCents),
				relevantCosts: d((x) => x.measures.directCents + x.measures.turnoverChargesCents + x.extraCostsCents),
				forOwnerTime: d((x) => x.measures.forOwnerTimeCents),
				ownerMinutes: d((x) => x.measures.ownerMinutes),
				receipts: d((x) => x.receiptsCents),
				residual: d((x) => x.residualCents),
				usableGapMin: d((x) => x.usableGapMin)
			},
			drivers
		};
	});
	return { kind, anchor, base, alternatives: alts };
}

export type SensitivityInput = 'site_minutes' | 'visits' | 'subcontract_rate' | 'journey_minutes' | 'supplies' | 'payment_delay';

/**
 * Sensitivity of one contract's result to one input, others held fixed (per-visit economics from
 * the ledger over the next four weeks). Returns points and the switching point where possible.
 */
export function contractSensitivity(b: number, contractId: number, input: SensitivityInput, opts: { scenarioId?: number | null; partnerRateCents?: number; coordinationMin?: number } = {}) {
	const from = todayParis();
	const l = ledger(b, from, addDays(from, 27), opts.scenarioId ?? null);
	const rs = l.records.filter((r) => r.contractId === contractId && r.state === 'planned');
	if (!rs.length) throw new ValidationError('Aucun passage prévu pour ce contrat dans les 4 prochaines semaines.');
	if (rs.every((r) => r.revenueCents === null)) throw new ValidationError('Prix à définir : la sensibilité n’a pas de sens sans prix.');
	const p = econProfileAt(b, from);
	const n = rs.length;
	const avg = (f: (r: LedgerRecord) => number) => rs.reduce((t, r) => t + f(r), 0) / n;
	const rev = avg((r) => r.revenueCents ?? 0);
	const site = avg((r) => r.siteMin);
	const travelM = avg((r) => r.travelMin);
	const meters = avg((r) => r.meters);
	const supplies = avg((r) => r.suppliesCents + r.otherCents);
	const fixed = avg((r) => r.fixedShareCents);
	const residual = (o: { site?: number; travel?: number; supplies?: number; rev?: number }) =>
		jobEconomics(p, { revenueCents: Math.round(o.rev ?? rev), ownerMinutes: (o.site ?? site) + (o.travel ?? travelM), vehicleMeters: meters * ((o.travel ?? travelM) / Math.max(1, travelM)), suppliesCents: Math.round(o.supplies ?? supplies), fixedShareCents: Math.round(fixed) }).gapToTargetCents!;
	const base = residual({});
	let res;
	let unit = '';
	let label = '';
	switch (input) {
		case 'site_minutes':
			res = sensitivity((v) => residual({ site: v }), Math.max(5, site * 0.5), site * 2, 30);
			unit = 'min sur place';
			label = 'Durée sur place';
			break;
		case 'journey_minutes':
			res = sensitivity((v) => residual({ travel: v }), 0, Math.max(30, travelM * 3), 30);
			unit = 'min de route par passage';
			label = 'Temps de trajet';
			break;
		case 'supplies':
			res = sensitivity((v) => residual({ supplies: v }), 0, Math.max(2000, supplies * 4), 30);
			unit = 'centimes de fournitures';
			label = 'Fournitures';
			break;
		case 'visits':
			// a monthly forfait spread over more or fewer visits: revenue per visit changes
			res = sensitivity((v) => residual({ rev: (rev * n) / Math.max(1, v) }) * v, Math.max(1, n - 3), n + 4, Math.min(7 + n, 20));
			unit = 'passages sur 4 semaines';
			label = 'Passages vendus';
			break;
		case 'subcontract_rate': {
			const coord = opts.coordinationMin ?? 10;
			const f = (price: number) => ownerVsSubcontract(p, { revenueCents: Math.round(rev), own: { ownerMinutes: site + travelM, directCents: Math.round(supplies + (p.vehiclePerKmCents * meters) / 1000) }, sub: { priceCents: Math.round(price), coordinationMinutes: coord }, fixedShareCents: Math.round(fixed) }).givesUpCents;
			res = sensitivity(f, 0, Math.max(rev * 1.2, 1000), 40);
			unit = 'centimes par passage (prix du partenaire)';
			label = 'Prix du sous-traitant';
			break;
		}
		case 'payment_delay':
			return {
				input,
				label: 'Délai de paiement',
				note: 'Un délai de paiement déplace les encaissements dans le temps : il ne change pas le chiffre d’affaires réalisé ni ce qui reste pour votre temps. Voyez son effet dans la trésorerie.',
				base,
				points: [0, 30, 45, 60, 90].map((d) => ({ input: d, result: base })),
				crossing: null,
				unit: 'jours'
			};
	}
	return {
		input,
		label,
		note:
			input === 'subcontract_rate'
				? 'Écart entre faire vous-même et sous-traiter : au point de bascule, les deux options laissent le même résultat après votre objectif.'
				: 'Résultat par passage après votre objectif de rémunération ; les autres hypothèses restent fixes.',
		base,
		points: res!.points.map((x) => ({ input: Math.round(x.input * 10) / 10, result: Math.round(x.result) })),
		crossing: res!.crossing === null ? null : Math.round(res!.crossing * 10) / 10,
		unit
	};
}
