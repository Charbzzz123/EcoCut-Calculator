BEGIN;
ALTER TABLE crm_finance.bill_settlements ADD COLUMN method text CHECK(method IN ('cash','e-transfer','card','cheque','other'));
CREATE TABLE crm_finance.cash_movements (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('transfer','funding','withdrawal','variance','reversal')),
 target_id uuid, from_account uuid, to_account uuid, cents bigint NOT NULL CHECK(cents BETWEEN 1 AND 9007199254740991),
 effective_on date NOT NULL, note text NOT NULL CHECK(length(btrim(note)) BETWEEN 1 AND 1000),
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,id),
 FOREIGN KEY(company_id,target_id) REFERENCES crm_finance.cash_movements(company_id,id),
 FOREIGN KEY(company_id,from_account) REFERENCES crm_finance.accounts(company_id,id),
 FOREIGN KEY(company_id,to_account) REFERENCES crm_finance.accounts(company_id,id),
 CHECK((kind='transfer' AND from_account IS NOT NULL AND to_account IS NOT NULL AND from_account<>to_account)
 OR (kind='funding' AND from_account IS NULL AND to_account IS NOT NULL)
 OR (kind='withdrawal' AND from_account IS NOT NULL AND to_account IS NULL)
 OR (kind IN ('variance','reversal') AND (from_account IS NOT NULL OR to_account IS NOT NULL) AND (from_account IS NULL OR to_account IS NULL OR from_account<>to_account))),
 CHECK((kind='reversal' AND target_id IS NOT NULL) OR (kind<>'reversal' AND target_id IS NULL))
);
CREATE UNIQUE INDEX cash_single_reversal ON crm_finance.cash_movements(company_id,target_id) WHERE kind='reversal';
CREATE TABLE crm_finance.cash_counts (
 company_id uuid NOT NULL, id uuid NOT NULL, account_id uuid NOT NULL, counted_on date NOT NULL,
 expected_cents bigint NOT NULL, counted_cents bigint NOT NULL CHECK(counted_cents BETWEEN 0 AND 9007199254740991),
 movement_id uuid, note text, actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,id), UNIQUE(company_id,account_id,counted_on),
 FOREIGN KEY(company_id,account_id) REFERENCES crm_finance.accounts(company_id,id),
 FOREIGN KEY(company_id,movement_id) REFERENCES crm_finance.cash_movements(company_id,id)
);
CREATE TABLE crm_finance.payment_tenders (
 company_id uuid NOT NULL, change_id uuid NOT NULL,
 method text NOT NULL CHECK(method IN ('cash','e-transfer','card','cheque','other')),
 actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 PRIMARY KEY(company_id,change_id),
 FOREIGN KEY(company_id,change_id) REFERENCES crm_finance.changes(company_id,id)
);
CREATE TABLE crm_finance.cash_commands (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), id uuid NOT NULL,
 command jsonb NOT NULL, result jsonb NOT NULL, actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 PRIMARY KEY(company_id,id)
);
DO $policies$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['cash_movements','cash_counts','payment_tenders','cash_commands'] LOOP
  EXECUTE format('ALTER TABLE crm_finance.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE crm_finance.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY owner_scope ON crm_finance.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'' AND actor_id = (SELECT user_id FROM crm_access.identities WHERE issuer=current_setting(''crm.identity_issuer'',true) AND subject=current_setting(''crm.identity_subject'',true)))',t);
  EXECUTE format('GRANT SELECT, INSERT ON crm_finance.%I TO ecogrand_runtime',t);
 END LOOP;
END
$policies$;
CREATE FUNCTION crm_finance.guard_counted_period() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE acct uuid; day date;
BEGIN
 IF TG_TABLE_NAME='changes' THEN
  acct:=NEW.account_id; day:=NEW.effective_on;
 ELSIF TG_TABLE_NAME='bill_settlements' THEN
  acct:=NEW.account_id; day:=NEW.effective_on;
 ELSE
  day:=NEW.effective_on;
  IF EXISTS(SELECT 1 FROM crm_finance.cash_counts WHERE company_id=NEW.company_id
   AND account_id IN (NEW.from_account,NEW.to_account) AND counted_on>=day) THEN
   RAISE EXCEPTION 'Cash period already counted' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF acct IS NOT NULL AND EXISTS(SELECT 1 FROM crm_finance.cash_counts
  WHERE company_id=NEW.company_id AND account_id=acct AND counted_on>=day) THEN
  RAISE EXCEPTION 'Cash period already counted' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END
$fn$;
CREATE TRIGGER counted_changes BEFORE INSERT ON crm_finance.changes FOR EACH ROW EXECUTE FUNCTION crm_finance.guard_counted_period();
CREATE TRIGGER counted_settlements BEFORE INSERT ON crm_finance.bill_settlements FOR EACH ROW EXECUTE FUNCTION crm_finance.guard_counted_period();
CREATE TRIGGER counted_movements BEFORE INSERT ON crm_finance.cash_movements FOR EACH ROW EXECUTE FUNCTION crm_finance.guard_counted_period();
CREATE VIEW crm_finance.cash_ledger WITH (security_invoker=true) AS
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
 FROM crm_finance.cash_movements WHERE to_account IS NOT NULL;
REVOKE ALL ON FUNCTION crm_finance.guard_counted_period() FROM PUBLIC;
REVOKE ALL ON crm_finance.cash_ledger FROM PUBLIC;
GRANT SELECT ON crm_finance.cash_ledger TO ecogrand_runtime;
COMMIT;
