-- Neon Postgres schema for first-party 1-5 star ratings, versioned text reviews,
-- and verified maintainer replies. Pre-aggregated rating_count and rating_sum
-- live on plugin_metrics so directory listings and GET /api/v2/metrics avoid
-- per-plugin review scans.

ALTER TABLE plugin_metrics
  ADD COLUMN IF NOT EXISTS rating_count BIGINT NOT NULL DEFAULT 0;

ALTER TABLE plugin_metrics
  ADD COLUMN IF NOT EXISTS rating_sum BIGINT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS plugin_reviews (
  review_id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  author_key TEXT NOT NULL,
  author_github_id BIGINT NOT NULL,
  author_provider TEXT NOT NULL DEFAULT 'github'
    CHECK (author_provider IN ('github', 'discord', 'google')),
  author_login TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  author_avatar_url TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  body TEXT NOT NULL DEFAULT '',
  plugin_version TEXT NOT NULL,
  cubism_version TEXT,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plugin_id, author_key)
);

CREATE INDEX IF NOT EXISTS idx_plugin_reviews_plugin_updated
  ON plugin_reviews (plugin_id, updated_at DESC)
  WHERE hidden = FALSE;

CREATE INDEX IF NOT EXISTS idx_plugin_reviews_plugin_rating
  ON plugin_reviews (plugin_id, rating, updated_at DESC)
  WHERE hidden = FALSE;

CREATE TABLE IF NOT EXISTS plugin_review_replies (
  review_id TEXT PRIMARY KEY REFERENCES plugin_reviews(review_id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  author_github_id BIGINT NOT NULL,
  author_login TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  author_avatar_url TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plugin_review_replies_plugin
  ON plugin_review_replies (plugin_id);
