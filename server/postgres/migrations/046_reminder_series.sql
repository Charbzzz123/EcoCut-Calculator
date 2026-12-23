BEGIN;
GRANT CREATE ON SCHEMA crm_access TO ecogrand_access_admin;
GRANT EXECUTE ON FUNCTION crm_access.active_company_role(uuid), crm_access.current_company_id() TO ecogrand_access_admin;
SET LOCAL ROLE ecogrand_access_admin;
CREATE FUNCTION crm_access.reminder_assignees(target uuid) RETURNS SETOF uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF crm_access.active_company_role(target) IS DISTINCT FROM 'owner' THEN
    RAISE insufficient_privilege;
  END IF;
  RETURN QUERY SELECT m.user_id FROM crm_access.memberships m
    JOIN crm_access.users u ON u.id=m.user_id
    WHERE m.company_id=target AND m.role='owner' AND m.revoked_at IS NULL AND u.disabled_at IS NULL;
END $$;
REVOKE ALL ON FUNCTION crm_access.reminder_assignees(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_access.reminder_assignees(uuid) TO ecogrand_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA crm_access FROM ecogrand_access_admin;
CREATE TABLE crm_entries.reminder_series (
 company_id uuid NOT NULL REFERENCES crm_access.companies(id), id uuid NOT NULL,
 request_id uuid NOT NULL, command jsonb NOT NULL, actor_id uuid NOT NULL REFERENCES crm_access.users(id),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,id), UNIQUE(company_id,request_id)
);
CREATE TABLE crm_entries.reminder_series_events (
 company_id uuid NOT NULL, series_id uuid NOT NULL, revision int NOT NULL CHECK(revision>0),
 request_id uuid NOT NULL, template jsonb NOT NULL, command jsonb NOT NULL,
 actor_id uuid NOT NULL REFERENCES crm_access.users(id), recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(company_id,series_id,revision), UNIQUE(company_id,request_id),
 FOREIGN KEY(company_id,series_id) REFERENCES crm_entries.reminder_series(company_id,id)
);
CREATE TABLE crm_entries.reminder_series_items (
 company_id uuid NOT NULL, series_id uuid NOT NULL, member_id uuid NOT NULL,
 occurrence int NOT NULL CHECK(occurrence>=0), reminder_id uuid NOT NULL, due_on date NOT NULL,
 assignee_id uuid REFERENCES crm_access.users(id),
 PRIMARY KEY(company_id,series_id,member_id,occurrence), UNIQUE(company_id,reminder_id),
 FOREIGN KEY(company_id,series_id) REFERENCES crm_entries.reminder_series(company_id,id),
 FOREIGN KEY(company_id,reminder_id) REFERENCES crm_entries.reminders(company_id,id)
);
DO $policy$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['reminder_series','reminder_series_events','reminder_series_items'] LOOP
 EXECUTE format('ALTER TABLE crm_entries.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE crm_entries.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY owner_scope ON crm_entries.%I TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = ''owner'') WITH CHECK (crm_access.active_company_role(company_id) = ''owner'')',t);
 EXECUTE format('GRANT SELECT, INSERT ON crm_entries.%I TO ecogrand_runtime',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['reminder_series','reminder_series_events'] LOOP
 EXECUTE format('CREATE POLICY actor_scope ON crm_entries.%I AS RESTRICTIVE FOR INSERT TO ecogrand_runtime WITH CHECK (actor_id=(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting(''crm.identity_issuer'',true) AND subject=current_setting(''crm.identity_subject'',true)))',t);
 END LOOP;
END $policy$;
COMMIT;
