-- Neon Postgres schema for instant Turboism Plugin Directory metadata,
-- visibility controls, atomic Ed25519-signed catalog snapshots, and audit log.

CREATE TABLE IF NOT EXISTS plugin_visibility (
  plugin_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  owner_github_id BIGINT NOT NULL,
  owner_login TEXT NOT NULL,
  repo_id BIGINT NOT NULL,
  repository TEXT NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS catalog_snapshots (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation_id TEXT NOT NULL,
  catalog_version INTEGER NOT NULL,
  catalog_json TEXT NOT NULL,
  signature_json TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS store_audit_log (
  id BIGSERIAL PRIMARY KEY,
  actor_github_id BIGINT NOT NULL,
  action TEXT NOT NULL,
  plugin_id TEXT NOT NULL,
  details_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_store_audit_log_plugin_created
  ON store_audit_log (plugin_id, created_at DESC);
