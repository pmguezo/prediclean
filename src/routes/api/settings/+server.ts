import { json } from '@sveltejs/kit';
import { getSettings, updateSettings, type SettingsPatch } from '#lib/server/settings.ts';
import { bid, body, guard } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(getSettings(bid(locals)));

export const PATCH: RequestHandler = async ({ request, locals }) => {
	const patch = await body<SettingsPatch>(request);
	return json(guard(() => updateSettings(bid(locals), patch)));
};
