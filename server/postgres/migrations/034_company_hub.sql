BEGIN;

CREATE TABLE crm_access.access_managers (
  user_id uuid PRIMARY KEY REFERENCES crm_access.users(id)
);
CREATE TABLE crm_access.membership_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES crm_access.companies(id),
  user_id uuid NOT NULL REFERENCES crm_access.users(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  reviewed_by uuid REFERENCES crm_access.users(id),
  reviewed_at timestamptz
);
CREATE UNIQUE INDEX membership_request_pending ON crm_access.membership_requests(company_id,user_id)
  WHERE status='pending';
CREATE INDEX membership_request_rate ON crm_access.membership_requests(user_id,created_at);
CREATE TABLE crm_access.access_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES crm_access.users(id),
  company_id uuid NOT NULL REFERENCES crm_access.companies(id),
  target_id uuid NOT NULL REFERENCES crm_access.users(id),
  action text NOT NULL CHECK (action IN ('requested','approved','denied','revoked')),
  recorded_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE crm_access.access_managers ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_access.access_managers FORCE ROW LEVEL SECURITY;
ALTER TABLE crm_access.membership_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_access.membership_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE crm_access.access_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_access.access_audit FORCE ROW LEVEL SECURITY;
CREATE POLICY manager_admin ON crm_access.access_managers TO ecogrand_access_admin USING (true) WITH CHECK (true);
CREATE POLICY request_admin ON crm_access.membership_requests TO ecogrand_access_admin USING (true) WITH CHECK (true);
CREATE POLICY audit_admin ON crm_access.access_audit TO ecogrand_access_admin USING (true) WITH CHECK (true);
CREATE UNIQUE INDEX one_access_manager ON crm_access.access_managers ((true));
GRANT SELECT, INSERT ON crm_access.access_managers TO ecogrand_access_admin;
GRANT SELECT, INSERT, UPDATE ON crm_access.membership_requests TO ecogrand_access_admin;
GRANT SELECT, INSERT ON crm_access.access_audit TO ecogrand_access_admin;

-- Functions run with the narrowly privileged access administration role.
-- The API supplies only verified issuer and subject in transaction-local settings.
GRANT CREATE ON SCHEMA crm_access TO ecogrand_access_admin;
SET LOCAL ROLE ecogrand_access_admin;

CREATE FUNCTION crm_access.workspace_actor(create_user boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
  v_issuer text := nullif(current_setting('crm.identity_issuer',true),'');
  v_subject text := nullif(current_setting('crm.identity_subject',true),'');
  actor uuid;
  disabled timestamptz;
BEGIN
  IF v_issuer IS NULL OR v_subject IS NULL THEN RAISE insufficient_privilege; END IF;
  IF create_user THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_issuer || chr(31) || v_subject, 1));
  END IF;
  SELECT u.id,u.disabled_at INTO actor,disabled FROM crm_access.identities i
    JOIN crm_access.users u ON u.id=i.user_id WHERE i.issuer=v_issuer AND i.subject=v_subject;
  IF disabled IS NOT NULL THEN RAISE insufficient_privilege; END IF;
  IF actor IS NULL AND create_user THEN
    INSERT INTO crm_access.users DEFAULT VALUES RETURNING id INTO actor;
    INSERT INTO crm_access.identities(issuer,subject,user_id) VALUES(v_issuer,v_subject,actor);
  END IF;
  RETURN actor;
END $$;

CREATE FUNCTION crm_access.workspace_list() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid := crm_access.workspace_actor(false); result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'canManage', EXISTS(SELECT FROM crm_access.access_managers WHERE user_id=actor),
    'companies', coalesce(jsonb_agg(jsonb_build_object(
      'id',c.id,'slug',c.slug,'name',c.name,'role',m.role,
      'pending', EXISTS(SELECT FROM crm_access.membership_requests r WHERE r.company_id=c.id AND r.user_id=actor AND r.status='pending')
    ) ORDER BY c.name,c.id),'[]'::jsonb)
  ) INTO result
  FROM crm_access.companies c LEFT JOIN crm_access.memberships m
    ON m.company_id=c.id AND m.user_id=actor AND m.revoked_at IS NULL;
  RETURN result;
END $$;

CREATE FUNCTION crm_access.workspace_request(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid := crm_access.workspace_actor(true);
BEGIN
  IF NOT EXISTS(SELECT FROM crm_access.companies WHERE id=target) THEN RAISE invalid_parameter_value; END IF;
  IF EXISTS(SELECT FROM crm_access.memberships WHERE company_id=target AND user_id=actor AND revoked_at IS NULL) THEN
    RAISE unique_violation;
  END IF;
  IF EXISTS(SELECT FROM crm_access.membership_requests WHERE company_id=target AND user_id=actor AND status='pending') THEN RETURN; END IF;
  IF (SELECT count(*) FROM crm_access.membership_requests WHERE user_id=actor AND created_at > statement_timestamp()-interval '24 hours') >= 3 THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='request_rate_limit';
  END IF;
  INSERT INTO crm_access.membership_requests(company_id,user_id) VALUES(target,actor);
  INSERT INTO crm_access.access_audit(actor_id,company_id,target_id,action) VALUES(actor,target,actor,'requested');
END $$;

CREATE FUNCTION crm_access.workspace_admin_list() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid := crm_access.workspace_actor(false); result jsonb;
BEGIN
  IF NOT EXISTS(SELECT FROM crm_access.access_managers WHERE user_id=actor) THEN RAISE insufficient_privilege; END IF;
  SELECT jsonb_build_object(
    'requests',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'companyId',r.company_id,'companyName',c.name,
      'userId',r.user_id,'subject',(SELECT issuer || ' | ' || subject FROM crm_access.identities WHERE user_id=r.user_id ORDER BY issuer,subject LIMIT 1),'createdAt',r.created_at)
      ORDER BY r.created_at) FROM crm_access.membership_requests r JOIN crm_access.companies c ON c.id=r.company_id WHERE r.status='pending'),'[]'::jsonb),
    'members',coalesce((SELECT jsonb_agg(jsonb_build_object('companyId',m.company_id,'companyName',c.name,
      'userId',m.user_id,'role',m.role,'subject',(SELECT issuer || ' | ' || subject FROM crm_access.identities WHERE user_id=m.user_id ORDER BY issuer,subject LIMIT 1))
      ORDER BY c.name,m.user_id) FROM crm_access.memberships m JOIN crm_access.companies c ON c.id=m.company_id
      WHERE m.revoked_at IS NULL),'[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;

CREATE FUNCTION crm_access.workspace_review(request_id uuid, approve boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid := crm_access.workspace_actor(false); req crm_access.membership_requests%ROWTYPE;
BEGIN
  IF NOT EXISTS(SELECT FROM crm_access.access_managers WHERE user_id=actor) THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO req FROM crm_access.membership_requests WHERE id=request_id FOR UPDATE;
  IF NOT FOUND OR req.status <> 'pending' THEN RAISE unique_violation; END IF;
  IF approve THEN
    IF EXISTS(SELECT FROM crm_access.users WHERE id=req.user_id AND disabled_at IS NOT NULL) THEN RAISE insufficient_privilege; END IF;
    INSERT INTO crm_access.memberships(company_id,user_id,role) VALUES(req.company_id,req.user_id,'owner')
      ON CONFLICT(company_id,user_id) DO UPDATE SET role='owner',revoked_at=NULL;
  END IF;
  UPDATE crm_access.membership_requests SET status=CASE WHEN approve THEN 'approved' ELSE 'denied' END,
    reviewed_by=actor,reviewed_at=statement_timestamp() WHERE id=request_id;
  INSERT INTO crm_access.access_audit(actor_id,company_id,target_id,action)
    VALUES(actor,req.company_id,req.user_id,CASE WHEN approve THEN 'approved' ELSE 'denied' END);
END $$;

CREATE FUNCTION crm_access.workspace_revoke(target_company uuid, target_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor uuid := crm_access.workspace_actor(false);
BEGIN
  IF NOT EXISTS(SELECT FROM crm_access.access_managers WHERE user_id=actor) THEN RAISE insufficient_privilege; END IF;
  UPDATE crm_access.memberships SET revoked_at=greatest(statement_timestamp(),granted_at)
    WHERE company_id=target_company AND user_id=target_user AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE unique_violation; END IF;
  INSERT INTO crm_access.access_audit(actor_id,company_id,target_id,action) VALUES(actor,target_company,target_user,'revoked');
END $$;

REVOKE ALL ON FUNCTION crm_access.workspace_actor(boolean), crm_access.workspace_list(),
  crm_access.workspace_request(uuid), crm_access.workspace_admin_list(),
  crm_access.workspace_review(uuid,boolean), crm_access.workspace_revoke(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_access.workspace_list(), crm_access.workspace_request(uuid),
  crm_access.workspace_admin_list(), crm_access.workspace_review(uuid,boolean),
  crm_access.workspace_revoke(uuid,uuid) TO ecogrand_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA crm_access FROM ecogrand_access_admin;
COMMIT;
