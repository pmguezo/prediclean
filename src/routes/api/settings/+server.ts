import { json } from '@sveltejs/kit';
import { getSettings, updateSettings, type SettingsPatch } from '#lib/server/settings.ts';
import { bid, body, guard } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(getSettings(bid(locals)));

export const PATCH: RequestHandler = async ({ request, locals }) => {
	const { _effectiveFrom, _reason, ...patch } = await body<SettingsPatch & { _effectiveFrom?: string; _reason?: string | null }>(request);
	return json(guard(() => updateSettings(bid(locals), patch, { effectiveFrom: _effectiveFrom, reason: _reason, actor: locals.user?.id ?? null })));
};
