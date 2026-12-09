BEGIN;

GRANT UPDATE (job_id) ON crm_crew.history TO ecogrand_runtime;
GRANT UPDATE (job_id, history_id) ON crm_crew.hours TO ecogrand_runtime;
GRANT DELETE ON crm_crew.history TO ecogrand_runtime;

ALTER POLICY cancel_pending_assignment_hours ON crm_crew.hours
USING (
  (source = 'assignment' OR (source = 'manual' AND assignment_id IS NULL))
  AND legacy_record->>'clockInAt' IS NULL
  AND legacy_record->>'clockOutAt' IS NULL
);

CREATE POLICY remove_manual_hours_history ON crm_crew.history
AS RESTRICTIVE FOR DELETE TO ecogrand_runtime
USING (
  assignment_id IS NULL AND linked_hours_id IS NOT NULL
  AND status = 'completed' AND legacy_record->>'runStartedAt' IS NULL
);

COMMIT;
