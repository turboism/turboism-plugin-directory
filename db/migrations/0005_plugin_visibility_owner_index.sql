-- Composite index on plugin_visibility(owner_github_id, plugin_id ASC)
-- so GET /api/submissions/mine can index-scan a single author's plugins
-- in O(K) instead of scanning the entire plugin_visibility table.

CREATE INDEX IF NOT EXISTS idx_plugin_visibility_owner_github_id
  ON plugin_visibility (owner_github_id, plugin_id ASC);
