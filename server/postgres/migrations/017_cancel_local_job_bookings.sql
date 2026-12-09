BEGIN;

GRANT UPDATE (calendar) ON crm_entries.jobs TO ecogrand_runtime;

CREATE FUNCTION crm_entries.check_runtime_booking_removal() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.calendar IS NOT NULL
     OR OLD.calendar IS NULL
     OR NULLIF(OLD.calendar->>'eventId', '') IS NOT NULL
     OR (OLD.calendar->>'start')::timestamptz IS NULL
     OR (OLD.calendar->>'start')::timestamptz <= statement_timestamp()
     OR OLD.execution->>'status' IN ('running', 'completed')
     OR EXISTS (
       SELECT 1 FROM crm_crew.history AS history
       WHERE (history.company_id, history.job_id) = (OLD.company_id, OLD.opportunity_id)
         AND history.status IN ('scheduled', 'completed')
     ) THEN
    RAISE EXCEPTION 'Only unlinked future bookings can be removed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER runtime_booking_removal
BEFORE UPDATE OF calendar ON crm_entries.jobs
FOR EACH ROW WHEN (current_user = 'ecogrand_runtime')
EXECUTE FUNCTION crm_entries.check_runtime_booking_removal();

COMMIT;
