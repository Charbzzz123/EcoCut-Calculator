BEGIN;

GRANT SELECT ON crm_entries.clients TO ecogrand_runtime;

CREATE POLICY client_directory_owner_read ON crm_entries.clients
FOR SELECT TO ecogrand_runtime
USING (crm_access.active_company_role(company_id) = 'owner');

COMMIT;
