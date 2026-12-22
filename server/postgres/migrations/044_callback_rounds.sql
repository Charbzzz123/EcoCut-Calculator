BEGIN;
CREATE TABLE crm_entries.callback_rounds (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), id uuid NOT NULL,
 name text NOT NULL, from_on date NOT NULL, to_on date NOT NULL, service text,
 retry_days int NOT NULL DEFAULT 3 CHECK(retry_days BETWEEN 1 AND 90),
 max_retries int NOT NULL DEFAULT 3 CHECK(max_retries BETWEEN 0 AND 20),
 request_id uuid NOT NULL, command jsonb NOT NULL, actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,id), UNIQUE(company_id,request_id), CHECK(from_on<=to_on)
);
CREATE TABLE crm_entries.callback_members (
 company_id uuid NOT NULL, round_id uuid NOT NULL, client_id text NOT NULL,
 PRIMARY KEY(company_id,round_id,client_id),
 FOREIGN KEY(company_id,round_id) REFERENCES crm_entries.callback_rounds(company_id,id),
 FOREIGN KEY(company_id,client_id) REFERENCES crm_entries.clients(company_id,id)
);
CREATE TABLE crm_entries.callback_outcomes (
 company_id uuid NOT NULL, round_id uuid NOT NULL, client_id text NOT NULL,
 revision int NOT NULL CHECK(revision>0), request_id uuid NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('interested','book-later','no-answer','skip-season','skip-all','wrong-number','do-not-contact','review')),
 note text NOT NULL, next_on date, command jsonb NOT NULL,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,round_id,client_id,revision), UNIQUE(company_id,request_id),
 FOREIGN KEY(company_id,round_id,client_id) REFERENCES crm_entries.callback_members(company_id,round_id,client_id)
);
DO $policy$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['callback_rounds','callback_members','callback_outcomes'] LOOP
 EXECUTE format('ALTER TABLE crm_entries.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE crm_entries.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY owner_scope ON crm_entries.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'')',t);
 EXECUTE format('GRANT SELECT, INSERT ON crm_entries.%I TO ecogrand_runtime',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['callback_rounds','callback_outcomes'] LOOP
 EXECUTE format('CREATE POLICY actor_scope ON crm_entries.%I AS RESTRICTIVE FOR INSERT TO ecogrand_runtime WITH CHECK (actor_id=(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting(''crm.identity_issuer'',true) AND subject=current_setting(''crm.identity_subject'',true)))',t);
 END LOOP;
END $policy$;
COMMIT;
