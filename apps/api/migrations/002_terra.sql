-- TERRA domain tables (blueprint 03 section 5) on PostGIS, with tenant_id / created_by / updated_at / soft delete where rows belong
-- to a customer. Datasets, regions and region metrics are shared reference data; scenarios and their risk scores are per tenant,
-- except the three built-in scenario families (tenant_id NULL), which everyone can read.
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE datasets (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  variable TEXT NOT NULL,
  units TEXT,
  temporal_resolution TEXT,
  spatial_resolution TEXT,
  source TEXT,
  version TEXT,
  object_store_uri TEXT,
  metadata JSONB
);

CREATE TABLE regions (
  id UUID PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,                 -- (+) stable public id, e.g. "miami"
  name TEXT NOT NULL,
  region_type TEXT,
  geom GEOMETRY(MULTIPOLYGON, 4326),
  centroid GEOGRAPHY(POINT, 4326)            -- (+)
);
CREATE INDEX regions_geom ON regions USING GIST (geom);

CREATE TABLE region_metrics (
  region_id UUID REFERENCES regions(id),
  dataset_id UUID REFERENCES datasets(id),
  ts TIMESTAMPTZ NOT NULL,
  value DOUBLE PRECISION,
  percentile DOUBLE PRECISION,
  anomaly DOUBLE PRECISION,
  PRIMARY KEY (region_id, dataset_id, ts)
);

CREATE TABLE scenarios (
  id UUID PRIMARY KEY,
  tenant_id UUID REFERENCES organizations(id),   -- (+) NULL = built-in family
  name TEXT,
  scenario_family TEXT CHECK (scenario_family IN ('low', 'middle', 'high')),
  parameters JSONB,
  version TEXT NOT NULL,                         -- (+) generator + model version the numbers came from
  result_sha256 TEXT,                            -- (+) hash of the computed risk rows: same inputs, same hash
  created_by UUID,
  created_by_label TEXT,
  updated_at TIMESTAMPTZ DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE risk_scores (
  region_id UUID REFERENCES regions(id),
  risk_type TEXT,
  horizon_year INT,
  scenario_id UUID REFERENCES scenarios(id),
  tenant_id UUID REFERENCES organizations(id),   -- (+) copied from the scenario, for row-level security
  score DOUBLE PRECISION,
  confidence_low DOUBLE PRECISION,
  confidence_high DOUBLE PRECISION,
  metadata JSONB,                                -- (+) mean, low, high, baseline (and the generator's truth, labelled)
  PRIMARY KEY (region_id, risk_type, horizon_year, scenario_id)
);

CREATE TABLE client_telemetry (id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ DEFAULT now(), sample JSONB NOT NULL);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'terra_app') THEN CREATE ROLE terra_app LOGIN PASSWORD 'app-dev-only'; END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO terra_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO terra_app;
REVOKE UPDATE, DELETE ON audit_log FROM terra_app;
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['audit_log', 'idempotency_keys'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant'', true), '''')::uuid)', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['scenarios', 'risk_scores'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_read ON %I FOR SELECT USING (tenant_id IS NULL OR tenant_id = NULLIF(current_setting(''app.tenant'', true), '''')::uuid)', t);
    EXECUTE format('CREATE POLICY tenant_write ON %I FOR INSERT WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant'', true), '''')::uuid)', t);
  END LOOP;
END $$;
