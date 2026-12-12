BEGIN;

CREATE POLICY company_owner_held_dispatch_inventory
  ON crm_communications.held_dispatches
  FOR SELECT TO ecogrand_runtime
  USING (
    company_id = crm_access.current_company_id()
    AND crm_access.active_company_role(company_id) = 'owner'
  );

GRANT SELECT (company_id, campaign_id)
  ON crm_communications.held_dispatches TO ecogrand_runtime;

COMMIT;
