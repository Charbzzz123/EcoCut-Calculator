BEGIN;

CREATE TABLE crm_communications.runtime_suppressions (
  company_id uuid NOT NULL REFERENCES crm_communications.sources (company_id),
  channel text NOT NULL CHECK (channel IN ('email', 'sms')),
  value text NOT NULL CHECK (length(value) BETWEEN 1 AND 254),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 256),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (company_id, channel, value)
);

ALTER TABLE crm_communications.runtime_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_communications.runtime_suppressions FORCE ROW LEVEL SECURITY;

CREATE POLICY company_owner_runtime_suppression ON crm_communications.runtime_suppressions
  TO ecogrand_runtime
  USING (
    company_id = crm_access.current_company_id()
    AND crm_access.active_company_role(company_id) = 'owner'
  );

GRANT SELECT, INSERT (company_id, channel, value, reason)
  ON crm_communications.runtime_suppressions TO ecogrand_runtime;

CREATE POLICY company_owner_suppression_source ON crm_communications.sources
  FOR SELECT TO ecogrand_runtime
  USING (
    company_id = crm_access.current_company_id()
    AND crm_access.active_company_role(company_id) = 'owner'
  );
GRANT SELECT (company_id) ON crm_communications.sources TO ecogrand_runtime;

COMMIT;
