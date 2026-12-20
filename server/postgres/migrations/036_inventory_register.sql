BEGIN;
CREATE SCHEMA crm_inventory;
REVOKE ALL ON SCHEMA crm_inventory FROM PUBLIC;
GRANT USAGE ON SCHEMA crm_inventory TO ecogrand_runtime;
CREATE TABLE crm_inventory.categories (
  company_id uuid NOT NULL REFERENCES crm_access.companies(id),
  id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  archived boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  actor_id uuid NOT NULL REFERENCES crm_access.users(id),
  PRIMARY KEY(company_id,id)
);
CREATE UNIQUE INDEX category_name ON crm_inventory.categories(company_id,lower(btrim(name)));
CREATE TABLE crm_inventory.items (
  company_id uuid NOT NULL,
  id uuid NOT NULL,
  tag text NOT NULL CHECK (length(btrim(tag)) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 150),
  category_id uuid NOT NULL,
  tracking text NOT NULL CHECK (tracking IN ('individual','quantity')),
  status text NOT NULL CHECK (status IN ('active','out-of-service','retired','sold')),
  manufactured_on date,
  acquired_on date,
  employee_id text,
  serial text,
  location text,
  model text,
  warranty_until date,
  notes text,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  actor_id uuid NOT NULL REFERENCES crm_access.users(id),
  PRIMARY KEY(company_id,id),
  FOREIGN KEY(company_id,category_id) REFERENCES crm_inventory.categories(company_id,id),
  FOREIGN KEY(company_id,employee_id) REFERENCES crm_crew.roster(company_id,id)
);
CREATE UNIQUE INDEX item_tag ON crm_inventory.items(company_id,upper(btrim(tag)));
CREATE TABLE crm_inventory.events (
  company_id uuid NOT NULL REFERENCES crm_access.companies(id),
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  command jsonb NOT NULL,
  entity_id uuid NOT NULL,
  entity_kind text NOT NULL CHECK (entity_kind IN ('category','item')),
  revision integer NOT NULL,
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot)='object'),
  reason text,
  actor_id uuid NOT NULL REFERENCES crm_access.users(id),
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY(company_id,id),
  UNIQUE(company_id,request_id),
  UNIQUE(company_id,entity_kind,entity_id,revision)
);
DO $policies$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['categories','items','events'] LOOP
    EXECUTE format('ALTER TABLE crm_inventory.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('ALTER TABLE crm_inventory.%I FORCE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY owner_scope ON crm_inventory.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'' AND actor_id = (SELECT user_id FROM crm_access.identities WHERE issuer=current_setting(''crm.identity_issuer'',true) AND subject=current_setting(''crm.identity_subject'',true)))',t);
  END LOOP;
END
$policies$;
REVOKE ALL ON ALL TABLES IN SCHEMA crm_inventory FROM PUBLIC;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA crm_inventory TO ecogrand_runtime;
GRANT UPDATE(name,archived,revision,actor_id) ON crm_inventory.categories TO ecogrand_runtime;
GRANT UPDATE(tag,name,category_id,tracking,status,manufactured_on,acquired_on,employee_id,serial,location,model,warranty_until,notes,revision,actor_id)
  ON crm_inventory.items TO ecogrand_runtime;
COMMIT;
