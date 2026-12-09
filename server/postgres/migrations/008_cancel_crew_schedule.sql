BEGIN;

GRANT UPDATE (linked_hours_id) ON crm_crew.history TO ecogrand_runtime;
GRANT DELETE ON crm_crew.hours TO ecogrand_runtime;

-- The existing owner policy still applies. This policy narrows which hours
-- the runtime can delete to assignment estimates with no clock activity.
CREATE POLICY cancel_pending_assignment_hours ON crm_crew.hours
AS RESTRICTIVE FOR DELETE TO ecogrand_runtime
USING (
  source = 'assignment'
  AND legacy_record->>'clockInAt' IS NULL
  AND legacy_record->>'clockOutAt' IS NULL
);

COMMIT;
