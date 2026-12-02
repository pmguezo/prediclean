import { json } from '@sveltejs/kit';
import { bid, body, guard, intParam } from '#lib/server/http.ts';
import { getSpec, saveSpec } from '#lib/server/specs.ts';
import type { SiteSpec } from '#lib/domain/scope.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals, params }) => json(guard(() => getSpec(bid(locals), intParam(params.id))));
export const PUT: RequestHandler = async ({ locals, params, request }) => {
	const input = await body<Partial<SiteSpec>>(request);
	return json(guard(() => saveSpec(bid(locals), intParam(params.id), input)));
};
