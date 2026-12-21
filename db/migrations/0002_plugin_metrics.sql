-- Neon Postgres schema for plugin download and like metrics shared across
-- the web directory and Turboism desktop client.

CREATE TABLE IF NOT EXISTS plugin_metrics (
  plugin_id TEXT PRIMARY KEY,
  downloads BIGINT NOT NULL DEFAULT 0,
  likes BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plugin_like_actors (
  plugin_id TEXT NOT NULL,
  actor_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (plugin_id, actor_key)
);

CREATE INDEX IF NOT EXISTS idx_plugin_like_actors_actor
  ON plugin_like_actors (actor_key);
