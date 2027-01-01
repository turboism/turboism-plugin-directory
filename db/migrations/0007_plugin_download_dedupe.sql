-- Unique downloader ledger: count each actor at most once per plugin version.
-- Prevents repeated install/update retries and dependency installs from inflating
-- the public download counter while still counting each released version once.
CREATE TABLE IF NOT EXISTS plugin_download_actors (
  plugin_id TEXT NOT NULL,
  actor_key TEXT NOT NULL,
  version_key TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (plugin_id, actor_key, version_key)
);
