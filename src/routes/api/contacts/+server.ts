import { json, error } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { buyerContacts, decideContact, discover, saveManualContact, suppress } from '#lib/server/contacts.ts';
import { ValidationError } from '#lib/server/errors.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const s = url.searchParams.get('siret') ?? '';
	if (!/^\d{14}$/.test(s)) error(400, 'SIRET invalide');
	return json(buyerContacts(bid(locals), s));
};

/** discover (one buyer, or a batch of at most 10 shortlisted buyers), manual save, decide, suppress. Nothing is ever sent. */
export const POST: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const p = await body<{
		action: string;
		siret?: string;
		sirets?: string[];
		website?: string | null;
		id?: number;
		decision?: 'approved' | 'rejected' | null;
		channel?: 'email' | 'phone' | 'website' | 'form';
		value?: string;
		note?: string | null;
		reason?: string | null;
	}>(request);
	try {
		if (p.action === 'discover') {
			if (!/^\d{14}$/.test(p.siret ?? '')) error(400, 'SIRET invalide');
			const d = await discover(p.siret!, { website: p.website });
			return json({ discovery: d, ...buyerContacts(b, p.siret!) });
		}
		if (p.action === 'batch') {
			const list = [...new Set((p.sirets ?? []).filter((s) => /^\d{14}$/.test(s)))].slice(0, 10);
			const out = [];
			for (const s of list) out.push(await discover(s).catch((e) => ({ siret: s, status: 'error', found: [], website: null, detail: (e as Error).message })));
			return json(out.map((d) => ({ siret: d.siret, status: d.status, found: d.found.length })));
		}
	} catch (e) {
		if (e instanceof ValidationError) error(400, e.message);
		throw e;
	}
	return json(
		guard(() => {
			if (p.action === 'manual') {
				const id = saveManualContact(b, p.siret ?? '', { channel: p.channel ?? 'phone', value: p.value ?? '', note: p.note ?? null });
				return { ok: true, id, ...buyerContacts(b, p.siret!) };
			}
			if (p.action === 'decide') return decideContact(b, Number(p.id), p.decision ?? null), { ok: true };
			if (p.action === 'suppress') return suppress(b, p.value ?? '', p.reason ?? null), { ok: true };
			error(400, 'Action inconnue');
		})
	);
};
