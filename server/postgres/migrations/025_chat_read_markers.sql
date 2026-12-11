BEGIN;

CREATE TABLE crm_communications.chat_read_markers (
  company_id uuid NOT NULL,
  conversation_id text NOT NULL,
  conversation_kind text GENERATED ALWAYS AS ('conversation'::text) STORED,
  last_read_at timestamptz NOT NULL CHECK (isfinite(last_read_at)),
  PRIMARY KEY (company_id, conversation_id),
  FOREIGN KEY (company_id, conversation_kind, conversation_id)
    REFERENCES crm_communications.records (company_id, kind, legacy_key)
);

ALTER TABLE crm_communications.chat_read_markers ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_communications.chat_read_markers FORCE ROW LEVEL SECURITY;

CREATE POLICY company_owner_marker ON crm_communications.chat_read_markers
  TO ecogrand_runtime
  USING (
    company_id = crm_access.current_company_id()
    AND crm_access.active_company_role(company_id) = 'owner'
  );

GRANT SELECT, INSERT (company_id, conversation_id, last_read_at),
      UPDATE (last_read_at)
  ON crm_communications.chat_read_markers TO ecogrand_runtime;

COMMIT;
