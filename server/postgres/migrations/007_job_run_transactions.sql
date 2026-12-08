BEGIN;

GRANT USAGE ON SCHEMA crm_entries, crm_crew TO ecogrand_runtime;
GRANT SELECT ON crm_entries.opportunities, crm_entries.jobs,
  crm_crew.roster, crm_crew.history, crm_crew.hours TO ecogrand_runtime;
GRANT UPDATE (execution) ON crm_entries.jobs TO ecogrand_runtime;
GRANT UPDATE (legacy_record) ON crm_crew.roster TO ecogrand_runtime;
GRANT UPDATE (legacy_record, status, hours_worked) ON crm_crew.history TO ecogrand_runtime;
GRANT UPDATE (legacy_record, hours, work_date) ON crm_crew.hours TO ecogrand_runtime;

CREATE POLICY job_run_owner_read ON crm_entries.opportunities
FOR SELECT TO ecogrand_runtime USING (crm_access.active_company_role(company_id) = 'owner');

CREATE POLICY job_run_owner_access ON crm_entries.jobs TO ecogrand_runtime
USING (crm_access.active_company_role(company_id) = 'owner');

DO $policies$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['roster', 'history', 'hours']
  LOOP
    EXECUTE format(
      'CREATE POLICY job_run_owner_access ON crm_crew.%I TO ecogrand_runtime
       USING (crm_access.active_company_role(company_id) = ''owner'')', table_name);
  END LOOP;
END
$policies$;

COMMIT;
