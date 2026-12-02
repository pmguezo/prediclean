// Site specifications (versioned) with duration estimate, RNIC clues and actuals review.
import { all, one, run } from './db/index.ts';
import { ValidationError } from './errors.ts';
import { estimateDuration, reviewAgainstActuals, SCOPE_ITEMS, tasksFromQuantities, type Productivity, type SiteSpec } from '#lib/domain/scope.ts';

export function productivityOf(b: number): Productivity {
	const r = one<{ productivity: string | null }>(`SELECT productivity FROM settings WHERE business_id = ?`, b);
	try {
		return r?.productivity ? (JSON.parse(r.productivity) as Productivity) : {};
	} catch {
		return {};
	}
}

export function saveProductivity(b: number, p: Productivity) {
	const clean: Productivity = {};
	for (const d of SCOPE_ITEMS) {
		const x = p[d.key];
		if (!x) continue;
		const low = Number(x.low);
		const high = Number(x.high);
		if (!(low >= 0 && high >= low && high < 1000)) throw new ValidationError(`Temps unitaire invalide pour ${d.label}.`);
		clean[d.key] = { low, high };
	}
	run(`UPDATE settings SET productivity = ? WHERE business_id = ?`, JSON.stringify(clean), b);
}

export function emptySpec(): SiteSpec {
	return { quantities: {}, tasks: [], periodic: [], exclusions: '', notes: '' };
}

/** Verified public features for a copropriété site (RNIC): clues only. */
export function rnicClues(b: number, siteId: number) {
	const ref = one<{ source_id: string }>(`SELECT source_id FROM prospect WHERE business_id = ? AND site_id = ? AND source = 'rnic'`, b, siteId);
	const site = one<{ source: string; source_ref: string | null }>(`SELECT source, source_ref FROM site WHERE id = ? AND business_id = ?`, siteId, b);
	const rnic = ref?.source_id ?? (site?.source === 'rnic' ? site.source_ref : null);
	if (!rnic) return null;
	const c = one<{ lots_total: number | null; lots_main: number | null; lots_housing: number | null; lots_parking: number | null; construction: string | null; source_date: string }>(
		`SELECT lots_total, lots_main, lots_housing, lots_parking, construction, source_date FROM pub_copro WHERE rnic_id = ?`,
		rnic
	);
	return c ? { rnic, ...c } : null;
}

export function getSpec(b: number, siteId: number) {
	if (!one(`SELECT 1 FROM site WHERE id = ? AND business_id = ?`, siteId, b)) throw new ValidationError('Site introuvable.');
	const row = one<{ version: number; data: string; created_at: string; source: string }>(
		`SELECT version, data, created_at, source FROM site_spec WHERE site_id = ? ORDER BY version DESC LIMIT 1`,
		siteId
	);
	const spec: SiteSpec = row ? { ...emptySpec(), ...JSON.parse(row.data) } : emptySpec();
	const prod = productivityOf(b);
	const estimate = estimateDuration(spec.quantities, prod);
	const actuals = all<{ actual_minutes: number }>(
		`SELECT v.actual_minutes FROM visit v JOIN contract c ON c.id = v.contract_id WHERE c.site_id = ? AND v.status = 'completed' AND v.actual_minutes IS NOT NULL ORDER BY v.date DESC LIMIT 12`,
		siteId
	).map((r) => r.actual_minutes);
	return {
		version: row?.version ?? 0,
		updatedAt: row?.created_at ?? null,
		spec,
		estimate,
		review: estimate.lines.length ? reviewAgainstActuals(estimate, actuals) : null,
		clues: rnicClues(b, siteId),
		productivity: prod
	};
}

export function saveSpec(b: number, siteId: number, input: Partial<SiteSpec>) {
	if (!one(`SELECT 1 FROM site WHERE id = ? AND business_id = ?`, siteId, b)) throw new ValidationError('Site introuvable.');
	const q: SiteSpec['quantities'] = {};
	for (const d of SCOPE_ITEMS) {
		const v = Number(input.quantities?.[d.key] ?? 0);
		if (!Number.isFinite(v) || v < 0 || v > 100000) throw new ValidationError(`Quantité invalide : ${d.label}.`);
		if (v > 0) q[d.key] = v;
	}
	const tasks = (input.tasks?.length ? input.tasks : tasksFromQuantities(q)).slice(0, 40).map((t) => ({ label: String(t.label).slice(0, 200), every: t.every ? String(t.every).slice(0, 40) : null }));
	const periodic = (input.periodic ?? []).slice(0, 20).map((p) => {
		const minutes = Math.round(Number(p.minutes));
		if (!(minutes >= 0 && minutes <= 720)) throw new ValidationError('Durée de tâche périodique invalide.');
		return { label: String(p.label).slice(0, 200), every: String(p.every || 'mensuel').slice(0, 40), minutes };
	});
	const spec: SiteSpec = { quantities: q, tasks, periodic, exclusions: String(input.exclusions ?? '').slice(0, 2000), notes: String(input.notes ?? '').slice(0, 2000) };
	const v = (one<{ v: number | null }>(`SELECT max(version) v FROM site_spec WHERE site_id = ?`, siteId)?.v ?? 0) + 1;
	run(`INSERT INTO site_spec (business_id, site_id, version, data) VALUES (?, ?, ?, ?)`, b, siteId, v, JSON.stringify(spec));
	return getSpec(b, siteId);
}
