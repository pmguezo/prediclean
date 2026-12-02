import { error } from '@sveltejs/kit';
import { all, one } from '#lib/server/db/index.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, params }) => {
	const b = locals.businessId!;
	const p = one<Record<string, string | number | null> & { id: number; source: string; source_id: string; title: string; status: string; site_id: number | null }>(`SELECT * FROM prospect WHERE id = ? AND business_id = ?`, Number(params.id), b);
	if (!p) error(404, 'Prospect introuvable');
	const copro = p.source === 'rnic' ? one<Record<string, string | number | null>>(`SELECT * FROM pub_copro WHERE rnic_id = ?`, p.source_id) : null;
	const etab = p.source === 'sirene' ? one<Record<string, string | number | null>>(`SELECT * FROM pub_etab WHERE siret = ?`, p.source_id) : null;
	const log = all<{ at: string; channel: string; outcome: string | null }>(`SELECT at, channel, outcome FROM contact_log WHERE prospect_id = ? ORDER BY id DESC`, p.id);
	const events = all<{ id: number; kind: string; date: string; certainty: string; source: string | null; note: string | null }>(`SELECT id, kind, date, certainty, source, note FROM prospect_event WHERE prospect_id = ? AND business_id = ? ORDER BY date`, p.id, b);
	return { p, copro, etab, log, events };
};
