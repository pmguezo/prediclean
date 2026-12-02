import { json, error } from '@sveltejs/kit';
import { bid, body, guard } from '#lib/server/http.ts';
import { publishProposal, replacementProposals, type Proposal } from '#lib/server/team.ts';
import { isValidDate } from '#lib/domain/dates.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, url }) => {
	const w = Number(url.searchParams.get('worker'));
	const from = url.searchParams.get('from') ?? '';
	const to = url.searchParams.get('to') ?? from;
	if (!w || !isValidDate(from) || !isValidDate(to) || to < from) error(400, 'Paramètres invalides');
	return json(guard(() => replacementProposals(bid(locals), w, from, to)));
};
/** The owner (or planner) publishes one proposal: assignments and offers in one transaction. */
export const POST: RequestHandler = async ({ locals, request }) => {
	const b = bid(locals);
	const p = await body<{ proposal: Proposal }>(request);
	return json(guard(() => publishProposal(b, p.proposal, locals.user?.id ?? null)));
};
