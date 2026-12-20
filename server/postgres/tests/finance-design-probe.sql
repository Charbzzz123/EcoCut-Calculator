-- Disposable design probe only. Never apply to a deployed database.
BEGIN;
CREATE SCHEMA finance_design_probe;
CREATE TABLE finance_design_probe.accounts (
  company_id uuid NOT NULL REFERENCES crm_access.companies(id),
  id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('cash','bank','card')),
  opening_date date NOT NULL,
  opening_cents bigint NOT NULL,
  PRIMARY KEY (company_id,id)
);
CREATE TABLE finance_design_probe.transfers (
  company_id uuid NOT NULL,
  id text NOT NULL,
  from_account text NOT NULL,
  to_account text NOT NULL,
  cents bigint NOT NULL CHECK (cents > 0),
  effective_date date NOT NULL,
  PRIMARY KEY (company_id,id),
  CHECK (from_account <> to_account),
  FOREIGN KEY (company_id,from_account) REFERENCES finance_design_probe.accounts(company_id,id),
  FOREIGN KEY (company_id,to_account) REFERENCES finance_design_probe.accounts(company_id,id)
);
CREATE TABLE finance_design_probe.bills (
  company_id uuid NOT NULL REFERENCES crm_access.companies(id),
  id text NOT NULL,
  supplier text NOT NULL,
  reference text,
  PRIMARY KEY (company_id,id)
);
CREATE UNIQUE INDEX supplier_reference ON finance_design_probe.bills
  (company_id,supplier,lower(btrim(reference))) WHERE nullif(btrim(reference),'') IS NOT NULL;
CREATE TABLE finance_design_probe.categories (
  company_id uuid NOT NULL REFERENCES crm_access.companies(id),
  id text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (company_id,id)
);
CREATE TABLE finance_design_probe.assets (
  company_id uuid NOT NULL,
  id text NOT NULL,
  category_id text NOT NULL,
  PRIMARY KEY (company_id,id),
  FOREIGN KEY (company_id,category_id) REFERENCES finance_design_probe.categories(company_id,id)
);
DO $policies$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounts','transfers','bills','categories','assets'] LOOP
    EXECUTE format('ALTER TABLE finance_design_probe.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE finance_design_probe.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY owner_scope ON finance_design_probe.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'')',t);
  END LOOP;
END
$policies$;
REVOKE ALL ON SCHEMA finance_design_probe FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA finance_design_probe FROM PUBLIC;
GRANT USAGE ON SCHEMA finance_design_probe TO ecogrand_runtime;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA finance_design_probe TO ecogrand_runtime;
COMMIT;
