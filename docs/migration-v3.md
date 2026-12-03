# Migration v3 — backup, rehearsal, old/new results

## Backup and restore check (3 December 2026)

- Online backup before any change: `~/backups/prediclean/prediclean-pre-v3-20261203T185722Z.db.gz` (`scripts/backup.sh pre-v3`).
- Restored to a separate path with `scripts/restore.sh … ~/prediclean-restore-check-v3`: `integrity_check = ok`, 1 user, 3 workspaces, 167 sites, 176 contracts, 6 visits, 14 migrations.
- Each migration was rehearsed on a copy of that restored database (rehearsal server on port 3499, providers offline) before deploying. The app also takes its own `VACUUM INTO` copy before migrating.

## Migration 15 (milestone A): business profiles

| Change | Existing data |
| --- | --- |
| `business.profile`, `profile_status`, `profile_reason` | Example workspaces are fixed and confirmed: « Tournée d’exemple » = `renfort`, « Entreprise exemple (20 personnes) » = `equipe`. The tester's real workspace (onboarded, owner only, no staff or partner) is **proposed** `solo` with the reason shown on screen; the owner confirms at next login. A workspace not yet onboarded stays `unset`, so onboarding asks. |
| `profile_version` (effective-dated) | One version from `2000-01-01` for each example workspace; the real workspace gets its version when the owner confirms. |
| `worker.occasional`, `worker.hidden_by_switch`, `crew.hidden_by_switch` | The two cleaners of the renfort example become « renfort ponctuel ». Nothing else changes. |
| `settings.onboarding_todo` | Empty list everywhere. |

Inference rule (explicit, not from empty tables): two or more active employees or an active crew → `equipe`; one employee or a partner → `renfort`; otherwise `solo`.

### Old and new results on the restored copy

Same restored database, v2 code (`main` at 8202521) versus milestone A code, providers offline, `pilotageHome` for each workspace, December 2026 and January 2027: **identical** for every workspace (expected revenue, earned revenue, what remains for the owner's time, owner minutes, visit count). Example: renfort example, December 2026: 2 614,00 € expected, 1 403,57 € for the owner's time, 49 visits; 20-person example: 56 226,47 € expected, 754 visits.
