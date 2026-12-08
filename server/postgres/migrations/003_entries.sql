BEGIN;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ecogrand_entries_import') THEN
    CREATE ROLE ecogrand_entries_import NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT FROM pg_roles AS r WHERE r.rolname = 'ecogrand_entries_import'
    AND (r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication
      OR r.rolbypassrls OR EXISTS (SELECT FROM pg_auth_members AS m WHERE m.member = r.oid))
  ) THEN
    RAISE EXCEPTION 'Unsafe privileges on ecogrand_entries_import';
  END IF;
END
$roles$;

CREATE SCHEMA crm_entries;
REVOKE ALL ON SCHEMA crm_entries FROM PUBLIC;
GRANT USAGE ON SCHEMA crm_entries TO ecogrand_entries_import, ecogrand_access_admin;
GRANT USAGE ON SCHEMA crm_access TO ecogrand_entries_import;
GRANT EXECUTE ON FUNCTION crm_access.current_company_id() TO ecogrand_entries_import;

CREATE TABLE crm_entries.sources (
  company_id uuid PRIMARY KEY REFERENCES crm_access.companies (id),
  source_id text NOT NULL UNIQUE CHECK (source_id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  snapshot_sha256 text NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$')
);

CREATE TABLE crm_entries.clients (
  company_id uuid NOT NULL REFERENCES crm_entries.sources (company_id),
  id text NOT NULL CHECK (id ~ '^[0-9a-f]{64}$'),
  legacy_key text NOT NULL,
  contact jsonb NOT NULL CHECK (jsonb_typeof(contact) = 'object'),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, legacy_key)
);

CREATE TABLE crm_entries.opportunities (
  company_id uuid NOT NULL,
  id text NOT NULL CHECK (id <> ''),
  client_id text NOT NULL,
  sales_status text NOT NULL CHECK (sales_status IN ('open', 'accepted', 'not-proceeding')),
  created_at timestamptz NOT NULL,
  status_changed_at timestamptz NOT NULL,
  accepted_at timestamptz,
  legacy_entry jsonb NOT NULL CHECK (jsonb_typeof(legacy_entry) = 'object'),
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, client_id) REFERENCES crm_entries.clients (company_id, id),
  CHECK (sales_status = 'accepted' OR accepted_at IS NULL)
);

CREATE INDEX opportunities_client ON crm_entries.opportunities (company_id, client_id);

CREATE TABLE crm_entries.jobs (
  company_id uuid NOT NULL,
  opportunity_id text NOT NULL,
  calendar jsonb CHECK (jsonb_typeof(calendar) = 'object'),
  execution jsonb CHECK (jsonb_typeof(execution) = 'object'),
  PRIMARY KEY (company_id, opportunity_id),
  FOREIGN KEY (company_id, opportunity_id) REFERENCES crm_entries.opportunities (company_id, id)
);

CREATE TABLE crm_entries.imports (
  company_id uuid PRIMARY KEY REFERENCES crm_entries.sources (company_id),
  snapshot_sha256 text NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

DO $policies$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['sources', 'clients', 'opportunities', 'jobs', 'imports']
  LOOP
    EXECUTE format('ALTER TABLE crm_entries.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE crm_entries.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY company_import ON crm_entries.%I TO ecogrand_entries_import
       USING (company_id = crm_access.current_company_id())', table_name);
  END LOOP;
END
$policies$;

CREATE POLICY source_admin ON crm_entries.sources TO ecogrand_access_admin USING (true);
GRANT SELECT, INSERT ON crm_entries.sources TO ecogrand_access_admin;
GRANT SELECT ON ALL TABLES IN SCHEMA crm_entries TO ecogrand_entries_import;
GRANT INSERT ON crm_entries.clients, crm_entries.opportunities, crm_entries.jobs, crm_entries.imports
  TO ecogrand_entries_import;

COMMIT;
