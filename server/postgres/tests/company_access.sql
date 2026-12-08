-- Run on a disposable database after 001_company_access.sql, as a role that can SET ROLE.
BEGIN;
SET LOCAL ROLE ecogrand_access_admin;

INSERT INTO crm_access.companies (id, slug, name) VALUES
  ('00000000-0000-4000-8000-000000000001', 'ecocut-test', 'EcoCut Test'),
  ('00000000-0000-4000-8000-000000000002', 'ecoair-test', 'EcoAir Test');

INSERT INTO crm_access.users (id, disabled_at) VALUES
  ('00000000-0000-4000-8000-000000000011', NULL),
  ('00000000-0000-4000-8000-000000000012', NULL),
  ('00000000-0000-4000-8000-000000000013', NULL),
  ('00000000-0000-4000-8000-000000000014', statement_timestamp());

INSERT INTO crm_access.identities (issuer, subject, user_id) VALUES
  ('https://issuer.example', 'owner', '00000000-0000-4000-8000-000000000011'),
  ('https://issuer.example', 'worker', '00000000-0000-4000-8000-000000000012'),
  ('https://other.example', 'worker', '00000000-0000-4000-8000-000000000013'),
  ('https://issuer.example', 'disabled', '00000000-0000-4000-8000-000000000014');

INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000011', 'owner'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000011', 'owner'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000012', 'employee'),
  ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000014', 'employee');

DO $test$
BEGIN
  BEGIN
    INSERT INTO crm_access.identities (issuer, subject, user_id)
    VALUES ('https://issuer.example', 'worker', '00000000-0000-4000-8000-000000000011');
    RAISE EXCEPTION 'Duplicate identity was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END
$test$;
COMMIT;

-- Exercise an actual company row policy outside the access schema.
CREATE SCHEMA isolation_fixture;
CREATE TABLE isolation_fixture.jobs (
  id int PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES crm_access.companies (id)
);
INSERT INTO isolation_fixture.jobs VALUES
  (1, '00000000-0000-4000-8000-000000000001'),
  (2, '00000000-0000-4000-8000-000000000002');
ALTER TABLE isolation_fixture.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE isolation_fixture.jobs FORCE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA isolation_fixture TO ecogrand_runtime;
GRANT SELECT, INSERT ON isolation_fixture.jobs TO ecogrand_runtime;
CREATE POLICY scoped_jobs ON isolation_fixture.jobs TO ecogrand_runtime
USING (crm_access.active_company_role(company_id) IS NOT NULL)
WITH CHECK (crm_access.active_company_role(company_id) IS NOT NULL);

SET ROLE ecogrand_runtime;
BEGIN;
SET LOCAL crm.identity_issuer = 'https://issuer.example';
SET LOCAL crm.identity_subject = 'worker';
SET LOCAL crm.company_id = '00000000-0000-4000-8000-000000000002';

DO $test$
BEGIN
  IF current_user <> 'ecogrand_runtime'
    OR EXISTS (SELECT FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls))
    OR NOT row_security_active('isolation_fixture.jobs')
    OR NOT row_security_active('crm_access.memberships') THEN
    RAISE EXCEPTION 'Test is not running under row security';
  END IF;
  IF (SELECT array_agg(slug) FROM crm_access.companies) IS DISTINCT FROM ARRAY['ecoair-test']
    OR (SELECT array_agg(role) FROM crm_access.memberships) IS DISTINCT FROM ARRAY['employee']
    OR (SELECT array_agg(id) FROM isolation_fixture.jobs) IS DISTINCT FROM ARRAY[2] THEN
    RAISE EXCEPTION 'Worker saw the wrong company, membership, or jobs';
  END IF;
  INSERT INTO isolation_fixture.jobs VALUES (3, '00000000-0000-4000-8000-000000000002');
  BEGIN
    INSERT INTO isolation_fixture.jobs VALUES (4, '00000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'Cross-company write succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE crm_access.memberships SET role = 'owner';
    RAISE EXCEPTION 'Runtime could change a membership';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$test$;
COMMIT;

DO $test$
BEGIN
  IF EXISTS (SELECT FROM isolation_fixture.jobs) THEN
    RAISE EXCEPTION 'Company context survived commit';
  END IF;
END
$test$;

BEGIN;
SET LOCAL crm.identity_issuer = 'https://issuer.example';
SET LOCAL crm.identity_subject = 'owner';
SET LOCAL crm.company_id = '00000000-0000-4000-8000-000000000001';

DO $test$
BEGIN
  IF (SELECT array_agg(id) FROM isolation_fixture.jobs) IS DISTINCT FROM ARRAY[1] THEN
    RAISE EXCEPTION 'Owner with two memberships saw more than the selected company';
  END IF;
  PERFORM set_config('crm.company_id', '00000000-0000-4000-8000-000000000002', true);
  IF (SELECT array_agg(id ORDER BY id) FROM isolation_fixture.jobs) IS DISTINCT FROM ARRAY[2, 3] THEN
    RAISE EXCEPTION 'Owner could not switch to the other company';
  END IF;
  PERFORM set_config('crm.identity_subject', 'worker', true);
  PERFORM set_config('crm.company_id', '00000000-0000-4000-8000-000000000001', true);
  IF EXISTS (SELECT FROM isolation_fixture.jobs) THEN
    RAISE EXCEPTION 'Single-company worker could switch to the other company';
  END IF;
  PERFORM set_config('crm.company_id', '00000000-0000-4000-8000-000000000002', true);
  PERFORM set_config('crm.identity_issuer', 'https://other.example', true);
  IF EXISTS (SELECT FROM isolation_fixture.jobs) THEN
    RAISE EXCEPTION 'A matching subject from another issuer inherited access';
  END IF;
  PERFORM set_config('crm.identity_issuer', 'https://issuer.example', true);
  PERFORM set_config('crm.identity_subject', 'disabled', true);
  IF EXISTS (SELECT FROM isolation_fixture.jobs) THEN
    RAISE EXCEPTION 'Disabled user inherited access';
  END IF;
  PERFORM set_config('crm.identity_subject', 'owner', true);
  PERFORM set_config('crm.company_id', 'invalid-uuid', true);
  IF EXISTS (SELECT FROM isolation_fixture.jobs) THEN
    RAISE EXCEPTION 'Invalid context returned data';
  END IF;
END
$test$;
ROLLBACK;

DO $test$
BEGIN
  IF EXISTS (SELECT FROM isolation_fixture.jobs) THEN
    RAISE EXCEPTION 'Company context survived rollback';
  END IF;
END
$test$;

RESET ROLE;
BEGIN;
SET LOCAL ROLE ecogrand_access_admin;
UPDATE crm_access.memberships SET revoked_at = statement_timestamp()
WHERE company_id = '00000000-0000-4000-8000-000000000002'
  AND user_id = '00000000-0000-4000-8000-000000000012';
COMMIT;

BEGIN;
SET LOCAL ROLE ecogrand_runtime;
SET LOCAL crm.identity_issuer = 'https://issuer.example';
SET LOCAL crm.identity_subject = 'worker';
SET LOCAL crm.company_id = '00000000-0000-4000-8000-000000000002';
DO $test$
BEGIN
  IF EXISTS (SELECT FROM isolation_fixture.jobs)
    OR EXISTS (SELECT FROM crm_access.memberships)
    OR EXISTS (SELECT FROM crm_access.companies) THEN
    RAISE EXCEPTION 'Revoked membership still grants access';
  END IF;
END
$test$;
ROLLBACK;
