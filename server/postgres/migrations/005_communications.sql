BEGIN;

CREATE SCHEMA crm_communications;
REVOKE ALL ON SCHEMA crm_communications FROM PUBLIC;
GRANT USAGE ON SCHEMA crm_communications TO ecogrand_entries_import, ecogrand_access_admin;

CREATE TABLE crm_communications.sources (
  company_id uuid PRIMARY KEY REFERENCES crm_entries.sources (company_id),
  quo_key text UNIQUE CHECK (quo_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  hostinger_key text UNIQUE CHECK (hostinger_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  snapshot_sha256 text NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$')
);

CREATE TABLE crm_communications.records (
  company_id uuid NOT NULL REFERENCES crm_communications.sources (company_id),
  kind text NOT NULL CHECK (kind IN (
    'conversation', 'message', 'client_link', 'cursor', 'webhook_event', 'read_marker',
    'contact', 'phone_lookup', 'monthly_usage', 'campaign', 'campaign_audit',
    'campaign_event', 'suppression'
  )),
  legacy_key text NOT NULL CHECK (legacy_key <> ''),
  client_key text,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  PRIMARY KEY (company_id, kind, legacy_key),
  FOREIGN KEY (company_id, client_key) REFERENCES crm_entries.clients (company_id, legacy_key),
  CHECK ((kind = 'client_link') = (client_key IS NOT NULL))
);

-- The archive has no runnable queue or dispatch status.
CREATE TABLE crm_communications.held_dispatches (
  company_id uuid NOT NULL REFERENCES crm_communications.sources (company_id),
  campaign_id text NOT NULL CHECK (campaign_id <> ''),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  PRIMARY KEY (company_id, campaign_id)
);

CREATE TABLE crm_communications.imports (
  company_id uuid PRIMARY KEY REFERENCES crm_communications.sources (company_id),
  snapshot_sha256 text NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

DO $policies$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['sources', 'records', 'held_dispatches', 'imports']
  LOOP
    EXECUTE format('ALTER TABLE crm_communications.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE crm_communications.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY company_import ON crm_communications.%I TO ecogrand_entries_import
       USING (company_id = crm_access.current_company_id())', table_name);
  END LOOP;
END
$policies$;

CREATE POLICY source_admin ON crm_communications.sources TO ecogrand_access_admin USING (true);
GRANT SELECT, INSERT ON crm_communications.sources TO ecogrand_access_admin;
GRANT SELECT ON ALL TABLES IN SCHEMA crm_communications TO ecogrand_entries_import;
GRANT INSERT ON crm_communications.records, crm_communications.held_dispatches,
  crm_communications.imports TO ecogrand_entries_import;

COMMIT;
