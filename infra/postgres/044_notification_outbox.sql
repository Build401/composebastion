-- Product-event subscriptions and durable, retryable multi-provider deliveries.

ALTER TABLE notification_channels
  ADD COLUMN IF NOT EXISTS signing_secret_encrypted text,
  ADD COLUMN IF NOT EXISTS last_tested_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_test_status text;

CREATE TABLE IF NOT EXISTS notification_subscriptions (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  channel_id uuid NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
  event_types text[] NOT NULL DEFAULT '{}',
  minimum_severity text NOT NULL DEFAULT 'info'
    CHECK (minimum_severity IN ('info', 'warning', 'error', 'critical')),
  host_ids uuid[] NOT NULL DEFAULT '{}',
  host_tags text[] NOT NULL DEFAULT '{}',
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notification_subscriptions_enabled_idx
  ON notification_subscriptions (enabled, minimum_severity);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id uuid PRIMARY KEY,
  product_event_id uuid NOT NULL REFERENCES product_events(id) ON DELETE RESTRICT,
  subscription_id uuid REFERENCES notification_subscriptions(id) ON DELETE SET NULL,
  channel_id uuid NOT NULL REFERENCES notification_channels(id) ON DELETE RESTRICT,
  provider text NOT NULL CHECK (provider IN ('email', 'webhook', 'slack', 'discord', 'teams_workflow')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'delivering', 'delivered', 'failed')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  request_summary jsonb NOT NULL DEFAULT '{}',
  response_summary jsonb NOT NULL DEFAULT '{}',
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (product_event_id, subscription_id)
);

CREATE INDEX IF NOT EXISTS notification_deliveries_due_idx
  ON notification_deliveries (next_attempt_at, created_at)
  WHERE status IN ('pending', 'delivering');

CREATE INDEX IF NOT EXISTS notification_deliveries_event_idx
  ON notification_deliveries (product_event_id, created_at);
