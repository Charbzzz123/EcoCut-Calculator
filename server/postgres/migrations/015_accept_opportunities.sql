BEGIN;

GRANT UPDATE (sales_status, status_changed_at, accepted_at)
  ON crm_entries.opportunities TO ecogrand_runtime;

CREATE POLICY opportunity_acceptance_owner ON crm_entries.opportunities
FOR UPDATE TO ecogrand_runtime
USING (
  crm_access.active_company_role(company_id) = 'owner'
  AND sales_status = 'open'
)
WITH CHECK (
  crm_access.active_company_role(company_id) = 'owner'
  AND sales_status = 'accepted'
  AND accepted_at IS NOT NULL
  AND status_changed_at = accepted_at
);

COMMIT;
