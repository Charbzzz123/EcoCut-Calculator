BEGIN;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ecogrand_usage_import') THEN
    CREATE ROLE ecogrand_usage_import NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT FROM pg_roles AS r
    WHERE r.rolname = 'ecogrand_usage_import'
      AND (
        r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication
        OR r.rolbypassrls OR EXISTS (SELECT FROM pg_auth_members AS m WHERE m.member = r.oid)
      )
  ) THEN
    RAISE EXCEPTION 'Unsafe privileges on ecogrand_usage_import';
  END IF;
END
$roles$;

CREATE SCHEMA crm_usage;
REVOKE ALL ON SCHEMA crm_usage FROM PUBLIC;
GRANT USAGE ON SCHEMA crm_usage TO ecogrand_runtime, ecogrand_access_admin, ecogrand_usage_import;
GRANT USAGE ON SCHEMA crm_access TO ecogrand_usage_import;
GRANT EXECUTE ON FUNCTION crm_access.current_company_id() TO ecogrand_usage_import;

CREATE TABLE crm_usage.address_accounts (
  company_id uuid NOT NULL REFERENCES crm_access.companies (id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider = 'google'),
  account_key text NOT NULL CHECK (account_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  legacy_source_id text UNIQUE CHECK (legacy_source_id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  PRIMARY KEY (company_id, id),
  UNIQUE (provider, account_key)
);

CREATE TABLE crm_usage.address_monthly (
  company_id uuid NOT NULL,
  account_id uuid NOT NULL,
  month_key text NOT NULL CHECK (month_key ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'),
  metric text NOT NULL CHECK (metric IN ('autocomplete_requests', 'place_details_requests')),
  count bigint NOT NULL CHECK (count BETWEEN 0 AND 9007199254740991),
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (company_id, account_id, month_key, metric),
  FOREIGN KEY (company_id, account_id) REFERENCES crm_usage.address_accounts (company_id, id)
);

CREATE TABLE crm_usage.address_imports (
  company_id uuid NOT NULL,
  account_id uuid NOT NULL,
  snapshot_sha256 text NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  rows_sha256 text NOT NULL CHECK (rows_sha256 ~ '^[0-9a-f]{64}$'),
  row_count integer NOT NULL CHECK (row_count >= 0),
  imported_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (company_id, account_id),
  FOREIGN KEY (company_id, account_id) REFERENCES crm_usage.address_accounts (company_id, id)
);

ALTER TABLE crm_usage.address_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_usage.address_accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE crm_usage.address_monthly ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_usage.address_monthly FORCE ROW LEVEL SECURITY;
ALTER TABLE crm_usage.address_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_usage.address_imports FORCE ROW LEVEL SECURITY;

CREATE POLICY address_account_runtime ON crm_usage.address_accounts FOR SELECT TO ecogrand_runtime
USING (crm_access.active_company_role(company_id) IS NOT NULL);
CREATE POLICY address_monthly_runtime ON crm_usage.address_monthly FOR SELECT TO ecogrand_runtime
USING (crm_access.active_company_role(company_id) IS NOT NULL);
CREATE POLICY address_account_admin ON crm_usage.address_accounts TO ecogrand_access_admin
USING (true);
CREATE POLICY address_account_import ON crm_usage.address_accounts FOR SELECT TO ecogrand_usage_import
USING (company_id = crm_access.current_company_id());
CREATE POLICY address_monthly_import ON crm_usage.address_monthly TO ecogrand_usage_import
USING (company_id = crm_access.current_company_id());
CREATE POLICY address_ledger_import ON crm_usage.address_imports TO ecogrand_usage_import
USING (company_id = crm_access.current_company_id());

REVOKE ALL ON ALL TABLES IN SCHEMA crm_usage FROM PUBLIC;
GRANT SELECT ON crm_usage.address_accounts, crm_usage.address_monthly TO ecogrand_runtime;
GRANT SELECT, INSERT ON crm_usage.address_accounts TO ecogrand_access_admin;
GRANT SELECT ON ALL TABLES IN SCHEMA crm_usage TO ecogrand_usage_import;
GRANT INSERT ON crm_usage.address_monthly, crm_usage.address_imports TO ecogrand_usage_import;

COMMIT;
