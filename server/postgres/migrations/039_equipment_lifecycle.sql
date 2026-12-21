BEGIN;
CREATE TABLE crm_inventory.asset_cost_links (
 company_id uuid NOT NULL, expense_id uuid NOT NULL, item_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 PRIMARY KEY(company_id,expense_id,item_id), UNIQUE(company_id,item_id,expense_id),
 FOREIGN KEY(company_id,expense_id) REFERENCES crm_finance.bills(company_id,id),
 FOREIGN KEY(company_id,item_id) REFERENCES crm_inventory.items(company_id,id)
);
CREATE TABLE crm_inventory.asset_work (
 company_id uuid NOT NULL, id uuid NOT NULL, item_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('purchase','repair','service')),
 worked_on date NOT NULL, completed_on date, next_due date, downtime_start date, downtime_end date,
 description text NOT NULL CHECK(length(btrim(description)) BETWEEN 1 AND 500), expense_id uuid,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,id), FOREIGN KEY(company_id,item_id) REFERENCES crm_inventory.items(company_id,id),
 FOREIGN KEY(company_id,item_id,expense_id) REFERENCES crm_inventory.asset_cost_links(company_id,item_id,expense_id),
 CHECK(completed_on IS NULL OR completed_on>=worked_on),
 CHECK(downtime_end IS NULL OR (downtime_start IS NOT NULL AND downtime_end>=downtime_start)),
 CHECK(kind<>'purchase' OR expense_id IS NOT NULL)
);
CREATE TABLE crm_inventory.work_completions (
 company_id uuid NOT NULL,id uuid NOT NULL,work_id uuid NOT NULL,completed_on date NOT NULL,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id),PRIMARY KEY(company_id,id),UNIQUE(company_id,work_id),
 FOREIGN KEY(company_id,work_id) REFERENCES crm_inventory.asset_work(company_id,id)
);
CREATE TABLE crm_inventory.work_reversals (
 company_id uuid NOT NULL, id uuid NOT NULL, work_id uuid NOT NULL, effective_on date NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000), actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 PRIMARY KEY(company_id,id), UNIQUE(company_id,work_id),
 FOREIGN KEY(company_id,work_id) REFERENCES crm_inventory.asset_work(company_id,id)
);
CREATE TABLE crm_inventory.asset_sales (
 company_id uuid NOT NULL, id uuid NOT NULL, item_id uuid NOT NULL, sold_on date NOT NULL,
 cents bigint NOT NULL CHECK(cents BETWEEN 1 AND 9007199254740991), reference text NOT NULL CHECK(length(btrim(reference)) BETWEEN 1 AND 100),
 prior_status text NOT NULL CHECK(prior_status IN ('active','out-of-service','retired')),
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,id), FOREIGN KEY(company_id,item_id) REFERENCES crm_inventory.items(company_id,id)
);
CREATE TABLE crm_inventory.sale_cancellations (
 company_id uuid NOT NULL, id uuid NOT NULL, sale_id uuid NOT NULL, effective_on date NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000), actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 PRIMARY KEY(company_id,id), UNIQUE(company_id,sale_id),
 FOREIGN KEY(company_id,sale_id) REFERENCES crm_inventory.asset_sales(company_id,id)
);
CREATE TABLE crm_inventory.sale_receipts (
 company_id uuid NOT NULL, id uuid NOT NULL, sale_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('receipt','reversal')),
 cents bigint NOT NULL CHECK(cents BETWEEN 1 AND 9007199254740991), account_id uuid NOT NULL, target_id uuid,
 effective_on date NOT NULL, method text CHECK(method IN ('cash','e-transfer','card','cheque','other')), note text,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,id), UNIQUE(company_id,sale_id,id),
 FOREIGN KEY(company_id,sale_id) REFERENCES crm_inventory.asset_sales(company_id,id),
 FOREIGN KEY(company_id,account_id) REFERENCES crm_finance.accounts(company_id,id),
 FOREIGN KEY(company_id,sale_id,target_id) REFERENCES crm_inventory.sale_receipts(company_id,sale_id,id),
 CHECK((kind='receipt' AND target_id IS NULL) OR (kind='reversal' AND target_id IS NOT NULL AND nullif(btrim(note),'') IS NOT NULL))
);
CREATE UNIQUE INDEX sale_receipt_reversal ON crm_inventory.sale_receipts(company_id,target_id) WHERE kind='reversal';
CREATE TABLE crm_inventory.asset_commands (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), id uuid NOT NULL, command jsonb NOT NULL, result jsonb NOT NULL,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), PRIMARY KEY(company_id,id)
);
DO $policies$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['asset_cost_links','asset_work','work_completions','work_reversals','asset_sales','sale_cancellations','sale_receipts','asset_commands'] LOOP
  EXECUTE format('ALTER TABLE crm_inventory.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE crm_inventory.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY owner_scope ON crm_inventory.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'' AND actor_id = (SELECT user_id FROM crm_access.identities WHERE issuer=current_setting(''crm.identity_issuer'',true) AND subject=current_setting(''crm.identity_subject'',true)))',t);
  EXECUTE format('GRANT SELECT, INSERT ON crm_inventory.%I TO ecogrand_runtime',t);
 END LOOP;
END
$policies$;
CREATE FUNCTION crm_inventory.guard_sale_count() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 IF EXISTS(SELECT 1 FROM crm_finance.cash_counts WHERE company_id=NEW.company_id AND account_id=NEW.account_id AND counted_on>=NEW.effective_on) THEN
  RAISE EXCEPTION 'Cash period already counted' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END
$fn$;
CREATE TRIGGER counted_sale_receipt BEFORE INSERT ON crm_inventory.sale_receipts FOR EACH ROW EXECUTE FUNCTION crm_inventory.guard_sale_count();
REVOKE ALL ON FUNCTION crm_inventory.guard_sale_count() FROM PUBLIC;
CREATE OR REPLACE VIEW crm_finance.cash_ledger WITH (security_invoker=true) AS
 SELECT x.company_id,x.id::text AS id,x.contract_id,x.job_id,x.effective_on,x.account_id,
  CASE WHEN x.kind='payment' THEN x.cents WHEN x.kind='refund' THEN -x.cents
   WHEN target.kind='payment' THEN -target.cents ELSE target.cents END AS cents,
  CASE WHEN x.kind='reverse' THEN 'contract reversal' ELSE x.kind END AS source,t.method
 FROM (SELECT c.*,f.job_id FROM crm_finance.changes c JOIN crm_finance.contracts f
  ON (f.company_id,f.id)=(c.company_id,c.contract_id)) x
 LEFT JOIN crm_finance.changes target ON (target.company_id,target.contract_id,target.id)=(x.company_id,x.contract_id,x.target_id)
 LEFT JOIN crm_finance.payment_tenders t ON (t.company_id,t.change_id)=(x.company_id,CASE WHEN x.kind='reverse' THEN x.target_id ELSE x.id END)
 WHERE x.kind IN ('payment','refund') OR (x.kind='reverse' AND target.kind IN ('payment','refund'))
 UNION ALL
 SELECT b.company_id,b.id::text,NULL::uuid,NULL::text,b.effective_on,b.account_id,
  CASE b.kind WHEN 'payment' THEN -b.cents ELSE b.cents END,'supplier '||b.kind,coalesce(b.method,original.method)
 FROM crm_finance.bill_settlements b LEFT JOIN crm_finance.bill_settlements original ON (original.company_id,original.bill_id,original.id)=(b.company_id,b.bill_id,b.target_id)
 UNION ALL
 SELECT company_id,id::text||':out',NULL::uuid,NULL::text,effective_on,from_account,-cents,kind,NULL::text
 FROM crm_finance.cash_movements WHERE from_account IS NOT NULL
 UNION ALL
 SELECT company_id,id::text||':in',NULL::uuid,NULL::text,effective_on,to_account,cents,kind,NULL::text
 FROM crm_finance.cash_movements WHERE to_account IS NOT NULL
 UNION ALL
 SELECT r.company_id,r.id::text,NULL::uuid,NULL::text,r.effective_on,r.account_id,
  CASE r.kind WHEN 'receipt' THEN r.cents ELSE -r.cents END,'equipment sale '||r.kind,coalesce(r.method,t.method)
 FROM crm_inventory.sale_receipts r LEFT JOIN crm_inventory.sale_receipts t
 ON (t.company_id,t.sale_id,t.id)=(r.company_id,r.sale_id,r.target_id);
COMMIT;
