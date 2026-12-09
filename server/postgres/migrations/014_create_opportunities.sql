BEGIN;

ALTER TABLE crm_entries.opportunities
  ADD COLUMN creation_request_id uuid,
  ADD COLUMN creation_request_sha256 text,
  ADD CONSTRAINT opportunity_creation_request_pair CHECK (
    (creation_request_id IS NULL AND creation_request_sha256 IS NULL)
    OR (creation_request_id IS NOT NULL AND creation_request_sha256 IS NOT NULL
        AND creation_request_sha256 ~ '^[0-9a-f]{64}$')
  );

CREATE UNIQUE INDEX opportunity_creation_request
  ON crm_entries.opportunities (company_id, creation_request_id)
  WHERE creation_request_id IS NOT NULL;

GRANT INSERT (company_id, id, legacy_key, contact)
  ON crm_entries.clients TO ecogrand_runtime;
GRANT INSERT (company_id, id, client_id, sales_status, created_at, status_changed_at,
  accepted_at, legacy_entry, creation_request_id, creation_request_sha256)
  ON crm_entries.opportunities TO ecogrand_runtime;
GRANT INSERT (company_id, opportunity_id) ON crm_entries.jobs TO ecogrand_runtime;

CREATE POLICY client_creation_owner ON crm_entries.clients
FOR INSERT TO ecogrand_runtime
WITH CHECK (crm_access.active_company_role(company_id) = 'owner');

CREATE POLICY opportunity_creation_owner ON crm_entries.opportunities
FOR INSERT TO ecogrand_runtime
WITH CHECK (
  crm_access.active_company_role(company_id) = 'owner'
  AND creation_request_id IS NOT NULL
);

CREATE POLICY new_job_requires_accepted_opportunity ON crm_entries.jobs
AS RESTRICTIVE FOR INSERT TO ecogrand_runtime
WITH CHECK (
  EXISTS (
    SELECT 1 FROM crm_entries.opportunities AS opportunity
    WHERE (opportunity.company_id, opportunity.id) = (jobs.company_id, jobs.opportunity_id)
      AND opportunity.sales_status = 'accepted'
  )
);

COMMIT;
