-- Provider-neutral Git automation, webhook deduplication, and polling fallback.

ALTER TABLE deployment_sources
  ADD COLUMN IF NOT EXISTS git_provider text,
  ADD COLUMN IF NOT EXISTS repository_identity text,
  ADD COLUMN IF NOT EXISTS ref_pattern text,
  ADD COLUMN IF NOT EXISTS auto_deploy boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS polling_interval_seconds integer NOT NULL DEFAULT 300,
  ADD COLUMN IF NOT EXISTS webhook_secret_encrypted text,
  ADD COLUMN IF NOT EXISTS last_polled_at timestamptz;

ALTER TABLE deployment_analyses
  ADD COLUMN IF NOT EXISTS requested_source_revision text;

ALTER TABLE deployment_analyses
  DROP CONSTRAINT IF EXISTS deployment_analyses_requested_revision_format,
  ADD CONSTRAINT deployment_analyses_requested_revision_format
    CHECK (requested_source_revision IS NULL OR requested_source_revision ~ '^[0-9a-f]{40}([0-9a-f]{24})?$');

ALTER TABLE deployment_sources
  DROP CONSTRAINT IF EXISTS deployment_sources_git_provider_check,
  DROP CONSTRAINT IF EXISTS deployment_sources_polling_interval_check;

ALTER TABLE deployment_sources
  ADD CONSTRAINT deployment_sources_git_provider_check
    CHECK (git_provider IS NULL OR git_provider IN ('github', 'gitlab', 'gitea')),
  ADD CONSTRAINT deployment_sources_polling_interval_check
    CHECK (polling_interval_seconds BETWEEN 60 AND 86400);

UPDATE deployment_sources
SET
  git_provider = 'github',
  repository_identity = COALESCE(NULLIF(metadata->>'repositoryUrl', ''), source_locator),
  ref_pattern = COALESCE(NULLIF(branch, ''), 'main')
WHERE source_type = 'git'
  AND metadata ? 'legacyGithubRepositoryId'
  AND git_provider IS NULL;

CREATE TABLE IF NOT EXISTS git_webhook_deliveries (
  id uuid PRIMARY KEY,
  source_id uuid NOT NULL REFERENCES deployment_sources(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('github', 'gitlab', 'gitea')),
  provider_delivery_id text NOT NULL,
  commit_sha text NOT NULL,
  repository_identity text NOT NULL,
  ref text NOT NULL,
  signature_valid boolean NOT NULL,
  payload_digest text NOT NULL,
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'accepted', 'ignored', 'duplicate', 'processed', 'failed')),
  deployment_run_id uuid REFERENCES deployment_runs(id) ON DELETE SET NULL,
  deployment_analysis_id uuid REFERENCES deployment_analyses(id) ON DELETE SET NULL,
  operation_job_id uuid REFERENCES operation_jobs(id) ON DELETE SET NULL,
  error text,
  received_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT git_webhook_deliveries_commit_sha_format
    CHECK (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  CONSTRAINT git_webhook_deliveries_payload_digest_format
    CHECK (payload_digest ~ '^[0-9a-f]{64}$'),
  CONSTRAINT git_webhook_deliveries_identity_nonempty CHECK (
    btrim(provider_delivery_id) <> '' AND btrim(repository_identity) <> '' AND btrim(ref) <> ''
  ),
  UNIQUE (provider_delivery_id, source_id, commit_sha)
);

CREATE INDEX IF NOT EXISTS git_webhook_deliveries_source_received_idx
  ON git_webhook_deliveries (source_id, received_at DESC);

CREATE INDEX IF NOT EXISTS git_webhook_deliveries_pending_idx
  ON git_webhook_deliveries (received_at)
  WHERE status IN ('received', 'accepted');

CREATE TABLE IF NOT EXISTS git_poll_states (
  source_id uuid PRIMARY KEY REFERENCES deployment_sources(id) ON DELETE CASCADE,
  deployment_analysis_id uuid REFERENCES deployment_analyses(id) ON DELETE SET NULL,
  last_seen_commit_sha text,
  last_success_at timestamptz,
  next_poll_at timestamptz NOT NULL DEFAULT now(),
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT git_poll_states_commit_sha_format CHECK (
    last_seen_commit_sha IS NULL OR last_seen_commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'
  )
);

CREATE INDEX IF NOT EXISTS git_poll_states_due_idx ON git_poll_states (next_poll_at);
