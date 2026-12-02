# Migration v2 (milestone A) — backup, rehearsal, old/new results

## Backup and restore check (2 December 2026)

- Online backup before any change: `~/backups/prediclean/prediclean-pre-v2-20261202T181430Z.db.gz` (`scripts/backup.sh pre-v2`).
- Restored to a separate path with `scripts/restore.sh … ~/prediclean-restore-check-v2`: `integrity_check = ok`, 1 user, 2 workspaces, 5 sites, 4 contracts, 2 visits, 9 migrations.
- The app also takes an automatic `VACUUM INTO` copy before applying a migration to a database that holds data (`data/backups/pre-migration-10-*.db`).

## What migration 10 does

| Change | Existing data |
| --- | --- |
| `contract_term`: effective-dated terms (recurrence, duration, window, price, price status, proration, costs) | One term per existing contract, effective from its start date, source `migration`. Prices > 0 are `set`; a price of 0 would have become `missing` (none existed). Proration `full` = the pilot's forfait rule, unchanged. |
| `assumption_version`: dated economic assumptions | One version per workspace, effective from `2000-01-01`, with the values in force at migration. |
| Visits: frozen rates at close | The 2 completed (fictional demo) visits receive the migration-day rates, labelled `rates_source = migration…`. |
| `quote_revision`, quote identity, idempotency, audit log, scenario term changes, plan version | No quotes or scenarios existed. IDs of customers, sites, contracts and visits are unchanged. |

**Values that cannot be reconstructed.** The pilot overwrote contract prices and economic settings in place and kept no dated history of them (its `assumption_log` held only start/end address and onboarding changes). Pre-migration periods therefore use the values in force on 2 December 2026; the provenance text on each term and on the first assumption version says so in the app.

## Old and new results on the restored copy

Same restored database, pilot code (`d982e7a`) versus v2 code, providers offline. Real workspace: no contracts, all zero, identical. Demo workspace (fictional):

| Period | Revenue | Labour | Vehicle (old → new) | Margin (old → new) | Actuals |
| --- | ---: | ---: | ---: | ---: | --- |
| Nov 2026 | identical | identical | 47,21 € → 47,23 € | 185,31 € → 185,29 € | identical |
| Dec 2026 | identical | identical | 51,22 € → 51,23 € | 92,06 € → 92,05 € | identical |
| Jan 2027 | identical | identical | 43,75 € → 43,76 € | 181,05 € → 181,04 € | identical |
| Year 2027 | identical | identical | 568,73 € → 568,88 € | 1 833,67 € → 1 833,52 € | identical |

The only difference is rounding: the vehicle cost is now rounded per day (each day can carry its own dated €/km) instead of once per period, which moves a few cents. Revenue, visits, travel minutes and actuals are identical.

## Rehearsal

The built app was started on a copy of the restored database (port 3499, providers offline). It applied migration 10 with its automatic pre-migration copy, then the browser smoke test (`tests/e2e/v2-smoke.mjs`, demo workspace) passed: quote identity and autosave, double-click sign → 1 accepted quote and 1 contract, quote list and detail with server-recomputed floor, forecasts, dated price change.

## Migration 11 (milestone B)

- `availability_rule`: the owner's weekly pattern is copied from the pilot settings (working days, day start/end, breaks) as a rule effective from `2000-01-01`, for every workspace. Nothing else changes for existing days.
- New tables `availability_override`, `site_spec`, `day_close`; new columns for per-person bases, visit `earliest_start`/`worker_id`/`outcome_note`, business identity and VAT position (default: franchise en base, 20 % if switched to VAT, quotes valid 30 days).
- Behaviour change, intended: a visit dragged to a time in the calendar now starts no earlier than that time (the pilot treated it only as an ordering hint; see the characterization tests).
- Rehearsed on the restored copy together with migration 10; the browser smoke test (milestones A and B) passed on desktop and on a phone viewport.

## Migration 12 (milestone C)

- Workers get a kind (owner / employee / subcontractor), loaded hourly cost, per-visit rate, coordination minutes, paid hours; existing owners become `owner`.
- Contract terms can carry the person who delivers them from a date (`contract_term.worker_id`), used for subcontracting.
- New tables: `vehicle`, `receivable` (amount follows earned revenue until billed or fixed), `payment` (unique external reference: a re-imported payment is skipped), `cash_item`, `scenario_change`, `period_snapshot`; opening balance in settings.
- No existing figure changes: economic profile values not yet entered default to 0 % turnover charges and 0 € fixed costs, and the Pilotage pages say so.

## Migration 13 (milestone D)

- Memberships gain a linked person (`worker_id`, set to the owner for existing owner rows) and a revocation date; team members are always placed in the workspace that invited them.
- New tables `crew`, `crew_member`, `offer` (a unique index allows one accepted offer per visit); contract terms can name a crew and a required skill; visits gain a crew and an issue report; settings gain labour-rule switches (off by default).
- Role scoping (owner / planner / employee / partner) is enforced in `hooks.server.ts` for pages, APIs, PDFs and CSV exports. Checked on the rehearsal server with `tests/e2e/v2-roles.mjs` (19/19). That script creates and then revokes two fictional accounts, so it is not run against the live preview.

## Migration 14 (milestone E)

- New tables `buyer_contact`, `contact_lookup`, `contact_decision`, `contact_suppression`, `prospect_event`; prospects gain next action, next action date and website; quotes gain a bundle key. No existing data changes.
