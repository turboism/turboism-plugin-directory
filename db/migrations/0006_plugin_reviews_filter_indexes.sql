-- Partial composite indexes on plugin_reviews for version-filtered
-- GET /api/v2/reviews queries so pluginVersion and cubismVersion filters
-- use index scans instead of scanning all visible reviews for a plugin.

CREATE INDEX IF NOT EXISTS idx_plugin_reviews_plugin_version
  ON plugin_reviews (plugin_id, plugin_version, updated_at DESC)
  WHERE hidden = FALSE;

CREATE INDEX IF NOT EXISTS idx_plugin_reviews_plugin_cubism_version
  ON plugin_reviews (plugin_id, cubism_version, updated_at DESC)
  WHERE hidden = FALSE;
