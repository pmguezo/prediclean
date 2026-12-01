import { json, error } from '@sveltejs/kit';
import { all, run } from '#lib/server/db/index.ts';
import { bid, body } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(all(`SELECT id, name, subject, body FROM email_template WHERE business_id = ? ORDER BY id`, bid(locals)));

export const PUT: RequestHandler = async ({ request, locals }) => {
	const t = await body<{ id?: number; name: string; subject: string; body: string }>(request);
	if (!t.name?.trim() || !t.subject?.trim() || !t.body?.trim()) error(400, 'Nom, objet et texte obligatoires');
	const b = bid(locals);
	if (t.id) run(`UPDATE email_template SET name = ?, subject = ?, body = ? WHERE id = ? AND business_id = ?`, t.name.slice(0, 80), t.subject.slice(0, 200), t.body.slice(0, 5000), t.id, b);
	else t.id = Number(run(`INSERT INTO email_template (business_id, name, subject, body) VALUES (?, ?, ?, ?)`, b, t.name.slice(0, 80), t.subject.slice(0, 200), t.body.slice(0, 5000)).lastInsertRowid);
	return json({ id: t.id });
};

export const DELETE: RequestHandler = ({ url, locals }) => {
	run(`DELETE FROM email_template WHERE id = ? AND business_id = ?`, Number(url.searchParams.get('id')), bid(locals));
	return json({ ok: true });
};
