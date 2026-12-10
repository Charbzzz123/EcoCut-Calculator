BEGIN;

ALTER TABLE crm_entries.jobs ADD COLUMN calendar_revision bigint NOT NULL DEFAULT 0;

CREATE FUNCTION crm_entries.advance_calendar_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.calendar IS DISTINCT FROM OLD.calendar THEN
    NEW.calendar_revision := OLD.calendar_revision + 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER calendar_revision_change
BEFORE UPDATE OF calendar ON crm_entries.jobs
FOR EACH ROW EXECUTE FUNCTION crm_entries.advance_calendar_revision();

-- Keep removal guarded by the existing local and Google cancellation rules.
DROP TRIGGER runtime_booking_removal ON crm_entries.jobs;
CREATE TRIGGER runtime_booking_removal
BEFORE UPDATE OF calendar ON crm_entries.jobs
FOR EACH ROW WHEN (current_user = 'ecogrand_runtime' AND NEW.calendar IS NULL)
EXECUTE FUNCTION crm_entries.check_runtime_booking_removal();

CREATE OR REPLACE FUNCTION crm_entries.check_runtime_local_booking() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  utc_pattern constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9][.][0-9]{3}Z$';
  booking_start text := NEW.calendar->>'start';
  booking_end text := NEW.calendar->>'end';
BEGIN
  IF (NEW.calendar - ARRAY['start', 'end']) IS DISTINCT FROM
       (COALESCE(OLD.calendar, '{}'::jsonb) - ARRAY['start', 'end'])
     OR jsonb_typeof(NEW.calendar->'start') IS DISTINCT FROM 'string'
     OR jsonb_typeof(NEW.calendar->'end') IS DISTINCT FROM 'string'
     OR booking_start !~ utc_pattern
     OR booking_end !~ utc_pattern
     OR NOT pg_input_is_valid(booking_start, 'timestamp with time zone')
     OR NOT pg_input_is_valid(booking_end, 'timestamp with time zone') THEN
    RAISE EXCEPTION 'A local booking requires valid UTC start and end timestamps' USING ERRCODE = '23514';
  END IF;

  IF OLD.calendar IS NOT NULL AND (
    NULLIF(OLD.calendar->>'eventId', '') IS NOT NULL
    OR NOT COALESCE(pg_input_is_valid(OLD.calendar->>'start', 'timestamp with time zone'), false)
  ) THEN
    RAISE EXCEPTION 'Only local bookings with valid dates can be moved' USING ERRCODE = '23514';
  END IF;

  IF (OLD.calendar->>'start')::timestamptz <= statement_timestamp()
     OR booking_start::timestamptz <= statement_timestamp()
     OR booking_end::timestamptz <= booking_start::timestamptz
     OR OLD.execution->>'status' IN ('running', 'completed')
     OR NOT EXISTS (
       SELECT 1 FROM crm_entries.opportunities AS opportunity
       WHERE (opportunity.company_id, opportunity.id) = (OLD.company_id, OLD.opportunity_id)
         AND opportunity.sales_status = 'accepted'
     )
     OR EXISTS (
       SELECT 1 FROM crm_crew.history AS history
       WHERE (history.company_id, history.job_id) = (OLD.company_id, OLD.opportunity_id)
         AND history.status IN ('scheduled', 'completed')
     ) THEN
    RAISE EXCEPTION 'Local booking requires a future window and an accepted job without crew work'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER runtime_local_booking ON crm_entries.jobs;
CREATE TRIGGER runtime_local_booking
BEFORE UPDATE OF calendar ON crm_entries.jobs
FOR EACH ROW WHEN (current_user = 'ecogrand_runtime' AND NEW.calendar IS NOT NULL)
EXECUTE FUNCTION crm_entries.check_runtime_local_booking();

COMMIT;
