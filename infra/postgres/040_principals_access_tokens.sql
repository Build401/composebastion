-- Service principals, hashed API credentials, scoped grants, and generic OIDC.

CREATE TABLE IF NOT EXISTS service_accounts (
  id uuid PRIMARY KEY,
  name text NOT NULL UNIQUE,
  description text,
  maximum_role text NOT NULL CHECK (maximum_role IN ('admin', 'operator', 'viewer')),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id uuid PRIMARY KEY,
  token_id text NOT NULL UNIQUE,
  service_account_id uuid NOT NULL REFERENCES service_accounts(id) ON DELETE CASCADE,
  name text NOT NULL,
  secret_sha256 text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '90 days',
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT api_tokens_token_id_format CHECK (token_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  CONSTRAINT api_tokens_secret_hash_format CHECK (secret_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT api_tokens_expiry_window CHECK (
    expires_at > created_at AND expires_at <= created_at + interval '365 days'
  )
);

CREATE INDEX IF NOT EXISTS api_tokens_service_account_idx
  ON api_tokens (service_account_id, expires_at DESC);

CREATE INDEX IF NOT EXISTS api_tokens_active_lookup_idx
  ON api_tokens (token_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS access_grants (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES admin_users(id) ON DELETE CASCADE,
  service_account_id uuid REFERENCES service_accounts(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'operator', 'viewer')),
  scope_type text NOT NULL CHECK (scope_type IN ('global', 'host', 'host_tag')),
  host_id uuid REFERENCES docker_hosts(id) ON DELETE CASCADE,
  host_tag text,
  created_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT access_grants_one_principal CHECK (
    (user_id IS NOT NULL AND service_account_id IS NULL)
    OR (user_id IS NULL AND service_account_id IS NOT NULL)
  ),
  CONSTRAINT access_grants_scope_shape CHECK (
    (scope_type = 'global' AND host_id IS NULL AND host_tag IS NULL)
    OR (scope_type = 'host' AND host_id IS NOT NULL AND host_tag IS NULL)
    OR (scope_type = 'host_tag' AND host_id IS NULL AND btrim(COALESCE(host_tag, '')) <> '')
  ),
  CONSTRAINT access_grants_owner_global_user CHECK (
    role <> 'owner' OR (user_id IS NOT NULL AND scope_type = 'global')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS access_grants_user_scope_idx
  ON access_grants (user_id, role, scope_type, host_id, host_tag) NULLS NOT DISTINCT
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS access_grants_service_scope_idx
  ON access_grants (service_account_id, role, scope_type, host_id, host_tag) NULLS NOT DISTINCT
  WHERE service_account_id IS NOT NULL;

CREATE OR REPLACE FUNCTION enforce_service_account_grant_ceiling()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  maximum_role text;
BEGIN
  IF NEW.service_account_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT accounts.maximum_role INTO maximum_role
  FROM service_accounts AS accounts
  WHERE accounts.id = NEW.service_account_id;
  IF NEW.role = 'owner'
    OR (CASE NEW.role WHEN 'admin' THEN 3 WHEN 'operator' THEN 2 ELSE 1 END)
       > (CASE maximum_role WHEN 'admin' THEN 3 WHEN 'operator' THEN 2 ELSE 1 END) THEN
    RAISE EXCEPTION 'service-account grant exceeds its maximum role' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS access_grants_service_account_ceiling ON access_grants;
CREATE TRIGGER access_grants_service_account_ceiling
BEFORE INSERT OR UPDATE OF service_account_id, role ON access_grants
FOR EACH ROW EXECUTE FUNCTION enforce_service_account_grant_ceiling();

CREATE OR REPLACE FUNCTION enforce_user_grant_ceiling()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  maximum_role text;
BEGIN
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT users.role INTO maximum_role FROM admin_users AS users WHERE users.id = NEW.user_id;
  IF (CASE NEW.role WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'operator' THEN 2 ELSE 1 END)
       > (CASE maximum_role WHEN 'owner' THEN 4 WHEN 'admin' THEN 3 WHEN 'operator' THEN 2 ELSE 1 END) THEN
    RAISE EXCEPTION 'user grant exceeds the principal maximum role' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS access_grants_user_ceiling ON access_grants;
CREATE TRIGGER access_grants_user_ceiling
BEFORE INSERT OR UPDATE OF user_id, role ON access_grants
FOR EACH ROW EXECUTE FUNCTION enforce_user_grant_ceiling();

INSERT INTO access_grants (id, user_id, role, scope_type)
SELECT gen_random_uuid(), users.id, users.role, 'global'
FROM admin_users AS users
WHERE NOT EXISTS (
  SELECT 1 FROM access_grants AS grants
  WHERE grants.user_id = users.id AND grants.scope_type = 'global'
);

ALTER TABLE admin_users
  ADD COLUMN IF NOT EXISTS local_login_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS oidc_issuer text,
  ADD COLUMN IF NOT EXISTS oidc_subject text;

CREATE UNIQUE INDEX IF NOT EXISTS admin_users_oidc_identity_idx
  ON admin_users (oidc_issuer, oidc_subject)
  WHERE oidc_issuer IS NOT NULL AND oidc_subject IS NOT NULL;

ALTER TABLE audit_events
  ADD COLUMN IF NOT EXISTS principal_type text,
  ADD COLUMN IF NOT EXISTS principal_id uuid,
  ADD COLUMN IF NOT EXISTS service_account_id uuid REFERENCES service_accounts(id) ON DELETE SET NULL;

UPDATE audit_events
SET principal_type = 'user', principal_id = user_id
WHERE user_id IS NOT NULL AND principal_type IS NULL;

ALTER TABLE audit_events
  DROP CONSTRAINT IF EXISTS audit_events_principal_type_check,
  ADD CONSTRAINT audit_events_principal_type_check
    CHECK (principal_type IS NULL OR principal_type IN ('user', 'service_account', 'system'));

CREATE INDEX IF NOT EXISTS audit_events_principal_idx
  ON audit_events (principal_type, principal_id, created_at DESC);

CREATE TABLE IF NOT EXISTS oidc_provider_config (
  id uuid PRIMARY KEY,
  issuer_url text NOT NULL,
  client_id text NOT NULL,
  client_secret_encrypted text NOT NULL,
  audience text NOT NULL,
  group_claim text NOT NULL DEFAULT 'groups',
  enabled boolean NOT NULL DEFAULT false,
  allow_jit boolean NOT NULL DEFAULT false,
  singleton boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
  created_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oidc_provider_https CHECK (issuer_url ~ '^https://')
);

CREATE TABLE IF NOT EXISTS oidc_group_mappings (
  id uuid PRIMARY KEY,
  provider_id uuid NOT NULL REFERENCES oidc_provider_config(id) ON DELETE CASCADE,
  group_value text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
  scope_type text NOT NULL CHECK (scope_type IN ('global', 'host', 'host_tag')),
  host_id uuid REFERENCES docker_hosts(id) ON DELETE CASCADE,
  host_tag text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oidc_group_mappings_scope_shape CHECK (
    (scope_type = 'global' AND host_id IS NULL AND host_tag IS NULL)
    OR (scope_type = 'host' AND host_id IS NOT NULL AND host_tag IS NULL)
    OR (scope_type = 'host_tag' AND host_id IS NULL AND btrim(COALESCE(host_tag, '')) <> '')
  ),
  UNIQUE NULLS NOT DISTINCT (provider_id, group_value, role, scope_type, host_id, host_tag)
);

CREATE TABLE IF NOT EXISTS oidc_login_attempts (
  id uuid PRIMARY KEY,
  provider_id uuid NOT NULL REFERENCES oidc_provider_config(id) ON DELETE CASCADE,
  state_sha256 text NOT NULL UNIQUE,
  nonce_sha256 text NOT NULL,
  code_verifier_encrypted text NOT NULL,
  redirect_uri text NOT NULL,
  return_path text NOT NULL DEFAULT '/',
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT oidc_login_attempts_state_hash CHECK (state_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT oidc_login_attempts_nonce_hash CHECK (nonce_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT oidc_login_attempts_expiry CHECK (
    expires_at > created_at AND expires_at <= created_at + interval '10 minutes'
  ),
  CONSTRAINT oidc_login_attempts_return_path CHECK (return_path ~ '^/' AND return_path !~ '^//')
);

CREATE INDEX IF NOT EXISTS oidc_login_attempts_expiry_idx
  ON oidc_login_attempts (expires_at)
  WHERE consumed_at IS NULL;
