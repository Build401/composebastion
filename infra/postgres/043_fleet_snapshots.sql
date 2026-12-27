-- Persisted fleet projections decouple dashboard reads from remote host fan-out.

CREATE TABLE IF NOT EXISTS fleet_host_snapshots (
  id uuid PRIMARY KEY,
  host_id uuid NOT NULL REFERENCES docker_hosts(id) ON DELETE CASCADE,
  connectivity text NOT NULL CHECK (connectivity IN ('online', 'stale', 'offline', 'unknown')),
  version_compatible boolean,
  resource_summary jsonb NOT NULL DEFAULT '{}',
  container_health jsonb NOT NULL DEFAULT '{}',
  stack_health jsonb NOT NULL DEFAULT '{}',
  image_updates integer NOT NULL DEFAULT 0 CHECK (image_updates >= 0),
  recovery_ready boolean NOT NULL DEFAULT false,
  active_alerts integer NOT NULL DEFAULT 0 CHECK (active_alerts >= 0),
  latest_deployment_state text,
  agent_status text,
  error text,
  observed_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fleet_host_snapshots_deployment_state CHECK (
    latest_deployment_state IS NULL OR latest_deployment_state IN (
      'planned', 'awaiting_approval', 'preparing', 'deploying', 'verifying',
      'succeeded', 'rolling_back', 'rolled_back', 'failed', 'rollback_failed', 'cancelled'
    )
  ),
  CONSTRAINT fleet_host_snapshots_agent_status CHECK (
    agent_status IS NULL OR agent_status IN ('connected', 'reconnecting', 'offline', 'incompatible', 'revoked')
  )
);

CREATE INDEX IF NOT EXISTS fleet_host_snapshots_latest_idx
  ON fleet_host_snapshots (host_id, observed_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS host_metric_snapshots (
  id uuid PRIMARY KEY,
  host_id uuid NOT NULL REFERENCES docker_hosts(id) ON DELETE CASCADE,
  metrics jsonb NOT NULL,
  observed_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS host_metric_snapshots_host_observed_idx
  ON host_metric_snapshots (host_id, observed_at DESC);
