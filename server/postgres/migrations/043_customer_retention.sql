BEGIN;
CREATE TABLE crm_entries.retention_events (
 company_id uuid NOT NULL, client_id text NOT NULL, revision int NOT NULL CHECK(revision>0),
 request_id uuid NOT NULL, preferences jsonb NOT NULL, reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 1000),
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,client_id,revision), UNIQUE(company_id,request_id),
 FOREIGN KEY(company_id,client_id) REFERENCES crm_entries.clients(company_id,id)
);
CREATE TABLE crm_entries.reminders (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), id uuid NOT NULL,
 client_id text, kind text NOT NULL CHECK(kind IN ('task','callback')),
 PRIMARY KEY(company_id,id), FOREIGN KEY(company_id,client_id) REFERENCES crm_entries.clients(company_id,id),
 CHECK(kind<>'callback' OR client_id IS NOT NULL)
);
CREATE UNIQUE INDEX one_callback ON crm_entries.reminders(company_id,client_id) WHERE kind='callback';
CREATE TABLE crm_entries.reminder_events (
 company_id uuid NOT NULL, reminder_id uuid NOT NULL, revision int NOT NULL CHECK(revision>0),
 request_id uuid NOT NULL, title text NOT NULL, due_on date NOT NULL, notes text NOT NULL,
 status text NOT NULL CHECK(status IN ('pending','complete')), command jsonb NOT NULL,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,reminder_id,revision), UNIQUE(company_id,request_id),
 FOREIGN KEY(company_id,reminder_id) REFERENCES crm_entries.reminders(company_id,id)
);
CREATE TABLE crm_entries.retention_settings (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), revision int NOT NULL CHECK(revision>0),
 request_id uuid NOT NULL, seasons jsonb NOT NULL, actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(), PRIMARY KEY(company_id,revision), UNIQUE(company_id,request_id)
);
DO $policy$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['retention_events','reminders','reminder_events','retention_settings'] LOOP
 EXECUTE format('ALTER TABLE crm_entries.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE crm_entries.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY owner_scope ON crm_entries.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'')',t);
 EXECUTE format('GRANT SELECT, INSERT ON crm_entries.%I TO ecogrand_runtime',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['retention_events','reminder_events','retention_settings'] LOOP
 EXECUTE format('CREATE POLICY actor_scope ON crm_entries.%I AS RESTRICTIVE FOR INSERT TO ecogrand_runtime WITH CHECK (actor_id=(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting(''crm.identity_issuer'',true) AND subject=current_setting(''crm.identity_subject'',true)))',t);
 END LOOP;
END $policy$;
COMMIT;
