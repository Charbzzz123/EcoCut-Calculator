BEGIN;

CREATE POLICY address_monthly_runtime_insert ON crm_usage.address_monthly
FOR INSERT TO ecogrand_runtime WITH CHECK (
  count = 1 AND crm_access.active_company_role(company_id) IS NOT NULL
);
CREATE POLICY address_monthly_runtime_update ON crm_usage.address_monthly
FOR UPDATE TO ecogrand_runtime USING (
  crm_access.active_company_role(company_id) IS NOT NULL
);

GRANT INSERT ON crm_usage.address_monthly TO ecogrand_runtime;
GRANT UPDATE (count, updated_at) ON crm_usage.address_monthly TO ecogrand_runtime;

COMMIT;
