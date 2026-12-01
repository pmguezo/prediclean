import { json } from '@sveltejs/kit';
import { getDb } from '#lib/server/db/index.ts';

export function GET() {
	const ok = (getDb().prepare('SELECT 1 AS ok').get() as { ok: number }).ok === 1;
	return json({ ok, revision: process.env.APP_REVISION ?? 'dev' });
}
