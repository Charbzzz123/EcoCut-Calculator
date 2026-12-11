BEGIN;

CREATE TABLE crm_communications.chat_client_links (
  company_id uuid NOT NULL REFERENCES crm_communications.sources (company_id),
  contact_id text NOT NULL CHECK (length(btrim(contact_id)) BETWEEN 1 AND 256),
  client_id text NOT NULL,
  PRIMARY KEY (company_id, contact_id),
  UNIQUE (company_id, client_id),
  FOREIGN KEY (company_id, client_id) REFERENCES crm_entries.clients (company_id, id)
);

ALTER TABLE crm_communications.chat_client_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_communications.chat_client_links FORCE ROW LEVEL SECURITY;

CREATE POLICY company_owner_chat_client_link ON crm_communications.chat_client_links
  TO ecogrand_runtime
  USING (
    company_id = crm_access.current_company_id()
    AND crm_access.active_company_role(company_id) = 'owner'
  );

GRANT SELECT, INSERT ON crm_communications.chat_client_links TO ecogrand_runtime;

COMMIT;
