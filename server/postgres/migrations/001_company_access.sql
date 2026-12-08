BEGIN;

-- Provision group roles separately from any login or credentials.
DO $roles$
DECLARE
  group_name text;
BEGIN
  FOREACH group_name IN ARRAY ARRAY['ecogrand_runtime', 'ecogrand_access_admin'] LOOP
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = group_name) THEN
      EXECUTE format(
        'CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
        group_name
      );
    END IF;

    IF EXISTS (
      SELECT FROM pg_roles AS r
      WHERE r.rolname = group_name
        AND (
          r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole
          OR r.rolreplication OR r.rolbypassrls
          OR EXISTS (SELECT FROM pg_auth_members AS m WHERE m.member = r.oid)
        )
    ) THEN
      RAISE EXCEPTION 'Unsafe privileges on access role %', group_name;
    END IF;
  END LOOP;
END
$roles$;

CREATE SCHEMA crm_access;
REVOKE ALL ON SCHEMA crm_access FROM PUBLIC;
GRANT USAGE ON SCHEMA crm_access TO ecogrand_runtime, ecogrand_access_admin;

CREATE TABLE crm_access.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (name ~ '[^[:space:]]')
);

CREATE TABLE crm_access.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  disabled_at timestamptz
);

CREATE TABLE crm_access.identities (
  issuer text COLLATE "C" NOT NULL CHECK (issuer ~ '[^[:space:]]'),
  subject text COLLATE "C" NOT NULL CHECK (subject ~ '[^[:space:]]'),
  user_id uuid NOT NULL REFERENCES crm_access.users (id),
  PRIMARY KEY (issuer, subject)
);

CREATE INDEX identities_user_idx ON crm_access.identities (user_id);

CREATE TABLE crm_access.memberships (
  company_id uuid NOT NULL REFERENCES crm_access.companies (id),
  user_id uuid NOT NULL REFERENCES crm_access.users (id),
  role text NOT NULL CHECK (role IN ('owner', 'employee')),
  granted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  revoked_at timestamptz CHECK (revoked_at IS NULL OR revoked_at >= granted_at),
  PRIMARY KEY (company_id, user_id)
);

CREATE INDEX memberships_user_idx ON crm_access.memberships (user_id);

CREATE FUNCTION crm_access.current_company_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN pg_input_is_valid(company, 'uuid') THEN company::uuid END
  FROM (SELECT current_setting('crm.company_id', true)) AS context(company)
$$;

ALTER TABLE crm_access.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_access.companies FORCE ROW LEVEL SECURITY;
ALTER TABLE crm_access.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_access.users FORCE ROW LEVEL SECURITY;
ALTER TABLE crm_access.identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_access.identities FORCE ROW LEVEL SECURITY;
ALTER TABLE crm_access.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_access.memberships FORCE ROW LEVEL SECURITY;

CREATE POLICY runtime_identity ON crm_access.identities FOR SELECT TO ecogrand_runtime
USING (
  issuer = current_setting('crm.identity_issuer', true)
  AND subject = current_setting('crm.identity_subject', true)
);

CREATE POLICY runtime_user ON crm_access.users FOR SELECT TO ecogrand_runtime
USING (
  disabled_at IS NULL
  AND EXISTS (SELECT FROM crm_access.identities AS i WHERE i.user_id = users.id)
);

CREATE POLICY runtime_membership ON crm_access.memberships FOR SELECT TO ecogrand_runtime
USING (
  company_id = crm_access.current_company_id()
  AND revoked_at IS NULL
  AND EXISTS (SELECT FROM crm_access.users AS u WHERE u.id = memberships.user_id)
);

-- Invoker privileges keep the membership and user filters in effect.
CREATE FUNCTION crm_access.active_company_role(target_company_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT m.role
  FROM crm_access.memberships AS m
  JOIN crm_access.users AS u ON u.id = m.user_id
  JOIN crm_access.identities AS i ON i.user_id = u.id
  WHERE m.company_id = target_company_id
    AND m.company_id = crm_access.current_company_id()
    AND m.revoked_at IS NULL
    AND u.disabled_at IS NULL
    AND i.issuer = current_setting('crm.identity_issuer', true)
    AND i.subject = current_setting('crm.identity_subject', true)
$$;

CREATE POLICY runtime_company ON crm_access.companies FOR SELECT TO ecogrand_runtime
USING (crm_access.active_company_role(id) IS NOT NULL);

CREATE POLICY access_admin_company ON crm_access.companies TO ecogrand_access_admin USING (true);
CREATE POLICY access_admin_user ON crm_access.users TO ecogrand_access_admin USING (true);
CREATE POLICY access_admin_identity ON crm_access.identities TO ecogrand_access_admin USING (true);
CREATE POLICY access_admin_membership ON crm_access.memberships TO ecogrand_access_admin USING (true);

REVOKE ALL ON ALL TABLES IN SCHEMA crm_access FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA crm_access FROM PUBLIC;
GRANT SELECT ON ALL TABLES IN SCHEMA crm_access TO ecogrand_runtime, ecogrand_access_admin;
GRANT EXECUTE ON FUNCTION crm_access.current_company_id(), crm_access.active_company_role(uuid)
  TO ecogrand_runtime;

GRANT INSERT ON ALL TABLES IN SCHEMA crm_access TO ecogrand_access_admin;
GRANT UPDATE (name) ON crm_access.companies TO ecogrand_access_admin;
GRANT UPDATE (disabled_at) ON crm_access.users TO ecogrand_access_admin;
GRANT UPDATE (role, revoked_at) ON crm_access.memberships TO ecogrand_access_admin;

COMMIT;
