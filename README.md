# Prediclean — pilot

French web app for a solo professional cleaner (syndics de copropriété, offices): find a building near the existing round, see who decides, find a feasible slot, compute a defensible **Prix minimum conseillé HT**, and see what winning it does to the forecast.

Live preview: `https://prediclean.51-38-82-232.sslip.io` (private app behind login; one pre-provisioned tester, no sign-up).

## Stack

- SvelteKit 3 + Svelte 5 + TypeScript, `@sveltejs/adapter-node`, served by the existing Caddy (automatic HTTPS).
- SQLite (better-sqlite3, WAL) with R*Tree spatial indexes; data outside the app dir.
- Better Auth (email + password only, sign-up disabled, database rate limiting, secure cookies). Only `/api/auth/sign-in/email`, `/sign-out` and `/get-session` are reachable (`src/hooks.server.ts`).
- Leaflet + Plan IGN tiles, Terra Draw (Leaflet adapter) for freehand / vertex polygons, EventCalendar for day/week views.
- Deterministic engines with unit tests: `src/lib/domain/pricing.ts`, `schedule.ts`, `recurrence.ts`.

## Data sources (all free; checked 2026-12-01)

| Source | Use | Terms / limits |
| --- | --- | --- |
| RNIC (ANAH), data.gouv.fr daily file | copropriétés, lots, declared professional syndic (SIRET) | Licence Ouverte 2.0; volunteer syndic identities are not published |
| Base Sirene stock (INSEE), parquet | regional establishment index + linked syndics anywhere in France | Licence Ouverte 2.0; only `statutDiffusion = O` is indexed |
| API Recherche d'entreprises | interactive name lookup, company figures (fiscal year shown) | Licence Ouverte, 7 req/s (we use ≤ 2 req/s), cached 30 days |
| IGN Géoplateforme | geocoding, car routing (`bdtopo-osrm`), isochrones (`bdtopo-valhalla`), Plan IGN tiles | Etalab 2.0, no key; 10 req/s routing, 5 req/s isochrone (we use ≤ 5 and ≤ 2) |
| OpenRouter (optional) | 4 assisted actions (schedule from a brief, pasted list → import rows, supplies, prospect e-mail) | `AI_MODELS` (default Claude Haiku 5.5, GPT-6 Luna fallback), price re-checked hourly and pinned with `max_price`, monthly cap `AI_MONTHLY_CAP_CENTS` (default 2 €) |

Activity-code → category mapping is versioned in `src/lib/domain/categories.ts`.

## Operations (on the VPS)

| Task | Command |
| --- | --- |
| Deploy current checkout | `scripts/deploy.sh` (build, pre-deploy backup, restart `prediclean-preview`, health check) |
| Auto-deploy new `main` commits (dev VPS) | systemd user timer `prediclean-sync.timer`, every 2 min, never touches a feature branch or uncommitted work; see `docs/dev-sync.md` |
| Provision tester (once; reuses existing) | `cd ~/prediclean-preview && node --env-file=.env scripts/tester.ts provision` |
| Reset tester password | `node --env-file=.env scripts/tester.ts reset-password` (new password written to `~/prediclean-data/secrets/tester-credentials.txt`, mode 600; all sessions closed) or `… reset-password --stdin` |
| Tester status | `node --env-file=.env scripts/tester.ts status` |
| Backup now | `~/prediclean-preview/scripts/backup.sh manual` → `~/backups/prediclean/*.db.gz` (daily at 03:17 by cron, 30 kept) |
| Restore check (separate path) | `~/prediclean-preview/scripts/restore.sh <backup.db.gz> /tmp/restore-check` |
| Refresh public data | `~/prediclean-preview/scripts/refresh-public.sh` (weekly, Monday 04:30) |
| Logs | `journalctl -u prediclean-preview -f` |

Private configuration lives in `~/prediclean-preview/.env` (mode 600, never in Git): `TESTER_EMAIL`, `BETTER_AUTH_SECRET`, `APP_ENCRYPTION_KEY`, `ORIGIN`, `DATA_DIR`. See `.env.example`.

## Development

```sh
npm install
cp .env.example .env   # adjust DATA_DIR=./data, ORIGIN=http://localhost:5173, AUTH_RATE_LIMIT=off
node --env-file=.env scripts/tester.ts provision
npm run dev
npm run test:unit -- --run   # domain + fixture acceptance tests (isolated in-memory DB)
npx svelte-check
node tests/e2e/live-check.mjs <url> <credentials-file> <out-dir>   # live checks (uses the demo workspace)
```
