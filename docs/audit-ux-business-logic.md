# Prediclean — Audit complet métier, UX et données

**Date de l’audit :** 14 décembre 2026  
**Périmètre :** Codebase complet (`src/lib/domain`, `src/lib/server`, `src/routes/app`, `src/lib/components`, `scripts/`) + base SQLite de prévisualisation (`~/prediclean-data/prediclean.db`, 13 832 copropriétés RNIC et 7 203 établissements Sirene en Loire-Atlantique).

---

## 1. Synthèse exécutive

Prediclean dispose d’une **fondation technique et métier remarquablement solide** : moteurs déterministes testés (154 tests unitaires, `svelte-check` à 0 erreur), versioning daté des contrats et des hypothèses économiques, séparation propre des profils (`solo`, `renfort`, `equipe`), et une direction visuelle sobre, lisible et cohérente.

En revanche, **l’expérience utilisateur et la structuration métier souffrent de six frictions majeures** qui rendent l’outil intimidant pour un utilisateur non technique et freinent ses usages quotidiens :

| # | Constat | Gravité | Cause racine principale |
| --- | --- | --- | --- |
| 1 | **Onboarding et écrans chargés en jargon comptable/technique** | Critique | Formulaire véhicule en 6 postes (centimes/km), fiscalité complète dès la mise en route, TVA en « centièmes de % », 4 prix différents simultanés sur un devis. |
| 2 | **Tout est affiché d’un coup (pas d’approche « boîte à outils »)** | Critique | Les profils ne masquent que l’équipe pour les solos ; un nouvel arrivant reçoit immédiatement 18+ pages (Trésorerie, Portefeuille, Prévisions, Facturation, Scénarios, Modèles, Import…) alors qu’il n’a peut-être besoin que de 2 outils. |
| 3 | **Impossible de composer une tournée à la volée** | Critique | Ajouter un arrêt impose de quitter `/app/tournee`, passer par `/app/clients/nouveau`, remplir client + site + contrat complet, puis revenir sur le planning. Aucun constructeur visuel d’itinéraire sur la page Tournée. |
| 4 | **Gestion des « Scénarios » confuse et éclatée** | Majeure | Le cycle de vie est coupé en deux pages distinctes (`/app/pilotage/scenarios` pour créer/comparer, `/app/previsions` pour inspecter/accepter/abandonner), sans vue claire du contenu d’un scénario ni suppression directe. |
| 5 | **Recherche carte pénible et filtres insuffisants** | Majeure | Carte vide à l’ouverture, panneau « Mes zones » ouvert par défaut au-dessus des filtres, pas de recherche rapide de commune, pas de bouton flottant « Rechercher ici », et **40,3 % des copropriétés (5 578 / 13 832) n’ont pas de syndic professionnel** sans aucun filtre pour les masquer. |
| 6 | **Coordonnées entreprises (téléphones / e-mails) absentes de la base et de l’UI** | Critique | Table `buyer_contact` totalement vide (**0 ligne**). La découverte dépend uniquement d’Overpass/OpenStreetMap (0/25 syndics trouvés dans le benchmark interne `docs/contact-coverage-44.json`, timeouts de 30–66 s, 3 miroirs Overpass en erreur 502/timeout). |

---

## 2. Diagnostic détaillé par axe

### 2.1 Onboarding et accessibilité pour utilisateurs non techniques

- **Entrée bloquante trop lourde (`src/routes/app/bienvenue/+page.svelte`, `src/lib/components/SettingsForm.svelte`) :**
  - L’étape 2 (`journee`) demande d’emblée 6 composantes du coût kilométrique en centimes/km (carburant, entretien, pneus, usure/amortissement, assurance, autre), les fenêtres de pauses (« au plus tôt à / terminée avant ») et le battement.
  - L’étape 3 (`statut`) enchaîne URSSAF, CFP, taxe CMA, ACRE, CFE, versement libératoire, taux marginal du foyer et abattement avant que l’utilisateur n’ait vu une seule carte ou tournée.
- **Surcharge sur le devis (`src/lib/components/QuotePanel.svelte`, 1 250 lignes) :**
  - Un même écran affiche simultanément : *Prix minimum conseillé*, *Coût supplémentaire à couvrir*, *Prix qui rémunère mon travail*, *Prix minimum net/h*, *Tableau des trajets*, *Formule `coût ÷ (1 − 20 %), arrondi au centime supérieur`*, *9 hypothèses éditables*, *IA fournitures*, *Lignes supplémentaires* et *4 boutons d’action*.
  - Pour un artisan non technique, la question simple est : **« Quel prix annoncer, et combien il me reste ? »** Le reste doit rester accessible, mais plié par défaut.
- **Fuites techniques dans l’interface :**
  - Taux de TVA saisi en `centièmes de % (2000 = 20 %)` dans `SettingsForm.svelte` (ligne 257).
  - Colonnes `Route (part)` vs `Route (marginale)` et `Écart (part)` vs `Écart (marginal)` exposées par défaut dans `pilotage/portefeuille`.

### 2.2 Approche « Boîte à outils » vs tout proposer d’emblée

- **Navigation actuelle (`src/routes/app/+layout.svelte`, `src/lib/domain/profiles.ts`) :**
  - `profiles.ts` ne gère que deux modules masquables (`team`, `assignments`).
  - Un nouvel utilisateur `solo` voit dès la première connexion : `Aujourd'hui`, `Planning` (2 liens), `Commercial` (6 liens), `Mes revenus` (7 liens : *Le mois*, *Trésorerie*, *Mes contrats*, *Et si… ?*, *Facturer mes clients*, *Détail des prévisions*, *Mon statut et mes objectifs*), plus `Vue d'ensemble`, `Réglages` et le bouton `Simuler un devis`.
  - Redondance conceptuelle entre `/app` (*Vue d'ensemble*), `/app/aujourdhui` (*Aujourd'hui*) et `/app/tournee` (*Ma semaine*), ainsi qu’entre `/app/pilotage` (*Le mois*), `/app/previsions` (*Détail des prévisions*) et `/app/pilotage/scenarios` (*Scénarios*).
- **Besoin réel :**
  - Un nettoyeur qui démarre veut souvent **un seul besoin immédiat** (ex. *trouver des chantiers autour de chez moi*, ou *organiser ma tournée de la semaine*, ou *chiffrer un devis*).
  - L’application doit fonctionner comme une **boîte à outils modulaire** : l’utilisateur choisit les modules qu’il veut activer (dès l’accueil/onboarding, puis à tout moment en 1 clic dans le menu ou les réglages), sans jamais rien supprimer ni casser les liens directs.

### 2.3 Concevoir une tournée facilement à la volée

- **Parcours actuel (`src/routes/app/tournee/+page.svelte`, `src/routes/app/clients/nouveau/+page.svelte`) :**
  - `/app/tournee` est uniquement un **visualiseur/déplaceur de visites déjà créées**. Il n’existe **aucun bouton pour ajouter un chantier ou composer une journée** directement depuis la tournée.
  - Pour bâtir une tournée de 4 arrêts le mardi, il faut répéter 4 fois le formulaire complet `clients/nouveau` (client + adresse décideur + site + pin + accès + contrat + facturation + fournitures), ce qui prend 10 à 15 minutes au lieu de 60 secondes.
  - Il n’y a pas non plus de pont rapide depuis la carte de prospection (« + Ajouter à ma tournée ») ni de mode « brouillon de journée » permettant d’empiler des adresses, d’ajuster les durées, d’optimiser l’ordre automatiquement, de voir le temps de route total et d’enregistrer d’un seul coup.

### 2.4 Gestion confuse des « Scénarios »

- **Architecture éclatée :**
  - `/app/pilotage/scenarios` (*Tester une décision*) crée des scénarios et les compare dans un tableau, mais **ne permet ni de voir la liste des changements contenus dans un scénario, ni d’en retirer un, ni de renommer, ni d’abandonner, ni d’accepter**.
  - Pour appliquer ou supprimer un scénario, le bouton renvoie vers `/app/previsions?scenario=ID`, une page au vocabulaire et aux colonnes complètement différents qui embarque un second gestionnaire de scénarios incomplet.
- **Pièges d’usage et bugs métier repérés :**
  - Sur `/app/pilotage/scenarios`, le sélecteur `Ajouter à` reste sur `un nouveau scénario` par défaut : l’utilisateur crée des doublons de scénarios sans le vouloir.
  - Pour les profils `solo`, les actions *Sous-traiter* et *Ajouter des heures salariées* sont affichées au même niveau que les actions pertinentes au quotidien.
  - Dans `src/lib/server/scenarios.ts` :
    - `acceptScenario` ne promeut pas les éventuels `cash_item` attachés au scénario (`scenario_id = NULL`), ce qui fait disparaître une dépense ou des heures salariées simulées au moment de l’acceptation.
    - `discardScenario` laisse des lignes orphelines dans `scenario_removal`, `scenario_change` et `cash_item` (le scénario passant à `status = 'discarded'` sans `DELETE`).

### 2.5 Recherche carte (`carte/+page.svelte`) et filtres optionnels

- **Mesures réelles sur la base de Loire-Atlantique (`prediclean.db`) :**
  - `pub_copro` : **13 832 copropriétés** au total :
    - **8 254 (59,7 %)** gérées par un **syndic professionnel** (100 % ont `syndic_siret` et `syndic_name`, concentrés chez **117 syndics distincts** — les 25 premiers gèrent à eux seuls 64 % du parc !).
    - **948 (6,9 %)** gérées par un syndic bénévole (aucun décideur publié).
    - **4 630 (33,5 %)** sans type de syndic / sans mandat en cours.
  - `pub_etab` : **7 203 établissements** (`bureaux`: 2 164, `petits_bureaux`: 2 635, `centre_affaires`: 1 588, `syndic`: 816 dont 777 dans le 44).
- **Frictions UX constatées sur `/app/carte` :**
  1. **Carte vide au chargement** : rien n’apparaît tant qu’on ne clique pas sur un bouton caché dans la colonne gauche.
  2. **Panneau « Mes zones » ouvert par défaut** quand aucune zone n’est enregistrée : les 4 outils de dessin prennent tout l’écran au-dessus des filtres.
  3. **Pas de barre de saut vers une ville/adresse** sur la carte, ni de bouton flottant **« Rechercher dans cette zone »** quand l’utilisateur déplace ou zoome la carte.
  4. **Aucun filtre « Syndic professionnel uniquement »** pour éliminer les 40,3 % de copropriétés sans syndic pro (ni dans la recherche carte, ni dans *Près de ma tournée*).
  5. **Autres filtres optionnels utiles absents** :
     - Fin de mandat proche (ex. dans les 12 prochains mois) / mandat en cours (colonnes `mandate` et `mandate_end` déjà présentes dans `pub_copro` !).
     - Fourchette de lots (min et max + raccourcis `10+`, `30+`, `50+`).
     - Exclure les acheteurs publics / marchés publics (`publicBuyer` déjà calculé mais non filtrable).
     - Uniquement les résultats avec coordonnées connues (téléphone ou e-mail).
     - Tri (par nombre de lots, par taille de portefeuille syndic, coordonnées disponibles d’abord).
  6. **Bug UI :** `onsaved={() => {}}` (ligne 572 de `carte/+page.svelte`) ne met pas à jour la liste ni la couleur du marqueur après enregistrement d’un prospect.

### 2.6 Absence de coordonnées (téléphones / e-mails) en base et dans l’interface

- **Preuve factuelle sur la base et le réseau :**
  - `buyer_contact` : **0 ligne** en base. `contact_lookup` : **1 ligne (`no_website`)**.
  - Dans `docs/contact-coverage-44.json` (benchmark existant sur 50 acheteurs du 44) :
    - **Syndics : 0/25 téléphones, 0/25 e-mails, 25/25 `no_website` (0 % de succès).**
    - **Bureaux : 7/25 téléphones, 4/25 e-mails** — exclusivement des mairies (`2144...`), quasiment 0 entreprise privée.
  - Test réseau en direct depuis le VPS : les 3 miroirs Overpass configurés dans `contacts.ts` renvoient actuellement **HTTP 502**, **XML invalide**, et **timeout > 7 s**.
- **Failles de `src/lib/server/contacts.ts` et de l’affichage :**
  1. **Dépendance unique à Overpass/OSM** pour trouver le site web (avec 3 essais × 22 s = jusqu’à 66 secondes d’attente pour aboutir à « Aucun site web trouvé »).
  2. **Aucune résolution directe par domaine officiel** : un test DNS rapide sur 14 grands syndics du 44 a résolu **12/14 domaines officiels en moins d’une seconde** (`thierry-immobilier.fr`, `bras-immobilier.fr`, `cisn.fr`, `maison-bsr.fr`, `foncia.com`, `citya.com`, `kermarrec-syndic.fr`, `romefort-immobilier.fr`, etc.) et l’extraction HTTP respectueuse (`robots.txt` honoré) sur les pages d’accueil / `/contact` / `/mentions-legales` remonte immédiatement de vrais téléphones et e-mails génériques (`02 40 47 78 51`, `02 40 20 33 06`, `agence@bras-immobilier.fr`, `contact@cisn.fr`, `02 51 17 84 62`).
  3. **Extraction trop étroite et bruitée** : ne visite pas `/mentions-legales` (obligatoire en France via la LCEN, contenant SIRET/SIREN, téléphone et e-mail !), ne lit pas JSON-LD (`application/ld+json`), et laisse passer des e-mails de médiateurs conso (`anmconso.com`), RGPD (`rgpd@`) ou d’agences web (`web@vupar.fr`).
  4. **Données déjà disponibles mais non exploitées** : `recherche-entreprises.api.gouv.fr` renvoie déjà la liste des `dirigeants` (noms et fonctions des décideurs), ignorée par `company.ts`.
  5. **Aucun enrichissement en lot en base** (`buyer_contact`) ni remontée des coordonnées dans les résultats de `/api/prospect-search` : même quand une coordonnée existe, elle n’apparaît ni dans la liste carte ni en tête de fiche sans plusieurs clics manuels.

---

## 3. Plan d’optimisation et de refactoring retenu

Le refactoring préserve l’identité visuelle (« vibe » claire et lisible de Prediclean), tous les invariants métier (`CLAUDE.md` : argent en centimes, marges en bp, `business_id`, `PROVIDERS_OFFLINE=1`, zéro invention de chiffres), tout en transformant profondément l’ergonomie et les capacités métier :

1. **Boîte à outils modulaire (`enabled_tools`) + Onboarding simplifié**
   - Migration SQL 17 : ajout de `enabled_tools` dans `settings` (5 outils composables : `tournee`, `prospection`, `devis`, `suivi`, `scenarios`, plus les modules profil `team`/`assignments`).
   - Les espaces existants et démos conservent tous leurs outils actifs par défaut ; les nouveaux comptes choisissent leurs outils à l’onboarding (étape 2 dédiée, présélection calme : `tournee`, `prospection`, `devis`) et peuvent activer/désactiver chaque outil en 1 clic depuis la barre latérale (**« Gérer mes outils »**) ou les réglages.
   - Accueil `/app` repensé en **tableau de bord / boîte à outils** sobre : cartes d’action correspondant uniquement aux outils actifs + raccourcis rapides vers la création de tournée + accès discret pour activer d’autres outils.
   - Simplification de `SettingsForm` (coût véhicule simple en €/km par défaut, détail en 6 postes replié ; TVA affichée en `%` et non en centièmes de %) et de `QuotePanel` (1 prix clair en tête + gain net clair, détails comptables et 3 repères repliables).

2. **Constructeur de tournée à la volée (`/app/tournee`)**
   - Ajout d’un panneau **« Composer une tournée »** directement dans `/app/tournee` (et accessible en 1 clic depuis l’accueil et la carte).
   - Ajout d’arrêts sans friction : adresse rapide (+ nom court + durée en 1 clic `30/45/60/90/120 min`), choix parmi les sites existants, ou import direct depuis un prospect carte (`?addSite=...` / `?addLat=...`).
   - Aperçu temps réel (`POST /api/round/draft-preview`) : carte avec numéros et trajets, horaires calculés, temps total sur place & route, détection des conflits, réordonnancement manuel (`↑` / `↓`) et bouton **« Optimiser l’ordre »**.
   - Enregistrement atomique en 1 clic (`POST /api/round/compose`) pour créer la tournée ponctuelle ou récurrente (ex. tous les mardis) sans jamais passer par 4 formulaires séparés.

3. **Scénarios unifiés et limpides (`/app/pilotage/scenarios`)**
   - Un seul point d’entrée pour **tout le cycle de vie** : créer un scénario, voir et modifier son contenu (liste claire des ajouts/modifications/retraits/dépenses avec suppression unitaire), comparer face à la tournée confirmée (verdict en français clair), vérifier les conflits, **appliquer à la tournée** ou **abandonner**.
   - Adaptation au profil (actions pertinentes mises en avant pour les solos) et repli de l’analyse de sensibilité en section avancée.
   - Correctifs serveur dans `scenarios.ts` : promotion des `cash_item` lors de l’acceptation, nettoyage propre lors de l’abandon, et exposition détaillée des éléments de chaque scénario (`scenarioDetails`).
   - `/app/previsions` reste centré sur le détail des prévisions et renvoie proprement vers `/app/pilotage/scenarios` pour la gestion des scénarios.

4. **Recherche carte repensée + filtres optionnels avancés (`/app/carte`, `prospecting.ts`, `nearround.ts`)**
   - Barre flottante sur la carte : saut rapide vers une commune ou adresse (`/api/geo/search`) + bouton flottant **« Rechercher dans cette zone »** dès que la carte bouge.
   - Recherche initiale automatique dans la vue courante (bornée) pour que la carte soit utile immédiatement.
   - Panneau **Filtres** clair avec filtres optionnels :
     - **Copropriétés avec syndic professionnel uniquement** (`onlyProSyndic`, également pris en compte dans *Près de ma tournée*).
     - **Mandat du syndic** (tous / mandat en cours / fin de mandat dans les 12 mois).
     - **Nombre de lots** (min / max + raccourcis rapides).
     - **Exclure les acheteurs publics (marchés publics)** (`excludePublic`).
     - **Avec téléphone ou e-mail connu** (`onlyWithContacts`).
     - **Tri** (lots décroissants, portefeuille syndic, coordonnées connues d’abord).
   - Outils de dessin de zones et recherche par nom rangés dans des onglets/tiroirs propres qui n’écrasent plus la recherche principale.
   - Mise à jour immédiate de la liste et des marqueurs à la sauvegarde d’un prospect + bouton direct **« + Ajouter à ma tournée »**.

5. **Pipeline de coordonnées vérifiées + enrichissement en base (`contacts.ts`, `company.ts`, `scripts/enrich-contacts.ts`)**
   - Découverte multi-sources rapide et respectueuse de `robots.txt` :
     1. Site saisi par l’utilisateur.
     2. Résolution DNS + HTTPS de candidats de domaines officiels générés à partir de la raison sociale / enseigne (avec vérification stricte par SIREN/SIRET, code postal/ville ou correspondance marque + secteur immobilier/entreprise).
     3. Repli Overpass rapide (timeout 4 s max, jamais 66 s).
   - Extraction multi-pages (accueil + `/contact` + `/agences` correspondant à la ville + `/mentions-legales`) avec lecture JSON-LD (`application/ld+json`), filtrage des e-mails de médiateurs/RGPD/agences web, et normalisation des téléphones français.
   - Enrichissement des `dirigeants` dans `company.ts` depuis l’API Recherche d’entreprises.
   - Saisie manuelle partagée au niveau du SIRET acheteur (une coordonnée saisie pour un syndic sert à toutes ses copropriétés).
   - Exécution de `scripts/enrich-contacts.ts` sur la base de prévisualisation pour pré-remplir `buyer_contact` sur les syndics et établissements locaux, et affichage direct des téléphones/e-mails/sites dans la liste carte et sur la fiche prospect.
