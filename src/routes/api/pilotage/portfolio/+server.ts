import { json } from '@sveltejs/kit';
import { bid } from '#lib/server/http.ts';
import { portfolio } from '#lib/server/portfolio.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ locals }) => json(portfolio(bid(locals)));
