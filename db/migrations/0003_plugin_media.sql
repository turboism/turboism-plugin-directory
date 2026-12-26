-- Neon Postgres sidecar schema for plugin cover images and screenshot galleries.
-- Stored independently from the frozen Ed25519-signed Catalog v2 JSON contract.

CREATE TABLE IF NOT EXISTS plugin_media (
  media_id TEXT PRIMARY KEY,
  plugin_id TEXT,
  owner_github_id BIGINT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('cover', 'screenshot')),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
  width INTEGER NOT NULL CHECK (width > 0),
  height INTEGER NOT NULL CHECK (height > 0),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  sha256 TEXT NOT NULL,
  alt_text TEXT NOT NULL DEFAULT '',
  storage_key TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plugin_media_plugin_role_sort
  ON plugin_media (plugin_id, role, sort_order ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_plugin_media_owner_created
  ON plugin_media (owner_github_id, created_at DESC);

CREATE TABLE IF NOT EXISTS plugin_media_blobs (
  storage_key TEXT PRIMARY KEY,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
  bytes_base64 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
