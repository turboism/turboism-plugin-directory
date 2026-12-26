-- Neon Postgres sidecar schema for plugin cover thumbnails and screenshot galleries.
-- Stored independently of the frozen Ed25519-signed Catalog v2 JSON contract.

CREATE TABLE IF NOT EXISTS plugin_media_blobs (
  storage_key TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  bytes BYTEA NOT NULL,
  owner_github_id BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plugin_media (
  media_id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cover', 'screenshot')),
  content_type TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  alt_text TEXT NOT NULL DEFAULT '',
  storage_key TEXT NOT NULL REFERENCES plugin_media_blobs(storage_key),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plugin_media_plugin_kind_order
  ON plugin_media (plugin_id, kind, sort_order ASC, created_at ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_plugin_media_single_cover
  ON plugin_media (plugin_id)
  WHERE kind = 'cover';

CREATE TABLE IF NOT EXISTS plugin_media_staging (
  media_id TEXT PRIMARY KEY,
  owner_github_id BIGINT NOT NULL,
  plugin_id TEXT,
  content_type TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL REFERENCES plugin_media_blobs(storage_key),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plugin_media_staging_owner
  ON plugin_media_staging (owner_github_id, created_at DESC);
