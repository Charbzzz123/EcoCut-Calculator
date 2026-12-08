BEGIN;

CREATE SCHEMA crm_crew;
REVOKE ALL ON SCHEMA crm_crew FROM PUBLIC;
GRANT USAGE ON SCHEMA crm_crew TO ecogrand_entries_import;

CREATE TABLE crm_crew.roster (
  company_id uuid NOT NULL REFERENCES crm_entries.sources (company_id),
  id text NOT NULL CHECK (id <> ''),
  hourly_rate numeric NOT NULL CHECK (hourly_rate >= 0 AND hourly_rate < 'Infinity'),
  status text NOT NULL CHECK (status IN ('active', 'inactive')),
  legacy_record jsonb NOT NULL CHECK (jsonb_typeof(legacy_record) = 'object'),
  PRIMARY KEY (company_id, id)
);

CREATE TABLE crm_crew.assignments (
  company_id uuid NOT NULL REFERENCES crm_entries.sources (company_id),
  id text NOT NULL CHECK (id <> ''),
  job_id text,
  PRIMARY KEY (company_id, id),
  FOREIGN KEY (company_id, job_id) REFERENCES crm_entries.jobs (company_id, opportunity_id)
);

CREATE TABLE crm_crew.history (
  company_id uuid NOT NULL,
  id text NOT NULL CHECK (id <> ''),
  employee_id text NOT NULL,
  job_id text,
  assignment_id text,
  continuity_id text,
  linked_hours_id text,
  hours_worked numeric NOT NULL CHECK (hours_worked >= 0 AND hours_worked < 'Infinity'),
  status text NOT NULL CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  legacy_record jsonb NOT NULL CHECK (jsonb_typeof(legacy_record) = 'object'),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, id, employee_id),
  FOREIGN KEY (company_id, employee_id) REFERENCES crm_crew.roster (company_id, id),
  FOREIGN KEY (company_id, job_id) REFERENCES crm_entries.jobs (company_id, opportunity_id),
  FOREIGN KEY (company_id, assignment_id) REFERENCES crm_crew.assignments (company_id, id),
  FOREIGN KEY (company_id, continuity_id) REFERENCES crm_crew.history (company_id, id),
  CHECK (continuity_id IS DISTINCT FROM id)
);

CREATE TABLE crm_crew.hours (
  company_id uuid NOT NULL,
  id text NOT NULL CHECK (id <> ''),
  employee_id text NOT NULL,
  job_id text,
  assignment_id text,
  history_id text,
  hours numeric NOT NULL CHECK (hours >= 0 AND hours < 'Infinity'),
  work_date date NOT NULL,
  source text NOT NULL CHECK (source IN ('manual', 'clock', 'assignment')),
  legacy_record jsonb NOT NULL CHECK (jsonb_typeof(legacy_record) = 'object'),
  PRIMARY KEY (company_id, id),
  UNIQUE (company_id, id, employee_id),
  FOREIGN KEY (company_id, employee_id) REFERENCES crm_crew.roster (company_id, id),
  FOREIGN KEY (company_id, job_id) REFERENCES crm_entries.jobs (company_id, opportunity_id),
  FOREIGN KEY (company_id, assignment_id) REFERENCES crm_crew.assignments (company_id, id),
  FOREIGN KEY (company_id, history_id, employee_id)
    REFERENCES crm_crew.history (company_id, id, employee_id)
);

ALTER TABLE crm_crew.history ADD FOREIGN KEY (company_id, linked_hours_id, employee_id)
  REFERENCES crm_crew.hours (company_id, id, employee_id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE crm_crew.imports (
  company_id uuid PRIMARY KEY REFERENCES crm_entries.imports (company_id),
  snapshot_sha256 text NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT statement_timestamp()
);

DO $policies$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['roster', 'assignments', 'history', 'hours', 'imports']
  LOOP
    EXECUTE format('ALTER TABLE crm_crew.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE crm_crew.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY company_import ON crm_crew.%I TO ecogrand_entries_import
       USING (company_id = crm_access.current_company_id())', table_name);
  END LOOP;
END
$policies$;

GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA crm_crew TO ecogrand_entries_import;

COMMIT;
