BEGIN;

ALTER TABLE crm_entries.opportunities ADD COLUMN creation_response jsonb;

UPDATE crm_entries.opportunities SET creation_response = legacy_entry
WHERE creation_request_id IS NOT NULL;

ALTER TABLE crm_entries.opportunities
ADD CONSTRAINT opportunity_creation_response_pair CHECK (
  (creation_request_id IS NULL) = (creation_response IS NULL)
  AND (creation_response IS NULL OR jsonb_typeof(creation_response) = 'object')
);

GRANT INSERT (creation_response), UPDATE (legacy_entry)
  ON crm_entries.opportunities TO ecogrand_runtime;

ALTER POLICY opportunity_sales_status_owner ON crm_entries.opportunities
  RENAME TO opportunity_update_owner;
ALTER POLICY opportunity_update_owner ON crm_entries.opportunities
WITH CHECK (crm_access.active_company_role(company_id) = 'owner');

CREATE OR REPLACE FUNCTION crm_entries.check_runtime_sales_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.sales_status = OLD.sales_status
     OR (NEW.sales_status = 'accepted' AND (
           OLD.sales_status <> 'open' OR NEW.accepted_at IS NULL
           OR NEW.status_changed_at <> NEW.accepted_at
         )) THEN
    RAISE EXCEPTION 'Invalid opportunity sales transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION crm_entries.check_runtime_work_edit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.legacy_entry - ARRAY['form', 'hedges', 'displayLabel', 'followUpNote'])
       IS DISTINCT FROM (OLD.legacy_entry - ARRAY['form', 'hedges', 'displayLabel', 'followUpNote'])
     OR ((NEW.legacy_entry->'form') - ARRAY['jobType', 'jobValue', 'desiredBudget', 'additionalDetails'])
       IS DISTINCT FROM ((OLD.legacy_entry->'form') - ARRAY['jobType', 'jobValue', 'desiredBudget', 'additionalDetails']) THEN
    RAISE EXCEPTION 'Only quote work details can be edited' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_work_edit BEFORE UPDATE OF legacy_entry ON crm_entries.opportunities
FOR EACH ROW WHEN (current_user = 'ecogrand_runtime')
EXECUTE FUNCTION crm_entries.check_runtime_work_edit();

COMMIT;
