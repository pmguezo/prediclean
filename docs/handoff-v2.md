# Prediclean v2 — handoff

Live preview: https://prediclean.51-38-82-232.sslip.io (same hostname and HTTPS proxy as the pilot).
Deployed revision: `3d47201` (milestone E merge, shown by `/api/health`). Merges: A #2, B #3, C #4, D #5, E #6.

## Migration and restore

- Before any change: online backup `~/backups/prediclean/prediclean-pre-v2-20261202T181430Z.db.gz`, restored to `~/prediclean-restore-check-v2` (integrity ok). Every deploy also takes a `pre-deploy` backup, and the app takes a `VACUUM INTO` copy before each migration (`~/prediclean-data/backups/pre-migration-*`).
- Migrations 10–14 were each rehearsed on a copy of the restored database before deploying. Old/new results are in `docs/migration-v2.md`: revenue, travel and actuals are identical; vehicle cost differs by a few cents because it is now rounded per day.
- Values that cannot be reconstructed: contract prices and economic settings from before 2 December 2026 (the pilot overwrote them in place). They carry a provenance note in the app.

## Tester journeys

**Solo owner (their real workspace).**
1. Pilotage → Mon profil économique: hourly target, weeks worked, unbillable share, fixed costs, turnover charges (the sourced micro rate is one click away).
2. Planning → Disponibilités: set the week, including split days such as 6–9 h and 17–20 h. Absences show the affected visits before saving.
3. Commercial → Carte: « Rechercher dans la carte visible » → a building → « Rechercher les coordonnées » for its syndic → « Simuler un passage ». Read the three prices, enter a price, add bin duty or a monthly deep clean, then « Je l’ai envoyé » → PDF devis and cahier des charges.
4. « Le client a signé » → Aujourd’hui on the phone → réalisé / partiel / non effectué → Clôturer la journée with real km.
5. Pilotage → le mois, Trésorerie (record the payment), Portefeuille, Scénarios (for example « Le faire moi-même ou le sous-traiter », with its switching price).

**Owner who subcontracts (the « Essayer l’exemple » workspace).** Partner « Propreté Partenaire (exemple) ». Use Planning → Affectations et offres: offer a visit, see it as provisional capacity, compare the two options in Scénarios.

**Firm with a team (the « Exemple 20 personnes » workspace).** 20 people, 4 vans and crews, 160 sites. Use Équipe (costs, access), the calendar per person or crew, Affectations (reassignment refused on overlap), absence → two replacement proposals, and Pilotage → Facturation et carnets (billing CSV and monthly carnet de passage).

## Financial fixtures

All pass in `npx vitest run` (133 tests):
- Fixture 1 (€40 cost, €50 floor, €15 at €55, ×4 = €220/€60, €57.15 synthetic): `economics.spec.ts`; the quote panel and the landing page still show €50 with the original assumptions.
- Fixture 2 (74/32, 66/24, 30/4, 36/20, 65 min, switching €36, ×4 = €336, €144 vs €80, 4 h 20): `economics.spec.ts`.
- Fixture 3 (€520 earned in December, €0 December receipts, €520 expected in January, due-date move changes cash only, €200 partial leaves €320): `pilotage.spec.ts`.
- Fixture 4 (2.5 worker-hours €50, 10 km €4, already-paid shift €0 cash, overlap rejected): `economics.spec.ts` and `team.spec.ts` (through a real crew route).
- Fixture 5 (double sign with a lost response, effective-dated changes, proration rules, unknown and free prices): `trust.spec.ts`, `dayclose.spec.ts`.
- Fixture 6 (multi-change scenario, two staffing plans, discard, concurrent baseline edit, double acceptance): `scenariolab.spec.ts`.

## Timings (same VPS, 6 vCPU, Node 24; fictional data, providers offline = estimated routes, cold / warm)

| Entry point | Pilot, 25 contracts | v2, 25 contracts | Pilot, 120 contracts | v2, 120 contracts |
| --- | ---: | ---: | ---: | ---: |
| Open a day | 52 / 24 ms | 25 / 6 ms | 1 277 / 1 228 ms | 85 / 25 ms |
| Open a week | 99 / 104 ms | 16 / 7 ms | 5 735 / 6 833 ms | 185 / 27 ms |
| Month forecast | 417 / 406 ms | 29 / 12 ms | 25 078 / 23 490 ms | 96 / 36 ms |
| Year forecast | 4 760 / 4 778 ms | 57 / 60 ms | ran out of memory | 201 / 214 ms |
| Quote simulation (9 weeks) | 4 378 / 1 434 ms | 1 980 / 388 ms | — | 4 982 / 1 643 ms |
| Recurring quote (26 weeks) | 3 725 / 1 591 ms | 2 431 / 241 ms | — | 3 191 / 1 042 ms |

20-person company (160 sites, 177 visits a week), `docs/bench/team-160.json`:
- All routes for a day: 46 ms
- Week calendar: 366 / 29 ms
- Month ledger: 282 ms
- Year projection: 2.2 s cold
- Pilotage month: 1.4 s / 0.46 s
- Reassignment check: 95 ms
- Thursday absence proposals: 92 ms (bounded greedy search; feasible, not claimed optimal)
- Recurring quote: 3.9 / 1.8 s
- Year scenario comparison: 4.6 / 0.7 s

Recalculations run only on explicit actions, and the last result stays visible while they run. Results are memoised on the plan version, the scenario's own changes, the travel epoch and the date, so the year is never rebuilt on each keystroke.

## Contact discovery coverage

Measured on 2 December 2026 on 50 distinct Loire-Atlantique buyers (25 syndics, 25 offices), with the automatic path only: SIRENE identity → OpenStreetMap object near the branch → branch website. Raw rows: `docs/contact-coverage-44.json`.

| | Syndics (25) | Offices (25) | All (50) |
| --- | ---: | ---: | ---: |
| Phone for the correct branch | 0 | 7 | 7 |
| Generic email | 0 | 4 | 4 |
| Contact form only | 0 | 0 | 0 |
| Ambiguous branch | 0 | 0 | 0 |
| Wrong (flagged automatically) | 0 | 0 | 0 |
| Unknown | 25 | 18 | 43 |
| of which no website in OpenStreetMap | 25 | 18 | 43 |
| Site refused or unreachable | 0 | 3 | 3 |

- The automatic path finds almost nothing for syndics: none of the 25 has a website in OpenStreetMap. In practice, the owner types the agency website once and the lookup runs from there (checked by hand on one Nantes syndic: generic address found, marked « incertaine » because the site lists several agencies). An approved contact is then reused for every building of that syndic.
- « Wrong » counts only what the tool itself flags. The 11 values found were not checked one by one against another source.
- Time per buyer: median 31 s, maximum 66 s. This is mostly the deliberate pacing and backoff on the public Overpass servers, which were at capacity during the run; a batch of 10 therefore takes about 5 minutes and runs in the background.

## Checked on the deployed preview vs a fixture

- **Live preview:** `tests/e2e/v2-smoke.mjs` (quotes, PDF, availability, Aujourd’hui on a phone, Pilotage pages, scenarios); the 20-person workspace pages (`tests/e2e/v2-team-pages.mjs`, 9 pages, 0.6–2.1 s each); `tests/e2e/v2-landing.mjs` (anonymous, desktop, phone, reduced motion).
- **Rehearsal server only** (a copy of the restored database): `tests/e2e/v2-roles.mjs`. It creates and revokes two fictional accounts, so it is not run on the live database.
- **Fixtures (unit and acceptance tests):** all financial figures above.

## Open dependencies

- OpenStreetMap Overpass public servers are often at capacity: contact discovery falls back to a mirror, then to the owner typing the agency's website.
- IGN routing can be unavailable or rate-limited: routes then show as labelled estimates, never as zero.
- OpenRouter: no key is configured, so the AI helpers stay off. The whole workflow works without AI.
- Small offices (3–9 employees): imported on the preview on 2 December 2026 (2 635 in Loire-Atlantique, with 2 164 larger offices, 1 588 business centres and 816 syndics). The weekly public-data import (Monday 04:30) keeps them current.
- The legal mentions on the devis are a cautious list: the official devis page could not be fetched on 2 December 2026, so have them checked by an accountant. The franchise mention uses the CIBS wording (service-public, checked 13 March 2026). The micro social rate is 21.2 % (checked 1 January 2026). Propreté collective-agreement rules on breaks between shifts and travel between sites are not enforced, because they could not be verified from an accessible official source.
