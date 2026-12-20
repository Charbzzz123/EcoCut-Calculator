BEGIN;

-- Imported evidence remains immutable. Runtime changes are stored separately.
CREATE TABLE crm_communications.runtime_chat_records (
  company_id uuid NOT NULL REFERENCES crm_communications.sources (company_id),
  kind text NOT NULL CHECK (kind IN ('conversation','message','cursor','webhook_event','monthly_usage')),
  legacy_key text NOT NULL CHECK (length(legacy_key) BETWEEN 1 AND 256),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  PRIMARY KEY (company_id, kind, legacy_key)
);
ALTER TABLE crm_communications.runtime_chat_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_communications.runtime_chat_records FORCE ROW LEVEL SECURITY;
CREATE POLICY owner_chat_rehearsal ON crm_communications.runtime_chat_records
  TO ecogrand_runtime
  USING (company_id = crm_access.current_company_id()
    AND crm_access.active_company_role(company_id) = 'owner');
GRANT SELECT, INSERT, UPDATE (payload) ON crm_communications.runtime_chat_records TO ecogrand_runtime;

-- Security invoker preserves the policies on both underlying tables.
CREATE VIEW crm_communications.current_chat_records WITH (security_invoker = true) AS
  SELECT r.company_id, r.kind, r.legacy_key, r.payload, r.client_key
  FROM crm_communications.records r
  WHERE NOT EXISTS (
    SELECT 1 FROM crm_communications.runtime_chat_records n
    WHERE (n.company_id,n.kind,n.legacy_key) = (r.company_id,r.kind,r.legacy_key)
  )
  UNION ALL
  SELECT company_id,kind,legacy_key,payload,NULL::text AS client_key FROM crm_communications.runtime_chat_records;
GRANT SELECT ON crm_communications.current_chat_records TO ecogrand_runtime;

COMMIT;
