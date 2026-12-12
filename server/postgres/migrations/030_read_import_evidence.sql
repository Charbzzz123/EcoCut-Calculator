BEGIN;

DO $policies$
DECLARE
  ledger regclass;
BEGIN
  FOREACH ledger IN ARRAY ARRAY[
    'crm_usage.address_imports'::regclass,
    'crm_entries.imports'::regclass,
    'crm_crew.imports'::regclass,
    'crm_communications.imports'::regclass
  ]
  LOOP
    EXECUTE format(
      'CREATE POLICY company_owner_import_evidence ON %s
       FOR SELECT TO ecogrand_runtime
       USING (
         company_id = crm_access.current_company_id()
         AND crm_access.active_company_role(company_id) = ''owner''
       )', ledger);
    EXECUTE format('GRANT SELECT (company_id) ON %s TO ecogrand_runtime', ledger);
  END LOOP;
END
$policies$;

GRANT SELECT (row_count) ON crm_usage.address_imports TO ecogrand_runtime;

COMMIT;
