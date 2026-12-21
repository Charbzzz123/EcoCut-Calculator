BEGIN;
CREATE TABLE crm_inventory.stock_units (
 company_id uuid NOT NULL, item_id uuid NOT NULL, unit text NOT NULL CHECK(length(btrim(unit)) BETWEEN 1 AND 30),
 minimum bigint NOT NULL CHECK(minimum BETWEEN 0 AND 1000000000), actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 PRIMARY KEY(company_id,item_id), FOREIGN KEY(company_id,item_id) REFERENCES crm_inventory.items(company_id,id)
);
CREATE TABLE crm_inventory.stock_movements (
 company_id uuid NOT NULL, id uuid NOT NULL, item_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('opening','receipt','use','return','adjustment','reversal')),
 delta bigint NOT NULL CHECK(delta BETWEEN -1000000000 AND 1000000000 AND (delta<>0 OR kind='opening')),
 effective_on date NOT NULL, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 job_id text, repair_id uuid, expense_id uuid, target_id uuid,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,id), UNIQUE(company_id,item_id,id),
 FOREIGN KEY(company_id,item_id) REFERENCES crm_inventory.stock_units(company_id,item_id),
 FOREIGN KEY(company_id,job_id) REFERENCES crm_entries.jobs(company_id,opportunity_id),
 FOREIGN KEY(company_id,repair_id) REFERENCES crm_inventory.asset_work(company_id,id),
 FOREIGN KEY(company_id,expense_id) REFERENCES crm_finance.bills(company_id,id),
 FOREIGN KEY(company_id,item_id,target_id) REFERENCES crm_inventory.stock_movements(company_id,item_id,id),
 CHECK(job_id IS NULL OR repair_id IS NULL),
 CHECK((kind IN ('return','reversal')) = (target_id IS NOT NULL)),
 CHECK(kind='receipt' OR expense_id IS NULL),
 CHECK(kind IN ('use','return') OR (job_id IS NULL AND repair_id IS NULL)),
 CHECK(kind NOT IN ('receipt','return') OR delta>0),
 CHECK(kind<>'use' OR delta<0), CHECK(kind<>'opening' OR delta>=0)
);
CREATE UNIQUE INDEX stock_opening ON crm_inventory.stock_movements(company_id,item_id) WHERE kind='opening';
CREATE UNIQUE INDEX stock_reversal ON crm_inventory.stock_movements(company_id,target_id) WHERE kind='reversal';
CREATE INDEX stock_expense ON crm_inventory.stock_movements(company_id,expense_id) WHERE expense_id IS NOT NULL;
CREATE TABLE crm_inventory.stock_commands (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), id uuid NOT NULL, command jsonb NOT NULL, result jsonb NOT NULL,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), PRIMARY KEY(company_id,id)
);
DO $policies$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['stock_units','stock_movements','stock_commands'] LOOP
  EXECUTE format('ALTER TABLE crm_inventory.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE crm_inventory.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY owner_scope ON crm_inventory.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'' AND actor_id = (SELECT user_id FROM crm_access.identities WHERE issuer=current_setting(''crm.identity_issuer'',true) AND subject=current_setting(''crm.identity_subject'',true)))',t);
  EXECUTE format('GRANT SELECT, INSERT ON crm_inventory.%I TO ecogrand_runtime',t);
 END LOOP;
END
$policies$;
CREATE FUNCTION crm_inventory.keep_stock_tracking() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
 IF NEW.tracking<>OLD.tracking AND EXISTS(SELECT FROM crm_inventory.stock_units WHERE company_id=OLD.company_id AND item_id=OLD.id) THEN
  RAISE EXCEPTION 'Configured stock must retain quantity tracking' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER keep_stock_tracking BEFORE UPDATE OF tracking ON crm_inventory.items FOR EACH ROW EXECUTE FUNCTION crm_inventory.keep_stock_tracking();
REVOKE ALL ON FUNCTION crm_inventory.keep_stock_tracking() FROM PUBLIC;
COMMIT;
