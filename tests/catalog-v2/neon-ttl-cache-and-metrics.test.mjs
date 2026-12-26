import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { neonConfig } from "@neondatabase/serverless";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import {
  applyLocalVisibilityOverride,
  invalidateLiveOwnershipCache,
  loadLiveOwnershipClaims,
  resetLiveOwnershipStateForTest,
} from "../../lib/directory.ts";
import { handleGetPluginMetrics, handleTogglePluginLike } from "../../lib/metrics/http.mjs";
import {
  loadPluginMetrics,
  loadPluginMetricsMap,
  prefetchPluginMetrics,
  recordPluginDownload,
  resetMemoryMetricsForTest,
  resetNeonMetricsCacheForTest,
  resetNeonSnapshotCacheForTest,
  togglePluginLike,
  updateNeonPluginVisibility,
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
  };

  const executeSingleQuery = (rawSql, params = []) => {
    const sql = String(rawSql).trim();

    if (sql.startsWith("CREATE TABLE") || sql.startsWith("CREATE INDEX")) {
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
    if (sql.startsWith("UPDATE plugin_visibility")) {
      const row = state.visibility.get(params[0]);
      if (row) row.hidden = params[1] === true || params[1] === "true";
      return sqlResult([], []);
    }
    if (sql.startsWith("SELECT plugin_id, downloads, likes FROM plugin_metrics")) {
      counts.metricsMapSelects += 1;
      const rows = [...state.metrics.entries()].map(([pluginId, m]) => [
        pluginId,
        String(m.downloads),
        String(m.likes),
      ]);
      return sqlResult(
        [
          { name: "plugin_id", dataTypeID: 25 },
          { name: "downloads", dataTypeID: 20 },
          { name: "likes", dataTypeID: 20 },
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
    if (options.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    }
    const body = JSON.parse(init.body);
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

test("loadPluginMetricsMap caches by connection key within TTL, invalidates on download/like/visibility writes, and bypasses cache for injected sqlImpl", async () => {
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
    assert.deepEqual(map1["com.acme.ttl-plugin"], { downloads: 10, likes: 3 });
    assert.deepEqual(map2["com.acme.ttl-plugin"], { downloads: 10, likes: 3 });

    // Caller mutation must not corrupt cached object.
    map1["com.acme.ttl-plugin"].downloads = 9999;
    const map3 = await loadPluginMetricsMap({ env: envA, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.deepEqual(map3["com.acme.ttl-plugin"], { downloads: 10, likes: 3 });

    // Separate connection key does not share cache with envA.
    await loadPluginMetricsMap({ env: envB, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 2);

    // recordPluginDownload invalidates envA's cached metrics map.
    await recordPluginDownload({ pluginId: "com.acme.ttl-plugin", env: envA });
    const afterDownload = await loadPluginMetricsMap({ env: envA, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 3);
    assert.deepEqual(afterDownload["com.acme.ttl-plugin"], { downloads: 11, likes: 3 });

    // togglePluginLike invalidates envA's cached metrics map.
    await togglePluginLike({ pluginId: "com.acme.ttl-plugin", actorKey: "u:42", env: envA });
    const afterLike = await loadPluginMetricsMap({ env: envA, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 4);
    assert.deepEqual(afterLike["com.acme.ttl-plugin"], { downloads: 11, likes: 4 });

    // updateNeonPluginVisibility also invalidates envA's metrics map cache.
    await updateNeonPluginVisibility({
      pluginId: "com.acme.ttl-plugin",
      hidden: true,
      ownerGithubId: 42,
      env: envA,
      ...fixture,
    });
    await loadPluginMetricsMap({ env: envA, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 5);

    // Injected sqlImpl bypasses the connection-keyed cache completely.
    let injectedSelects = 0;
    const mockSql = {
      async query(statement) {
        const sql = String(statement).trim();
        if (sql.startsWith("SELECT plugin_id, downloads, likes FROM plugin_metrics")) {
          injectedSelects += 1;
          return [{ plugin_id: "com.acme.ttl-plugin", downloads: "5", likes: "1" }];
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

test("loadPluginMetrics reuses shared Neon TTL cache, coalesces with loadPluginMetricsMap and prefetchPluginMetrics, and invalidates on writes", async () => {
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
    });
    assert.deepEqual(await loadPluginMetrics("   ", { env: envA, ...fixture }), {
      downloads: 0,
      likes: 0,
    });
    assert.deepEqual(await loadPluginMetrics(null, { env: envA, ...fixture }), {
      downloads: 0,
      likes: 0,
    });
    assert.equal(harness.counts.metricsMapSelects, 0);

    // Concurrent loadPluginMetrics + loadPluginMetricsMap coalesce into 1 Neon SQL query.
    const [single1, single2, map1] = await Promise.all([
      loadPluginMetrics("com.acme.ttl-plugin", { env: envA, ...fixture }),
      loadPluginMetrics("com.acme.other-plugin", { env: envA, ...fixture }),
      loadPluginMetricsMap({ env: envA, ...fixture }),
    ]);
    assert.equal(harness.counts.metricsMapSelects, 1);
    assert.deepEqual(single1, { downloads: 12, likes: 4 });
    assert.deepEqual(single2, { downloads: 7, likes: 2 });
    assert.deepEqual(map1["com.acme.ttl-plugin"], { downloads: 12, likes: 4 });

    // Caller mutation must not corrupt the shared cache, and missing IDs hit cache without extra SQL.
    single1.downloads = 9999;
    assert.deepEqual(await loadPluginMetrics("com.acme.ttl-plugin", { env: envA, ...fixture }), {
      downloads: 12,
      likes: 4,
    });
    assert.deepEqual(await loadPluginMetrics("com.acme.missing", { env: envA, ...fixture }), {
      downloads: 0,
      likes: 0,
    });
    assert.equal(harness.counts.metricsMapSelects, 1);

    // recordPluginDownload invalidates shared cache for envA.
    await recordPluginDownload({ pluginId: "com.acme.ttl-plugin", env: envA });
    assert.deepEqual(await loadPluginMetrics("com.acme.ttl-plugin", { env: envA, ...fixture }), {
      downloads: 13,
      likes: 4,
    });
    assert.equal(harness.counts.metricsMapSelects, 2);

    // togglePluginLike invalidates shared cache for envA.
    await togglePluginLike({ pluginId: "com.acme.ttl-plugin", actorKey: "u:99", env: envA });
    assert.deepEqual(await loadPluginMetrics("com.acme.ttl-plugin", { env: envA, ...fixture }), {
      downloads: 13,
      likes: 5,
    });
    assert.equal(harness.counts.metricsMapSelects, 3);

    // prefetchPluginMetrics warms envB in parallel so a subsequent loadPluginMetrics coalesces into 1 query.
    prefetchPluginMetrics({ env: envB, ...fixture });
    const prefetched = await loadPluginMetrics("com.acme.ttl-plugin", { env: envB, ...fixture });
    assert.equal(harness.counts.metricsMapSelects, 4);
    assert.deepEqual(prefetched, { downloads: 13, likes: 5 });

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
    assert.equal(harness.counts.metricsMapSelects, 4);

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

test("PluginDetailPage starts loadFrameworkChannelHeads in parallel with resolveDetail", () => {
  const pageSource = readFileSync(path.join(process.cwd(), "app", "[...slug]", "page.tsx"), "utf8");
  const detailFnStart = pageSource.indexOf("export default async function PluginDetailPage");
  assert.ok(detailFnStart >= 0, "PluginDetailPage function must exist");
  const detailFnSource = pageSource.slice(detailFnStart);
  const channelsIdx = detailFnSource.indexOf("loadFrameworkChannelHeads()");
  const prefetchIdx = detailFnSource.indexOf("prefetchPluginMetrics()");
  const resolveIdx = detailFnSource.indexOf("resolveDetail(segments)");
  const metricsIdx = detailFnSource.indexOf("loadPluginMetrics(plugin.id)");

  assert.ok(channelsIdx > 0, "loadFrameworkChannelHeads() must be called in PluginDetailPage");
  assert.ok(prefetchIdx > 0, "prefetchPluginMetrics() must be called in PluginDetailPage");
  assert.ok(resolveIdx > 0, "resolveDetail(segments) must be called in PluginDetailPage");
  assert.ok(metricsIdx > 0, "loadPluginMetrics(plugin.id) must be called in PluginDetailPage");
  assert.ok(
    channelsIdx < resolveIdx,
    "loadFrameworkChannelHeads() must start before awaiting resolveDetail(segments)",
  );
  assert.ok(
    prefetchIdx < resolveIdx,
    "prefetchPluginMetrics() must start before awaiting resolveDetail(segments)",
  );
});
