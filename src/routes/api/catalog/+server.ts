import { error, json } from '@sveltejs/kit';
import { run } from '#lib/server/db/index.ts';
import { bid, body } from '#lib/server/http.ts';
import { todayParis } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

interface Item { id?: number; name: string; unit?: string; unit_price_cents?: number | null; notes?: string | null }

function check(i: Item) {
	if (!i.name?.trim()) error(400, 'Nom du produit manquant');
	if (i.unit_price_cents !== null && i.unit_price_cents !== undefined && (!Number.isFinite(i.unit_price_cents) || i.unit_price_cents < 0)) error(400, 'Prix invalide');
}

export const POST: RequestHandler = async ({ request, locals }) => {
	const i = await body<Item>(request);
	check(i);
	const id = run(
		`INSERT INTO catalog_item (business_id, name, unit, unit_price_cents, notes, price_date) VALUES (?, ?, ?, ?, ?, ?)`,
		bid(locals), i.name.trim().slice(0, 120), (i.unit || 'unité').slice(0, 30), i.unit_price_cents ?? null, i.notes ?? null, i.unit_price_cents != null ? todayParis() : null
	).lastInsertRowid;
	return json({ id });
};

export const PATCH: RequestHandler = async ({ request, locals }) => {
	const i = await body<Item>(request);
	check(i);
	run(
		`UPDATE catalog_item SET name = ?, unit = ?, unit_price_cents = ?, notes = ?, price_date = CASE WHEN unit_price_cents IS ? THEN price_date ELSE ? END WHERE id = ? AND business_id = ?`,
		i.name.trim(), i.unit || 'unité', i.unit_price_cents ?? null, i.notes ?? null, i.unit_price_cents ?? null, todayParis(), i.id, bid(locals)
	);
	return json({ ok: true });
};

export const DELETE: RequestHandler = ({ url, locals }) => {
	run(`DELETE FROM catalog_item WHERE id = ? AND business_id = ?`, Number(url.searchParams.get('id')), bid(locals));
	return json({ ok: true });
};
