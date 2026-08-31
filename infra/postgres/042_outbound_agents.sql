-- NAT-friendly outbound agents with one-time enrollment and reconnect-safe evidence.

CREATE TABLE IF NOT EXISTS agent_enrollments (
  id uuid PRIMARY KEY,
  host_id uuid NOT NULL REFERENCES docker_hosts(id) ON DELETE CASCADE,
  token_sha256 text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  consumed_at timestamptz,
  revoked_at timestamptz,
  created_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_enrollments_token_hash_format CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT agent_enrollments_expiry_window CHECK (
    expires_at > created_at AND expires_at <= created_at + interval '15 minutes'
  ),
  CONSTRAINT agent_enrollments_terminal_state CHECK (consumed_at IS NULL OR revoked_at IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS agent_enrollments_one_active_host_idx
  ON agent_enrollments (host_id)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS outbound_agents (
  id uuid PRIMARY KEY,
  host_id uuid NOT NULL UNIQUE REFERENCES docker_hosts(id) ON DELETE CASCADE,
  credential_sha256 text NOT NULL,
  previous_credential_sha256 text,
  previous_credential_valid_until timestamptz,
  status text NOT NULL DEFAULT 'offline'
    CHECK (status IN ('connected', 'reconnecting', 'offline', 'incompatible', 'revoked')),
  protocol_version integer NOT NULL DEFAULT 1 CHECK (protocol_version >= 1),
  agent_version text,
  last_heartbeat_at timestamptz,
  connected_at timestamptz,
  revoked_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT outbound_agents_credential_hash_format CHECK (credential_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT outbound_agents_previous_credential_shape CHECK (
    (previous_credential_sha256 IS NULL AND previous_credential_valid_until IS NULL)
    OR (
      previous_credential_sha256 ~ '^[0-9a-f]{64}$'
      AND previous_credential_valid_until IS NOT NULL
      AND previous_credential_valid_until <= updated_at + interval '10 minutes'
    )
  )
);

CREATE INDEX IF NOT EXISTS outbound_agents_status_heartbeat_idx
  ON outbound_agents (status, last_heartbeat_at DESC);

CREATE TABLE IF NOT EXISTS outbound_agent_operations (
  id uuid PRIMARY KEY,
  agent_id uuid NOT NULL REFERENCES outbound_agents(id) ON DELETE CASCADE,
  operation_job_id uuid REFERENCES operation_jobs(id) ON DELETE SET NULL,
  command_id uuid NOT NULL,
  remote_operation_id text,
  command_type text NOT NULL,
  payload_digest text NOT NULL,
  payload_encrypted text NOT NULL,
  deadline timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sent', 'running', 'cancelling', 'completed', 'failed', 'cancelled', 'expired')),
  resume_cursor text,
  result_encrypted text,
  error text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT outbound_agent_operations_payload_digest_format CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT outbound_agent_operations_remote_operation_id_length CHECK (
    remote_operation_id IS NULL OR length(remote_operation_id) BETWEEN 1 AND 128
  ),
  CONSTRAINT outbound_agent_operations_deadline_future CHECK (deadline > created_at),
  UNIQUE (agent_id, command_id)
);

CREATE INDEX IF NOT EXISTS outbound_agent_operations_dispatch_idx
  ON outbound_agent_operations (agent_id, deadline, created_at)
  WHERE status IN ('queued', 'sent', 'running', 'cancelling');

CREATE TABLE IF NOT EXISTS outbound_agent_operation_chunks (
  operation_id uuid NOT NULL REFERENCES outbound_agent_operations(id) ON DELETE CASCADE,
  sequence bigint NOT NULL CHECK (sequence >= 0),
  stream text NOT NULL CHECK (stream IN ('stdout', 'stderr', 'data')),
  payload_encrypted text NOT NULL,
  payload_digest text NOT NULL CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operation_id, sequence)
);
