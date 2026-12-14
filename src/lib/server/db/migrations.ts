// Ordered, append-only SQL migrations. Never edit a shipped migration: add a new one.
export const migrations: { id: number; name: string; sql: string }[] = [
	{
		id: 1,
		name: 'auth (Better Auth core tables)',
		sql: `
CREATE TABLE IF NOT EXISTS "user" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "emailVerified" INTEGER NOT NULL DEFAULT 0,
  "image" TEXT,
  "createdAt" DATE NOT NULL,
  "updatedAt" DATE NOT NULL
);
CREATE TABLE IF NOT EXISTS "session" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "expiresAt" DATE NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "createdAt" DATE NOT NULL,
  "updatedAt" DATE NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "session" ("userId");
CREATE TABLE IF NOT EXISTS "account" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" DATE,
  "refreshTokenExpiresAt" DATE,
  "scope" TEXT,
  "password" TEXT,
  "createdAt" DATE NOT NULL,
  "updatedAt" DATE NOT NULL
);
CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "account" ("userId");
CREATE TABLE IF NOT EXISTS "verification" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expiresAt" DATE NOT NULL,
  "createdAt" DATE NOT NULL,
  "updatedAt" DATE NOT NULL
);
CREATE INDEX IF NOT EXISTS "verification_identifier_idx" ON "verification" ("identifier");
CREATE TABLE IF NOT EXISTS "rateLimit" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "key" TEXT NOT NULL UNIQUE,
  "count" INTEGER NOT NULL,
  "lastRequest" INTEGER NOT NULL
);
`
	},
	{
		id: 2,
		name: 'business, workers, settings',
		sql: `
-- A business (workspace). The tester has one real workspace and one demo workspace.
CREATE TABLE business (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE membership (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'owner',
  PRIMARY KEY (user_id, business_id)
);
-- A worker does the visits. Solo release: one worker, the owner.
CREATE TABLE worker (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  is_owner INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  color TEXT NOT NULL DEFAULT '#1f6f5c'
);
CREATE INDEX worker_business ON worker(business_id);

-- Current assumptions of a business (one row). Every accepted quote stores a frozen copy.
CREATE TABLE settings (
  business_id INTEGER PRIMARY KEY REFERENCES business(id) ON DELETE CASCADE,
  onboarded INTEGER NOT NULL DEFAULT 0,
  region_name TEXT NOT NULL DEFAULT 'Loire-Atlantique',
  region_lat REAL NOT NULL DEFAULT 47.2184,
  region_lng REAL NOT NULL DEFAULT -1.5536,
  region_zoom INTEGER NOT NULL DEFAULT 10,
  region_dep TEXT NOT NULL DEFAULT '44',
  base_label TEXT,
  base_lat REAL,
  base_lng REAL,
  end_label TEXT,
  end_lat REAL,
  end_lng REAL,
  working_days TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
  day_start INTEGER NOT NULL DEFAULT 420,
  day_end INTEGER NOT NULL DEFAULT 1110,
  breaks TEXT NOT NULL DEFAULT '[{"label":"Déjeuner","start":720,"end":840,"duration":45}]',
  buffer_min INTEGER NOT NULL DEFAULT 5,
  hourly_value_cents INTEGER NOT NULL DEFAULT 2400,
  vehicle_components TEXT NOT NULL DEFAULT '{"fuelPerKmCents":12,"maintenancePerKmCents":6,"tyresPerKmCents":2,"depreciationPerKmCents":12,"insurancePerKmCents":5,"otherPerKmCents":3}',
  vehicle_cost_per_km_cents REAL NOT NULL DEFAULT 40,
  target_margin_bp INTEGER NOT NULL DEFAULT 2000,
  default_supplies_cents INTEGER NOT NULL DEFAULT 600,
  overhead_per_hour_cents INTEGER NOT NULL DEFAULT 0,
  overhead_per_visit_cents INTEGER NOT NULL DEFAULT 0,
  paid_waiting INTEGER NOT NULL DEFAULT 0,
  visits_horizon_weeks INTEGER NOT NULL DEFAULT 8,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Audit trail of assumption changes.
CREATE TABLE assumption_log (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  changed_at TEXT NOT NULL DEFAULT (datetime('now')),
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT
);
-- Days off: holidays, closures.
CREATE TABLE unavailability (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  worker_id INTEGER REFERENCES worker(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT 'Congés'
);
CREATE INDEX unavail_business ON unavailability(business_id, start_date);
`
	},
	{
		id: 3,
		name: 'customers, sites, contracts, visits',
		sql: `
-- Buyer (donneur d'ordre): syndic, company, etc. Adresse du décideur.
CREATE TABLE customer (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'syndic',
  siren TEXT,
  siret TEXT,
  address TEXT,
  lat REAL,
  lng REAL,
  email TEXT,
  phone TEXT,
  contact_name TEXT,
  notes TEXT,
  do_not_contact INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manuel',
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX customer_business ON customer(business_id);
-- Lieu d'intervention.
CREATE TABLE site (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  customer_id INTEGER REFERENCES customer(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  lat REAL,
  lng REAL,
  geocode_status TEXT NOT NULL DEFAULT 'pending', -- ok | ambiguous | manual | failed | pending
  geocode_score REAL,
  geocode_label TEXT,
  access_notes TEXT,
  source TEXT NOT NULL DEFAULT 'manuel',
  source_ref TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX site_business ON site(business_id);
CREATE UNIQUE INDEX site_source_ref ON site(business_id, source, source_ref) WHERE source_ref IS NOT NULL;

-- What-if scenarios built on top of the confirmed baseline.
CREATE TABLE scenario (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | accepted | discarded
  accepted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A recurring or one-off service agreement for a site.
-- scenario_id NULL + status confirmed = baseline.
CREATE TABLE contract (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  site_id INTEGER NOT NULL REFERENCES site(id) ON DELETE CASCADE,
  worker_id INTEGER REFERENCES worker(id) ON DELETE SET NULL,
  scenario_id INTEGER REFERENCES scenario(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'confirmed', -- confirmed | proposed | ended
  label TEXT,
  recurrence TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT,
  duration_min INTEGER NOT NULL,
  window_start INTEGER NOT NULL DEFAULT 360,
  window_end INTEGER NOT NULL DEFAULT 1260,
  fixed_start INTEGER,
  preferred_start INTEGER,
  billing_mode TEXT NOT NULL DEFAULT 'per_visit',
  price_cents INTEGER NOT NULL DEFAULT 0,
  supplies_cents INTEGER,
  parking_cents INTEGER NOT NULL DEFAULT 0,
  other_cents INTEGER NOT NULL DEFAULT 0,
  quote_id INTEGER,
  promoted_from INTEGER UNIQUE REFERENCES contract(id) ON DELETE SET NULL,
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX contract_business ON contract(business_id, scenario_id);
-- Scenario removes a baseline contract (from a date).
CREATE TABLE scenario_removal (
  scenario_id INTEGER NOT NULL REFERENCES scenario(id) ON DELETE CASCADE,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE CASCADE,
  from_date TEXT,
  PRIMARY KEY (scenario_id, contract_id)
);
-- Single-date exceptions.
CREATE TABLE contract_exception (
  id INTEGER PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  kind TEXT NOT NULL, -- skip | move
  new_date TEXT,
  new_start INTEGER,
  note TEXT,
  UNIQUE (contract_id, date)
);
-- Persisted state of one generated visit: planned time, lock, completion and actuals.
CREATE TABLE visit (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  planned_start INTEGER,
  locked INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'planned', -- planned | completed | cancelled
  est_minutes INTEGER,
  est_travel_min REAL,
  est_meters REAL,
  est_supplies_cents INTEGER,
  est_revenue_cents INTEGER,
  actual_minutes INTEGER,
  actual_travel_min INTEGER,
  actual_meters INTEGER,
  actual_supplies_cents INTEGER,
  actual_other_cents INTEGER,
  actual_revenue_cents INTEGER,
  note TEXT,
  completed_at TEXT,
  UNIQUE (contract_id, date)
);
CREATE INDEX visit_business_date ON visit(business_id, date);
`
	},
	{
		id: 4,
		name: 'routing cache, quotes, catalogue, templates',
		sql: `
CREATE TABLE route_cache (
  from_key TEXT NOT NULL,
  to_key TEXT NOT NULL,
  from_lat REAL NOT NULL, from_lng REAL NOT NULL,
  to_lat REAL NOT NULL, to_lng REAL NOT NULL,
  minutes REAL,
  meters REAL,
  source TEXT NOT NULL,       -- ign
  status TEXT NOT NULL,       -- ok | error | timeout
  error TEXT,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
  attempts INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (from_key, to_key)
);
-- Owner corrections to a travel assumption (direction-specific).
CREATE TABLE travel_override (
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  from_key TEXT NOT NULL,
  to_key TEXT NOT NULL,
  minutes REAL NOT NULL,
  meters REAL NOT NULL,
  note TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (business_id, from_key, to_key)
);
CREATE TABLE geocode_cache (
  query TEXT PRIMARY KEY,
  result TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE quote (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  site_id INTEGER REFERENCES site(id) ON DELETE SET NULL,
  contract_id INTEGER REFERENCES contract(id) ON DELETE SET NULL,
  scenario_id INTEGER REFERENCES scenario(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  assumptions TEXT NOT NULL,   -- frozen copy of settings used
  inputs TEXT NOT NULL,        -- increments, route legs with source/age
  result TEXT NOT NULL,        -- cost lines, floor
  billing_mode TEXT NOT NULL,
  price_cents INTEGER,
  floor_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | accepted
  accepted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE catalog_item (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'unité',
  unit_price_cents INTEGER,
  notes TEXT,
  price_date TEXT
);
CREATE TABLE email_template (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE TABLE app_secret (
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  value_enc TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (business_id, name)
);
`
	},
	{
		id: 5,
		name: 'public data index and prospecting',
		sql: `
-- Source datasets and their dates.
CREATE TABLE source_meta (
  source TEXT PRIMARY KEY,           -- rnic | sirene | recherche_entreprises
  label TEXT NOT NULL,
  source_date TEXT,                  -- date of the published file
  imported_at TEXT,
  rows INTEGER,
  url TEXT,
  licence TEXT,
  scope TEXT,
  mapping_version TEXT
);
-- Copropriétés from RNIC (one row per immatriculation number).
CREATE TABLE pub_copro (
  id INTEGER PRIMARY KEY,
  rnic_id TEXT NOT NULL UNIQUE,
  name TEXT,
  address TEXT,
  postcode TEXT,
  city TEXT,
  commune TEXT,
  lat REAL,
  lng REAL,
  syndic_type TEXT,
  syndic_name TEXT,
  syndic_siret TEXT,
  syndic_city TEXT,
  mandate TEXT,
  mandate_end TEXT,
  lots_total INTEGER,
  lots_main INTEGER,
  lots_housing INTEGER,
  lots_parking INTEGER,
  construction TEXT,
  last_update TEXT,
  source_date TEXT NOT NULL,
  seen_at TEXT NOT NULL
);
CREATE INDEX pub_copro_syndic ON pub_copro(syndic_siret);
CREATE VIRTUAL TABLE pub_copro_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat);

-- SIRENE establishments (regional + linked syndics anywhere).
CREATE TABLE pub_etab (
  id INTEGER PRIMARY KEY,
  siret TEXT NOT NULL UNIQUE,
  siren TEXT NOT NULL,
  name TEXT,
  brand TEXT,
  naf TEXT,
  category TEXT,              -- syndic | centre_affaires | bureaux | autre
  employees_band TEXT,
  employees_year INTEGER,
  is_hq INTEGER,
  address TEXT,
  postcode TEXT,
  city TEXT,
  commune TEXT,
  lat REAL,
  lng REAL,
  geo_precision TEXT,
  diffusion TEXT,             -- O | P
  legal_form TEXT,
  created_on TEXT,
  in_region INTEGER NOT NULL DEFAULT 1,
  source_date TEXT NOT NULL,
  seen_at TEXT NOT NULL
);
CREATE INDEX pub_etab_siren ON pub_etab(siren);
CREATE INDEX pub_etab_category ON pub_etab(category);
CREATE VIRTUAL TABLE pub_etab_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat);

-- Cached company details from the enterprise search API (finances, contacts when published).
CREATE TABLE pub_company (
  siren TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Tester annotations survive data refreshes: keyed by stable source ids.
CREATE TABLE prospect (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  source TEXT NOT NULL,            -- rnic | sirene | manuel
  source_id TEXT NOT NULL,         -- rnic number / siret
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'nouveau', -- nouveau | a_contacter | contacte | interesse | refus | client | ecarte
  note TEXT,
  objections TEXT,
  contact_source TEXT,
  do_not_contact INTEGER NOT NULL DEFAULT 0,
  qualification TEXT,              -- manual category override for offices
  buyer_siret TEXT,                -- resolved buyer when known
  buyer_status TEXT NOT NULL DEFAULT 'unresolved', -- resolved | unresolved | none
  site_id INTEGER REFERENCES site(id) ON DELETE SET NULL,
  last_contact_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, source, source_id)
);
CREATE TABLE contact_log (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  prospect_id INTEGER NOT NULL REFERENCES prospect(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  channel TEXT NOT NULL,           -- email | tel | courrier | visite | autre
  outcome TEXT,
  note TEXT
);
CREATE TABLE territory (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,              -- polygon | radius | isochrone
  geojson TEXT NOT NULL,           -- FeatureCollection of polygons (radius stored as center+km too)
  params TEXT NOT NULL DEFAULT '{}',
  color TEXT NOT NULL DEFAULT '#2b6cb0',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE isochrone_cache (
  key TEXT PRIMARY KEY,            -- lat,lng,minutes
  geojson TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`
	},
	{
		id: 6,
		name: 'route queue and AI usage',
		sql: `
CREATE TABLE route_queue (
  from_key TEXT NOT NULL,
  to_key TEXT NOT NULL,
  from_lat REAL NOT NULL, from_lng REAL NOT NULL,
  to_lat REAL NOT NULL, to_lng REAL NOT NULL,
  queued_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (from_key, to_key)
);
CREATE TABLE ai_log (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  action TEXT NOT NULL,
  model TEXT,
  ok INTEGER NOT NULL,
  error TEXT
);
`
	},
	{
		id: 7,
		name: 'establishment state',
		sql: `ALTER TABLE pub_etab ADD COLUMN etat TEXT;`
	},
	{
		id: 8,
		name: 'prospect contact details (entered by the tester, with source)',
		sql: `ALTER TABLE prospect ADD COLUMN contact_email TEXT;
ALTER TABLE prospect ADD COLUMN contact_phone TEXT;
ALTER TABLE prospect ADD COLUMN contact_name TEXT;`
	},
	{
		id: 9,
		name: 'sender identity for outreach',
		sql: `ALTER TABLE settings ADD COLUMN sender_name TEXT;
ALTER TABLE settings ADD COLUMN sender_company TEXT;
ALTER TABLE settings ADD COLUMN sender_phone TEXT;
ALTER TABLE settings ADD COLUMN sender_email TEXT;`
	},
	{
		id: 10,
		name: 'v2 trust: effective-dated terms and assumptions, quote revisions, idempotency, audit, plan version',
		sql: `
ALTER TABLE business ADD COLUMN plan_version INTEGER NOT NULL DEFAULT 0;

-- Effective-dated contract terms. The contract row keeps identity, site, dates and status;
-- what is sold (recurrence, duration, price, proration, costs) lives here, one row per change.
CREATE TABLE contract_term (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  recurrence TEXT NOT NULL,
  anchor_date TEXT NOT NULL,
  duration_min INTEGER NOT NULL CHECK (duration_min BETWEEN 5 AND 720),
  window_start INTEGER NOT NULL,
  window_end INTEGER NOT NULL,
  fixed_start INTEGER,
  preferred_start INTEGER,
  billing_mode TEXT NOT NULL CHECK (billing_mode IN ('per_visit','hourly','monthly')),
  price_cents INTEGER,
  price_status TEXT NOT NULL CHECK (price_status IN ('set','missing','free')),
  proration TEXT NOT NULL DEFAULT 'full' CHECK (proration IN ('full','calendar_days','scheduled_visits')),
  supplies_cents INTEGER,
  parking_cents INTEGER NOT NULL DEFAULT 0,
  other_cents INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  reason TEXT,
  provenance TEXT,
  quote_revision_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by TEXT,
  UNIQUE (contract_id, effective_from),
  CHECK ((price_status = 'set' AND price_cents > 0) OR (price_status = 'free' AND price_cents = 0) OR (price_status = 'missing' AND price_cents IS NULL))
);
CREATE INDEX contract_term_contract ON contract_term(contract_id, effective_from);
INSERT INTO contract_term (business_id, contract_id, effective_from, recurrence, anchor_date, duration_min, window_start, window_end, fixed_start, preferred_start,
  billing_mode, price_cents, price_status, proration, supplies_cents, parking_cents, other_cents, source, provenance)
SELECT business_id, id, start_date, recurrence, start_date, duration_min, window_start, window_end, fixed_start, preferred_start,
  billing_mode, CASE WHEN price_cents > 0 THEN price_cents ELSE NULL END, CASE WHEN price_cents > 0 THEN 'set' ELSE 'missing' END, 'full',
  supplies_cents, parking_cents, other_cents, 'migration',
  CASE WHEN price_cents > 0 THEN 'Repris du contrat pilote (valeurs au moment de la migration ; versions antérieures non conservées par le pilote)'
       ELSE 'Prix 0 dans le pilote : gratuit ou oubli ? Marqué « prix à définir » à la migration.' END
FROM contract;
ALTER TABLE contract ADD COLUMN quote_line TEXT NOT NULL DEFAULT 'main';
CREATE UNIQUE INDEX contract_quote_line ON contract(quote_id, quote_line) WHERE quote_id IS NOT NULL;

-- Effective-dated planning assumptions (economic profile). The settings row stays the "current" view.
CREATE TABLE assumption_version (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  data TEXT NOT NULL,
  source TEXT NOT NULL,
  reason TEXT,
  provenance TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by TEXT,
  UNIQUE (business_id, effective_from)
);
INSERT INTO assumption_version (business_id, effective_from, data, source, provenance)
SELECT business_id, '2000-01-01', json_object(
  'hourlyValueCents', hourly_value_cents, 'vehicleCostPerKmCents', vehicle_cost_per_km_cents, 'vehicleComponents', json(vehicle_components),
  'targetMarginBp', target_margin_bp, 'defaultSuppliesCents', default_supplies_cents, 'overheadPerHourCents', overhead_per_hour_cents,
  'overheadPerVisitCents', overhead_per_visit_cents, 'paidWaiting', json(CASE WHEN paid_waiting THEN 'true' ELSE 'false' END), 'bufferMin', buffer_min),
  'migration', 'Valeurs en vigueur lors de la migration v2 (décembre 2026). Le pilote ne gardait pas l''historique des valeurs économiques : elles s''appliquent à toutes les dates antérieures.'
FROM settings;

-- Visits: rates frozen at completion/day close, outcome, provenance of each figure.
ALTER TABLE visit ADD COLUMN rates TEXT;
ALTER TABLE visit ADD COLUMN rates_source TEXT;
ALTER TABLE visit ADD COLUMN revenue_basis TEXT;
ALTER TABLE visit ADD COLUMN closed_at TEXT;
UPDATE visit SET rates = (SELECT data FROM assumption_version a WHERE a.business_id = visit.business_id ORDER BY effective_from DESC LIMIT 1),
  rates_source = 'migration : taux en vigueur lors de la migration v2 (taux d''origine non conservés)',
  revenue_basis = CASE WHEN actual_revenue_cents IS NOT NULL THEN 'actual' ELSE 'estimated' END
WHERE status = 'completed';

-- Audit trail for corrections (who, when, effective date, reason, old/new).
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  actor TEXT,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  action TEXT NOT NULL,
  effective_date TEXT,
  reason TEXT,
  old_value TEXT,
  new_value TEXT
);
CREATE INDEX audit_entity ON audit_log(business_id, entity, entity_id);

-- Quotes: a stable identity from the first UI action, immutable issued revisions.
ALTER TABLE quote ADD COLUMN client_key TEXT;
ALTER TABLE quote ADD COLUMN ref TEXT;
ALTER TABLE quote ADD COLUMN current_rev INTEGER NOT NULL DEFAULT 1;
ALTER TABLE quote ADD COLUMN sent_at TEXT;
ALTER TABLE quote ADD COLUMN refused_at TEXT;
ALTER TABLE quote ADD COLUMN valid_until TEXT;
ALTER TABLE quote ADD COLUMN customer_id INTEGER REFERENCES customer(id) ON DELETE SET NULL;
ALTER TABLE quote ADD COLUMN prospect_id INTEGER REFERENCES prospect(id) ON DELETE SET NULL;
ALTER TABLE quote ADD COLUMN updated_at TEXT;
CREATE UNIQUE INDEX quote_client_key ON quote(business_id, client_key) WHERE client_key IS NOT NULL;
CREATE TABLE quote_revision (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  quote_id INTEGER NOT NULL REFERENCES quote(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','issued')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  issued_at TEXT,
  title TEXT NOT NULL,
  inputs TEXT NOT NULL,
  result TEXT NOT NULL,
  assumptions TEXT NOT NULL,
  lines TEXT NOT NULL DEFAULT '[]',
  billing_mode TEXT NOT NULL,
  price_cents INTEGER,
  price_status TEXT NOT NULL DEFAULT 'missing',
  floor_cents INTEGER,
  UNIQUE (quote_id, rev)
);
INSERT INTO quote_revision (business_id, quote_id, rev, state, created_at, issued_at, title, inputs, result, assumptions, billing_mode, price_cents, price_status, floor_cents)
SELECT business_id, id, 1, CASE WHEN status = 'accepted' THEN 'issued' ELSE 'draft' END, created_at, accepted_at, title, inputs, result, assumptions, billing_mode,
  CASE WHEN price_cents > 0 THEN price_cents ELSE NULL END, CASE WHEN price_cents > 0 THEN 'set' ELSE 'missing' END, floor_cents FROM quote;
UPDATE quote SET ref = 'D-' || substr(created_at, 1, 4) || '-' || printf('%04d', id), updated_at = created_at;

-- Idempotent writes: one stored response per (business, client key).
CREATE TABLE idempotency (
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  op TEXT NOT NULL,
  response TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (business_id, key)
);

-- Scenarios: dated term changes on existing contracts (keep IDs, visits, locks and actuals),
-- and the baseline version the scenario was last reviewed against.
ALTER TABLE scenario ADD COLUMN base_version INTEGER;
ALTER TABLE scenario ADD COLUMN kind TEXT;
ALTER TABLE scenario ADD COLUMN origin TEXT;
CREATE TABLE scenario_term (
  scenario_id INTEGER NOT NULL REFERENCES scenario(id) ON DELETE CASCADE,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  data TEXT NOT NULL,
  reason TEXT,
  PRIMARY KEY (scenario_id, contract_id, effective_from)
);

-- Plan version: bumped by every baseline change, used for stale-baseline detection and cache keys.
CREATE TRIGGER pv_contract_ins AFTER INSERT ON contract WHEN NEW.scenario_id IS NULL BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_contract_upd AFTER UPDATE ON contract WHEN NEW.scenario_id IS NULL OR OLD.scenario_id IS NULL BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_contract_del AFTER DELETE ON contract WHEN OLD.scenario_id IS NULL BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = OLD.business_id; END;
CREATE TRIGGER pv_term_ins AFTER INSERT ON contract_term BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id AND (SELECT scenario_id FROM contract WHERE id = NEW.contract_id) IS NULL; END;
CREATE TRIGGER pv_term_upd AFTER UPDATE ON contract_term BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_term_del AFTER DELETE ON contract_term BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = OLD.business_id; END;
CREATE TRIGGER pv_exc_ins AFTER INSERT ON contract_exception BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = (SELECT business_id FROM contract WHERE id = NEW.contract_id); END;
CREATE TRIGGER pv_exc_upd AFTER UPDATE ON contract_exception BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = (SELECT business_id FROM contract WHERE id = NEW.contract_id); END;
CREATE TRIGGER pv_exc_del AFTER DELETE ON contract_exception BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = (SELECT business_id FROM contract WHERE id = OLD.contract_id); END;
CREATE TRIGGER pv_visit_ins AFTER INSERT ON visit BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_visit_upd AFTER UPDATE ON visit BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_visit_del AFTER DELETE ON visit BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = OLD.business_id; END;
CREATE TRIGGER pv_assump_ins AFTER INSERT ON assumption_version BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_assump_upd AFTER UPDATE ON assumption_version BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_unav_ins AFTER INSERT ON unavailability BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_unav_del AFTER DELETE ON unavailability BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = OLD.business_id; END;
CREATE TRIGGER pv_settings_upd AFTER UPDATE ON settings BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
`
	},
	{
		id: 11,
		name: 'v2 solo week: availability rules and overrides, site specs, day close, earliest-start pins, business identity',
		sql: `
-- Working patterns per person, effective-dated, several intervals per weekday (split shifts).
CREATE TABLE availability_rule (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  worker_id INTEGER NOT NULL REFERENCES worker(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  intervals TEXT NOT NULL DEFAULT '[]',
  breaks TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (worker_id, effective_from, weekday)
);
CREATE INDEX availability_rule_worker ON availability_rule(worker_id, effective_from);
-- One-off changes for one date: day off, or different hours.
CREATE TABLE availability_override (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  worker_id INTEGER NOT NULL REFERENCES worker(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  intervals TEXT NOT NULL DEFAULT '[]',
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (worker_id, date)
);
-- Per-person start/end locations (NULL = the business base).
ALTER TABLE worker ADD COLUMN base_label TEXT;
ALTER TABLE worker ADD COLUMN base_lat REAL;
ALTER TABLE worker ADD COLUMN base_lng REAL;
ALTER TABLE worker ADD COLUMN end_label TEXT;
ALTER TABLE worker ADD COLUMN end_lat REAL;
ALTER TABLE worker ADD COLUMN end_lng REAL;
INSERT INTO availability_rule (business_id, worker_id, effective_from, weekday, intervals, breaks)
SELECT s.business_id, w.id, '2000-01-01', d.value,
  json_array(json_object('start', s.day_start, 'end', s.day_end)), s.breaks
FROM settings s JOIN worker w ON w.business_id = s.business_id AND w.is_owner = 1, json_each(s.working_days) d;

-- A moved visit keeps the time it was moved to as its earliest start (not only an ordering hint).
ALTER TABLE visit ADD COLUMN earliest_start INTEGER;
ALTER TABLE visit ADD COLUMN outcome_note TEXT;
ALTER TABLE visit ADD COLUMN worker_id INTEGER REFERENCES worker(id) ON DELETE SET NULL;

-- Short service specification per site, versioned.
CREATE TABLE site_spec (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  site_id INTEGER NOT NULL REFERENCES site(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manuel',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (site_id, version)
);

-- Day close: one row per worker and date, versioned (a correction adds a version).
CREATE TABLE day_close (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  worker_id INTEGER NOT NULL REFERENCES worker(id) ON DELETE CASCADE,
  vehicle_id INTEGER,
  date TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  superseded_at TEXT,
  closed_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_by TEXT,
  reason TEXT,
  worker_minutes INTEGER,
  travel_minutes INTEGER,
  travel_minutes_basis TEXT NOT NULL DEFAULT 'estimated',
  vehicle_meters INTEGER,
  vehicle_meters_basis TEXT NOT NULL DEFAULT 'estimated',
  return_minutes INTEGER,
  return_meters INTEGER,
  purchases TEXT NOT NULL DEFAULT '[]',
  handoffs TEXT,
  notes TEXT,
  rates TEXT NOT NULL,
  plan TEXT NOT NULL,
  UNIQUE (worker_id, date, version)
);
CREATE INDEX day_close_date ON day_close(business_id, date);

-- Business identity for documents and VAT position.
ALTER TABLE settings ADD COLUMN legal_name TEXT;
ALTER TABLE settings ADD COLUMN legal_form TEXT;
ALTER TABLE settings ADD COLUMN siret TEXT;
ALTER TABLE settings ADD COLUMN legal_address TEXT;
ALTER TABLE settings ADD COLUMN vat_regime TEXT NOT NULL DEFAULT 'franchise';
ALTER TABLE settings ADD COLUMN vat_rate_bp INTEGER NOT NULL DEFAULT 2000;
ALTER TABLE settings ADD COLUMN vat_number TEXT;
ALTER TABLE settings ADD COLUMN insurance TEXT;
ALTER TABLE settings ADD COLUMN quote_validity_days INTEGER NOT NULL DEFAULT 30;
ALTER TABLE settings ADD COLUMN payment_terms TEXT;
ALTER TABLE settings ADD COLUMN productivity TEXT;

CREATE TRIGGER pv_avail_ins AFTER INSERT ON availability_rule BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_avail_del AFTER DELETE ON availability_rule BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = OLD.business_id; END;
CREATE TRIGGER pv_avail_upd AFTER UPDATE ON availability_rule BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_ovr_ins AFTER INSERT ON availability_override BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_ovr_del AFTER DELETE ON availability_override BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = OLD.business_id; END;
CREATE TRIGGER pv_ovr_upd AFTER UPDATE ON availability_override BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
`
	},
	{
		id: 12,
		name: 'v2 pilotage: worker kinds and costs, dated assignment, vehicles, receivables, payments, cash items, scenario changes, period snapshots',
		sql: `
ALTER TABLE worker ADD COLUMN kind TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE worker ADD COLUMN hourly_cost_cents INTEGER;
ALTER TABLE worker ADD COLUMN visit_rate_cents INTEGER;
ALTER TABLE worker ADD COLUMN coordination_min INTEGER NOT NULL DEFAULT 0;
ALTER TABLE worker ADD COLUMN paid_hours_week REAL;
ALTER TABLE worker ADD COLUMN email TEXT;
ALTER TABLE worker ADD COLUMN phone TEXT;
ALTER TABLE worker ADD COLUMN can_drive INTEGER NOT NULL DEFAULT 1;
ALTER TABLE worker ADD COLUMN skills TEXT NOT NULL DEFAULT '[]';
ALTER TABLE worker ADD COLUMN vehicle_id INTEGER;
UPDATE worker SET kind = CASE WHEN is_owner = 1 THEN 'owner' ELSE 'employee' END;

CREATE TABLE vehicle (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cost_per_km_cents REAL,
  seats INTEGER NOT NULL DEFAULT 2,
  active INTEGER NOT NULL DEFAULT 1
);

-- Who delivers a contract can change from a date (owner → subcontractor…).
ALTER TABLE contract_term ADD COLUMN worker_id INTEGER REFERENCES worker(id) ON DELETE SET NULL;

-- Receivables: one per contract and billing month (service period). Projected from earned revenue
-- until exported or edited; a billing export never marks money as received.
CREATE TABLE receivable (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  amount_ht_cents INTEGER NOT NULL,
  vat_cents INTEGER NOT NULL DEFAULT 0,
  amount_ttc_cents INTEGER NOT NULL,
  billed_on TEXT,
  due_date TEXT NOT NULL,
  export_id TEXT,
  -- 0: the amount follows what is earned (until billed); 1: amount fixed by an export or by hand
  amount_fixed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contract_id, period)
);
CREATE TABLE payment (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  receivable_id INTEGER REFERENCES receivable(id) ON DELETE SET NULL,
  date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT,
  note TEXT,
  source TEXT NOT NULL DEFAULT 'manuel',
  external_ref TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, external_ref)
);
-- Entered cash movements: fixed costs, payroll, subcontract invoices, taxes, other.
CREATE TABLE cash_item (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  category TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'out',
  amount_cents INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  recurrence TEXT NOT NULL DEFAULT 'once',
  end_date TEXT,
  scenario_id INTEGER REFERENCES scenario(id) ON DELETE CASCADE,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE settings ADD COLUMN opening_balance_cents INTEGER;
ALTER TABLE settings ADD COLUMN opening_balance_date TEXT;

-- Scenario changes that are not contracts: dated expense, salaried hours, an explicit alternative job.
CREATE TABLE scenario_change (
  id INTEGER PRIMARY KEY,
  scenario_id INTEGER NOT NULL REFERENCES scenario(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The plan as it stood when a period was first looked at ("what changed since the plan").
CREATE TABLE period_snapshot (
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  data TEXT NOT NULL,
  plan_version INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (business_id, period)
);

CREATE TRIGGER pv_worker_upd AFTER UPDATE ON worker BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_worker_ins AFTER INSERT ON worker BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
`
	},
	{
		id: 13,
		name: 'v2 team: scoped memberships, crews and shared vehicles, crew assignment, subcontract offers, labour rules, visit issues',
		sql: `
ALTER TABLE membership ADD COLUMN worker_id INTEGER REFERENCES worker(id) ON DELETE SET NULL;
ALTER TABLE membership ADD COLUMN revoked_at TEXT;
ALTER TABLE membership ADD COLUMN created_at TEXT;
UPDATE membership SET worker_id = (SELECT w.id FROM worker w WHERE w.business_id = membership.business_id AND w.is_owner = 1 ORDER BY w.id LIMIT 1) WHERE role = 'owner';

-- A crew: people who travel together in one vehicle, with a driver and a meeting point.
CREATE TABLE crew (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  vehicle_id INTEGER REFERENCES vehicle(id) ON DELETE SET NULL,
  driver_worker_id INTEGER REFERENCES worker(id) ON DELETE SET NULL,
  meeting_label TEXT,
  meeting_lat REAL,
  meeting_lng REAL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE crew_member (
  crew_id INTEGER NOT NULL REFERENCES crew(id) ON DELETE CASCADE,
  worker_id INTEGER NOT NULL REFERENCES worker(id) ON DELETE CASCADE,
  PRIMARY KEY (crew_id, worker_id)
);
ALTER TABLE contract_term ADD COLUMN crew_id INTEGER REFERENCES crew(id) ON DELETE SET NULL;
ALTER TABLE contract_term ADD COLUMN required_skill TEXT;
ALTER TABLE visit ADD COLUMN crew_id INTEGER REFERENCES crew(id) ON DELETE SET NULL;
ALTER TABLE visit ADD COLUMN issue TEXT;
ALTER TABLE visit ADD COLUMN reported_by TEXT;

-- Offers to subcontractors: a pending offer is provisional capacity, not an assignment.
CREATE TABLE offer (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  contract_id INTEGER NOT NULL REFERENCES contract(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  worker_id INTEGER NOT NULL REFERENCES worker(id) ON DELETE CASCADE,
  price_cents INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','withdrawn','superseded')),
  message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  responded_at TEXT,
  responded_by TEXT
);
CREATE INDEX offer_visit ON offer(contract_id, date);
-- at most one accepted offer per visit, whatever the timing of concurrent acceptances
CREATE UNIQUE INDEX offer_one_accepted ON offer(contract_id, date) WHERE status = 'accepted';

ALTER TABLE settings ADD COLUMN labour_rules TEXT NOT NULL DEFAULT '{"dailyMax":false,"dailyRest":false,"partTimeMin":false}';

CREATE TRIGGER pv_offer_upd AFTER UPDATE ON offer BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
CREATE TRIGGER pv_crew_upd AFTER UPDATE ON crew BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
`
	},
	{
		id: 14,
		name: 'v2 discovery: buyer contacts with provenance, suppression list, approvals, prospect next actions and dated events, grouped offers',
		sql: `
-- Public business contact points found for a buyer establishment (generic mailbox, business phone,
-- contact form). One row per channel and value, with where and when it was found.
CREATE TABLE buyer_contact (
  id INTEGER PRIMARY KEY,
  siret TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email','phone','form','website')),
  value TEXT NOT NULL,
  source TEXT NOT NULL,
  source_url TEXT,
  found_at TEXT NOT NULL DEFAULT (datetime('now')),
  branch_match TEXT NOT NULL DEFAULT 'unknown' CHECK (branch_match IN ('matched','head_office','ambiguous','unknown','wrong')),
  verification TEXT NOT NULL DEFAULT 'unverified',
  note TEXT,
  UNIQUE (siret, channel, value)
);
CREATE INDEX buyer_contact_siret ON buyer_contact(siret);
-- Discovery attempts (so a buyer is not re-fetched too often) and their outcome.
CREATE TABLE contact_lookup (
  siret TEXT PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL,
  website TEXT,
  detail TEXT
);
-- Business-level decisions: approved contact for a buyer (reused across its sites), rejected ones.
CREATE TABLE contact_decision (
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES buyer_contact(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('approved','rejected')),
  at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (business_id, contact_id)
);
-- Suppression list: an address or number that must never be used again (opposition, request).
CREATE TABLE contact_suppression (
  id INTEGER PRIMARY KEY,
  business_id INTEGER REFERENCES business(id) ON DELETE CASCADE,
  value_hash TEXT NOT NULL,
  reason TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (business_id, value_hash)
);
ALTER TABLE prospect ADD COLUMN next_action TEXT;
ALTER TABLE prospect ADD COLUMN next_action_date TEXT;
ALTER TABLE prospect ADD COLUMN website TEXT;
-- Dated events on a prospect, verified or estimated: meeting, tender, renewal, assemblée générale.
CREATE TABLE prospect_event (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  prospect_id INTEGER NOT NULL REFERENCES prospect(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  date TEXT NOT NULL,
  certainty TEXT NOT NULL CHECK (certainty IN ('verified','estimated')),
  source TEXT,
  note TEXT
);
ALTER TABLE quote ADD COLUMN bundle_key TEXT;
`
	},
	{
		id: 15,
		name: 'v3 profiles: business profile with effective-dated versions, occasional workers, switch-hidden people',
		sql: `
-- The business profile (solo, renfort, equipe) drives navigation, defaults and wording; never security.
-- status: unset (onboarding asks), proposed (inferred by this migration, the owner confirms), confirmed.
ALTER TABLE business ADD COLUMN profile TEXT CHECK (profile IS NULL OR profile IN ('solo','renfort','equipe'));
ALTER TABLE business ADD COLUMN profile_status TEXT NOT NULL DEFAULT 'unset' CHECK (profile_status IN ('unset','proposed','confirmed'));
ALTER TABLE business ADD COLUMN profile_reason TEXT;
-- Effective-dated history: figures for a date use the profile in force that day.
CREATE TABLE profile_version (
  id INTEGER PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES business(id) ON DELETE CASCADE,
  effective_from TEXT NOT NULL,
  profile TEXT NOT NULL CHECK (profile IN ('solo','renfort','equipe')),
  source TEXT NOT NULL,
  reason TEXT,
  actor TEXT,
  -- what the switch did (people archived or converted, visits reassigned), so a switch back can restore it
  resolution TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX profile_version_b ON profile_version(business_id, effective_from);
-- A person hired for occasional work (renfort), and the switch that archived a person, if any.
ALTER TABLE worker ADD COLUMN occasional INTEGER NOT NULL DEFAULT 0;
ALTER TABLE worker ADD COLUMN hidden_by_switch INTEGER REFERENCES profile_version(id) ON DELETE SET NULL;
ALTER TABLE crew ADD COLUMN hidden_by_switch INTEGER REFERENCES profile_version(id) ON DELETE SET NULL;
-- Onboarding steps skipped for later (« à compléter »), as a JSON list of step ids.
ALTER TABLE settings ADD COLUMN onboarding_todo TEXT NOT NULL DEFAULT '[]';

-- Example workspaces are fixed: 1 = owner who subcontracts (renfort), 2 = 20-person company (equipe).
UPDATE business SET profile = 'renfort', profile_status = 'confirmed', profile_reason = 'Exemple' WHERE is_demo = 1;
UPDATE business SET profile = 'equipe', profile_status = 'confirmed', profile_reason = 'Exemple' WHERE is_demo = 2;
UPDATE worker SET occasional = 1 WHERE kind = 'employee' AND business_id IN (SELECT id FROM business WHERE is_demo = 1);
INSERT INTO profile_version (business_id, effective_from, profile, source, reason)
  SELECT id, '2000-01-01', profile, 'migration', 'Espace d’exemple' FROM business WHERE is_demo IN (1, 2);
-- Real workspaces: a proposal inferred from their people, confirmed by the owner at next login.
UPDATE business SET
  profile = CASE
    WHEN (SELECT count(*) FROM worker w WHERE w.business_id = business.id AND w.active = 1 AND w.kind = 'employee') >= 2
      OR EXISTS (SELECT 1 FROM crew c WHERE c.business_id = business.id AND c.active = 1) THEN 'equipe'
    WHEN EXISTS (SELECT 1 FROM worker w WHERE w.business_id = business.id AND w.active = 1 AND w.kind IN ('employee','subcontractor')) THEN 'renfort'
    ELSE 'solo' END,
  profile_status = 'proposed',
  profile_reason = CASE
    WHEN (SELECT count(*) FROM worker w WHERE w.business_id = business.id AND w.active = 1 AND w.kind = 'employee') >= 2
      OR EXISTS (SELECT 1 FROM crew c WHERE c.business_id = business.id AND c.active = 1) THEN 'Vous avez plusieurs salariés ou des équipes enregistrés.'
    WHEN EXISTS (SELECT 1 FROM worker w WHERE w.business_id = business.id AND w.active = 1 AND w.kind IN ('employee','subcontractor')) THEN 'Vous avez un partenaire ou une personne en renfort enregistré.'
    ELSE 'Aucun salarié ni partenaire n’est enregistré : vous faites tous vos passages vous-même.' END
WHERE is_demo = 0 AND id IN (SELECT business_id FROM settings WHERE onboarded = 1);
CREATE TRIGGER pv_profile_ins AFTER INSERT ON profile_version BEGIN UPDATE business SET plan_version = plan_version + 1 WHERE id = NEW.business_id; END;
`
	},
	{
		id: 16,
		name: 'AI spend tracking: token usage and cost per call',
		sql: `
ALTER TABLE ai_log ADD COLUMN tokens_in INTEGER;
ALTER TABLE ai_log ADD COLUMN tokens_out INTEGER;
ALTER TABLE ai_log ADD COLUMN cost_microusd INTEGER NOT NULL DEFAULT 0;
CREATE INDEX ai_log_at ON ai_log(at);
`
	},
	{
		id: 17,
		name: 'modular toolkit: user-selectable enabled_tools on settings',
		sql: `
-- NULL keeps all tools active for existing and example workspaces; new workspaces choose their tools.
ALTER TABLE settings ADD COLUMN enabled_tools TEXT;
`
	}
];
