BEGIN;

GRANT SELECT (company_id, id, job_id)
  ON crm_crew.assignments TO ecogrand_runtime;

CREATE POLICY company_owner_assignment_read ON crm_crew.assignments
FOR SELECT TO ecogrand_runtime
USING (
  company_id = crm_access.current_company_id()
  AND crm_access.active_company_role(company_id) = 'owner'
);

COMMIT;
