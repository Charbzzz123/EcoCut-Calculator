BEGIN;
CREATE TABLE crm_entries.follow_up_events (
  company_id uuid NOT NULL,
  opportunity_id text NOT NULL,
  request_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  kind text NOT NULL CHECK (kind IN ('create','reschedule','complete')),
  action text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 200),
  due_on date NOT NULL,
  notes text NOT NULL CHECK (length(notes) <= 2000),
  command jsonb NOT NULL CHECK (jsonb_typeof(command) = 'object'),
  actor_id uuid NOT NULL REFERENCES crm_access.users(id),
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (company_id, request_id),
  UNIQUE (company_id, opportunity_id, revision),
  FOREIGN KEY (company_id, opportunity_id) REFERENCES crm_entries.opportunities(company_id, id)
);
ALTER TABLE crm_entries.follow_up_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_entries.follow_up_events FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_scope ON crm_entries.follow_up_events TO ecogrand_runtime
 USING (crm_access.active_company_role(company_id) = 'owner')
 WITH CHECK (crm_access.active_company_role(company_id) = 'owner' AND actor_id =
   (SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true)
     AND subject=current_setting('crm.identity_subject',true)));
GRANT SELECT, INSERT ON crm_entries.follow_up_events TO ecogrand_runtime;
COMMIT;
