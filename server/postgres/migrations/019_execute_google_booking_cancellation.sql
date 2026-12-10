BEGIN;

CREATE TABLE crm_entries.booking_cancellation_executions (
  company_id uuid NOT NULL,
  job_id text NOT NULL,
  request_id uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  completed_at timestamptz CHECK (completed_at >= started_at),
  PRIMARY KEY (company_id, job_id, request_id),
  FOREIGN KEY (company_id, job_id, request_id)
    REFERENCES crm_entries.booking_cancellation_requests (company_id, job_id, id)
);

ALTER TABLE crm_entries.booking_cancellation_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_entries.booking_cancellation_executions FORCE ROW LEVEL SECURITY;

CREATE POLICY booking_execution_requester ON crm_entries.booking_cancellation_executions
TO ecogrand_runtime
USING (EXISTS (
  SELECT 1 FROM crm_entries.booking_cancellation_requests AS request
  WHERE (request.company_id, request.job_id, request.id) =
        (booking_cancellation_executions.company_id, booking_cancellation_executions.job_id,
         booking_cancellation_executions.request_id)
    AND request.confirmed_at IS NOT NULL
));

CREATE POLICY booking_execution_complete_once ON crm_entries.booking_cancellation_executions
AS RESTRICTIVE FOR UPDATE TO ecogrand_runtime
USING (completed_at IS NULL)
WITH CHECK (completed_at = statement_timestamp());

GRANT SELECT ON crm_entries.booking_cancellation_executions TO ecogrand_runtime;
GRANT INSERT (company_id, job_id, request_id)
  ON crm_entries.booking_cancellation_executions TO ecogrand_runtime;
GRANT UPDATE (completed_at) ON crm_entries.booking_cancellation_executions TO ecogrand_runtime;

CREATE OR REPLACE FUNCTION crm_entries.check_runtime_booking_removal() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.calendar IS NOT NULL
     OR OLD.calendar IS NULL
     OR (OLD.calendar->>'start')::timestamptz IS NULL
     OR (OLD.calendar->>'start')::timestamptz <= transaction_timestamp()
     OR OLD.execution->>'status' IN ('running', 'completed')
     OR EXISTS (
       SELECT 1 FROM crm_crew.history AS history
       WHERE (history.company_id, history.job_id) = (OLD.company_id, OLD.opportunity_id)
         AND history.status IN ('scheduled', 'completed')
     )
     OR (
       NULLIF(OLD.calendar->>'eventId', '') IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM crm_entries.booking_cancellation_executions AS execution
         JOIN crm_entries.booking_cancellation_requests AS request
           ON (request.company_id, request.job_id, request.id) =
              (execution.company_id, execution.job_id, execution.request_id)
         WHERE (execution.company_id, execution.job_id) = (OLD.company_id, OLD.opportunity_id)
           AND execution.completed_at IS NOT NULL
           AND request.booking = OLD.calendar
       )
     ) THEN
    RAISE EXCEPTION 'Booking cannot be removed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
