BEGIN;

-- The runtime can update calendar only. The existing guard records prior windows.
ALTER TABLE crm_entries.jobs ADD COLUMN booking_history jsonb NOT NULL DEFAULT '[]'::jsonb;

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

  IF booking_start::timestamptz <= statement_timestamp()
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
  IF OLD.calendar IS NOT NULL AND OLD.calendar IS DISTINCT FROM NEW.calendar THEN
    IF (OLD.calendar->>'start')::timestamptz <= statement_timestamp() AND
       current_setting('crm.reviewed_booking', true) IS DISTINCT FROM OLD.opportunity_id THEN
      RAISE EXCEPTION 'Review the old appointment before moving it' USING ERRCODE = '23514';
    END IF;
    NEW.booking_history := OLD.booking_history || jsonb_build_array(jsonb_build_object(
      'start', OLD.calendar->>'start', 'end', OLD.calendar->>'end',
      'revision', OLD.calendar_revision::text, 'movedAt', statement_timestamp()));
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
