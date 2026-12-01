# Prediclean — notes for agents

- SvelteKit 3: config lives in `vite.config.ts` (no svelte.config.js); imports use `#lib/...`; env module is `$app/env`.
- Server modules are plain TS with explicit `.ts` extensions so CLI scripts run with `node --env-file=.env scripts/*.ts` (type stripping: no parameter properties, no enums).
- `+server.ts` files may only export HTTP verbs; helpers must be prefixed `_`.
- Never commit `.env`, `data/`, credentials. The GitHub repo is public.
- Money in integer cents, margin in basis points, times in minutes since local midnight (Europe/Paris wall clock), dates `YYYY-MM-DD`.
- Interactive paths must not wait on providers beyond a small explicit budget (`ensureLegs`), never treat an unknown route as zero, and keep working with `PROVIDERS_OFFLINE=1`.
- Business data is always scoped by `business_id`; the demo workspace is a separate business.
- Run `npx svelte-check` and `npx vitest run` before committing.
