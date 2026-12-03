# Prediclean v3 — handoff

Live preview: https://prediclean.51-38-82-232.sslip.io. Merged and deployed on 3 December 2026: A #9, B #10, C #11, D #12; deployed revision `f5c0dad` (shown by `/api/health`). Backups before deploying: `prediclean-pre-v3-*` and `prediclean-pre-v3-A-*` in `~/backups/prediclean`, plus the automatic pre-deploy and pre-migration copies. Migration notes and old/new figures: `docs/migration-v3.md`. Screenshots: `docs/v3/`.

## The three profiles

| id | Short label | Full label |
| --- | --- | --- |
| `solo` | Seul·e | Microentrepreneur·e assurant seul·e ses tournées et chantiers |
| `renfort` | Avec renfort | Microentreprise ou EURL faisant appel à la sous-traitance ou à l’emploi ponctuel |
| `equipe` | Avec salariés | Entreprise de nettoyage employant plusieurs salariés |

The profile belongs to the business, is effective-dated (`profile_version`), and decides menus, wording and defaults. It is never used for security: the v2 role checks are unchanged. Labels, menus and wording are all defined in `src/lib/domain/profiles.ts`.

**Service split as built, with refinements:**
- Solo has no Équipe and no Affectations: they are absent from the menus. A direct link explains the absence and offers « Changer de profil ». Réglages names what is hidden.
- Solo keeps « Facturer mes clients » (billing summary and carnet de passage). A solo serving syndics invoices monthly and is often asked for a carnet.
- Renfort sees « Partenaires et renforts », which lists only partners and occasional workers. « Confier un passage » is the offers page.
- Equipe sees Équipe and Affectations. Offers to partners stay on the Affectations page and only matter if the business has partners.
- Money: solo gets « Mes revenus ». Renfort gets « Ce qui vous restera, une fois les autres payés ». Equipe gets « Ce qui restera à l’entreprise », plus « Payé aux autres ».
- Wording: « marge » never appears on solo screens. A browser check covers revenus, contracts, forecasts, quotes and settings. « Réserve pour imprévus » replaces « marge cible ».

**Switching profile.** The review screen lists what the switch adds, hides and needs, and proposes a default for each person or crew:
- equipe → solo: archive them and reassign future visits to the owner;
- equipe → renfort: keep employees as occasional help;
- solo → equipe: « ajoutez votre première personne ».

A choice that would leave future visits with nobody is refused until it is confirmed. Nothing is deleted. Switching back restores the archived people and gives their visits back from the switch date.

**Onboarding.**
- A business needs onboarding when `settings.onboarded = 0` or its profile is `unset`. This is explicit state, not a guess from empty tables.
- The steps depend on the profile:
  - solo: profile, day, status, goal;
  - renfort: the same, plus a first partner or occasional worker;
  - equipe: profile, day, people (pasted from a spreadsheet), crews, payroll and company form.
- Every step after the profile can be skipped. Skipped steps stay in « À compléter » on the home page and in Réglages.
- A profile chosen on the landing page is preselected at onboarding.
- Existing workspaces got a proposed profile at migration; the tester confirms it at next login.

**Example workspaces.**
- There are three, reachable from « Voir un exemple » in the top bar: solo « Nadia » (new), renfort « Camille » (the v2 example) and equipe (20 people).
- They are seeded from `src/lib/fixtures/examples.ts`, the same data the landing page plays. A test checks that the landing engine and the seeded workspace give the same economic profile and the same job result.
- « Remettre à zéro » rebuilds an example as it started.
- The solo and renfort examples have a full year of recorded visits, so the year view means something.

## Tester journeys (checked on the rehearsal server, phone 360 px and desktop, reduced motion)

**Solo** (example « Nadia », or the tester's own workspace, confirmed as « Seul·e »):
1. Mes revenus → the month: what I will, could and would earn; the path from turnover to pocket line by line; the « Travail du mois » / « Encaissé dans le mois » switch; the year with VAT and micro ceiling alerts.
2. Mon statut et mes objectifs: versement libératoire, or the household rate estimated from three questions; ACRE; CFE; the net goal per worked hour; any rate overridden by your own.
3. Simuler un devis: the panel says « Ce chantier vous laisse X € net par mois, soit Y € par heure travaillée » and « pour qu’il vous reste Z € net de l’heure, il faut annoncer au moins P € HT ».

**Renfort** (example « Camille »):
1. Partenaires et renforts: a partner paid per visit, two occasional workers.
2. A quote: « Le faire moi-même ou le confier », with both results and the switching price. A note says contributions apply to the whole amount invoiced.
3. Ce qui me reste: what remains once others are paid, and the « Payé aux autres » table.

**Equipe** (example 20 personnes):
1. Équipe, Affectations, an absence and its replacements (unchanged from v2).
2. A quote: crew time at the average loaded payroll cost, and the margin at the price.
3. Pilotage: what remains for the company, then the owner's share after their contributions and tax. These two are entered as rates and labelled « à valider avec votre comptable ».

**Checks run:**
- `tests/e2e/v3-profiles.mjs` (16/16), `v3-net.mjs` (20/20) and `v3-onboarding.mjs` (11/11) run on the rehearsal server only. They confirm a profile, change the tax status or reset onboarding, so never run them against live.
- `v3-landing.mjs` (35/35) is anonymous and runs on live too.
- After deploying, on live: `v3-landing.mjs` 35/35, `v2-smoke.mjs` all pass (demo workspace only), `v2-team-pages.mjs` all pass. The tester's own workspace was not touched: its profile is still « proposé : Seul·e », waiting for the tester to confirm at next login.

## Net earnings: sourced values (all read on the official pages on 3 December 2026)

| Value | 2026 | Source (page date) |
| --- | --- | --- |
| Cotisations sociales, BIC prestations de services | 21,2 % | autoentrepreneur.urssaf.fr « L’essentiel du statut » (undated); service-public F36232 (1 Jan 2026) |
| ACRE | 50 % reduction if started up to 30 June 2026; 25 % from 1 July 2026; until the end of the 3rd following calendar quarter | service-public F11677 (1 Jul 2026) |
| CFP | artisan 0,3 %, commerçant 0,1 %, added to the 21,2 % | URSSAF. Service-public includes it in the forfait; we follow URSSAF |
| Cleaning registered as artisan | « Nettoyage courant des bâtiments » is artisanat de service | Code de l’artisanat R111-1; décret 2026-87 |
| Chamber tax (CMA) | 0,48 % from the 2nd year (CCI 0,044 %) | URSSAF |
| Versement libératoire | 1,7 %; RFR ≤ 29 315 €/part (2026), 29 579 €/part (2027) | impots.gouv (14/10/2026); service-public F23267 (13 May 2026) |
| Abatement, standard regime | 50 %, at least 305 € | F23267; impots.gouv (14/10/2026) |
| VAT franchise, services | 37 500 € / 41 250 €; the 25 000 € reform was abandoned | service-public F21746 (1 Jan 2026); impots.gouv (18/11/2026) |
| Micro ceiling, services | 83 600 € for 2026–2028 (77 700 € before) | service-public A18813 (26 Feb 2026), F32353 (21 Feb 2026) |
| CFE | exempt the year of creation, half base the next year | service-public F23547 (2 Apr 2026) |
| Income tax scale (revenus 2025) | 0 / 11 / 30 / 41 / 45 % | service-public F1419 (12 Nov 2026) |
| Contribution base | gross turnover received, nothing deducted | autoentrepreneur.urssaf.fr « Déterminer mon chiffre d’affaires » |

**À confirmer:**
- Any 2027 change to the micro rates, VAT thresholds or ACRE (LFSS and LF 2027 were not final on 3 December 2026).
- The 2027 income tax scale (the bill proposes +2,1 %).
- The exact DPAE wording on urssaf.fr: I did not reread that page.
- Subcontracting is not named on the turnover page; « contributions on the full amount » applies its general rule.
- The household-rate helper ignores the quotient familial cap and the décote. The screen says the figure is an estimate.

All values are `SourcedValue`s in `src/lib/domain/legal.ts`. They are dated by period, so a change on 1 January never rewrites past months. The user can override any rate, and the overridden rate is shown as theirs.

## Financial fixtures

`npx vitest run` passes 154 tests.
- **v2 fixtures 1–6 still pass with the same numbers.** Some labels change on solo screens only: « marge » becomes « réserve pour imprévus » or « ce qui vous reste ».
- **The landing page no longer shows the €50 worked example.** Fixture 1 itself still holds in `economics.spec.ts` and in the quote panel.
- **New fixtures** in `src/lib/domain/net.spec.ts`, each worked by hand in comments:
  - N1, month with versement libératoire: 3 000 € → 2 014,60 €, 16,12 €/h worked.
  - N2, without it: household rate 11 % → 1 900,60 €. Two household-rate estimates.
  - N3, ACRE at 50 % and at 25 %, with its end date and the first-year CFE and chamber rules.
  - N4, VAT franchise and micro ceiling alerts.
  - N5, renfort: a 60 € visit handed over at 40 €, with contributions on the full 60 €.
  - Plus the net floor: 43,82 € HT for 15 € net per worked hour.
- **Server tests:** `revenus.spec.ts` checks the month path. `examples.spec.ts` checks landing and seeded workspace parity.

## Landing page measurements

Same VPS, both versions built and served locally on HTTP. Pixel 5 emulation on slow 4G (150 ms RTT, 1,6 Mbit/s) with CPU ×4, cold cache, no scrolling. Median of 9 runs, script `tests/e2e/v3-landing-perf.mjs`.

| First screen | v2 | v3 |
| --- | ---: | ---: |
| Transfer | 86 KB | 88 KB |
| First contentful paint | 644–648 ms | 636–648 ms |
| Time to interactive (approx.) | 941–991 ms | 966–982 ms |
| Leaflet or map tiles | none | none |

After the first screen, each showcase loads as it comes into view (2 to 5 KB gzip each, plus 8 KB for the shared engines and fixtures). Leaflet (43 KB gzip) and the map tiles load only when a map is about to be visible. Choosing a profile loads the first showcase straight away; switching profile downloads nothing. Space is reserved for every showcase, so nothing shifts when one mounts.

Through the live HTTPS proxy, the same measurement gave 83 KB, FCP 1 316 ms and TTI 1 679 ms for v2 (3 runs, before deploying), and 83 KB, FCP 888 ms and TTI 1 266 ms for v3 (9 runs, after deploying).

Design choices (considered and rejected):
- Phone map: the map fills the frame and the text sits in a bottom sheet. A full-screen map with a floating button hid the steps; a stacked layout pushed the map below the fold.
- Profile buttons: three equal segments on one row, with short labels and the full label underneath. Long labels in three columns wrapped onto four lines at 360 px.
- Week calendar: a light custom grid rather than the app's EventCalendar. EventCalendar would have added about 60 KB for a static week.

## Timings (same VPS, fictional data, providers offline; cold / warm)

| Entry point | v2, 25 contracts | v3, 25 | v2, 120 | v3, 120 |
| --- | ---: | ---: | ---: | ---: |
| Open a day | 25 / 6 ms | 25 / 6 ms | 85 / 25 ms | 83 / 19 ms |
| Open a week | 16 / 7 ms | 17 / 9 ms | 185 / 27 ms | 175 / 26 ms |
| Month forecast | 29 / 12 ms | 30 / 11 ms | 96 / 36 ms | 77–87 / 42–50 ms |
| Year forecast | 57 / 60 ms | 62 / 60 ms | 201 / 214 ms | 216–224 / 220–305 ms |
| Quote simulation (9 weeks) | 1 980 / 388 ms | 1 986 / 376 ms | 4 982 / 1 643 ms | 4 675 / 1 668 ms |
| Recurring quote (26 weeks) | 2 431 / 241 ms | 2 425 / 227 ms | 3 191 / 1 042 ms | 3 255 / 920 ms |

20-person company (`scripts/bench-team.ts`): day 42 ms, week 369 / 28 ms, month 264 ms, year 2,1 s cold, Pilotage month 1,4 s / 0,37 s, reassignment 78 ms, absence proposals 92 ms, recurring quote 3,7 / 1,6 s, year scenario comparison 4,7 / 0,75 s. These match v2. The Pilotage month page also builds the net view; that load reuses the memoised ledger.

## Open dependencies

- 2027 rates and tax scale: recheck in January 2027 and add a dated period in `legal.ts`.
- CFE varies by commune: the user enters the amount from their notice.
- From v2: Overpass and IGN availability, no OpenRouter key, and the devis mentions to be reviewed by an accountant.
