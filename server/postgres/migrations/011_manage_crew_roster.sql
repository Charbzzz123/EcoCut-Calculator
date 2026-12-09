BEGIN;

GRANT INSERT ON crm_crew.roster TO ecogrand_runtime;
GRANT UPDATE (hourly_rate, status) ON crm_crew.roster TO ecogrand_runtime;

COMMIT;
