import { all } from '#lib/server/db/index.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({
	prospects: all<{ id: number; source: string; source_id: string; title: string; status: string; note: string | null; do_not_contact: number; last_contact_at: string | null; updated_at: string; site_id: number | null; lat: number | null; lng: number | null; address: string | null; next_action: string | null; next_action_date: string | null; events: string | null }>(
		`SELECT p.id, p.source, p.source_id, p.title, p.status, p.note, p.do_not_contact, p.last_contact_at, p.updated_at, p.site_id, p.next_action, p.next_action_date,
		   (SELECT group_concat(kind || '|' || date || '|' || certainty, ';') FROM prospect_event v WHERE v.prospect_id = p.id AND v.date >= date('now')) events,
		   coalesce(c.lat, e.lat, s.lat) lat, coalesce(c.lng, e.lng, s.lng) lng, coalesce(c.address || ', ' || c.city, e.address || ', ' || e.city, s.address) address
		 FROM prospect p
		 LEFT JOIN pub_copro c ON p.source = 'rnic' AND c.rnic_id = p.source_id
		 LEFT JOIN pub_etab e ON p.source = 'sirene' AND e.siret = p.source_id
		 LEFT JOIN site s ON s.id = p.site_id
		 WHERE p.business_id = ? ORDER BY p.updated_at DESC`,
		locals.businessId
	)
});
