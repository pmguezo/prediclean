// Travel legs: owner correction → cached IGN route → labelled estimate (never zero).
// Interactive views read from cache only; missing legs are queued for the background
// worker or fetched within a small explicit budget for the simulation being shown.
import { getDb } from '../db/index.ts';
import { estimateLeg, type Leg, type Loc } from '#lib/domain/schedule.ts';
import { ProviderError, routeIgn } from './ign.ts';

export const ROUTE_MAX_AGE_DAYS = 120;
const ERROR_RETRY_MINUTES = 30;

export function locKey(lat: number, lng: number): string {
	return `${lat.toFixed(5)},${lng.toFixed(5)}`;
}

export function makeLoc(lat: number, lng: number, label?: string): Loc {
	return { key: locKey(lat, lng), lat, lng, label };
}

interface CacheRow {
	minutes: number | null;
	meters: number | null;
	status: string;
	error: string | null;
	fetched_at: string;
}

/** Incremented whenever a route or a travel correction changes (cache keys for day orders). */
export let travelEpoch = 0;
export function bumpTravelEpoch() {
	travelEpoch++;
}

import type { Statement } from 'better-sqlite3';
const stmtCache = new WeakMap<object, Map<string, Statement<unknown[]>>>();
function stmt(sql: string) {
	const db = getDb();
	let m = stmtCache.get(db);
	if (!m) stmtCache.set(db, (m = new Map()));
	let st = m.get(sql);
	if (!st) m.set(sql, (st = db.prepare<unknown[]>(sql)));
	return st;
}

export function getLeg(businessId: number, from: Loc, to: Loc, opts: { enqueue?: boolean } = {}): Leg {
	const ov = stmt(`SELECT minutes, meters, note, updated_at FROM travel_override WHERE business_id = ? AND from_key = ? AND to_key = ?`)
		.get(businessId, from.key, to.key) as { minutes: number; meters: number; note: string | null; updated_at: string } | undefined;
	if (ov) return { minutes: ov.minutes, meters: ov.meters, source: 'manual', uncertain: false, fetchedAt: ov.updated_at, note: ov.note ?? 'corrigé par vous' };
	const row = stmt(`SELECT minutes, meters, status, error, fetched_at FROM route_cache WHERE from_key = ? AND to_key = ?`)
		.get(from.key, to.key) as CacheRow | undefined;
	if (row && row.status === 'ok' && row.minutes !== null && row.meters !== null) {
		const stale = Date.parse(row.fetched_at + 'Z') < Date.now() - ROUTE_MAX_AGE_DAYS * 86400_000;
		if (stale && opts.enqueue !== false) enqueue(from, to);
		return { minutes: Math.round(row.minutes * 10) / 10, meters: row.meters, source: 'ign', uncertain: false, fetchedAt: row.fetched_at };
	}
	if (opts.enqueue !== false) enqueue(from, to);
	const est = estimateLeg(from, to);
	if (row && row.status !== 'ok') est.note = `itinéraire indisponible (${row.error ?? row.status}) : estimation à vol d’oiseau`;
	return est;
}

export function enqueue(from: Loc, to: Loc) {
	stmt(`INSERT OR IGNORE INTO route_queue (from_key, to_key, from_lat, from_lng, to_lat, to_lng) VALUES (?, ?, ?, ?, ?, ?)`)
		.run(from.key, to.key, from.lat, from.lng, to.lat, to.lng);
}

/** Fetch one leg from IGN and store the outcome (ok / timeout / error). */
export async function fetchAndStore(from: Loc, to: Loc, timeoutMs = 8000): Promise<{ ok: boolean; error?: string; kind?: string }> {
	const db = getDb();
	const prev = db.prepare(`SELECT status, fetched_at FROM route_cache WHERE from_key = ? AND to_key = ?`).get(from.key, to.key) as
		| { status: string; fetched_at: string }
		| undefined;
	if (prev && prev.status !== 'ok' && Date.parse(prev.fetched_at + 'Z') > Date.now() - ERROR_RETRY_MINUTES * 60_000) {
		return { ok: false, error: 'nouvel essai plus tard', kind: prev.status };
	}
	try {
		const r = await routeIgn(from, to, timeoutMs);
		db.prepare(
			`INSERT INTO route_cache (from_key, to_key, from_lat, from_lng, to_lat, to_lng, minutes, meters, source, status, error, fetched_at, attempts)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ign', 'ok', NULL, datetime('now'), 1)
			 ON CONFLICT(from_key, to_key) DO UPDATE SET minutes = excluded.minutes, meters = excluded.meters, status = 'ok', error = NULL,
			   fetched_at = excluded.fetched_at, attempts = attempts + 1`
		).run(from.key, to.key, from.lat, from.lng, to.lat, to.lng, r.minutes, r.meters);
		db.prepare(`DELETE FROM route_queue WHERE from_key = ? AND to_key = ?`).run(from.key, to.key);
		bumpTravelEpoch();
		return { ok: true };
	} catch (e) {
		const kind = e instanceof ProviderError ? e.kind : 'network';
		const status = kind === 'timeout' ? 'timeout' : 'error';
		db.prepare(
			`INSERT INTO route_cache (from_key, to_key, from_lat, from_lng, to_lat, to_lng, minutes, meters, source, status, error, fetched_at, attempts)
			 VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 'ign', ?, ?, datetime('now'), 1)
			 ON CONFLICT(from_key, to_key) DO UPDATE SET status = CASE WHEN route_cache.status = 'ok' THEN 'ok' ELSE excluded.status END,
			   error = excluded.error, fetched_at = CASE WHEN route_cache.status = 'ok' THEN route_cache.fetched_at ELSE excluded.fetched_at END,
			   attempts = attempts + 1`
		).run(from.key, to.key, from.lat, from.lng, to.lat, to.lng, status, (e as Error).message.slice(0, 200));
		return { ok: false, error: (e as Error).message, kind };
	}
}

/**
 * Make sure the given legs are known, fetching at most `budget` of them now
 * (bounded, throttled). Returns the number fetched and failures (shown as uncertainty).
 */
export async function ensureLegs(
	businessId: number,
	pairs: { from: Loc; to: Loc }[],
	budget = 12,
	timeoutMs = 8000
): Promise<{ fetched: number; failed: { from: Loc; to: Loc; error: string }[]; skipped: number }> {
	const seen = new Set<string>();
	const missing: { from: Loc; to: Loc }[] = [];
	for (const p of pairs) {
		if (p.from.key === p.to.key) continue;
		const k = `${p.from.key}>${p.to.key}`;
		if (seen.has(k)) continue;
		seen.add(k);
		const leg = getLeg(businessId, p.from, p.to, { enqueue: false });
		if (leg.source === 'estimate') missing.push(p);
	}
	const todo = missing.slice(0, budget);
	const failed: { from: Loc; to: Loc; error: string }[] = [];
	let fetched = 0;
	// small concurrency; the throttle inside routeIgn spaces requests
	const queue = [...todo];
	await Promise.all(
		Array.from({ length: Math.min(3, queue.length) }, async () => {
			while (queue.length) {
				const p = queue.shift()!;
				const r = await fetchAndStore(p.from, p.to, timeoutMs);
				if (r.ok) fetched++;
				else failed.push({ ...p, error: r.error ?? 'erreur' });
			}
		})
	);
	for (const p of missing.slice(budget)) enqueue(p.from, p.to);
	return { fetched, failed, skipped: Math.max(0, missing.length - budget) };
}

/** Travel function for one computation: legs are memoised for its lifetime. */
export function travelFn(businessId: number) {
	const memo = new Map<string, Leg>();
	return (from: Loc, to: Loc) => {
		const k = `${from.key}>${to.key}`;
		let l = memo.get(k);
		if (!l) memo.set(k, (l = getLeg(businessId, from, to)));
		return l;
	};
}

/** Background worker step: fetch a few queued legs. */
export async function drainQueue(max = 10): Promise<number> {
	const rows = getDb()
		.prepare(`SELECT from_key, to_key, from_lat, from_lng, to_lat, to_lng FROM route_queue ORDER BY queued_at LIMIT ?`)
		.all(max) as { from_key: string; to_key: string; from_lat: number; from_lng: number; to_lat: number; to_lng: number }[];
	let n = 0;
	for (const r of rows) {
		const res = await fetchAndStore({ key: r.from_key, lat: r.from_lat, lng: r.from_lng }, { key: r.to_key, lat: r.to_lat, lng: r.to_lng });
		if (res.ok) n++;
		else if (res.kind !== 'timeout' && res.kind !== 'network' && res.kind !== 'disabled') {
			// permanent-looking error: drop from queue, it will be re-queued on next use after the retry delay
			getDb().prepare(`DELETE FROM route_queue WHERE from_key = ? AND to_key = ?`).run(r.from_key, r.to_key);
		}
	}
	return n;
}
