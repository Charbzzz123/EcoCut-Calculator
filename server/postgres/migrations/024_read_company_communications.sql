BEGIN;

GRANT USAGE ON SCHEMA crm_communications TO ecogrand_runtime;
GRANT SELECT ON crm_communications.records TO ecogrand_runtime;

CREATE POLICY company_runtime_read ON crm_communications.records
  FOR SELECT TO ecogrand_runtime
  USING (
    company_id = crm_access.current_company_id()
    AND crm_access.active_company_role(company_id) = 'owner'
  );

COMMIT;
