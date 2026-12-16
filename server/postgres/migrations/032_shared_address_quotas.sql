BEGIN;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ecogrand_address_reserver') THEN
    CREATE ROLE ecogrand_address_reserver NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT FROM pg_roles AS role
    WHERE role.rolname = 'ecogrand_address_reserver'
      AND (
        role.rolcanlogin OR role.rolsuper OR role.rolcreatedb OR role.rolcreaterole
        OR role.rolreplication OR role.rolbypassrls
        OR EXISTS (SELECT FROM pg_auth_members AS m WHERE m.member = role.oid)
      )
  ) THEN
    RAISE EXCEPTION 'Unsafe privileges on ecogrand_address_reserver';
  END IF;
END
$roles$;

CREATE TABLE crm_usage.address_quota_groups (
  group_key text PRIMARY KEY CHECK (group_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  autocomplete_cap bigint NOT NULL CHECK (autocomplete_cap BETWEEN 1 AND 9007199254740991),
  place_details_cap bigint NOT NULL CHECK (place_details_cap BETWEEN 1 AND 9007199254740991)
);
ALTER TABLE crm_usage.address_accounts
  ADD COLUMN quota_group_key text REFERENCES crm_usage.address_quota_groups (group_key);
CREATE INDEX address_accounts_quota_group_idx ON crm_usage.address_accounts (quota_group_key)
  WHERE quota_group_key IS NOT NULL;

REVOKE ALL ON crm_usage.address_quota_groups FROM PUBLIC;
GRANT SELECT, INSERT ON crm_usage.address_quota_groups TO ecogrand_access_admin;
GRANT UPDATE (autocomplete_cap, place_details_cap)
  ON crm_usage.address_quota_groups TO ecogrand_access_admin;
GRANT UPDATE (quota_group_key) ON crm_usage.address_accounts TO ecogrand_access_admin;

GRANT USAGE ON SCHEMA crm_access, crm_usage TO ecogrand_address_reserver;
GRANT EXECUTE ON FUNCTION crm_access.current_company_id(), crm_access.active_company_role(uuid)
  TO ecogrand_address_reserver;
GRANT SELECT ON crm_access.identities, crm_access.users, crm_access.memberships
  TO ecogrand_address_reserver;
ALTER POLICY runtime_identity ON crm_access.identities TO ecogrand_runtime, ecogrand_address_reserver;
ALTER POLICY runtime_user ON crm_access.users TO ecogrand_runtime, ecogrand_address_reserver;
ALTER POLICY runtime_membership ON crm_access.memberships TO ecogrand_runtime, ecogrand_address_reserver;

CREATE POLICY address_account_reserver ON crm_usage.address_accounts
  FOR SELECT TO ecogrand_address_reserver USING (true);
CREATE POLICY address_monthly_reserver ON crm_usage.address_monthly
  TO ecogrand_address_reserver USING (true);
GRANT SELECT ON crm_usage.address_accounts, crm_usage.address_monthly, crm_usage.address_quota_groups
  TO ecogrand_address_reserver;
GRANT INSERT, UPDATE (count, updated_at) ON crm_usage.address_monthly TO ecogrand_address_reserver;
GRANT UPDATE (autocomplete_cap) ON crm_usage.address_quota_groups TO ecogrand_address_reserver;

REVOKE INSERT, UPDATE (count, updated_at) ON crm_usage.address_monthly FROM ecogrand_runtime;
DROP POLICY address_monthly_runtime_insert ON crm_usage.address_monthly;
DROP POLICY address_monthly_runtime_update ON crm_usage.address_monthly;

-- New import rows must be reconciled before their account joins a shared cap.
ALTER POLICY address_monthly_import ON crm_usage.address_monthly WITH CHECK (
  company_id = crm_access.current_company_id() AND EXISTS (
    SELECT FROM crm_usage.address_accounts AS account
    WHERE account.company_id = address_monthly.company_id AND account.id = address_monthly.account_id
      AND account.quota_group_key IS NULL
  )
);

CREATE FUNCTION crm_usage.reserve_address_request(
  target_account_id uuid, target_month text, target_metric text, company_cap bigint
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  target_company_id uuid := crm_access.current_company_id();
  quota_group text;
  group_cap bigint;
  group_count numeric;
BEGIN
  IF crm_access.active_company_role(target_company_id) IS NULL THEN
    RAISE insufficient_privilege USING MESSAGE = 'Address usage account unavailable.';
  END IF;
  IF company_cap IS NULL OR company_cap NOT BETWEEN 1 AND 9007199254740991
    OR target_month IS NULL OR target_month !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'
    OR target_metric IS NULL OR target_metric NOT IN ('autocomplete_requests', 'place_details_requests')
  THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid address quota reservation.';
  END IF;

  SELECT account.quota_group_key INTO quota_group
  FROM crm_usage.address_accounts AS account
  WHERE account.company_id = target_company_id AND account.id = target_account_id;
  IF NOT FOUND THEN
    RAISE insufficient_privilege USING MESSAGE = 'Address usage account unavailable.';
  END IF;

  IF quota_group IS NOT NULL THEN
    -- Serialize reservations for the group before counting across its accounts.
    -- Updating the row also forces a stale higher-isolation snapshot to retry.
    UPDATE crm_usage.address_quota_groups AS limits
    SET autocomplete_cap = limits.autocomplete_cap
    WHERE limits.group_key = quota_group
    RETURNING CASE target_metric WHEN 'autocomplete_requests' THEN limits.autocomplete_cap
      ELSE limits.place_details_cap END INTO STRICT group_cap;

    SELECT COALESCE(sum(usage.count), 0) INTO group_count
    FROM crm_usage.address_accounts AS account
    JOIN crm_usage.address_monthly AS usage
      ON usage.company_id = account.company_id AND usage.account_id = account.id
    WHERE account.quota_group_key = quota_group
      AND usage.month_key = target_month AND usage.metric = target_metric;
    IF group_count >= group_cap THEN RETURN false; END IF;
  END IF;

  INSERT INTO crm_usage.address_monthly AS usage
    (company_id, account_id, month_key, metric, count, updated_at)
  VALUES (target_company_id, target_account_id, target_month, target_metric, 1, statement_timestamp())
  ON CONFLICT (company_id, account_id, month_key, metric) DO UPDATE
  SET count = usage.count + 1, updated_at = excluded.updated_at
  WHERE usage.count < company_cap;
  RETURN FOUND;
END
$$;

ALTER FUNCTION crm_usage.reserve_address_request(uuid, text, text, bigint)
  OWNER TO ecogrand_address_reserver;
REVOKE ALL ON FUNCTION crm_usage.reserve_address_request(uuid, text, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_usage.reserve_address_request(uuid, text, text, bigint) TO ecogrand_runtime;

COMMIT;
