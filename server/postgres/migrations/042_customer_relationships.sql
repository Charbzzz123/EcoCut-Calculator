BEGIN;
CREATE TABLE crm_entries.households (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), id uuid NOT NULL,
 PRIMARY KEY(company_id,id)
);
CREATE TABLE crm_entries.household_members (
 company_id uuid NOT NULL, client_id text NOT NULL, household_id uuid NOT NULL,
 PRIMARY KEY(company_id,client_id),
 FOREIGN KEY(company_id,client_id) REFERENCES crm_entries.clients(company_id,id),
 FOREIGN KEY(company_id,household_id) REFERENCES crm_entries.households(company_id,id)
);
CREATE INDEX household_members_group ON crm_entries.household_members(company_id,household_id);
CREATE TABLE crm_entries.client_referrals (
 company_id uuid NOT NULL, client_id text NOT NULL, referrer_id text NOT NULL,
 CHECK(client_id<>referrer_id), PRIMARY KEY(company_id,client_id),
 FOREIGN KEY(company_id,client_id) REFERENCES crm_entries.clients(company_id,id),
 FOREIGN KEY(company_id,referrer_id) REFERENCES crm_entries.clients(company_id,id)
);
CREATE INDEX client_referrals_source ON crm_entries.client_referrals(company_id,referrer_id);
CREATE TABLE crm_entries.relationship_events (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), request_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0), client_id text NOT NULL, target_id text,
 kind text NOT NULL CHECK(kind IN ('set-referrer','clear-referrer','create-household','join-household','leave-household')),
 previous_value jsonb NOT NULL, next_value jsonb NOT NULL,
 command jsonb NOT NULL, actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,request_id), UNIQUE(company_id,revision),
 FOREIGN KEY(company_id,client_id) REFERENCES crm_entries.clients(company_id,id),
 FOREIGN KEY(company_id,target_id) REFERENCES crm_entries.clients(company_id,id)
);
DO $policy$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['households','household_members','client_referrals','relationship_events'] LOOP
  EXECUTE format('ALTER TABLE crm_entries.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE crm_entries.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY owner_scope ON crm_entries.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'')',t);
  EXECUTE format('GRANT SELECT, INSERT ON crm_entries.%I TO ecogrand_runtime',t);
 END LOOP;
END $policy$;
CREATE POLICY event_actor ON crm_entries.relationship_events AS RESTRICTIVE FOR INSERT TO ecogrand_runtime
 WITH CHECK (actor_id=(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true)));
GRANT DELETE ON crm_entries.household_members, crm_entries.client_referrals TO ecogrand_runtime;
COMMIT;
