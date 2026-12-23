BEGIN;
ALTER TABLE crm_entries.callback_outcomes DROP CONSTRAINT callback_outcomes_outcome_check;
ALTER TABLE crm_entries.callback_outcomes ADD CHECK (outcome IN ('interested','booked','book-later','no-answer','skip-season','skip-all','wrong-number','do-not-contact','review'));
ALTER TABLE crm_entries.opportunities ADD CONSTRAINT opportunities_company_id_client_id_key UNIQUE(company_id,id,client_id);
CREATE TABLE crm_entries.callback_work (
 company_id uuid NOT NULL, round_id uuid NOT NULL, client_id text NOT NULL,
 opportunity_id text NOT NULL, booked boolean NOT NULL, request_id uuid NOT NULL,
 command jsonb NOT NULL, actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,round_id,client_id), UNIQUE(company_id,request_id),
 FOREIGN KEY(company_id,round_id,client_id) REFERENCES crm_entries.callback_members(company_id,round_id,client_id),
 FOREIGN KEY(company_id,opportunity_id,client_id) REFERENCES crm_entries.opportunities(company_id,id,client_id)
);
ALTER TABLE crm_entries.callback_work ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_entries.callback_work FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_scope ON crm_entries.callback_work TO ecogrand_runtime
 USING (crm_access.active_company_role(company_id)='owner') WITH CHECK (crm_access.active_company_role(company_id)='owner');
CREATE POLICY actor_scope ON crm_entries.callback_work AS RESTRICTIVE FOR INSERT TO ecogrand_runtime
 WITH CHECK (actor_id=(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true)));
GRANT SELECT, INSERT ON crm_entries.callback_work TO ecogrand_runtime;
COMMIT;
