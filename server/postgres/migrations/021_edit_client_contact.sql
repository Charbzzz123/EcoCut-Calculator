BEGIN;

-- Preserve legacy_key for import and communications links.
ALTER TABLE crm_entries.clients
  ADD COLUMN contact_match_override text CHECK (contact_match_override <> '');

CREATE UNIQUE INDEX clients_current_contact_key
  ON crm_entries.clients (company_id, COALESCE(contact_match_override, legacy_key));

GRANT INSERT (contact_match_override), UPDATE (contact, contact_match_override)
  ON crm_entries.clients TO ecogrand_runtime;

CREATE POLICY client_contact_owner_update ON crm_entries.clients
FOR UPDATE TO ecogrand_runtime
USING (crm_access.active_company_role(company_id) = 'owner')
WITH CHECK (crm_access.active_company_role(company_id) = 'owner');

COMMIT;
