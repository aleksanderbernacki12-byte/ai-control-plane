-- migrate:up
CREATE EXTENSION IF NOT EXISTS citext;

-- Unqualified names resolve in each plane's own schema; public stays for extension types such as vector.
ALTER ROLE api_app SET search_path = control, public;
ALTER ROLE ai_app SET search_path = ai, public;

-- The server cancels runaway statements itself; the client-side query_timeout only stops waiting.
ALTER ROLE api_app SET statement_timeout = '2s';
ALTER ROLE ai_app SET statement_timeout = '2s';

DO $$ BEGIN EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database()); END $$;

-- Null when no tenant is set, so every RLS policy matches nothing (fail closed).
CREATE FUNCTION control.current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

CREATE TABLE control.tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 63),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE control.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE control.memberships (
  tenant_id uuid NOT NULL REFERENCES control.tenants (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES control.users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'developer', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE TABLE control.api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES control.tenants (id) ON DELETE CASCADE,
  key_id text NOT NULL UNIQUE CHECK (key_id ~ '^[0-9a-f]{16}$'),
  secret_hash bytea NOT NULL CHECK (length(secret_hash) = 32),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'developer', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz
);

CREATE INDEX api_keys_tenant_id_idx ON control.api_keys (tenant_id);

ALTER TABLE control.tenants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON control.tenants USING (id = control.current_tenant_id());

ALTER TABLE control.memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON control.memberships USING (tenant_id = control.current_tenant_id());

ALTER TABLE control.api_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON control.api_keys USING (tenant_id = control.current_tenant_id());

-- Users are global identities: a tenant sees only its members. Inserting is allowed so a membership can follow;
-- the new row is invisible until then, so inserts must not use RETURNING.
ALTER TABLE control.users ENABLE ROW LEVEL SECURITY;
CREATE POLICY users_select ON control.users FOR SELECT USING (
  EXISTS (SELECT 1 FROM control.memberships m WHERE m.user_id = users.id AND m.tenant_id = control.current_tenant_id())
);
CREATE POLICY users_insert ON control.users FOR INSERT WITH CHECK (true);
CREATE POLICY users_update ON control.users FOR UPDATE USING (
  EXISTS (SELECT 1 FROM control.memberships m WHERE m.user_id = users.id AND m.tenant_id = control.current_tenant_id())
);

-- Authentication runs before the tenant is known; this is the only path across tenants (ADR 0008).
CREATE FUNCTION control.find_api_key(lookup_key_id text)
  RETURNS TABLE (
    id uuid, tenant_id uuid, secret_hash bytea, role text,
    expires_at timestamptz, revoked_at timestamptz, tenant_status text
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = control, pg_temp
  AS $$
    SELECT k.id, k.tenant_id, k.secret_hash, k.role, k.expires_at, k.revoked_at, t.status
    FROM control.api_keys k
    JOIN control.tenants t ON t.id = k.tenant_id
    WHERE k.key_id = lookup_key_id
  $$;
REVOKE ALL ON FUNCTION control.find_api_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION control.find_api_key(text) TO api_app;

-- migrate:down
DROP FUNCTION control.find_api_key(text);
DROP TABLE control.api_keys, control.memberships, control.users, control.tenants;
DROP FUNCTION control.current_tenant_id();
DO $$ BEGIN EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO PUBLIC', current_database()); END $$;
ALTER ROLE ai_app RESET statement_timeout;
ALTER ROLE api_app RESET statement_timeout;
ALTER ROLE ai_app RESET search_path;
ALTER ROLE api_app RESET search_path;
DROP EXTENSION IF EXISTS citext;
