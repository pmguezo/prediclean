// Portfolio reconciliation: the whole business from the actual routed days, each contract's
// allocated share (adds up exactly) beside its incremental route economics (what the round would
// lose without it — these do NOT add up to the total), and the exceptions worth a simulation.
import { all } from './db/index.ts';
import { getSettings } from './settings.ts';
import { buildDay, type PlannedVisit } from './round.ts';
import { travelFn } from './geo/travel.ts';
import { ledger, measures, workersOf, type LedgerRecord } from './ledger.ts';
import { econProfileAt } from './econ.ts';
import { jobEconomics } from '#lib/domain/economics.ts';
import { simulateDay } from '#lib/domain/schedule.ts';
import { addDays, todayParis, type ISODate } from '#lib/domain/dates.ts';

export type Flag = 'below_goal' | 'overrun' | 'neighbour_lost' | 'renewal' | 'missing_price' | 'thin';

export interface ContractLine {
	contractId: number;
	site: string;
	customer: string | null;
	visits: number;
	revenueCents: number | null;
	allocated: { travelMin: number; meters: number; directCents: number; fixedCents: number; chargesCents: number; forOwnerTimeCents: number; ownerMinutes: number; gapCents: number; perOwnerHourCents: number | null };
	incremental: { travelMin: number; meters: number; gapCents: number | null };
	flags: Flag[];
	messages: string[];
	actions: { label: string; href: string }[];
	endDate: string | null;
}

export function portfolio(b: number, from?: ISODate, to?: ISODate) {
	const today = todayParis();
	const lo = from ?? today;
	const hi = to ?? addDays(lo, 27);
	const s = getSettings(b);
	const travel = travelFn(b);
	const l = ledger(b, lo, hi, null, { travel });
	const total = measures(l.records, 'all', l.unattached.reduce((t, u) => t + u.cents, 0));
	const prof = econProfileAt(b, lo);
	const workers = workersOf(b);
	// incremental travel: route each day with and without the contract's visits
	const incr = new Map<number, { travelMin: number; meters: number }>();
	for (const d of l.days) {
		const kind = d.workerId !== null ? (workers.get(d.workerId)?.kind ?? 'owner') : 'owner';
		if (kind === 'subcontractor' || d.visits.length === 0) continue;
		for (const cid of new Set(d.visits.map((v) => v.contract.id))) {
			const rest = d.visits.filter((v: PlannedVisit) => v.contract.id !== cid);
			let tMin = 0;
			let m = 0;
			if (rest.length) {
				const sched = simulateDay(buildDay(b, d.date, { settings: s, visits: rest, workerId: d.workerId }).input, travel);
				tMin = sched.travelMin;
				m = sched.meters;
			}
			const x = incr.get(cid) ?? { travelMin: 0, meters: 0 };
			x.travelMin += d.travelMin - tMin;
			x.meters += d.meters - m;
			incr.set(cid, x);
		}
	}
	const byContract = new Map<number, LedgerRecord[]>();
	for (const r of l.records) byContract.set(r.contractId, [...(byContract.get(r.contractId) ?? []), r]);
	const contracts = all<{ id: number; end_date: string | null; quote_id: number | null; duration_min: number }>(
		`SELECT id, end_date, quote_id, duration_min FROM contract WHERE business_id = ? AND scenario_id IS NULL AND status = 'confirmed'`,
		b
	);
	const meta = new Map(contracts.map((c) => [c.id, c]));
	// duration overruns: closed visits over the last 90 days
	const actuals = new Map<number, number[]>();
	for (const r of all<{ contract_id: number; actual_minutes: number; est_minutes: number | null }>(
		`SELECT contract_id, actual_minutes, est_minutes FROM visit WHERE business_id = ? AND status = 'completed' AND actual_minutes IS NOT NULL AND date >= ?`,
		b, addDays(today, -90)
	))
		actuals.set(r.contract_id, [...(actuals.get(r.contract_id) ?? []), r.actual_minutes]);
	// quoted detour per visit (from the signed simulation facts), to detect lost neighbours
	const quoted = new Map<number, number>();
	for (const q of all<{ id: number; lines: string }>(`SELECT q.id, r.lines FROM quote q JOIN quote_revision r ON r.quote_id = q.id AND r.rev = q.current_rev WHERE q.business_id = ? AND q.status = 'accepted'`, b)) {
		for (const c of contracts.filter((c) => c.quote_id === q.id)) {
			const line = (JSON.parse(q.lines) as { facts: { deltaTravelMin: number } | null }[])[0];
			if (line?.facts) quoted.set(c.id, line.facts.deltaTravelMin);
		}
	}
	const lines: ContractLine[] = [];
	for (const [cid, rs] of byContract) {
		const m = measures(rs);
		const revenue = rs.some((r) => r.revenueCents === null) && rs.every((r) => r.revenueCents === null) ? null : rs.reduce((t, r) => t + (r.revenueCents ?? 0), 0);
		const inc = incr.get(cid) ?? { travelMin: 0, meters: 0 };
		const did = rs.filter((r) => r.state !== 'missed' && r.state !== 'past_unrecorded');
		const site = rs[0].site;
		const incE =
			revenue === null
				? null
				: jobEconomics(prof, {
						revenueCents: revenue,
						ownerMinutes: did.filter((r) => r.workerKind === 'owner').reduce((t, r) => t + r.siteMin, 0) + inc.travelMin,
						employees: [],
						subcontractCents: did.reduce((t, r) => t + r.subcontractCents, 0),
						suppliesCents: did.reduce((t, r) => t + r.suppliesCents + r.otherCents, 0),
						vehicleMeters: inc.meters,
						fixedShareCents: m.fixedCents
					}).gapToTargetCents;
		const flags: Flag[] = [];
		const messages: string[] = [];
		if (rs.some((r) => r.priceStatus === 'missing')) {
			flags.push('missing_price');
			messages.push('Prix à définir : sa rentabilité est inconnue.');
		} else if (m.gapToTargetCents < 0) {
			flags.push('below_goal');
			messages.push(`Sous votre objectif de ${((-m.gapToTargetCents) / 100).toFixed(2).replace('.', ',')} € sur la période (part répartie de la route).`);
		} else if (m.gapToTargetCents < (m.expectedEndCents * 5) / 100) {
			flags.push('thin');
			messages.push('Peu au-dessus de votre objectif : moins de 5 % du chiffre d’affaires.');
		}
		const act = actuals.get(cid) ?? [];
		const c = meta.get(cid);
		if (act.length >= 3 && c) {
			const med = [...act].sort((a, x) => a - x)[Math.floor(act.length / 2)];
			if (med > c.duration_min * 1.15) {
				flags.push('overrun');
				messages.push(`Les passages relevés durent ${med} min (médiane) pour ${c.duration_min} min prévues.`);
			}
		}
		const qd = quoted.get(cid);
		const perVisitIncr = rs.length ? inc.travelMin / rs.length : 0;
		if (qd !== undefined && perVisitIncr > qd * 1.5 + 5) {
			flags.push('neighbour_lost');
			messages.push(`Le détour coûte maintenant ${Math.round(perVisitIncr)} min par passage contre ${Math.round(qd)} min au devis : des chantiers voisins de la tournée se sont sans doute arrêtés.`);
		}
		if (c?.end_date && c.end_date >= today && c.end_date <= addDays(today, 60)) {
			flags.push('renewal');
			messages.push(`Fin de contrat le ${c.end_date.split('-').reverse().join('/')} : préparez le renouvellement.`);
		}
		lines.push({
			contractId: cid,
			site,
			customer: rs[0].customer,
			visits: rs.length,
			revenueCents: revenue,
			allocated: {
				travelMin: m.travelMin,
				meters: m.meters,
				directCents: m.directCents,
				fixedCents: m.fixedCents,
				chargesCents: m.turnoverChargesCents,
				forOwnerTimeCents: m.forOwnerTimeCents,
				ownerMinutes: m.ownerMinutes,
				gapCents: m.gapToTargetCents,
				perOwnerHourCents: m.perOwnerHourCents
			},
			incremental: { travelMin: inc.travelMin, meters: inc.meters, gapCents: incE },
			flags,
			messages,
			actions: [
				{ label: 'Revaloriser', href: `/app/pilotage/scenarios?action=reprice&contract=${cid}` },
				{ label: 'Déplacer', href: `/app/pilotage/scenarios?action=move&contract=${cid}` },
				{ label: 'Sous-traiter', href: `/app/pilotage/scenarios?action=subcontract&contract=${cid}` },
				{ label: 'Regrouper (même client)', href: `/app/carte?buyer=${encodeURIComponent(rs[0].customer ?? '')}` },
				{ label: 'Ne pas renouveler', href: `/app/pilotage/scenarios?action=lose&contract=${cid}` }
			],
			endDate: c?.end_date ?? null
		});
	}
	lines.sort((a, x) => (a.flags.length ? 0 : 1) - (x.flags.length ? 0 : 1) || a.allocated.gapCents - x.allocated.gapCents);
	const sumAllocTravel = lines.reduce((t, x) => t + x.allocated.travelMin, 0);
	const sumIncrTravel = lines.reduce((t, x) => t + x.incremental.travelMin, 0);
	return {
		unbilledShareBp: prof.unbilledShareBp ?? 0,
		from: lo,
		to: hi,
		total,
		lines,
		reconciliation: {
			routedTravelMin: Math.round(l.days.reduce((t, d) => t + d.travelMin, 0)),
			allocatedTravelMin: sumAllocTravel,
			incrementalTravelMin: Math.round(sumIncrTravel),
			explanation:
				'Les parts réparties additionnent exactement les trajets réels des journées (retour compris). Les détours marginaux, eux, ne s’additionnent pas : retirer un chantier ne supprime que sa part propre, les trajets partagés restent.'
		},
		rule: 'Trajets de chaque journée répartis au prorata de l’aller-retour de chaque site depuis le départ ; frais fixes par heure de votre temps et par passage (profil économique).'
	};
}
