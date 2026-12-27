ALTER TABLE docker_hosts ADD COLUMN IF NOT EXISTS browser_address text;
CREATE TABLE IF NOT EXISTS app_access_settings (
  host_id uuid NOT NULL REFERENCES docker_hosts(id) ON DELETE CASCADE,
  access_key text NOT NULL,
  preferred_url text,
  endpoint_id text,
  protocol text CHECK (protocol IN ('http', 'https')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (host_id, access_key)
);
CREATE TABLE IF NOT EXISTS app_preferences (
  user_id uuid NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  host_id uuid NOT NULL REFERENCES docker_hosts(id) ON DELETE CASCADE,
  access_key text NOT NULL,
  pinned boolean NOT NULL DEFAULT false,
  last_opened_at timestamptz,
  PRIMARY KEY (user_id, host_id, access_key)
);
CREATE TABLE IF NOT EXISTS user_ui_preferences (
  user_id uuid PRIMARY KEY REFERENCES admin_users(id) ON DELETE CASCADE,
  preferences jsonb NOT NULL DEFAULT '{}'
);
