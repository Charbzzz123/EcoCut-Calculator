BEGIN;

GRANT INSERT ON crm_crew.assignments, crm_crew.history, crm_crew.hours TO ecogrand_runtime;

CREATE POLICY job_assignment_owner_insert ON crm_crew.assignments
FOR INSERT TO ecogrand_runtime
WITH CHECK (crm_access.active_company_role(company_id) = 'owner');

COMMIT;
