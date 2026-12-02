import { all, one } from '#lib/server/db/index.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const b = locals.businessId!;
	const sites = all<{ id: number; name: string; address: string; lat: number | null; lng: number | null; customer_name: string | null; customer_id: number | null; active: number }>(
		`SELECT s.id, s.name, s.address, s.lat, s.lng, c.name AS customer_name, s.customer_id,
		   EXISTS(SELECT 1 FROM contract k WHERE k.site_id = s.id AND k.scenario_id IS NULL AND k.status = 'confirmed' AND (k.end_date IS NULL OR k.end_date >= date('now'))) AS active
		 FROM site s LEFT JOIN customer c ON c.id = s.customer_id WHERE s.business_id = ? AND s.archived_at IS NULL ORDER BY active, s.name COLLATE NOCASE`,
		b
	);
	const scenarios = all<{ id: number; name: string }>(`SELECT id, name FROM scenario WHERE business_id = ? AND status = 'draft' ORDER BY id DESC`, b);
	const prospectId = Number(url.searchParams.get('prospect')) || null;
	let prospect: { id: number; title: string; site_id: number | null; lat: number | null; lng: number | null; address: string | null; buyer: string | null } | null = null;
	if (prospectId) {
		const p = one<{ id: number; title: string; site_id: number | null; source: string; source_id: string; buyer_siret: string | null }>(
			`SELECT id, title, site_id, source, source_id, buyer_siret FROM prospect WHERE id = ? AND business_id = ?`, prospectId, b
		);
		if (p) {
			let pos: { lat: number | null; lng: number | null; address: string | null } | undefined;
			if (p.source === 'rnic') pos = one(`SELECT lat, lng, address || ' ' || coalesce(postcode,'') || ' ' || coalesce(city,'') AS address FROM pub_copro WHERE rnic_id = ?`, p.source_id);
			else if (p.source === 'sirene') pos = one(`SELECT lat, lng, address || ' ' || coalesce(postcode,'') || ' ' || coalesce(city,'') AS address FROM pub_etab WHERE siret = ?`, p.source_id);
			const buyer = p.buyer_siret ? one<{ name: string }>(`SELECT name FROM pub_etab WHERE siret = ?`, p.buyer_siret)?.name ?? null : null;
			prospect = { id: p.id, title: p.title, site_id: p.site_id, lat: pos?.lat ?? null, lng: pos?.lng ?? null, address: pos?.address ?? null, buyer };
		}
	}
	const devisId = Number(url.searchParams.get('devis')) || null;
	const devis = devisId
		? (one<{ id: number; ref: string | null; current_rev: number; status: string }>(`SELECT id, ref, current_rev, status FROM quote WHERE id = ? AND business_id = ? AND status != 'accepted'`, devisId, b) ?? null)
		: null;
	return {
		devis: devis ? { id: devis.id, ref: devis.ref, rev: devis.current_rev, status: devis.status } : null,
		sites,
		scenarios,
		prospect,
		preset: {
			site: Number(url.searchParams.get('site')) || null,
			lat: url.searchParams.get('lat') ? Number(url.searchParams.get('lat')) : null,
			lng: url.searchParams.get('lng') ? Number(url.searchParams.get('lng')) : null,
			label: url.searchParams.get('label'),
			scenario: Number(url.searchParams.get('scenario')) || null
		}
	};
};
