import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { neonConfig } from "@neondatabase/serverless";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import {
  applyLocalVisibilityOverride,
  getLivePluginDetail,
  getLivePluginDetailByOwnerAndSlug,
  invalidateLiveOwnershipCache,
  loadLiveOwnershipClaims,
  resetLiveOwnershipStateForTest,
} from "../../lib/directory.ts";
import { handleGetPluginMetrics, handleTogglePluginLike } from "../../lib/metrics/http.mjs";
import {
  deletePluginReview,
  loadActorLikedPluginIds,
  loadPluginMedia,
  loadPluginMediaMap,
  loadPluginMetrics,
  loadPluginMetricsMap,
  prefetchPluginMedia,
  prefetchPluginMetrics,
  recordPluginDownload,
  resetMemoryMediaForTest,
  resetMemoryMetricsForTest,
  resetMemoryReviewsForTest,
  resetNeonMediaCacheForTest,
  resetNeonMetricsCacheForTest,
  resetNeonSnapshotCacheForTest,
  savePluginMediaManifest,
  togglePluginLike,
  updateNeonPluginVisibility,
  upsertPluginReview,
} from "../../lib/storage/neon-store.mjs";
import { deployPair, makeCatalog, makePlugin, makeRelease } from "./fixtures.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "test-metrics-session-secret-0123456789abcdef";

let connectionCounter = 0;
function uniqueDatabaseUrl(prefix = "ttl-cache") {
  connectionCounter += 1;
  return `postgres://mock:mock@ep-${prefix}-${connectionCounter}.neon.tech/neondb`;
}

function sqlResult(fields, rows) {
  return {
    command: "SELECT",
    rowCount: rows.length,
    fields,
    rows,
  };
}

function createNeonHarness(state, options = {}) {
  const counts = {
    visibilitySelects: 0,
    metricsMapSelects: 0,
    mediaMapSelects: 0,
    mediaSingleSelects: 0,
    summarySelects: 0,
  };

  const executeSingleQuery = (rawSql, params = []) => {
    const sql = String(rawSql).trim();

    if (
      sql.startsWith("CREATE TABLE") ||
      sql.startsWith("CREATE INDEX") ||
      sql.startsWith("CREATE UNIQUE INDEX") ||
      sql.startsWith("ALTER TABLE")
    ) {
      return sqlResult([], []);
    }
    if (sql.startsWith("SELECT generation_id, catalog_version")) {
      return sqlResult([], []);
    }
    if (sql.startsWith("INSERT INTO plugin_visibility")) {
      for (let i = 0; i < params.length; i += 8) {
        const [pluginId, slug, ownerGithubId, ownerLogin, repoId, repository, claimedAt, hidden] =
          params.slice(i, i + 8);
        if (!state.visibility.has(pluginId)) {
          state.visibility.set(pluginId, {
            plugin_id: pluginId,
            slug,
            owner_github_id: Number(ownerGithubId),
            owner_login: ownerLogin,
            repo_id: Number(repoId),
            repository,
            claimed_at: claimedAt,
            hidden: hidden === true || hidden === "true",
          });
        }
      }
      return sqlResult([], []);
    }
    if (sql.startsWith("INSERT INTO catalog_snapshots")) {
      return sqlResult([], []);
    }
    if (sql.startsWith("INSERT INTO store_audit_log")) {
      return sqlResult([], []);
    }
    if (sql.startsWith("SELECT plugin_id, slug, owner_github_id, owner_login")) {
      counts.visibilitySelects += 1;
      const rows = [...state.visibility.values()]
        .sort((a, b) => a.plugin_id.localeCompare(b.plugin_id))
        .map((row) => [
          row.plugin_id,
          row.slug,
          String(row.owner_github_id),
          row.owner_login,
          String(row.repo_id),
          row.repository,
          row.claimed_at,
          row.hidden ? "t" : "f",
        ]);
      return sqlResult(
        [
          { name: "plugin_id", dataTypeID: 25 },
          { name: "slug", dataTypeID: 25 },
          { name: "owner_github_id", dataTypeID: 20 },
          { name: "owner_login", dataTypeID: 25 },
          { name: "repo_id", dataTypeID: 20 },
          { name: "repository", dataTypeID: 25 },
          { name: "claimed_at", dataTypeID: 25 },
          { name: "hidden", dataTypeID: 16 },
        ],
        rows,
      );
    }
    if (sql.startsWith("SELECT plugin_id, owner_github_id, hidden")) {
      const row = state.visibility.get(params[0]);
      if (!row) return sqlResult([], []);
      return sqlResult(
        [
          { name: "plugin_id", dataTypeID: 25 },
          { name: "owner_github_id", dataTypeID: 20 },
          { name: "hidden", dataTypeID: 16 },
        ],
        [[row.plugin_id, String(row.owner_github_id), row.hidden ? "t" : "f"]],
      );
    }
    if (sql.startsWith("SELECT owner_github_id FROM plugin_visibility WHERE plugin_id = $1")) {
      const row = state.visibility.get(params[0]);
      if (!row) return sqlResult([], []);
      return sqlResult(
        [{ name: "owner_github_id", dataTypeID: 20 }],
        [[String(row.owner_github_id)]],
      );
    }
    if (sql.startsWith("UPDATE plugin_visibility")) {
      const row = state.visibility.get(params[0]);
      if (row) row.hidden = params[1] === true || params[1] === "true";
      return sqlResult([], []);
    }
    if (
      sql.includes("FROM plugin_media") &&
      !sql.includes("plugin_media_staging") &&
      sql.startsWith("SELECT")
    ) {
      if (options.failMediaSelect) {
        throw new Error("simulated plugin_media query failure");
      }
      const includeStorageKey = sql.includes("storage_key");
      const isSingle = sql.includes("WHERE plugin_id = $1");
      if (!includeStorageKey) {
        if (isSingle) counts.mediaSingleSelects += 1;
        else counts.mediaMapSelects += 1;
      }
      const allRows = Array.isArray(state.media) ? state.media : [];
      const filtered = isSingle
        ? allRows.filter((row) => row.plugin_id === String(params[0]))
        : allRows;
      const sorted = [...filtered].sort(
        (a, b) =>
          a.plugin_id.localeCompare(b.plugin_id) ||
          a.kind.localeCompare(b.kind) ||
          a.sort_order - b.sort_order,
      );
      const fields = [
        { name: "media_id", dataTypeID: 25 },
        { name: "plugin_id", dataTypeID: 25 },
        { name: "kind", dataTypeID: 25 },
        { name: "content_type", dataTypeID: 25 },
        { name: "width", dataTypeID: 23 },
        { name: "height", dataTypeID: 23 },
        { name: "sha256", dataTypeID: 25 },
        { name: "alt_text", dataTypeID: 25 },
        ...(includeStorageKey ? [{ name: "storage_key", dataTypeID: 25 }] : []),
        { name: "sort_order", dataTypeID: 23 },
      ];
      const rows = sorted.map((row) => [
        row.media_id,
        row.plugin_id,
        row.kind,
        row.content_type,
        String(row.width),
        String(row.height),
        row.sha256,
        row.alt_text,
        ...(includeStorageKey ? [row.storage_key ?? `media/${row.sha256}.png`] : []),
        String(row.sort_order),
      ]);
      return sqlResult(fields, rows);
    }
    if (sql.includes("FROM plugin_media_staging") && sql.startsWith("SELECT")) {
      const rawIds = params[0];
      const requestedIds = new Set(
        Array.isArray(rawIds)
          ? rawIds.map(String)
          : typeof rawIds === "string"
            ? rawIds
                .replace(/^\{|\}$/g, "")
                .split(",")
                .map((s) => s.replace(/^"|"$/g, ""))
                .filter(Boolean)
            : [],
      );
      const ownerGithubId = Number(params[1]);
      const staged = Array.isArray(state.mediaStaging) ? state.mediaStaging : [];
      const matched = staged.filter(
        (row) => requestedIds.has(row.media_id) && Number(row.owner_github_id) === ownerGithubId,
      );
      return sqlResult(
        [
          { name: "media_id", dataTypeID: 25 },
          { name: "owner_github_id", dataTypeID: 20 },
          { name: "plugin_id", dataTypeID: 25 },
          { name: "content_type", dataTypeID: 25 },
          { name: "width", dataTypeID: 23 },
          { name: "height", dataTypeID: 23 },
          { name: "sha256", dataTypeID: 25 },
          { name: "storage_key", dataTypeID: 25 },
        ],
        matched.map((row) => [
          row.media_id,
          String(row.owner_github_id),
          row.plugin_id ?? null,
          row.content_type,
          String(row.width),
          String(row.height),
          row.sha256,
          row.storage_key,
        ]),
      );
    }
    if (sql.startsWith("DELETE FROM plugin_media WHERE plugin_id = $1")) {
      const pluginId = String(params[0]);
      if (Array.isArray(state.media)) {
        state.media = state.media.filter((row) => row.plugin_id !== pluginId);
      }
      return sqlResult([], []);
    }
    if (sql.startsWith("INSERT INTO plugin_media")) {
      if (!Array.isArray(state.media)) state.media = [];
      state.media.push({
        media_id: String(params[0]),
        plugin_id: String(params[1]),
        kind: String(params[2]),
        content_type: String(params[3]),
        width: Number(params[4]) || 0,
        height: Number(params[5]) || 0,
        sha256: String(params[6]),
        alt_text: String(params[7] ?? ""),
        storage_key: String(params[8]),
        sort_order: Number(params[9]) || 0,
      });
      return sqlResult([], []);
    }
    if (
      sql.startsWith(
        "SELECT plugin_id, downloads, likes, rating_count, rating_sum FROM plugin_metrics",
      ) ||
      sql.startsWith("SELECT plugin_id, downloads, likes FROM plugin_metrics")
    ) {
      counts.metricsMapSelects += 1;
      const rows = [...state.metrics.entries()].map(([pluginId, m]) => [
        pluginId,
        String(m.downloads),
        String(m.likes),
        String(m.ratingCount ?? 0),
        String(m.ratingSum ?? 0),
      ]);
      return sqlResult(
        [
          { name: "plugin_id", dataTypeID: 25 },
          { name: "downloads", dataTypeID: 20 },
          { name: "likes", dataTypeID: 20 },
          { name: "rating_count", dataTypeID: 20 },
          { name: "rating_sum", dataTypeID: 20 },
        ],
        rows,
      );
    }
    if (sql.startsWith("INSERT INTO plugin_metrics")) {
      const pluginId = String(params[0]);
      const current = state.metrics.get(pluginId) ?? { downloads: 0, likes: 0 };
      current.downloads += 1;
      state.metrics.set(pluginId, current);
      return sqlResult(
        [
          { name: "downloads", dataTypeID: 20 },
          { name: "likes", dataTypeID: 20 },
        ],
        [[String(current.downloads), String(current.likes)]],
      );
    }
    if (sql.startsWith("WITH claimed AS")) {
      const pluginId = String(params[0]);
      const actorKey = String(params[1]);
      const versionKey = String(params[2] ?? "");
      if (!(state.downloadActors instanceof Set)) {
        state.downloadActors = new Set();
      }
      const dedupeKey = `${pluginId}\u0000${actorKey}\u0000${versionKey}`;
      const current = state.metrics.get(pluginId) ?? {
        downloads: 0,
        likes: 0,
        ratingCount: 0,
        ratingSum: 0,
      };
      let counted = false;
      if (!state.downloadActors.has(dedupeKey)) {
        state.downloadActors.add(dedupeKey);
        current.downloads += 1;
        state.metrics.set(pluginId, current);
        counted = true;
      }
      return sqlResult(
        [
          { name: "downloads", dataTypeID: 20 },
          { name: "likes", dataTypeID: 20 },
          { name: "counted", dataTypeID: 16 },
        ],
        [[String(current.downloads), String(current.likes), counted ? "t" : "f"]],
      );
    }
    if (sql.startsWith("WITH existing AS") && sql.includes("INSERT INTO plugin_reviews")) {
      const [
        reviewId,
        pluginId,
        authorKey,
        authorGithubId,
        authorProvider,
        authorLogin,
        authorName,
        authorAvatarUrl,
        rating,
        body,
        pluginVersion,
        cubismVersion,
        hasExplicitBody,
      ] = params;
      if (!(state.reviews instanceof Map)) {
        state.reviews = new Map();
      }
      const key = `${pluginId}\u0000${authorKey}`;
      const existing = state.reviews.get(key);
      const numericRating = Number(rating);
      const nowIso = new Date().toISOString();
      const record = existing
        ? {
            ...existing,
            authorProvider,
            authorLogin,
            authorName,
            authorAvatarUrl,
            rating: numericRating,
            body: hasExplicitBody ? body : existing.body,
            pluginVersion,
            cubismVersion: cubismVersion ?? null,
            hidden: false,
            updatedAt: nowIso,
          }
        : {
            reviewId: String(reviewId),
            pluginId: String(pluginId),
            authorKey: String(authorKey),
            authorGithubId: Number(authorGithubId),
            authorProvider: String(authorProvider),
            authorLogin: String(authorLogin),
            authorName: String(authorName ?? ""),
            authorAvatarUrl: String(authorAvatarUrl ?? ""),
            rating: numericRating,
            body: String(body ?? ""),
            pluginVersion: String(pluginVersion),
            cubismVersion: cubismVersion ?? null,
            hidden: false,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
      state.reviews.set(key, record);

      const countDelta = !existing || existing.hidden ? 1 : 0;
      const sumDelta =
        !existing || existing.hidden ? numericRating : numericRating - existing.rating;
      const current = state.metrics.get(String(pluginId)) ?? {
        downloads: 0,
        likes: 0,
        ratingCount: 0,
        ratingSum: 0,
      };
      current.ratingCount = Math.max(0, (current.ratingCount ?? 0) + countDelta);
      current.ratingSum = Math.max(0, (current.ratingSum ?? 0) + sumDelta);
      state.metrics.set(String(pluginId), current);

      return sqlResult(
        [
          { name: "review_id", dataTypeID: 25 },
          { name: "plugin_id", dataTypeID: 25 },
          { name: "author_provider", dataTypeID: 25 },
          { name: "author_login", dataTypeID: 25 },
          { name: "author_name", dataTypeID: 25 },
          { name: "author_avatar_url", dataTypeID: 25 },
          { name: "rating", dataTypeID: 23 },
          { name: "body", dataTypeID: 25 },
          { name: "plugin_version", dataTypeID: 25 },
          { name: "cubism_version", dataTypeID: 25 },
          { name: "created_at", dataTypeID: 25 },
          { name: "updated_at", dataTypeID: 25 },
          { name: "reply_author_github_id", dataTypeID: 20 },
          { name: "reply_author_login", dataTypeID: 25 },
          { name: "reply_author_name", dataTypeID: 25 },
          { name: "reply_author_avatar_url", dataTypeID: 25 },
          { name: "reply_body", dataTypeID: 25 },
          { name: "reply_created_at", dataTypeID: 25 },
          { name: "reply_updated_at", dataTypeID: 25 },
          { name: "downloads", dataTypeID: 20 },
          { name: "likes", dataTypeID: 20 },
          { name: "rating_count", dataTypeID: 20 },
          { name: "rating_sum", dataTypeID: 20 },
        ],
        [
          [
            record.reviewId,
            record.pluginId,
            record.authorProvider,
            record.authorLogin,
            record.authorName,
            record.authorAvatarUrl,
            String(record.rating),
            record.body,
            record.pluginVersion,
            record.cubismVersion,
            record.createdAt,
            record.updatedAt,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            String(current.downloads),
            String(current.likes),
            String(current.ratingCount),
            String(current.ratingSum),
          ],
        ],
      );
    }
    if (sql.startsWith("WITH deleted AS") && sql.includes("DELETE FROM plugin_reviews")) {
      const pluginId = String(params[0]);
      const authorKey = String(params[1]);
      if (!(state.reviews instanceof Map)) {
        state.reviews = new Map();
      }
      const key = `${pluginId}\u0000${authorKey}`;
      const existing = state.reviews.get(key);
      let wasDeleted = false;
      const current = state.metrics.get(pluginId) ?? {
        downloads: 0,
        likes: 0,
        ratingCount: 0,
        ratingSum: 0,
      };
      if (existing) {
        state.reviews.delete(key);
        wasDeleted = true;
        if (!existing.hidden) {
          current.ratingCount = Math.max(0, (current.ratingCount ?? 0) - 1);
          current.ratingSum = Math.max(0, (current.ratingSum ?? 0) - existing.rating);
        }
      }
      state.metrics.set(pluginId, current);
      return sqlResult(
        [
          { name: "was_deleted", dataTypeID: 16 },
          { name: "downloads", dataTypeID: 20 },
          { name: "likes", dataTypeID: 20 },
          { name: "rating_count", dataTypeID: 20 },
          { name: "rating_sum", dataTypeID: 20 },
        ],
        [
          [
            wasDeleted ? "t" : "f",
            String(current.downloads),
            String(current.likes),
            String(current.ratingCount ?? 0),
            String(current.ratingSum ?? 0),
          ],
        ],
      );
    }
    if (sql.includes("FROM plugin_reviews") && sql.includes("AS rating_count")) {
      counts.summarySelects += 1;
      const pluginId = String(params[0]);
      const records =
        state.reviews instanceof Map
          ? [...state.reviews.values()].filter((r) => r.pluginId === pluginId && !r.hidden)
          : [];
      const stars = [0, 0, 0, 0, 0, 0];
      let ratingSum = 0;
      const pluginVersions = new Set();
      const cubismVersions = new Set();
      for (const r of records) {
        ratingSum += r.rating;
        if (r.rating >= 1 && r.rating <= 5) stars[r.rating] += 1;
        if (r.pluginVersion) pluginVersions.add(r.pluginVersion);
        if (r.cubismVersion) cubismVersions.add(r.cubismVersion);
      }
      return sqlResult(
        [
          { name: "rating_count", dataTypeID: 20 },
          { name: "rating_sum", dataTypeID: 20 },
          { name: "star_1", dataTypeID: 20 },
          { name: "star_2", dataTypeID: 20 },
          { name: "star_3", dataTypeID: 20 },
          { name: "star_4", dataTypeID: 20 },
          { name: "star_5", dataTypeID: 20 },
          { name: "plugin_versions", dataTypeID: 1009 },
          { name: "cubism_versions", dataTypeID: 1009 },
        ],
        [
          [
            String(records.length),
            String(ratingSum),
            String(stars[1]),
            String(stars[2]),
            String(stars[3]),
            String(stars[4]),
            String(stars[5]),
            `{${[...pluginVersions].join(",")}}`,
            `{${[...cubismVersions].join(",")}}`,
          ],
        ],
      );
    }
    if (sql.startsWith("WITH deleted AS")) {
      const pluginId = String(params[0]);
      const actorKey = String(params[1]);
      let actorSet = state.likesByActor.get(actorKey);
      if (!actorSet) {
        actorSet = new Set();
        state.likesByActor.set(actorKey, actorSet);
      }
      const current = state.metrics.get(pluginId) ?? { downloads: 0, likes: 0 };
      let liked;
      if (actorSet.has(pluginId)) {
        actorSet.delete(pluginId);
        current.likes = Math.max(0, current.likes - 1);
        liked = false;
      } else {
        actorSet.add(pluginId);
        current.likes += 1;
        liked = true;
      }
      state.metrics.set(pluginId, current);
      return sqlResult(
        [
          { name: "liked", dataTypeID: 16 },
          { name: "downloads", dataTypeID: 20 },
          { name: "likes", dataTypeID: 20 },
        ],
        [[liked ? "t" : "f", String(current.downloads), String(current.likes)]],
      );
    }
    throw new Error(`Unexpected SQL in neon-ttl-cache test: ${sql}`);
  };

  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (typeof options.beforeExecute === "function") {
      await options.beforeExecute(body);
    }
    if (options.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    }
    if (Array.isArray(body.queries)) {
      const results = body.queries.map((entry) =>
        executeSingleQuery(entry.query, entry.params ?? []),
      );
      return new Response(JSON.stringify({ results }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    const result = executeSingleQuery(body.query, body.params ?? []);
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  return { fetchFn, counts };
}

function setupTempCatalogDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "neon-ttl-cache-"));
  const catalog = makeCatalog({
    catalogVersion: 1,
    plugins: [
      makePlugin({
        id: "com.acme.ttl-plugin",
        slug: "ttl-plugin",
        name: "TTL Plugin",
        summary: "Plugin used to verify Neon TTL caching.",
        trust: "reviewed-third-party",
        author: "Acme Dev",
        license: "MIT",
        repository: "https://github.com/acme-dev/ttl-plugin",
        support: "https://github.com/acme-dev/ttl-plugin/issues",
        releases: [makeRelease({ version: "1.0.0", channel: "stable", status: "active" })],
      }),
    ],
  });
  deployPair(dir, {
    catalog,
    keyId: "turboism-official-v1",
    purpose: "production",
    generationId: "00000001",
  });
  const ownershipFile = path.join(dir, "ownership.json");
  writeFileSync(
    ownershipFile,
    JSON.stringify({
      format: "turboism.plugin.ownership",
      schemaVersion: 1,
      claims: {
        "com.acme.ttl-plugin": {
          slug: "ttl-plugin",
          ownerGithubId: 42,
          ownerLogin: "acme-dev",
          repoId: 1001,
          repository: "https://github.com/acme-dev/ttl-plugin",
          claimedAt: "2026-12-21T00:00:00Z",
        },
      },
    }),
    "utf8",
  );
  return {
    dir,
    trustedKeysFile: path.join(dir, "trusted-keys.json"),
    ownershipFile,
  };
}

test("loadLiveOwnershipClaims caches Neon plugin_visibility reads for 30s, deduplicates concurrent reads, and invalidates on invalidateLiveOwnershipCache or updateNeonPluginVisibility", async () => {
  resetLiveOwnershipStateForTest();
  resetNeonSnapshotCacheForTest();
  resetNeonMetricsCacheForTest();
  const prevFetch = neonConfig.fetchFunction;
  const fixture = setupTempCatalogDir();
  try {
    const state = {
      visibility: new Map(),
      metrics: new Map(),
      likesByActor: new Map(),
    };
    const harness = createNeonHarness(state, { delayMs: 15 });
    neonConfig.fetchFunction = harness.fetchFn;

    const env = { DATABASE_URL: uniqueDatabaseUrl("ownership") };
    const storage = { ...fixture, env };

    // Concurrent calls deduplicate into a single SQL query.
    const [first, second] = await Promise.all([
      loadLiveOwnershipClaims(storage),
      loadLiveOwnershipClaims(storage),
    ]);
    assert.equal(harness.counts.visibilitySelects, 1);
    assert.equal(first["com.acme.ttl-plugin"]?.hidden ?? false, false);
    assert.equal(second["com.acme.ttl-plugin"]?.hidden ?? false, false);

    // Subsequent sequential call within 30s TTL hits cache.
    const third = await loadLiveOwnershipClaims(storage);
    assert.equal(harness.counts.visibilitySelects, 1);
    assert.equal(third["com.acme.ttl-plugin"]?.ownerLogin, "acme-dev");

    // Explicit invalidation forces next read to query Neon again.
    invalidateLiveOwnershipCache();
    await loadLiveOwnershipClaims(storage);
    assert.equal(harness.counts.visibilitySelects, 2);

    // Updating visibility via Neon invalidates the ownership cache automatically.
    const hideResult = await updateNeonPluginVisibility({
      pluginId: "com.acme.ttl-plugin",
      hidden: true,
      ownerGithubId: 42,
      env,
      dir: fixture.dir,
      trustedKeysFile: fixture.trustedKeysFile,
      ownershipFile: fixture.ownershipFile,
    });
    assert.equal(hideResult.changed, true);

    const afterHide = await loadLiveOwnershipClaims(storage);
    assert.equal(harness.counts.visibilitySelects, 3);
    assert.equal(afterHide["com.acme.ttl-plugin"]?.hidden, true);

    // Applying a local visibility override drops cached Neon ownership and applies override immediately.
    applyLocalVisibilityOverride("com.acme.ttl-plugin", false);
    const afterOverride = await loadLiveOwnershipClaims(storage);
    assert.equal(harness.counts.visibilitySelects, 4);
    assert.equal(afterOverride["com.acme.ttl-plugin"]?.hidden, false);
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetLiveOwnershipStateForTest();
    resetNeonSnapshotCacheForTest();
    resetNeonMetricsCacheForTest();
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test("loadPluginMetricsMap caches by connection key within TTL, writes through on download/like, invalidates on visibility writes, and bypasses cache for injected sqlImpl", async () => {
  resetMemoryMetricsForTest();
  resetNeonSnapshotCacheForTest();
  const prevFetch = neonConfig.fetchFunction;
  const fixture = setupTempCatalogDir();
  try {
    const state = {
      visibility: new Map(),
      metrics: new Map([["com.acme.ttl-plugin", { downloads: 10, likes: 3 }]]),
      likesByActor: new Map(),
    };
    const harness = createNeonHarness(state, { delayMs: 10 });
    neonConfig.fetchFunction = harness.fetchFn;

    const envA = { DATABASE_URL: uniqueDatabaseUrl("metrics-a") };
    const envB = { DATABASE_URL: uniqueDatabaseUrl("metrics-b") };

    // Concurrent reads on envA deduplicate into 1 SQL query.
    const [map1, map2] = await Promise.all([
      loadPluginMetricsMap({ env: envA, ...fixture }),
      loadPluginMetricsMap({ env: envA, ...fixture }),
    ]);
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.deepEqual(map1["com.acme.ttl-plugin"], {
      downloads: 10,
      likes: 3,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(map2["com.acme.ttl-plugin"], {
      downloads: 10,
      likes: 3,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });

    // Caller mutation must not corrupt cached object.
    map1["com.acme.ttl-plugin"].downloads = 9999;
    const map3 = await loadPluginMetricsMap({ env: envA, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.deepEqual(map3["com.acme.ttl-plugin"], {
      downloads: 10,
      likes: 3,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });

    // Readonly mode returns the exact cached frozen view without deep-cloning or allowing mutation.
    const readonlyMap1 = await loadPluginMetricsMap({ env: envA, readonly: true, ...fixture });
    const readonlyMap2 = await loadPluginMetricsMap({ env: envA, readonly: true, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.equal(readonlyMap1, readonlyMap2);
    assert.equal(Object.isFrozen(readonlyMap1), true);
    assert.equal(Object.isFrozen(readonlyMap1["com.acme.ttl-plugin"]), true);
    assert.throws(() => {
      readonlyMap1["com.acme.ttl-plugin"].downloads = 12345;
    }, TypeError);
    assert.throws(() => {
      readonlyMap1["com.acme.injected"] = {
        downloads: 1,
        likes: 0,
        ratingCount: 0,
        ratingSum: 0,
        ratingAverage: null,
      };
    }, TypeError);
    assert.equal(readonlyMap1["com.acme.ttl-plugin"].downloads, 10);

    // Separate connection key does not share cache with envA.
    await loadPluginMetricsMap({ env: envB, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 2);

    // recordPluginDownload writes through to envA's cached metrics map without re-querying Neon.
    await recordPluginDownload({ pluginId: "com.acme.ttl-plugin", env: envA });
    const afterDownload = await loadPluginMetricsMap({ env: envA, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 2);
    assert.deepEqual(afterDownload["com.acme.ttl-plugin"], {
      downloads: 11,
      likes: 3,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });

    // togglePluginLike writes through to envA's cached metrics map without re-querying Neon.
    await togglePluginLike({ pluginId: "com.acme.ttl-plugin", actorKey: "u:42", env: envA });
    const afterLike = await loadPluginMetricsMap({ env: envA, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 2);
    assert.deepEqual(afterLike["com.acme.ttl-plugin"], {
      downloads: 11,
      likes: 4,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });

    // updateNeonPluginVisibility still invalidates envA's metrics map cache.
    await updateNeonPluginVisibility({
      pluginId: "com.acme.ttl-plugin",
      hidden: true,
      ownerGithubId: 42,
      env: envA,
      ...fixture,
    });
    await loadPluginMetricsMap({ env: envA, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 3);

    // Injected sqlImpl bypasses the connection-keyed cache completely.
    let injectedSelects = 0;
    const mockSql = {
      async query(statement) {
        const sql = String(statement).trim();
        if (
          sql.startsWith(
            "SELECT plugin_id, downloads, likes, rating_count, rating_sum FROM plugin_metrics",
          ) ||
          sql.startsWith("SELECT plugin_id, downloads, likes FROM plugin_metrics")
        ) {
          injectedSelects += 1;
          return [
            {
              plugin_id: "com.acme.ttl-plugin",
              downloads: "5",
              likes: "1",
              rating_count: "0",
              rating_sum: "0",
            },
          ];
        }
        return [];
      },
    };
    await loadPluginMetricsMap({ env: envA, sqlImpl: mockSql, ...fixture });
    await loadPluginMetricsMap({ env: envA, sqlImpl: mockSql, ...fixture });
    assert.equal(injectedSelects, 2);
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetMemoryMetricsForTest();
    resetNeonSnapshotCacheForTest();
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test("loadPluginMetrics reuses shared Neon TTL cache, coalesces with loadPluginMetricsMap and prefetchPluginMetrics, and writes through on download/like", async () => {
  resetMemoryMetricsForTest();
  resetNeonSnapshotCacheForTest();
  const prevFetch = neonConfig.fetchFunction;
  const fixture = setupTempCatalogDir();
  try {
    const state = {
      visibility: new Map(),
      metrics: new Map([
        ["com.acme.ttl-plugin", { downloads: 12, likes: 4 }],
        ["com.acme.other-plugin", { downloads: 7, likes: 2 }],
      ]),
      likesByActor: new Map(),
    };
    const harness = createNeonHarness(state, { delayMs: 15 });
    neonConfig.fetchFunction = harness.fetchFn;

    const envA = { DATABASE_URL: uniqueDatabaseUrl("single-metrics-a") };
    const envB = { DATABASE_URL: uniqueDatabaseUrl("single-metrics-b") };

    // Empty, whitespace, or non-string plugin IDs return zero without querying Neon.
    assert.deepEqual(await loadPluginMetrics("", { env: envA, ...fixture }), {
      downloads: 0,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(await loadPluginMetrics("   ", { env: envA, ...fixture }), {
      downloads: 0,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(await loadPluginMetrics(null, { env: envA, ...fixture }), {
      downloads: 0,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.equal(harness.counts.metricsMapSelects, 0);

    // Concurrent loadPluginMetrics + loadPluginMetricsMap coalesce into 1 Neon SQL query.
    const [single1, single2, map1] = await Promise.all([
      loadPluginMetrics("com.acme.ttl-plugin", { env: envA, ...fixture }),
      loadPluginMetrics("com.acme.other-plugin", { env: envA, ...fixture }),
      loadPluginMetricsMap({ env: envA, ...fixture }),
    ]);
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.deepEqual(single1, {
      downloads: 12,
      likes: 4,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(single2, {
      downloads: 7,
      likes: 2,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(map1["com.acme.ttl-plugin"], {
      downloads: 12,
      likes: 4,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });

    // Caller mutation must not corrupt the shared cache, and missing IDs hit cache without extra SQL.
    single1.downloads = 9999;
    assert.deepEqual(await loadPluginMetrics("com.acme.ttl-plugin", { env: envA, ...fixture }), {
      downloads: 12,
      likes: 4,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(await loadPluginMetrics("com.acme.missing", { env: envA, ...fixture }), {
      downloads: 0,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.equal(harness.counts.metricsMapSelects, 1);

    // recordPluginDownload writes through to shared cache for envA without full-table refetch.
    await recordPluginDownload({ pluginId: "com.acme.ttl-plugin", env: envA });
    assert.deepEqual(await loadPluginMetrics("com.acme.ttl-plugin", { env: envA, ...fixture }), {
      downloads: 13,
      likes: 4,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.equal(harness.counts.metricsMapSelects, 1);

    // togglePluginLike writes through to shared cache for envA without full-table refetch.
    await togglePluginLike({ pluginId: "com.acme.ttl-plugin", actorKey: "u:99", env: envA });
    assert.deepEqual(await loadPluginMetrics("com.acme.ttl-plugin", { env: envA, ...fixture }), {
      downloads: 13,
      likes: 5,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.equal(harness.counts.metricsMapSelects, 1);

    // prefetchPluginMetrics warms envB in parallel so a subsequent loadPluginMetrics coalesces into 1 query.
    prefetchPluginMetrics({ env: envB, ...fixture });
    const prefetched = await loadPluginMetrics("com.acme.ttl-plugin", { env: envB, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 2);
    assert.deepEqual(prefetched, {
      downloads: 13,
      likes: 5,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });

    // prefetchPluginMetrics is a no-op when unconfigured or using injected sqlImpl.
    let injectedCalls = 0;
    const guardSql = {
      async query() {
        injectedCalls += 1;
        return [];
      },
    };
    prefetchPluginMetrics({ env: {} });
    prefetchPluginMetrics({ env: envA, sqlImpl: guardSql, ...fixture });
    assert.equal(injectedCalls, 0);
    assert.equal(harness.counts.metricsMapSelects, 2);

    // prefetchPluginMetrics silently swallows Neon errors without unhandled rejections.
    let unhandledRejection = null;
    const onUnhandled = (reason) => {
      unhandledRejection = reason;
    };
    process.once("unhandledRejection", onUnhandled);
    try {
      const failingEnv = { DATABASE_URL: uniqueDatabaseUrl("prefetch-fail") };
      neonConfig.fetchFunction = async () => {
        throw new Error("simulated Neon failure");
      };
      prefetchPluginMetrics({ env: failingEnv, ...fixture });
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(unhandledRejection, null);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetMemoryMetricsForTest();
    resetNeonSnapshotCacheForTest();
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test("handleGetPluginMetrics separates public edge-cacheable anonymous responses from private personalized responses", async () => {
  resetMemoryMetricsForTest();
  try {
    const env = { AUTH_SESSION_SECRET: TEST_SESSION_SECRET };
    const sessionToken = sealSession(
      { githubId: 77, login: "octocat", name: "Octocat", avatarUrl: "" },
      TEST_SESSION_SECRET,
    );

    // Seed a like for desktop client and authenticated user.
    await handleTogglePluginLike(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/like`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-turboism-client-id": "desktop-client-01",
        },
        body: JSON.stringify({ pluginId: "com.acme.mesh-helper" }),
      }),
      { env },
    );
    await handleTogglePluginLike(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/like`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        },
        body: JSON.stringify({ pluginId: "com.acme.mesh-helper" }),
      }),
      { env },
    );
    await handleTogglePluginLike(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/like`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "tb_visitor_id=visitor-cookie-1234",
        },
        body: JSON.stringify({ pluginId: "com.acme.mesh-helper" }),
      }),
      { env },
    );

    // 1. Anonymous request (no cookies, no x-turboism-client-id) -> public edge cacheable, empty likedIds.
    const anonRes = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics`),
      { env },
    );
    assert.equal(anonRes.status, 200);
    assert.equal(
      anonRes.headers.get("cache-control"),
      "public, s-maxage=30, stale-while-revalidate=60",
    );
    assert.equal(anonRes.headers.get("vary"), "Cookie, X-Turboism-Client-Id");
    const anonBody = await anonRes.json();
    assert.deepEqual(anonBody.likedIds, []);
    assert.equal(anonBody.metrics["com.acme.mesh-helper"].likes, 3);

    // 2. Request with x-turboism-client-id -> private, no-store + likedIds.
    const clientRes = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics`, {
        headers: { "x-turboism-client-id": "desktop-client-01" },
      }),
      { env },
    );
    assert.equal(clientRes.status, 200);
    assert.equal(clientRes.headers.get("cache-control"), "private, no-store");
    assert.deepEqual((await clientRes.json()).likedIds, ["com.acme.mesh-helper"]);

    // 3. Request with session cookie -> private, no-store + likedIds.
    const sessionRes = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env },
    );
    assert.equal(sessionRes.status, 200);
    assert.equal(sessionRes.headers.get("cache-control"), "private, no-store");
    assert.deepEqual((await sessionRes.json()).likedIds, ["com.acme.mesh-helper"]);

    // 4. Request with visitor cookie -> private, no-store + likedIds.
    const visitorRes = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics`, {
        headers: { cookie: "tb_visitor_id=visitor-cookie-1234" },
      }),
      { env },
    );
    assert.equal(visitorRes.status, 200);
    assert.equal(visitorRes.headers.get("cache-control"), "private, no-store");
    assert.deepEqual((await visitorRes.json()).likedIds, ["com.acme.mesh-helper"]);

    // 5. Request with invalid/expired session cookie must never receive public cache headers.
    const badSessionRes = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=invalid-token` },
      }),
      { env },
    );
    assert.equal(badSessionRes.status, 200);
    assert.equal(badSessionRes.headers.get("cache-control"), "private, no-store");
    assert.deepEqual((await badSessionRes.json()).likedIds, []);
  } finally {
    resetMemoryMetricsForTest();
  }
});

test("PluginDetailPage starts loadFrameworkChannelHeads, prefetchPluginMetrics, and prefetchPluginMedia in parallel with resolveDetail", () => {
  const pageSource = readFileSync(path.join(process.cwd(), "app", "[...slug]", "page.tsx"), "utf8");
  const detailFnStart = pageSource.indexOf("export default async function PluginDetailPage");
  assert.ok(detailFnStart >= 0, "PluginDetailPage function must exist");
  const detailFnSource = pageSource.slice(detailFnStart);
  const channelsIdx = detailFnSource.indexOf("loadFrameworkChannelHeads()");
  const prefetchMetricsIdx = detailFnSource.indexOf("prefetchPluginMetrics()");
  const prefetchMediaIdx = detailFnSource.indexOf("prefetchPluginMedia()");
  const resolveIdx = detailFnSource.indexOf("resolveDetail(segments)");
  const metricsIdx = detailFnSource.indexOf("loadPluginMetrics(plugin.id)");

  assert.ok(channelsIdx > 0, "loadFrameworkChannelHeads() must be called in PluginDetailPage");
  assert.ok(prefetchMetricsIdx > 0, "prefetchPluginMetrics() must be called in PluginDetailPage");
  assert.ok(prefetchMediaIdx > 0, "prefetchPluginMedia() must be called in PluginDetailPage");
  assert.ok(resolveIdx > 0, "resolveDetail(segments) must be called in PluginDetailPage");
  assert.ok(metricsIdx > 0, "loadPluginMetrics(plugin.id) must be called in PluginDetailPage");
  assert.ok(
    channelsIdx < resolveIdx,
    "loadFrameworkChannelHeads() must start before awaiting resolveDetail(segments)",
  );
  assert.ok(
    prefetchMetricsIdx < resolveIdx,
    "prefetchPluginMetrics() must start before awaiting resolveDetail(segments)",
  );
  assert.ok(
    prefetchMediaIdx < resolveIdx,
    "prefetchPluginMedia() must start before awaiting resolveDetail(segments)",
  );
});

test("loadPluginMedia reuses shared Neon TTL cache, coalesces with loadPluginMediaMap and prefetchPluginMedia, and invalidates on writes", async () => {
  resetMemoryMediaForTest();
  resetNeonMediaCacheForTest();
  const prevFetch = neonConfig.fetchFunction;
  try {
    const coverA = "med_aaaaaaaaaaaaaaaaaaaaaaaa";
    const shotA = "med_bbbbbbbbbbbbbbbbbbbbbbbb";
    const coverB = "med_cccccccccccccccccccccccc";
    const nextCoverA = "med_dddddddddddddddddddddddd";
    const state = {
      visibility: new Map([
        [
          "com.acme.ttl-plugin",
          {
            plugin_id: "com.acme.ttl-plugin",
            slug: "ttl-plugin",
            owner_github_id: 42,
            owner_login: "acme-dev",
            repo_id: 1001,
            repository: "https://github.com/acme-dev/ttl-plugin",
            claimed_at: "2026-01-01T00:00:00Z",
            hidden: false,
          },
        ],
      ]),
      metrics: new Map(),
      likesByActor: new Map(),
      media: [
        {
          media_id: coverA,
          plugin_id: "com.acme.ttl-plugin",
          kind: "cover",
          content_type: "image/png",
          width: 1280,
          height: 720,
          sha256: "a".repeat(64),
          alt_text: "TTL cover",
          storage_key: `media/${"a".repeat(64)}.png`,
          sort_order: 0,
        },
        {
          media_id: shotA,
          plugin_id: "com.acme.ttl-plugin",
          kind: "screenshot",
          content_type: "image/png",
          width: 1280,
          height: 720,
          sha256: "b".repeat(64),
          alt_text: "TTL shot 1",
          storage_key: `media/${"b".repeat(64)}.png`,
          sort_order: 0,
        },
        {
          media_id: coverB,
          plugin_id: "com.acme.other-plugin",
          kind: "cover",
          content_type: "image/webp",
          width: 800,
          height: 450,
          sha256: "c".repeat(64),
          alt_text: "Other cover",
          storage_key: `media/${"c".repeat(64)}.webp`,
          sort_order: 0,
        },
      ],
      mediaStaging: [
        {
          media_id: nextCoverA,
          owner_github_id: 42,
          plugin_id: "com.acme.ttl-plugin",
          content_type: "image/png",
          width: 1600,
          height: 900,
          sha256: "d".repeat(64),
          storage_key: `media/${"d".repeat(64)}.png`,
        },
      ],
    };
    const harness = createNeonHarness(state, { delayMs: 15 });
    neonConfig.fetchFunction = harness.fetchFn;

    const envA = { DATABASE_URL: uniqueDatabaseUrl("media-cache-a") };
    const envB = { DATABASE_URL: uniqueDatabaseUrl("media-cache-b") };

    // Empty, whitespace, or non-string plugin IDs return empty manifest without querying Neon.
    assert.deepEqual(await loadPluginMedia("", { env: envA }), { cover: null, screenshots: [] });
    assert.deepEqual(await loadPluginMedia("   ", { env: envA }), { cover: null, screenshots: [] });
    assert.deepEqual(await loadPluginMedia(null, { env: envA }), { cover: null, screenshots: [] });
    assert.equal(harness.counts.mediaMapSelects, 0);
    assert.equal(harness.counts.mediaSingleSelects, 0);

    // Concurrent loadPluginMedia + loadPluginMediaMap coalesce into 1 Neon SQL query.
    const [singleA, singleB, map1] = await Promise.all([
      loadPluginMedia("com.acme.ttl-plugin", { env: envA }),
      loadPluginMedia("com.acme.other-plugin", { env: envA }),
      loadPluginMediaMap({ env: envA }),
    ]);
    assert.equal(harness.counts.mediaMapSelects, 1);
    assert.equal(harness.counts.mediaSingleSelects, 0);
    assert.equal(singleA.cover?.mediaId, coverA);
    assert.equal(singleA.screenshots.length, 1);
    assert.equal(singleA.screenshots[0].mediaId, shotA);
    assert.equal(singleB.cover?.mediaId, coverB);
    assert.equal(map1["com.acme.ttl-plugin"]?.cover?.mediaId, coverA);

    // Caller mutation must not corrupt the shared cache, and subsequent/missing reads hit cache.
    singleA.cover.altText = "mutated";
    singleA.screenshots.push({ ...singleA.screenshots[0], mediaId: "med_mutated" });
    const cachedAgain = await loadPluginMedia("com.acme.ttl-plugin", { env: envA });
    assert.equal(cachedAgain.cover?.altText, "TTL cover");
    assert.equal(cachedAgain.screenshots.length, 1);
    assert.deepEqual(await loadPluginMedia("com.acme.missing", { env: envA }), {
      cover: null,
      screenshots: [],
    });
    assert.equal(harness.counts.mediaMapSelects, 1);

    // Readonly mode returns the exact cached frozen media map without deep-cloning or allowing mutation.
    const readonlyMedia1 = await loadPluginMediaMap({ env: envA, readonly: true });
    const readonlyMedia2 = await loadPluginMediaMap({ env: envA, readonly: true });
    assert.equal(harness.counts.mediaMapSelects, 1);
    assert.equal(readonlyMedia1, readonlyMedia2);
    assert.equal(Object.isFrozen(readonlyMedia1), true);
    assert.equal(Object.isFrozen(readonlyMedia1["com.acme.ttl-plugin"]), true);
    assert.equal(Object.isFrozen(readonlyMedia1["com.acme.ttl-plugin"].cover), true);
    assert.equal(Object.isFrozen(readonlyMedia1["com.acme.ttl-plugin"].screenshots), true);
    assert.equal(Object.isFrozen(readonlyMedia1["com.acme.ttl-plugin"].screenshots[0]), true);
    assert.throws(() => {
      readonlyMedia1["com.acme.ttl-plugin"].cover.altText = "polluted";
    }, TypeError);
    assert.throws(() => {
      readonlyMedia1["com.acme.ttl-plugin"].screenshots.push(
        readonlyMedia1["com.acme.ttl-plugin"].screenshots[0],
      );
    }, TypeError);
    assert.equal(readonlyMedia1["com.acme.ttl-plugin"].cover.altText, "TTL cover");
    assert.equal(readonlyMedia1["com.acme.ttl-plugin"].screenshots.length, 1);

    // savePluginMediaManifest invalidates cache immediately so next reads return updated manifest.
    const saved = await savePluginMediaManifest({
      pluginId: "com.acme.ttl-plugin",
      ownerGithubId: 42,
      media: {
        cover: { mediaId: nextCoverA, altText: "Updated cover" },
        screenshots: [],
      },
      env: envA,
    });
    assert.equal(saved.changed, true);

    const afterWriteSingle = await loadPluginMedia("com.acme.ttl-plugin", { env: envA });
    const afterWriteMap = await loadPluginMediaMap({ env: envA });
    assert.equal(harness.counts.mediaMapSelects, 2);
    assert.equal(afterWriteSingle.cover?.mediaId, nextCoverA);
    assert.equal(afterWriteSingle.cover?.altText, "Updated cover");
    assert.deepEqual(afterWriteSingle.screenshots, []);
    assert.equal(afterWriteMap["com.acme.ttl-plugin"]?.cover?.mediaId, nextCoverA);

    // prefetchPluginMedia warms envB in parallel so a subsequent loadPluginMedia coalesces into 1 query.
    prefetchPluginMedia({ env: envB });
    const prefetched = await loadPluginMedia("com.acme.ttl-plugin", { env: envB });
    assert.equal(harness.counts.mediaMapSelects, 3);
    assert.equal(prefetched.cover?.mediaId, nextCoverA);

    // Injected sqlImpl bypasses the shared cache and uses the per-plugin query path.
    let injectedSingleQueries = 0;
    const injectedSql = {
      async query(statement) {
        if (String(statement).includes("FROM plugin_media")) {
          injectedSingleQueries += 1;
        }
        return [];
      },
    };
    await loadPluginMedia("com.acme.ttl-plugin", { env: envA, sqlImpl: injectedSql });
    await loadPluginMedia("com.acme.ttl-plugin", { env: envA, sqlImpl: injectedSql });
    assert.equal(injectedSingleQueries, 2);

    // prefetchPluginMedia is a no-op when unconfigured or using injected sqlImpl.
    let guardCalls = 0;
    const guardSql = {
      async query() {
        guardCalls += 1;
        return [];
      },
    };
    prefetchPluginMedia({ env: {} });
    prefetchPluginMedia({ env: envA, sqlImpl: guardSql });
    assert.equal(guardCalls, 0);
    assert.equal(harness.counts.mediaMapSelects, 3);

    // prefetchPluginMedia silently swallows Neon errors without unhandled rejections.
    let unhandledRejection = null;
    const onUnhandled = (reason) => {
      unhandledRejection = reason;
    };
    process.once("unhandledRejection", onUnhandled);
    try {
      const failingEnv = { DATABASE_URL: uniqueDatabaseUrl("media-prefetch-fail") };
      neonConfig.fetchFunction = async () => {
        throw new Error("simulated Neon media failure");
      };
      prefetchPluginMedia({ env: failingEnv });
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(unhandledRejection, null);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetMemoryMediaForTest();
    resetNeonMediaCacheForTest();
  }
});

test("getLivePluginDetail and getLivePluginDetailByOwnerAndSlug fetch media concurrently with ownership and snapshot", async () => {
  resetLiveOwnershipStateForTest();
  resetNeonSnapshotCacheForTest();
  resetNeonMediaCacheForTest();
  const prevFetch = neonConfig.fetchFunction;
  const fixture = setupTempCatalogDir();
  try {
    const coverId = "med_eeeeeeeeeeeeeeeeeeeeeeee";
    const makeState = () => ({
      visibility: new Map(),
      metrics: new Map(),
      likesByActor: new Map(),
      media: [
        {
          media_id: coverId,
          plugin_id: "com.acme.ttl-plugin",
          kind: "cover",
          content_type: "image/png",
          width: 1280,
          height: 720,
          sha256: "e".repeat(64),
          alt_text: "Concurrent cover",
          storage_key: `media/${"e".repeat(64)}.png`,
          sort_order: 0,
        },
      ],
    });

    const verifyConcurrentDetailLoad = async (label, loadFn) => {
      resetLiveOwnershipStateForTest();
      resetNeonSnapshotCacheForTest();
      resetNeonMediaCacheForTest();
      let mediaStartedBeforeVisibilityFinished = false;
      let visibilityFinished = false;
      let releaseVisibility;
      const visibilityGate = new Promise((resolve) => {
        releaseVisibility = resolve;
      });
      const safetyTimer = setTimeout(() => releaseVisibility(), 500);

      const state = makeState();
      const harness = createNeonHarness(state, {
        beforeExecute: async (body) => {
          const queries = Array.isArray(body.queries)
            ? body.queries.map((q) => String(q.query))
            : [String(body.query ?? "")];
          if (queries.some((q) => q.includes("FROM plugin_visibility"))) {
            await visibilityGate;
            visibilityFinished = true;
          } else if (
            queries.some(
              (q) => q.includes("FROM plugin_media") && !q.includes("plugin_media_staging"),
            )
          ) {
            if (!visibilityFinished) {
              mediaStartedBeforeVisibilityFinished = true;
            }
            releaseVisibility();
          }
        },
      });
      neonConfig.fetchFunction = harness.fetchFn;
      const env = { DATABASE_URL: uniqueDatabaseUrl(label) };
      try {
        const detail = await loadFn({ ...fixture, env });
        assert.ok(detail, `${label} must resolve plugin detail`);
        assert.equal(detail.plugin.media?.cover?.mediaId, coverId);
        assert.equal(
          mediaStartedBeforeVisibilityFinished,
          true,
          `${label} must start plugin_media query concurrently before plugin_visibility finishes`,
        );
        assert.equal(harness.counts.mediaMapSelects, 1);
        assert.equal(harness.counts.mediaSingleSelects, 0);
      } finally {
        clearTimeout(safetyTimer);
      }
    };

    await verifyConcurrentDetailLoad("detail-by-slug", (storage) =>
      getLivePluginDetail("ttl-plugin", storage),
    );
    await verifyConcurrentDetailLoad("detail-by-owner-slug", (storage) =>
      getLivePluginDetailByOwnerAndSlug("acme-dev", "ttl-plugin", storage),
    );

    // Media query failures still degrade safely to empty media manifest.
    resetLiveOwnershipStateForTest();
    resetNeonSnapshotCacheForTest();
    resetNeonMediaCacheForTest();
    const failHarness = createNeonHarness(makeState(), { failMediaSelect: true });
    neonConfig.fetchFunction = failHarness.fetchFn;
    const failEnv = { DATABASE_URL: uniqueDatabaseUrl("detail-media-fail") };
    const degraded = await getLivePluginDetail("ttl-plugin", { ...fixture, env: failEnv });
    assert.ok(degraded);
    assert.deepEqual(degraded.plugin.media, { cover: null, screenshots: [] });
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetLiveOwnershipStateForTest();
    resetNeonSnapshotCacheForTest();
    resetNeonMediaCacheForTest();
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test("loadActorLikedPluginIds supports single-plugin filtering in both memory fallback and Neon SQL paths", async () => {
  resetMemoryMetricsForTest();
  try {
    await togglePluginLike({ pluginId: "com.acme.alpha", actorKey: "u:42", env: {} });
    await togglePluginLike({ pluginId: "com.acme.beta", actorKey: "u:42", env: {} });

    // Memory fallback: unfiltered returns all liked IDs; filtered checks only the target plugin.
    const allMemory = await loadActorLikedPluginIds("u:42", { env: {} });
    assert.deepEqual(allMemory.sort(), ["com.acme.alpha", "com.acme.beta"]);
    assert.deepEqual(
      await loadActorLikedPluginIds("u:42", { env: {}, pluginId: "com.acme.alpha" }),
      ["com.acme.alpha"],
    );
    assert.deepEqual(
      await loadActorLikedPluginIds("u:42", { env: {}, pluginId: "  com.acme.beta  " }),
      ["com.acme.beta"],
    );
    assert.deepEqual(
      await loadActorLikedPluginIds("u:42", { env: {}, pluginId: "com.acme.gamma" }),
      [],
    );
    assert.deepEqual(
      await loadActorLikedPluginIds("u:unknown", { env: {}, pluginId: "com.acme.alpha" }),
      [],
    );

    // Neon SQL path: filtered query hits composite PRIMARY KEY (plugin_id, actor_key) with LIMIT 1.
    const recordedQueries = [];
    const sqlImpl = {
      async query(statement, params = []) {
        const sql = String(statement).trim();
        if (sql.startsWith("SELECT plugin_id FROM plugin_like_actors")) {
          recordedQueries.push({ sql, params });
          if (sql.includes("WHERE plugin_id = $1 AND actor_key = $2 LIMIT 1")) {
            return params[0] === "com.acme.alpha" && params[1] === "u:42"
              ? [{ plugin_id: "com.acme.alpha" }]
              : [];
          }
          return [{ plugin_id: "com.acme.alpha" }, { plugin_id: "com.acme.beta" }];
        }
        return [];
      },
    };

    const sqlFilteredHit = await loadActorLikedPluginIds("u:42", {
      env: {},
      sqlImpl,
      pluginId: "com.acme.alpha",
    });
    assert.deepEqual(sqlFilteredHit, ["com.acme.alpha"]);

    const sqlFilteredMiss = await loadActorLikedPluginIds("u:42", {
      env: {},
      sqlImpl,
      pluginId: "com.acme.gamma",
    });
    assert.deepEqual(sqlFilteredMiss, []);

    const sqlUnfiltered = await loadActorLikedPluginIds("u:42", { env: {}, sqlImpl });
    assert.deepEqual(sqlUnfiltered, ["com.acme.alpha", "com.acme.beta"]);

    assert.equal(recordedQueries.length, 3);
    assert.equal(
      recordedQueries[0].sql,
      "SELECT plugin_id FROM plugin_like_actors WHERE plugin_id = $1 AND actor_key = $2 LIMIT 1",
    );
    assert.deepEqual(recordedQueries[0].params, ["com.acme.alpha", "u:42"]);
    assert.equal(
      recordedQueries[1].sql,
      "SELECT plugin_id FROM plugin_like_actors WHERE plugin_id = $1 AND actor_key = $2 LIMIT 1",
    );
    assert.deepEqual(recordedQueries[1].params, ["com.acme.gamma", "u:42"]);
    assert.equal(
      recordedQueries[2].sql,
      "SELECT plugin_id FROM plugin_like_actors WHERE actor_key = $1",
    );
    assert.deepEqual(recordedQueries[2].params, ["u:42"]);
  } finally {
    resetMemoryMetricsForTest();
  }
});

test("handleGetPluginMetrics supports optional pluginId filtering with validation, cache headers, and O(1) lookup", async () => {
  resetMemoryMetricsForTest();
  try {
    const env = { AUTH_SESSION_SECRET: TEST_SESSION_SECRET };
    const sessionToken = sealSession(
      { githubId: 91, login: "perf-user", name: "Perf User", avatarUrl: "" },
      TEST_SESSION_SECRET,
    );

    await recordPluginDownload({ pluginId: "com.acme.alpha", env: {} });
    await recordPluginDownload({ pluginId: "com.acme.beta", env: {} });
    await recordPluginDownload({ pluginId: "com.acme.beta", env: {} });
    await handleTogglePluginLike(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/like`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        },
        body: JSON.stringify({ pluginId: "com.acme.alpha" }),
      }),
      { env },
    );
    await handleTogglePluginLike(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/like`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        },
        body: JSON.stringify({ pluginId: "com.acme.beta" }),
      }),
      { env },
    );

    // 1. Anonymous single-plugin request: returns only requested plugin with public cache headers.
    const anonSingleRes = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics?pluginId=com.acme.alpha`),
      { env },
    );
    assert.equal(anonSingleRes.status, 200);
    assert.equal(
      anonSingleRes.headers.get("cache-control"),
      "public, s-maxage=30, stale-while-revalidate=60",
    );
    assert.equal(anonSingleRes.headers.get("vary"), "Cookie, X-Turboism-Client-Id");
    const anonSingleBody = await anonSingleRes.json();
    assert.deepEqual(Object.keys(anonSingleBody.metrics), ["com.acme.alpha"]);
    assert.equal(anonSingleBody.metrics["com.acme.alpha"].downloads, 1);
    assert.equal(anonSingleBody.metrics["com.acme.alpha"].likes, 1);
    assert.deepEqual(anonSingleBody.likedIds, []);

    // 2. Authenticated single-plugin request: private, no-store + likedIds filtered to requested plugin.
    const authSingleRes = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics?pluginId=com.acme.alpha`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env },
    );
    assert.equal(authSingleRes.status, 200);
    assert.equal(authSingleRes.headers.get("cache-control"), "private, no-store");
    const authSingleBody = await authSingleRes.json();
    assert.deepEqual(Object.keys(authSingleBody.metrics), ["com.acme.alpha"]);
    assert.deepEqual(authSingleBody.likedIds, ["com.acme.alpha"]);

    // 3. Authenticated single-plugin request for an unliked plugin returns empty likedIds and zero counts.
    const authUnlikedRes = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics?pluginId=com.acme.gamma`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env },
    );
    assert.equal(authUnlikedRes.status, 200);
    assert.equal(authUnlikedRes.headers.get("cache-control"), "private, no-store");
    const authUnlikedBody = await authUnlikedRes.json();
    assert.deepEqual(Object.keys(authUnlikedBody.metrics), ["com.acme.gamma"]);
    assert.equal(authUnlikedBody.metrics["com.acme.gamma"].downloads, 0);
    assert.equal(authUnlikedBody.metrics["com.acme.gamma"].likes, 0);
    assert.deepEqual(authUnlikedBody.likedIds, []);

    // 4. Empty or invalid pluginId returns HTTP 400 invalid_plugin_id instead of full catalog fallback.
    for (const invalidQuery of ["?pluginId=", "?pluginId=%20%20", "?pluginId=NOT_A_PLUGIN_ID"]) {
      const invalidRes = await handleGetPluginMetrics(
        new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics${invalidQuery}`),
        { env },
      );
      assert.equal(invalidRes.status, 400, `Expected 400 for ${invalidQuery}`);
      const invalidBody = await invalidRes.json();
      assert.equal(invalidBody.error?.code, "invalid_plugin_id");
    }

    // 5. Omitting pluginId preserves full-catalog response.
    const fullRes = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env },
    );
    assert.equal(fullRes.status, 200);
    const fullBody = await fullRes.json();
    assert.deepEqual(Object.keys(fullBody.metrics).sort(), ["com.acme.alpha", "com.acme.beta"]);
    assert.deepEqual(fullBody.likedIds.sort(), ["com.acme.alpha", "com.acme.beta"]);

    // 6. SQL path uses single-plugin queries rather than full-table scan when pluginId is supplied.
    const executedSql = [];
    const sqlImpl = {
      async query(statement, params = []) {
        const sql = String(statement).trim();
        if (sql.includes("FROM plugin_metrics") || sql.includes("FROM plugin_like_actors")) {
          executedSql.push({ sql, params });
        }
        if (sql.includes("FROM plugin_metrics WHERE plugin_id = $1")) {
          return [{ downloads: "7", likes: "2", rating_count: "1", rating_sum: "5" }];
        }
        if (sql.includes("FROM plugin_like_actors WHERE plugin_id = $1 AND actor_key = $2")) {
          return [{ plugin_id: "com.acme.alpha" }];
        }
        return [];
      },
    };
    const sqlRes = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics?pluginId=com.acme.alpha`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env, sqlImpl },
    );
    assert.equal(sqlRes.status, 200);
    const sqlBody = await sqlRes.json();
    assert.deepEqual(sqlBody, {
      metrics: {
        "com.acme.alpha": {
          downloads: 7,
          likes: 2,
          ratingCount: 1,
          ratingSum: 5,
          ratingAverage: 5,
        },
      },
      likedIds: ["com.acme.alpha"],
    });
    assert.ok(
      executedSql.some((q) => q.sql.includes("FROM plugin_metrics WHERE plugin_id = $1")),
      "Single-plugin request must query plugin_metrics with WHERE plugin_id = $1",
    );
    assert.ok(
      executedSql.some((q) =>
        q.sql.includes("FROM plugin_like_actors WHERE plugin_id = $1 AND actor_key = $2 LIMIT 1"),
      ),
      "Single-plugin request must query plugin_like_actors with primary key lookup",
    );
    assert.ok(
      !executedSql.some((q) => q.sql.includes("SELECT plugin_id, downloads")),
      "Single-plugin request must not scan all plugin_metrics rows",
    );
  } finally {
    resetMemoryMetricsForTest();
  }
});

test("PluginDetailView reuses SSR initialMetric for anonymous visitors and requests single-plugin metrics when syncing", () => {
  const detailSource = readFileSync(
    path.join(process.cwd(), "components", "plugin-detail-view.tsx"),
    "utf8",
  );
  const clientSource = readFileSync(
    path.join(process.cwd(), "lib", "metrics", "client.ts"),
    "utf8",
  );

  assert.match(
    detailSource,
    /const hasInitialMetric = initialMetric !== undefined;/,
    "PluginDetailView must distinguish explicit SSR initialMetric from omitted prop",
  );
  assert.match(
    detailSource,
    /if \(!hasInitialMetric \|\| hasClientLikeIdentity\(\) \|\| getLastKnownAuthenticated\(\)\)/,
    "PluginDetailView must skip mount fetch for anonymous visitors when SSR initialMetric is present",
  );
  assert.match(
    detailSource,
    /fetchPluginMetrics\(controller\.signal,\s*\{\s*pluginId:\s*plugin\.id\s*\}\)/,
    "PluginDetailView must request single-plugin metrics with pluginId",
  );
  assert.match(
    detailSource,
    /window\.addEventListener\(AUTH_SESSION_SYNCED_EVENT,\s*handleAuthSessionSync\)/,
    "PluginDetailView must listen for AUTH_SESSION_SYNCED_EVENT to sync authenticated likes",
  );
  assert.match(
    clientSource,
    /pluginId=\$\{encodeURIComponent\(trimmedPluginId\)\}/,
    "fetchPluginMetrics must encode pluginId as a query parameter when provided",
  );
});

test("Neon metrics cache skips no-op writes and applies single-plugin in-place write-through across downloads, likes, and reviews within 30s TTL", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();
  resetNeonSnapshotCacheForTest();
  const prevFetch = neonConfig.fetchFunction;
  const realDateNow = Date.now;
  const fixture = setupTempCatalogDir();
  try {
    let fakeNow = 1_700_000_000_000;
    Date.now = () => fakeNow;

    const state = {
      visibility: new Map(),
      metrics: new Map([
        ["com.acme.ttl-plugin", { downloads: 10, likes: 3, ratingCount: 1, ratingSum: 5 }],
        ["com.acme.other-plugin", { downloads: 20, likes: 8, ratingCount: 2, ratingSum: 9 }],
      ]),
      likesByActor: new Map(),
      downloadActors: new Set(["com.acme.ttl-plugin\u0000actor:repeat\u00001.0.0"]),
      reviews: new Map([
        [
          "com.acme.ttl-plugin\u0000u:github:1",
          {
            reviewId: "rev-existing",
            pluginId: "com.acme.ttl-plugin",
            authorKey: "u:github:1",
            authorGithubId: 1,
            authorProvider: "github",
            authorLogin: "seed-user",
            authorName: "Seed User",
            authorAvatarUrl: "",
            rating: 5,
            body: "Great plugin",
            pluginVersion: "1.0.0",
            cubismVersion: null,
            hidden: false,
            createdAt: "2026-12-20T00:00:00.000Z",
            updatedAt: "2026-12-20T00:00:00.000Z",
          },
        ],
      ]),
    };
    const harness = createNeonHarness(state, { delayMs: 0 });
    neonConfig.fetchFunction = harness.fetchFn;
    const env = { DATABASE_URL: uniqueDatabaseUrl("write-through") };

    // Initial load warms the full-table metrics cache (1 SELECT).
    const initialReadonly = await loadPluginMetricsMap({ env, readonly: true, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.deepEqual(initialReadonly["com.acme.ttl-plugin"], {
      downloads: 10,
      likes: 3,
      ratingCount: 1,
      ratingSum: 5,
      ratingAverage: 5,
    });

    // 1. Deduplicated download (counted === false) skips invalidation and write-through.
    const dupDownload = await recordPluginDownload({
      pluginId: "com.acme.ttl-plugin",
      actorKey: "actor:repeat",
      versionKey: "1.0.0",
      env,
    });
    assert.equal(dupDownload.counted, false);
    assert.equal(dupDownload.downloads, 10);
    const afterDupReadonly = await loadPluginMetricsMap({ env, readonly: true, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.equal(afterDupReadonly, initialReadonly);

    // 2. Effective download writes through downloads/likes while preserving existing ratingCount & ratingSum.
    fakeNow += 5_000;
    const countedDownload = await recordPluginDownload({
      pluginId: "com.acme.ttl-plugin",
      actorKey: "actor:fresh",
      versionKey: "1.0.0",
      env,
    });
    assert.equal(countedDownload.counted, true);
    assert.equal(countedDownload.downloads, 11);
    const afterDownloadReadonly = await loadPluginMetricsMap({ env, readonly: true, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.equal(Object.isFrozen(afterDownloadReadonly), true);
    assert.equal(Object.isFrozen(afterDownloadReadonly["com.acme.ttl-plugin"]), true);
    assert.equal(
      afterDownloadReadonly["com.acme.other-plugin"],
      initialReadonly["com.acme.other-plugin"],
    );
    assert.deepEqual(afterDownloadReadonly["com.acme.ttl-plugin"], {
      downloads: 11,
      likes: 3,
      ratingCount: 1,
      ratingSum: 5,
      ratingAverage: 5,
    });

    // 3. Partial write-through on a plugin not yet in cache initializes ratingCount/ratingSum to 0.
    const newPluginDownload = await recordPluginDownload({
      pluginId: "com.acme.brand-new",
      actorKey: "actor:new",
      versionKey: "1.0.0",
      env,
    });
    assert.equal(newPluginDownload.counted, true);
    assert.deepEqual(await loadPluginMetrics("com.acme.brand-new", { env, ...fixture }), {
      downloads: 1,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.equal(harness.counts.metricsMapSelects, 1);

    // 4. togglePluginLike writes through while preserving existing ratings.
    const liked = await togglePluginLike({
      pluginId: "com.acme.ttl-plugin",
      actorKey: "u:42",
      env,
    });
    assert.equal(liked.liked, true);
    assert.deepEqual(await loadPluginMetrics("com.acme.ttl-plugin", { env, ...fixture }), {
      downloads: 11,
      likes: 4,
      ratingCount: 1,
      ratingSum: 5,
      ratingAverage: 5,
    });
    assert.equal(harness.counts.metricsMapSelects, 1);

    // 5. upsertPluginReview writes through all 4 metric counters without full-table refetch.
    const upserted = await upsertPluginReview({
      pluginId: "com.acme.ttl-plugin",
      authorKey: "u:github:2",
      authorGithubId: 2,
      authorProvider: "github",
      authorLogin: "reviewer-two",
      rating: 3,
      body: "Solid",
      pluginVersion: "1.0.0",
      env,
    });
    assert.equal(upserted.metrics.ratingCount, 2);
    assert.equal(upserted.metrics.ratingSum, 8);
    assert.equal(harness.counts.summarySelects, 1);
    assert.deepEqual(await loadPluginMetrics("com.acme.ttl-plugin", { env, ...fixture }), {
      downloads: 11,
      likes: 4,
      ratingCount: 2,
      ratingSum: 8,
      ratingAverage: 4,
    });
    assert.equal(harness.counts.metricsMapSelects, 1);

    // 6. deletePluginReview for a non-existent review (was_deleted === false) skips both metrics and summary invalidation.
    const readonlyBeforeMiss = await loadPluginMetricsMap({ env, readonly: true, ...fixture });
    const missedDelete = await deletePluginReview({
      pluginId: "com.acme.ttl-plugin",
      authorKey: "u:github:999",
      env,
    });
    assert.equal(missedDelete.deleted, false);
    assert.equal(harness.counts.summarySelects, 1);
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.equal(
      await loadPluginMetricsMap({ env, readonly: true, ...fixture }),
      readonlyBeforeMiss,
    );

    // 7. deletePluginReview for an existing review (was_deleted === true) writes through metrics and refreshes summary.
    const deleted = await deletePluginReview({
      pluginId: "com.acme.ttl-plugin",
      authorKey: "u:github:2",
      env,
    });
    assert.equal(deleted.deleted, true);
    assert.equal(harness.counts.summarySelects, 2);
    assert.equal(harness.counts.metricsMapSelects, 1);
    const afterDeleteReadonly = await loadPluginMetricsMap({ env, readonly: true, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.equal(Object.isFrozen(afterDeleteReadonly), true);
    assert.equal(Object.isFrozen(afterDeleteReadonly["com.acme.ttl-plugin"]), true);
    assert.deepEqual(afterDeleteReadonly["com.acme.ttl-plugin"], {
      downloads: 11,
      likes: 4,
      ratingCount: 1,
      ratingSum: 5,
      ratingAverage: 5,
    });

    // 8. Write-through preserves original expiresAtMs: advancing past 30s from initial load triggers a full refresh.
    fakeNow += 26_000; // total 31s since initial load (26s since last write-through)
    await loadPluginMetricsMap({ env, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 2);

    // 9. updateNeonPluginVisibility still invalidates the metrics cache immediately.
    await updateNeonPluginVisibility({
      pluginId: "com.acme.ttl-plugin",
      hidden: true,
      ownerGithubId: 42,
      env,
      ...fixture,
    });
    await loadPluginMetricsMap({ env, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 3);
  } finally {
    Date.now = realDateNow;
    neonConfig.fetchFunction = prevFetch;
    resetMemoryMetricsForTest();
    resetMemoryReviewsForTest();
    resetNeonSnapshotCacheForTest();
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test("Neon metrics cache merges concurrent single-plugin writes into an in-flight full-table SELECT without discarding it", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();
  resetNeonSnapshotCacheForTest();
  const prevFetch = neonConfig.fetchFunction;
  const fixture = setupTempCatalogDir();
  try {
    const state = {
      visibility: new Map(),
      metrics: new Map([
        ["com.acme.ttl-plugin", { downloads: 10, likes: 3, ratingCount: 0, ratingSum: 0 }],
        ["com.acme.other-plugin", { downloads: 5, likes: 1, ratingCount: 0, ratingSum: 0 }],
      ]),
      likesByActor: new Map(),
      downloadActors: new Set(),
      reviews: new Map(),
    };

    let releaseInflightSelect;
    let notifySelectStarted;
    const selectStarted = new Promise((resolve) => {
      notifySelectStarted = resolve;
    });
    const selectGate = new Promise((resolve) => {
      releaseInflightSelect = resolve;
    });
    let pausedOnce = false;

    const harness = createNeonHarness(state, {
      delayMs: 0,
      async beforeExecute(body) {
        const sql = String(body.query ?? "").trim();
        if (
          !pausedOnce &&
          sql.startsWith(
            "SELECT plugin_id, downloads, likes, rating_count, rating_sum FROM plugin_metrics",
          )
        ) {
          pausedOnce = true;
          notifySelectStarted();
          await selectGate;
        }
      },
    });
    neonConfig.fetchFunction = harness.fetchFn;
    const env = { DATABASE_URL: uniqueDatabaseUrl("inflight-merge") };

    // Start a cold-cache full-table load that pauses mid-flight.
    const inflightLoadPromise = loadPluginMetricsMap({ env, readonly: true, ...fixture });
    await selectStarted;

    // While the full-table SELECT is in flight, execute review + download + like writes.
    // Even if the in-flight SELECT observes stale pre-write values, pending patches must win.
    await upsertPluginReview({
      pluginId: "com.acme.ttl-plugin",
      authorKey: "u:github:77",
      authorGithubId: 77,
      authorProvider: "github",
      authorLogin: "concurrent-reviewer",
      rating: 4,
      body: "Concurrent review",
      pluginVersion: "1.0.0",
      env,
    });
    await recordPluginDownload({
      pluginId: "com.acme.ttl-plugin",
      actorKey: "actor:concurrent",
      versionKey: "1.0.0",
      env,
    });
    await togglePluginLike({
      pluginId: "com.acme.ttl-plugin",
      actorKey: "u:77",
      env,
    });

    // Simulate the in-flight SELECT returning stale snapshot rows from before the concurrent writes.
    state.metrics.set("com.acme.ttl-plugin", {
      downloads: 10,
      likes: 3,
      ratingCount: 0,
      ratingSum: 0,
    });

    releaseInflightSelect();
    const resolvedMap = await inflightLoadPromise;

    // The in-flight query was NOT discarded or retried.
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.equal(Object.isFrozen(resolvedMap), true);
    assert.equal(Object.isFrozen(resolvedMap["com.acme.ttl-plugin"]), true);
    assert.deepEqual(resolvedMap["com.acme.ttl-plugin"], {
      downloads: 11,
      likes: 4,
      ratingCount: 1,
      ratingSum: 4,
      ratingAverage: 4,
    });
    assert.deepEqual(resolvedMap["com.acme.other-plugin"], {
      downloads: 5,
      likes: 1,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });

    // Subsequent read hits the freshly populated cache with all merged concurrent writes intact.
    const cachedFollowup = await loadPluginMetrics("com.acme.ttl-plugin", { env, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.deepEqual(cachedFollowup, {
      downloads: 11,
      likes: 4,
      ratingCount: 1,
      ratingSum: 4,
      ratingAverage: 4,
    });
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetMemoryMetricsForTest();
    resetMemoryReviewsForTest();
    resetNeonSnapshotCacheForTest();
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});
