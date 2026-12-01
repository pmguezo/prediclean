import { all } from '#lib/server/db/index.ts';
import { PLACEHOLDERS } from '#lib/server/templates.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({
	templates: all<{ id: number; name: string; subject: string; body: string }>(`SELECT id, name, subject, body FROM email_template WHERE business_id = ? ORDER BY id`, locals.businessId),
	placeholders: PLACEHOLDERS
});
