BEGIN;
CREATE INDEX callback_outcomes_client_activity ON crm_entries.callback_outcomes(company_id,client_id,round_id,revision DESC);
CREATE TABLE crm_entries.inactivity_settings (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), revision int NOT NULL CHECK(revision>0),
 request_id uuid NOT NULL, months int CHECK(months BETWEEN 1 AND 120), time_zone text NOT NULL,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,revision), UNIQUE(company_id,request_id)
);
ALTER TABLE crm_entries.inactivity_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_entries.inactivity_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_scope ON crm_entries.inactivity_settings TO ecogrand_runtime
 USING (crm_access.active_company_role(company_id)='owner') WITH CHECK (crm_access.active_company_role(company_id)='owner');
CREATE POLICY actor_scope ON crm_entries.inactivity_settings AS RESTRICTIVE FOR INSERT TO ecogrand_runtime
 WITH CHECK (actor_id=(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true)));
GRANT SELECT, INSERT ON crm_entries.inactivity_settings TO ecogrand_runtime;
COMMIT;
