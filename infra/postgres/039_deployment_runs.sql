-- Recovery-backed deployments and the shared durable product-event outbox.

CREATE TABLE IF NOT EXISTS product_events (
  id uuid PRIMARY KEY,
  event_type text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info', 'warning', 'error', 'critical')),
  aggregate_type text NOT NULL,
  aggregate_id text NOT NULL,
  host_id uuid REFERENCES docker_hosts(id) ON DELETE SET NULL,
  actor_type text NOT NULL CHECK (actor_type IN ('user', 'service_account', 'system')),
  actor_id uuid,
  payload jsonb NOT NULL DEFAULT '{}',
  deduplication_key text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_events_event_type_format
    CHECK (event_type ~ '^[a-z0-9]+([._-][a-z0-9]+)*$'),
  CONSTRAINT product_events_actor_identity
    CHECK ((actor_type = 'system' AND actor_id IS NULL) OR (actor_type <> 'system' AND actor_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS product_events_deduplication_idx
  ON product_events (deduplication_key)
  WHERE deduplication_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS product_events_outbox_idx
  ON product_events (occurred_at, id)
  WHERE published_at IS NULL;

CREATE INDEX IF NOT EXISTS product_events_aggregate_idx
  ON product_events (aggregate_type, aggregate_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS deployment_runs (
  id uuid PRIMARY KEY,
  stack_id uuid REFERENCES compose_stacks(id) ON DELETE RESTRICT,
  host_id uuid NOT NULL REFERENCES docker_hosts(id) ON DELETE RESTRICT,
  target_key text NOT NULL,
  source_id uuid REFERENCES deployment_sources(id) ON DELETE SET NULL,
  operation_job_id uuid REFERENCES operation_jobs(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'planned' CHECK (state IN (
    'planned', 'awaiting_approval', 'preparing', 'deploying', 'verifying',
    'succeeded', 'rolling_back', 'rolled_back', 'failed', 'rollback_failed', 'cancelled'
  )),
  source_revision text,
  uploaded_source_digest text,
  compose_digest text NOT NULL,
  environment_digest text NOT NULL,
  image_lock_digest text NOT NULL,
  image_lock_yaml text NOT NULL,
  resolved_images jsonb NOT NULL DEFAULT '{}',
  previous_stack_version_id uuid REFERENCES compose_stack_versions(id) ON DELETE RESTRICT,
  trigger_principal_type text NOT NULL CHECK (trigger_principal_type IN ('user', 'service_account', 'system')),
  trigger_principal_id uuid,
  idempotency_key text NOT NULL,
  recovery_point_id uuid REFERENCES recovery_points(id) ON DELETE RESTRICT,
  recovery_capture_state text NOT NULL DEFAULT 'pending'
    CHECK (recovery_capture_state IN ('pending', 'not_required', 'ready', 'failed')),
  policy jsonb NOT NULL DEFAULT '{}',
  health_gate jsonb NOT NULL DEFAULT '{}',
  plan jsonb NOT NULL DEFAULT '{}',
  health_evidence jsonb NOT NULL DEFAULT '{}',
  rollback_evidence jsonb NOT NULL DEFAULT '{}',
  error text,
  reconciliation_state text NOT NULL DEFAULT 'pending'
    CHECK (reconciliation_state IN ('pending', 'reconciled', 'manual_intervention_required')),
  cancellation_requested_at timestamptz,
  mutation_started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT deployment_runs_exact_source CHECK (
    (source_revision IS NOT NULL AND uploaded_source_digest IS NULL)
    OR (source_revision IS NULL AND uploaded_source_digest IS NOT NULL)
  ),
  CONSTRAINT deployment_runs_source_revision_format CHECK (
    source_revision IS NULL OR source_revision ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'
  ),
  CONSTRAINT deployment_runs_uploaded_source_digest_format CHECK (
    uploaded_source_digest IS NULL OR uploaded_source_digest ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT deployment_runs_compose_digest_format CHECK (compose_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT deployment_runs_environment_digest_format CHECK (environment_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT deployment_runs_image_lock_digest_format CHECK (image_lock_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT deployment_runs_trigger_identity CHECK (
    (trigger_principal_type = 'system' AND trigger_principal_id IS NULL)
    OR (trigger_principal_type <> 'system' AND trigger_principal_id IS NOT NULL)
  ),
  CONSTRAINT deployment_runs_idempotency_key_nonempty CHECK (btrim(idempotency_key) <> ''),
  CONSTRAINT deployment_runs_target_key_nonempty CHECK (btrim(target_key) <> ''),
  CONSTRAINT deployment_runs_completion_shape CHECK (
    (state IN ('succeeded', 'rolled_back', 'failed', 'rollback_failed', 'cancelled') AND completed_at IS NOT NULL)
    OR (state NOT IN ('succeeded', 'rolled_back', 'failed', 'rollback_failed', 'cancelled') AND completed_at IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS deployment_runs_idempotency_idx
  ON deployment_runs (trigger_principal_type, trigger_principal_id, idempotency_key)
  NULLS NOT DISTINCT;

CREATE UNIQUE INDEX IF NOT EXISTS deployment_runs_active_stack_idx
  ON deployment_runs (stack_id)
  WHERE state IN ('planned', 'awaiting_approval', 'preparing', 'deploying', 'verifying', 'rolling_back');

CREATE UNIQUE INDEX IF NOT EXISTS deployment_runs_active_target_idx
  ON deployment_runs (host_id, target_key)
  WHERE state IN ('planned', 'awaiting_approval', 'preparing', 'deploying', 'verifying', 'rolling_back');

CREATE INDEX IF NOT EXISTS deployment_runs_host_created_idx
  ON deployment_runs (host_id, created_at DESC);

CREATE TABLE IF NOT EXISTS deployment_run_transitions (
  id uuid PRIMARY KEY,
  deployment_run_id uuid NOT NULL REFERENCES deployment_runs(id) ON DELETE CASCADE,
  from_state text,
  to_state text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}',
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT deployment_run_transitions_from_state CHECK (
    from_state IS NULL OR from_state IN (
      'planned', 'awaiting_approval', 'preparing', 'deploying', 'verifying',
      'succeeded', 'rolling_back', 'rolled_back', 'failed', 'rollback_failed', 'cancelled'
    )
  ),
  CONSTRAINT deployment_run_transitions_to_state CHECK (to_state IN (
    'planned', 'awaiting_approval', 'preparing', 'deploying', 'verifying',
    'succeeded', 'rolling_back', 'rolled_back', 'failed', 'rollback_failed', 'cancelled'
  ))
);

CREATE INDEX IF NOT EXISTS deployment_run_transitions_run_idx
  ON deployment_run_transitions (deployment_run_id, created_at, id);

CREATE OR REPLACE FUNCTION preserve_deployment_run_plan()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.stack_id IS DISTINCT FROM OLD.stack_id AND NOT (OLD.stack_id IS NULL AND NEW.stack_id IS NOT NULL))
    OR NEW.host_id IS DISTINCT FROM OLD.host_id
    OR NEW.target_key IS DISTINCT FROM OLD.target_key
    OR NEW.source_id IS DISTINCT FROM OLD.source_id
    OR NEW.source_revision IS DISTINCT FROM OLD.source_revision
    OR NEW.uploaded_source_digest IS DISTINCT FROM OLD.uploaded_source_digest
    OR NEW.compose_digest IS DISTINCT FROM OLD.compose_digest
    OR NEW.environment_digest IS DISTINCT FROM OLD.environment_digest
    OR NEW.image_lock_digest IS DISTINCT FROM OLD.image_lock_digest
    OR NEW.image_lock_yaml IS DISTINCT FROM OLD.image_lock_yaml
    OR NEW.resolved_images IS DISTINCT FROM OLD.resolved_images
    OR NEW.previous_stack_version_id IS DISTINCT FROM OLD.previous_stack_version_id
    OR NEW.trigger_principal_type IS DISTINCT FROM OLD.trigger_principal_type
    OR NEW.trigger_principal_id IS DISTINCT FROM OLD.trigger_principal_id
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR NEW.policy IS DISTINCT FROM OLD.policy
    OR NEW.health_gate IS DISTINCT FROM OLD.health_gate
    OR NEW.plan IS DISTINCT FROM OLD.plan
  THEN
    RAISE EXCEPTION 'deployment run plan and source bindings are immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deployment_runs_preserve_plan ON deployment_runs;
CREATE TRIGGER deployment_runs_preserve_plan
  BEFORE UPDATE ON deployment_runs
  FOR EACH ROW EXECUTE FUNCTION preserve_deployment_run_plan();
