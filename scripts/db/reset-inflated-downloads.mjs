#!/usr/bin/env node
// One-off production build repair for counters inflated before download deduplication.
// Guarded by a marker row so rebuilds never reset counts again.
import { neon } from "@neondatabase/serverless";
import { resolveNeonConnectionString } from "../../lib/storage/neon-store.mjs";

if (process.env.VERCEL_ENV !== "production") {
  console.log("Skipping pre-deduplication download counter repair outside production.");
  process.exit(0);
}
const connectionString = resolveNeonConnectionString(process.env);
if (!connectionString) {
  console.error("DATABASE_URL or POSTGRES_URL is required for the download counter repair.");
  process.exit(1);
}
const sql = neon(connectionString);
await sql`CREATE TABLE IF NOT EXISTS plugin_metric_repairs (
  repair_key TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`;
const rows = await sql`WITH repair AS (
  INSERT INTO plugin_metric_repairs (repair_key)
  VALUES ('2026-12-31-reset-inflated-downloads')
  ON CONFLICT DO NOTHING
  RETURNING repair_key
)
UPDATE plugin_metrics
SET downloads = 0, updated_at = NOW()
WHERE plugin_id IN (
  'dev.turboism.plugin.recent-preview',
  'dev.turboism.plugin.recent-project-board'
) AND EXISTS (SELECT 1 FROM repair)
RETURNING plugin_id, downloads`;
console.log(
  rows.length > 0
    ? `Reset ${rows.length} inflated download counter(s): ${rows.map((row) => row.plugin_id).join(", ")}`
    : "Pre-deduplication download counter repair already applied.",
);
