BEGIN;

CREATE TABLE crm_entries.booking_cancellation_requests (
  company_id uuid NOT NULL,
  job_id text NOT NULL,
  id uuid NOT NULL,
  requester_issuer text NOT NULL,
  requester_subject text NOT NULL,
  booking jsonb NOT NULL CHECK (jsonb_typeof(booking) = 'object'),
  calendar_id text NOT NULL CHECK (calendar_id <> ''),
  provider_etag text NOT NULL CHECK (provider_etag <> ''),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (statement_timestamp() + interval '10 minutes'),
  confirmed_at timestamptz CHECK (confirmed_at >= created_at AND confirmed_at < expires_at),
  PRIMARY KEY (company_id, job_id, id),
  FOREIGN KEY (company_id, job_id) REFERENCES crm_entries.jobs (company_id, opportunity_id)
);

CREATE UNIQUE INDEX one_confirmed_cancellation_per_job
  ON crm_entries.booking_cancellation_requests (company_id, job_id)
  WHERE confirmed_at IS NOT NULL;

ALTER TABLE crm_entries.booking_cancellation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_entries.booking_cancellation_requests FORCE ROW LEVEL SECURITY;

CREATE POLICY booking_cancellation_requester ON crm_entries.booking_cancellation_requests
TO ecogrand_runtime
USING (
  crm_access.active_company_role(company_id) = 'owner'
  AND requester_issuer = current_setting('crm.identity_issuer', true)
  AND requester_subject = current_setting('crm.identity_subject', true)
);

GRANT SELECT ON crm_entries.booking_cancellation_requests TO ecogrand_runtime;
GRANT INSERT (company_id, job_id, id, requester_issuer, requester_subject, booking,
  calendar_id, provider_etag) ON crm_entries.booking_cancellation_requests TO ecogrand_runtime;
GRANT UPDATE (confirmed_at) ON crm_entries.booking_cancellation_requests TO ecogrand_runtime;

CREATE POLICY booking_cancellation_confirm_once ON crm_entries.booking_cancellation_requests
AS RESTRICTIVE FOR UPDATE TO ecogrand_runtime
USING (confirmed_at IS NULL AND expires_at > statement_timestamp())
WITH CHECK (confirmed_at = statement_timestamp());

COMMIT;
