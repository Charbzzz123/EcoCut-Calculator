BEGIN;
CREATE TABLE crm_finance.expense_categories (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), id uuid NOT NULL,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 100),
 actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 PRIMARY KEY(company_id,id)
);
CREATE UNIQUE INDEX expense_category_name ON crm_finance.expense_categories(company_id,lower(btrim(name)));
CREATE TABLE crm_finance.bills (
 company_id uuid NOT NULL, id uuid NOT NULL, category_id uuid NOT NULL,
 supplier text NOT NULL CHECK(length(btrim(supplier)) BETWEEN 1 AND 150),
 reference text CHECK(length(btrim(reference)) BETWEEN 1 AND 100),
 description text NOT NULL CHECK(length(btrim(description)) BETWEEN 1 AND 300),
 due_on date NOT NULL, cents bigint NOT NULL CHECK(cents BETWEEN 1 AND 9007199254740991),
 job_id text, asset_id uuid,
 provider text CHECK(provider IN ('quo','email','places','entra','hosting')),
 invoice text, estimate_cents bigint CHECK(estimate_cents BETWEEN 0 AND 9007199254740991),
 actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,id),
 FOREIGN KEY(company_id,category_id) REFERENCES crm_finance.expense_categories(company_id,id),
 FOREIGN KEY(company_id,job_id) REFERENCES crm_entries.jobs(company_id,opportunity_id),
 FOREIGN KEY(company_id,asset_id) REFERENCES crm_inventory.items(company_id,id),
 CHECK((provider IS NULL AND invoice IS NULL AND estimate_cents IS NULL) OR
       (provider IS NOT NULL AND invoice IS NOT NULL AND length(btrim(invoice)) BETWEEN 1 AND 100))
);
CREATE UNIQUE INDEX bill_supplier_reference ON crm_finance.bills(company_id,lower(btrim(supplier)),lower(btrim(reference))) WHERE reference IS NOT NULL;
CREATE UNIQUE INDEX bill_provider_invoice ON crm_finance.bills(company_id,provider,lower(btrim(invoice))) WHERE provider IS NOT NULL;
CREATE TABLE crm_finance.bill_settlements (
 company_id uuid NOT NULL, id uuid NOT NULL, bill_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('payment','reversal')),
 cents bigint NOT NULL CHECK(cents BETWEEN 1 AND 9007199254740991),
 account_id uuid NOT NULL, target_id uuid, effective_on date NOT NULL, note text,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,id), UNIQUE(company_id,bill_id,id),
 FOREIGN KEY(company_id,bill_id) REFERENCES crm_finance.bills(company_id,id),
 FOREIGN KEY(company_id,account_id) REFERENCES crm_finance.accounts(company_id,id),
 FOREIGN KEY(company_id,bill_id,target_id) REFERENCES crm_finance.bill_settlements(company_id,bill_id,id),
 CHECK((kind='payment' AND target_id IS NULL) OR
       (kind='reversal' AND target_id IS NOT NULL AND note IS NOT NULL AND length(btrim(note)) BETWEEN 1 AND 1000))
);
CREATE UNIQUE INDEX bill_single_reversal ON crm_finance.bill_settlements(company_id,target_id) WHERE kind='reversal';
CREATE TABLE crm_finance.expense_commands (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), id uuid NOT NULL,
 command jsonb NOT NULL, result jsonb NOT NULL,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 PRIMARY KEY(company_id,id)
);
DO $policies$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['expense_categories','bills','bill_settlements','expense_commands'] LOOP
  EXECUTE format('ALTER TABLE crm_finance.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE crm_finance.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY owner_scope ON crm_finance.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'' AND actor_id = (SELECT user_id FROM crm_access.identities WHERE issuer=current_setting(''crm.identity_issuer'',true) AND subject=current_setting(''crm.identity_subject'',true)))',t);
  EXECUTE format('GRANT SELECT, INSERT ON crm_finance.%I TO ecogrand_runtime',t);
 END LOOP;
END
$policies$;
COMMIT;
