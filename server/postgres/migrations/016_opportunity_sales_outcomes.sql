BEGIN;

ALTER POLICY opportunity_acceptance_owner ON crm_entries.opportunities
  RENAME TO opportunity_sales_status_owner;

ALTER POLICY opportunity_sales_status_owner ON crm_entries.opportunities
USING (crm_access.active_company_role(company_id) = 'owner')
WITH CHECK (
  crm_access.active_company_role(company_id) = 'owner'
  AND (
    (sales_status = 'accepted' AND accepted_at IS NOT NULL AND status_changed_at = accepted_at)
    OR (sales_status IN ('open', 'not-proceeding') AND accepted_at IS NULL)
  )
);

CREATE FUNCTION crm_entries.check_runtime_sales_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.sales_status = OLD.sales_status
     OR (NEW.sales_status = 'accepted' AND OLD.sales_status <> 'open') THEN
    RAISE EXCEPTION 'Invalid opportunity sales transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_sales_transition
BEFORE UPDATE OF sales_status, status_changed_at, accepted_at ON crm_entries.opportunities
FOR EACH ROW WHEN (current_user = 'ecogrand_runtime')
EXECUTE FUNCTION crm_entries.check_runtime_sales_transition();

COMMIT;
