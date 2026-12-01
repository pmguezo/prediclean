import { json } from '@sveltejs/kit';
import { all } from '#lib/server/db/index.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(all(`SELECT * FROM source_meta ORDER BY source`));
