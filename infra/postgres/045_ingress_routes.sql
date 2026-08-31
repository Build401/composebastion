-- Traefik v3 gateways and ComposeBastion-owned ingress route declarations.

CREATE TABLE IF NOT EXISTS ingress_gateways (
  id uuid PRIMARY KEY,
  host_id uuid NOT NULL REFERENCES docker_hosts(id) ON DELETE RESTRICT,
  name text NOT NULL,
  provider text NOT NULL DEFAULT 'traefik_v3' CHECK (provider = 'traefik_v3'),
  management_mode text NOT NULL CHECK (management_mode IN ('existing', 'managed')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'ready', 'warning', 'failed', 'disabled')),
  compose_stack_id uuid REFERENCES compose_stacks(id) ON DELETE SET NULL,
  config jsonb NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (host_id, name)
);

CREATE TABLE IF NOT EXISTS ingress_routes (
  id uuid PRIMARY KEY,
  gateway_id uuid NOT NULL REFERENCES ingress_gateways(id) ON DELETE RESTRICT,
  host_id uuid NOT NULL REFERENCES docker_hosts(id) ON DELETE RESTRICT,
  stack_id uuid NOT NULL REFERENCES compose_stacks(id) ON DELETE RESTRICT,
  service_name text NOT NULL,
  domain text NOT NULL,
  path text NOT NULL DEFAULT '/',
  target_port integer NOT NULL CHECK (target_port BETWEEN 1 AND 65535),
  tls_enabled boolean NOT NULL DEFAULT true,
  certificate_resolver text,
  health_probe_url text,
  managed_label_keys text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'warning', 'failed', 'disabled')),
  validation_evidence jsonb NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ingress_routes_domain_format CHECK (
    domain = lower(domain)
    AND domain ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$'
  ),
  CONSTRAINT ingress_routes_path_format CHECK (path ~ '^/'),
  CONSTRAINT ingress_routes_service_nonempty CHECK (btrim(service_name) <> ''),
  CONSTRAINT ingress_routes_tls_shape CHECK (
    tls_enabled OR certificate_resolver IS NULL
  ),
  UNIQUE (gateway_id, domain, path)
);

CREATE INDEX IF NOT EXISTS ingress_routes_stack_idx
  ON ingress_routes (stack_id, status);

CREATE INDEX IF NOT EXISTS ingress_routes_host_idx
  ON ingress_routes (host_id, status);
