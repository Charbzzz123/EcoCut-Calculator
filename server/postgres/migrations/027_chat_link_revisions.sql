BEGIN;

ALTER TABLE crm_communications.chat_client_links
  ADD COLUMN revision uuid NOT NULL DEFAULT gen_random_uuid();

GRANT DELETE ON crm_communications.chat_client_links TO ecogrand_runtime;

COMMIT;
