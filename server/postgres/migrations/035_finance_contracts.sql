BEGIN;
CREATE SCHEMA crm_finance;
REVOKE ALL ON SCHEMA crm_finance FROM PUBLIC;
GRANT USAGE ON SCHEMA crm_finance TO ecogrand_runtime;
CREATE TABLE crm_finance.accounts (
  company_id uuid NOT NULL REFERENCES crm_access.companies(id),
  id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  kind text NOT NULL CHECK (kind IN ('cash','bank','card')),
  opening_cents bigint NOT NULL CHECK (opening_cents BETWEEN 0 AND 9007199254740991),
  opening_on date NOT NULL,
  actor_id uuid NOT NULL REFERENCES crm_access.users(id),
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (company_id,id)
);
CREATE TABLE crm_finance.contracts (
  company_id uuid NOT NULL,
  id uuid NOT NULL,
  job_id text NOT NULL,
  agreed_cents bigint NOT NULL CHECK (agreed_cents BETWEEN 0 AND 9007199254740991),
  accepted_on date NOT NULL,
  due_on date,
  CHECK (due_on IS NULL OR due_on >= accepted_on),
  actor_id uuid NOT NULL REFERENCES crm_access.users(id),
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (company_id,id),
  UNIQUE (company_id,job_id),
  FOREIGN KEY (company_id,job_id) REFERENCES crm_entries.jobs(company_id,opportunity_id)
);
CREATE TABLE crm_finance.changes (
  company_id uuid NOT NULL,
  contract_id uuid NOT NULL,
  id uuid NOT NULL,
  position integer NOT NULL CHECK (position > 0),
  kind text NOT NULL,
  cents bigint CHECK (cents BETWEEN 0 AND 9007199254740991),
  target_id uuid,
  account_id uuid,
  effective_on date NOT NULL,
  note text,
  actor_id uuid NOT NULL REFERENCES crm_access.users(id),
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (company_id,contract_id,id),
  UNIQUE (company_id,id),
  UNIQUE (company_id,contract_id,position),
  FOREIGN KEY (company_id,contract_id) REFERENCES crm_finance.contracts(company_id,id),
  FOREIGN KEY (company_id,contract_id,target_id) REFERENCES crm_finance.changes(company_id,contract_id,id),
  FOREIGN KEY (company_id,account_id) REFERENCES crm_finance.accounts(company_id,id),
  CHECK (
    (kind='payment' AND cents > 0 AND cents IS NOT NULL AND target_id IS NULL AND account_id IS NOT NULL) OR
    (kind='refund' AND cents > 0 AND cents IS NOT NULL AND target_id IS NOT NULL AND account_id IS NOT NULL) OR
    (kind='writeoff' AND cents IS NOT NULL AND cents > 0 AND target_id IS NULL AND account_id IS NULL AND nullif(btrim(note),'') IS NOT NULL) OR
    (kind='amend' AND cents IS NOT NULL AND target_id IS NULL AND account_id IS NULL AND nullif(btrim(note),'') IS NOT NULL) OR
    (kind='reverse' AND cents IS NULL AND target_id IS NOT NULL AND nullif(btrim(note),'') IS NOT NULL) OR
    (kind='cancel' AND cents IS NULL AND target_id IS NULL AND account_id IS NULL AND nullif(btrim(note),'') IS NOT NULL)
  )
);
DO $policies$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounts','contracts','changes'] LOOP
    EXECUTE format('ALTER TABLE crm_finance.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE crm_finance.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY owner_scope ON crm_finance.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'' AND actor_id = (SELECT user_id FROM crm_access.identities WHERE issuer = current_setting(''crm.identity_issuer'',true) AND subject = current_setting(''crm.identity_subject'',true)))',t);
  END LOOP;
END
$policies$;
REVOKE ALL ON ALL TABLES IN SCHEMA crm_finance FROM PUBLIC;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA crm_finance TO ecogrand_runtime;
COMMIT;
