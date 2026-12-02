// Pilotage home: where the month is likely to finish, what the owner's time earned, which
// contracts need attention, what changed since the plan, cash and capacity — each figure with a
// link to its drill-down.
import { one, run } from './db/index.ts';
import { ledger, measures, type Measures } from './ledger.ts';
import { cashTimeline } from './cash.ts';
import { portfolio } from './portfolio.ts';
import { capacity } from './capacity.ts';
import { profileDataAt } from './econ.ts';
import { planVersion } from './terms.ts';
import { addDays, endOfMonth, startOfMonth, startOfWeek, todayParis, type ISODate } from '#lib/domain/dates.ts';

interface Snapshot {
	expectedEndCents: number;
	forOwnerTimeCents: number;
	ownerMinutes: number;
	visits: number;
	travelMin: number;
}

/** The plan as first seen for a month (kept so "what changed since the plan" has a reference). */
function snapshotFor(b: number, month: string, current: Measures): { snap: Snapshot; at: string } {
	const row = one<{ data: string; created_at: string }>(`SELECT data, created_at FROM period_snapshot WHERE business_id = ? AND period = ?`, b, month);
	if (row) return { snap: JSON.parse(row.data), at: row.created_at };
	const snap: Snapshot = { expectedEndCents: current.expectedEndCents, forOwnerTimeCents: current.forOwnerTimeCents, ownerMinutes: current.ownerMinutes, visits: current.visits, travelMin: current.travelMin };
	run(`INSERT OR IGNORE INTO period_snapshot (business_id, period, data, plan_version) VALUES (?, ?, ?, ?)`, b, month, JSON.stringify(snap), planVersion(b));
	return { snap, at: new Date().toISOString().replace('T', ' ').slice(0, 19) };
}

export function pilotageHome(b: number, anchor: ISODate = todayParis()) {
	const today = todayParis();
	const from = startOfMonth(anchor);
	const to = endOfMonth(anchor);
	const l = ledger(b, from, to, null);
	const unattached = l.unattached.reduce((t, u) => t + u.cents, 0);
	const all = measures(l.records, 'all', unattached);
	const realised = measures(l.records, 'realised');
	const remaining = measures(l.records, 'remaining', unattached);
	const prof = profileDataAt(b, from);
	const { snap, at } = snapshotFor(b, from.slice(0, 7), all);
	const pf = portfolio(b, today, addDays(today, 27));
	const attention = pf.lines.filter((x) => x.flags.length).slice(0, 6);
	const cash = cashTimeline(b, from, 3);
	const wk = startOfWeek(today);
	const cap = capacity(b, wk, addDays(wk, 6));
	const confidence: string[] = [];
	if (all.missingPriceVisits) confidence.push(`${all.missingPriceVisits} passage(s) sans prix : non comptés`);
	if (all.pastUnrecordedCount) confidence.push(`${all.pastUnrecordedCount} passage(s) passé(s) non relevé(s) (${(all.pastUnrecordedPlannedCents / 100).toFixed(0)} € prévus) : non comptés tant qu’ils ne sont pas relevés`);
	if (!prof.turnoverChargeBp) confidence.push('Charges sur le chiffre d’affaires non renseignées : le reste pour votre temps est surestimé si vous en payez');
	return {
		month: from.slice(0, 7),
		from,
		to,
		today,
		finish: {
			earnedCents: all.earnedCents,
			stillPlannedCents: remaining.stillPlannedCents + unattached,
			expectedEndCents: all.expectedEndCents,
			pastUnrecordedCount: all.pastUnrecordedCount,
			pastUnrecordedPlannedCents: all.pastUnrecordedPlannedCents,
			ifUnrecordedDoneCents: all.expectedEndCents + all.pastUnrecordedPlannedCents,
			missingPriceVisits: all.missingPriceVisits,
			confidence
		},
		ownerTime: {
			realised: { forOwnerTimeCents: realised.forOwnerTimeCents, ownerMinutes: realised.ownerMinutes, perHourCents: realised.perOwnerHourCents, gapCents: realised.gapToTargetCents },
			expected: { forOwnerTimeCents: all.forOwnerTimeCents, ownerMinutes: all.ownerMinutes, perHourCents: all.perOwnerHourCents, gapCents: all.gapToTargetCents },
			targetHourlyCents: prof.hourlyValueCents,
			ownerCompInPayroll: !!prof.ownerCompInPayroll
		},
		measures: all,
		attention: attention.map((x) => ({ contractId: x.contractId, site: x.site, flags: x.flags, messages: x.messages, actions: x.actions, gapCents: x.allocated.gapCents })),
		sincePlan: {
			at,
			expectedEndDelta: all.expectedEndCents - snap.expectedEndCents,
			forOwnerTimeDelta: all.forOwnerTimeCents - snap.forOwnerTimeCents,
			ownerMinutesDelta: all.ownerMinutes - snap.ownerMinutes,
			visitsDelta: all.visits - snap.visits,
			travelDelta: all.travelMin - snap.travelMin
		},
		cash: { months: cash.months, missing: cash.missing, openingKnown: cash.openingKnown },
		capacity: cap.rows.map((r) => ({ worker: r.worker, kind: r.kind, availableMin: r.availableMin, siteMin: r.siteMin, travelMin: r.travelMin, breakMin: r.breakMin, adminMin: r.adminMin, freeMin: r.freeMin, usableGapMin: r.usableGaps.filter((g) => g.date >= today).reduce((t, g) => t + g.end - g.start, 0), gaps: r.usableGaps.filter((g) => g.date >= today).slice(0, 5) })),
		profile: { turnoverChargeBp: prof.turnoverChargeBp, turnoverChargeSource: prof.turnoverChargeSource, hourlyIncludes: prof.hourlyIncludes }
	};
}
