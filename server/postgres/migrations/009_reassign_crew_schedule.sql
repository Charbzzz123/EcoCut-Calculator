BEGIN;

GRANT UPDATE (employee_id) ON crm_crew.history, crm_crew.hours TO ecogrand_runtime;

-- A reassignment changes both ends of the crew history/hours link.
-- Keep the check immediate unless that transaction explicitly defers it.
ALTER TABLE crm_crew.hours
  ALTER CONSTRAINT hours_company_id_history_id_employee_id_fkey
  DEFERRABLE INITIALLY IMMEDIATE;

COMMIT;
