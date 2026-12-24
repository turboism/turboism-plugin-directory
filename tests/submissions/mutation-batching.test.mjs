import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { neonConfig } from "@neondatabase/serverless";
import {
  ensureNeonStoreInitialized,
  loadNeonSignedCatalog,
  resetNeonSnapshotCacheForTest,
  togglePluginLike,
  updateNeonPluginMetadata,
  updateNeonPluginVisibility,
} from "../../lib/storage/neon-store.mjs";
import { ERROR_CODES, updatePluginMetadata } from "../../lib/submissions/github-client.mjs";
import { stringifyCanonical } from "../../lib/catalog-v2/catalog.mjs";
import { deployPair, makeCatalog, makePlugin, makeRelease } from "../catalog-v2/fixtures.mjs";

let dbCounter = 0;
function uniqueDbUrl(prefix) {
  dbCounter += 1;
  return `postgres://mock:mock@ep-${prefix}-${dbCounter}.neon.tech/neondb`;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sqlResult(fields, rows) {
  return { fields, rows, rowCount: rows.length, command: "OK", rowAsArray: false };
}

function makeTestCatalog(version = 1, status = "active") {
  return makeCatalog({
    catalogVersion: version,
    plugins: [
      makePlugin({
        id: "com.acme.batch-test",
        slug: "batch-test",
        name: "Batch Test",
        summary: "Initial summary for batching tests.",
        trust: "reviewed-third-party",
        author: "Acme Dev",
        license: "MIT",
        repository: "https://github.com/acme-dev/batch-test",
        support: "https://github.com/acme-dev/batch-test/issues",
        releases: [makeRelease({ version: "1.0.0", channel: "stable", status })],
      }),
    ],
  });
}

function writeOwnershipFile(filePath, ownerGithubId = 5001) {
  writeFileSync(
    filePath,
    JSON.stringify({
      format: "turboism.plugin.ownership",
      schemaVersion: 1,
      claims: {
        "com.acme.batch-test": {
          slug: "batch-test",
          ownerGithubId,
          ownerLogin: "acme-dev",
          repoId: 8801,
          repository: "https://github.com/acme-dev/batch-test",
          claimedAt: "2026-10-01T12:00:00Z",
        },
      },
    }),
    "utf8",
  );
}

/**
 * Simulates Neon's SQL-over-HTTP endpoint with atomic transaction rollback,
 * per-request artificial latency, and concurrency/round-trip telemetry.
 */
function createInstrumentedNeonHarness(state, options = {}) {
  const latencyMs = options.latencyMs ?? 0;
  const requests = [];
  let inFlight = 0;
  let maxInFlight = 0;

  const cloneState = () => ({
    visibility: new Map([...state.visibility.entries()].map(([k, v]) => [k, { ...v }])),
    snapshot: state.snapshot ? { ...state.snapshot } : null,
    updatedAtTick: state.updatedAtTick ?? 0,
    auditLog: [...state.auditLog],
    metrics: new Map([...state.metrics.entries()].map(([k, v]) => [k, { ...v }])),
    likeActors: new Set([...state.likeActors]),
  });

  const restoreState = (saved) => {
    state.visibility = saved.visibility;
    state.snapshot = saved.snapshot;
    state.updatedAtTick = saved.updatedAtTick;
    state.auditLog = saved.auditLog;
    state.metrics = saved.metrics;
    state.likeActors = saved.likeActors;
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
    if (sql.startsWith("SELECT plugin_id, owner_github_id")) {
      const row = state.visibility.get(params[0]);
      if (!row) return sqlResult([], []);
      if (sql.includes("hidden")) {
        return sqlResult(
          [
            { name: "plugin_id", dataTypeID: 25 },
            { name: "owner_github_id", dataTypeID: 20 },
            { name: "hidden", dataTypeID: 16 },
          ],
          [[row.plugin_id, String(row.owner_github_id), row.hidden ? "t" : "f"]],
        );
      }
      return sqlResult(
        [
          { name: "plugin_id", dataTypeID: 25 },
          { name: "owner_github_id", dataTypeID: 20 },
        ],
        [[row.plugin_id, String(row.owner_github_id)]],
      );
    }
    if (sql.startsWith("UPDATE plugin_visibility")) {
      const row = state.visibility.get(params[0]);
      if (row) row.hidden = params[1] === true || params[1] === "true";
      return sqlResult([], []);
    }
    if (sql.startsWith("INSERT INTO store_audit_log")) {
      if (options.failAuditInsert) {
        throw new Error("Simulated store_audit_log failure");
      }
      state.auditLog.push({
        actorGithubId: Number(params[0]),
        action: String(params[1]),
        pluginId: String(params[2]),
        details: JSON.parse(String(params[3])),
      });
      return sqlResult([], []);
    }
    if (sql.startsWith("INSERT INTO catalog_snapshots")) {
      const [, generationId, catalogVersion, catalogJson, signatureJson] = params;
      const conditionalUpdate = sql.includes(
        "WHERE catalog_snapshots.catalog_version < EXCLUDED.catalog_version",
      );
      if (
        !conditionalUpdate ||
        !state.snapshot ||
        Number(state.snapshot.catalog_version) < Number(catalogVersion)
      ) {
        state.updatedAtTick = (state.updatedAtTick ?? 0) + 1;
        state.snapshot = {
          generation_id: String(generationId),
          catalog_version: Number(catalogVersion),
          catalog_json: String(catalogJson),
          signature_json: String(signatureJson),
          updated_at: `2026-12-23 10:00:0${state.updatedAtTick}.000000+00`,
        };
      }
      return sqlResult([], []);
    }
    if (sql.startsWith("SELECT generation_id, catalog_version")) {
      if (options.failSnapshotRead) {
        throw new Error("Simulated catalog_snapshots read failure");
      }
      if (!state.snapshot) return sqlResult([], []);
      const row = state.snapshot;
      const isConditional = sql.includes("CASE") && sql.includes("THEN NULL");
      let catalogJsonValue = row.catalog_json;
      if (isConditional) {
        const [, expectedGen, expectedVer, expectedUpdatedAt, expectedSig] = params;
        if (
          String(expectedGen) === String(row.generation_id) &&
          Number(expectedVer) === Number(row.catalog_version) &&
          String(expectedUpdatedAt) === String(row.updated_at) &&
          String(expectedSig) === String(row.signature_json)
        ) {
          catalogJsonValue = null;
        }
      }
      return sqlResult(
        [
          { name: "generation_id", dataTypeID: 25 },
          { name: "catalog_version", dataTypeID: 23 },
          { name: "signature_json", dataTypeID: 25 },
          { name: "updated_at", dataTypeID: 25 },
          { name: "catalog_json", dataTypeID: 25 },
        ],
        [
          [
            row.generation_id,
            String(row.catalog_version),
            row.signature_json,
            row.updated_at,
            catalogJsonValue,
          ],
        ],
      );
    }
    if (
      sql.startsWith("WITH deleted AS") &&
      sql.includes("DELETE FROM plugin_like_actors") &&
      sql.includes("INSERT INTO plugin_like_actors") &&
      sql.includes("INSERT INTO plugin_metrics")
    ) {
      const [pluginId, actorKey] = params;
      const compositeKey = `${pluginId}\0${actorKey}`;
      const deleted = state.likeActors.delete(compositeKey);
      let inserted = false;
      if (!deleted) {
        state.likeActors.add(compositeKey);
        inserted = true;
      }
      const delta = inserted ? 1 : deleted ? -1 : 0;
      const liked = !deleted;
      const current = state.metrics.get(pluginId) ?? { downloads: 0, likes: 0 };
      const nextLikes = Math.max(0, current.likes + delta);
      const updated = { downloads: current.downloads, likes: nextLikes };
      state.metrics.set(pluginId, updated);
      return sqlResult(
        [
          { name: "liked", dataTypeID: 16 },
          { name: "downloads", dataTypeID: 20 },
          { name: "likes", dataTypeID: 20 },
        ],
        [[liked ? "t" : "f", String(updated.downloads), String(updated.likes)]],
      );
    }
    throw new Error(`Unexpected SQL in mutation-batching harness: ${sql}`);
  };

  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body);
    inFlight += 1;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    const isTransaction = Array.isArray(body.queries);
    const statements = isTransaction
      ? body.queries.map((q) => String(q.query).trim())
      : [String(body.query).trim()];
    const record = {
      isTransaction,
      statements,
      startedAt: performance.now(),
      endedAt: 0,
    };
    requests.push(record);

    try {
      if (latencyMs > 0) await delay(latencyMs);

      if (isTransaction) {
        const snapshotBefore = cloneState();
        try {
          const results = body.queries.map((entry) =>
            executeSingleQuery(entry.query, entry.params ?? []),
          );
          return new Response(JSON.stringify({ results }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        } catch (err) {
          restoreState(snapshotBefore);
          return new Response(JSON.stringify({ message: err.message, code: "XX000" }), {
            status: 400,
            headers: { "content-type": "application/json" },
          });
        }
      }

      try {
        const result = executeSingleQuery(body.query, body.params ?? []);
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ message: err.message, code: "XX000" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
    } finally {
      record.endedAt = performance.now();
      inFlight -= 1;
    }
  };

  const resetMetrics = () => {
    requests.length = 0;
    maxInFlight = 0;
  };

  return {
    fetchFn,
    requests,
    getMaxInFlight: () => maxInFlight,
    resetMetrics,
  };
}

function makeEmptyState() {
  return {
    visibility: new Map(),
    snapshot: null,
    updatedAtTick: 0,
    auditLog: [],
    metrics: new Map(),
    likeActors: new Set(),
  };
}

test("updateNeonPluginVisibility runs 1 parallel read round trip and 1 batched sql.transaction write round trip", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-vis-batch-"));
  const prevFetch = neonConfig.fetchFunction;
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnershipFile(ownershipFile);

    const state = makeEmptyState();
    const latencyMs = 40;
    const harness = createInstrumentedNeonHarness(state, { latencyMs });
    neonConfig.fetchFunction = harness.fetchFn;

    const env = {
      DATABASE_URL: uniqueDbUrl("vis-batch"),
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: provisioned.keys.privateKey,
    };
    const commonOpts = { env, dir, trustedKeysFile, ownershipFile };

    // Warm initialization and snapshot cache
    await loadNeonSignedCatalog(commonOpts);
    harness.resetMetrics();

    const start = performance.now();
    const result = await updateNeonPluginVisibility({
      pluginId: "com.acme.batch-test",
      hidden: true,
      ownerGithubId: 5001,
      ...commonOpts,
    });
    const elapsedMs = performance.now() - start;

    assert.equal(result.ok, true);
    assert.equal(result.changed, true);
    assert.equal(result.hidden, true);
    assert.equal(result.signed, true);
    assert.equal(result.catalogVersion, 2);

    // 2 parallel read requests + 1 batched transaction request = 3 HTTP calls across 2 round trips
    assert.equal(harness.requests.length, 3);
    assert.equal(harness.requests[0].isTransaction, false);
    assert.equal(harness.requests[1].isTransaction, false);
    assert.equal(harness.requests[2].isTransaction, true);
    assert.equal(harness.requests[2].statements.length, 3);
    assert.ok(harness.requests[2].statements[0].startsWith("UPDATE plugin_visibility"));
    assert.ok(harness.requests[2].statements[1].startsWith("INSERT INTO catalog_snapshots"));
    assert.ok(harness.requests[2].statements[2].startsWith("INSERT INTO store_audit_log"));

    // Verify reads actually ran concurrently (in-flight overlap) and total latency is ~2 RTTs, not 5
    assert.equal(harness.getMaxInFlight(), 2);
    assert.ok(
      harness.requests[1].startedAt < harness.requests[0].endedAt,
      "Expected ownership and snapshot reads to overlap concurrently",
    );
    assert.ok(
      elapsedMs < latencyMs * 4,
      `Expected ~2 round trips (< ${latencyMs * 4}ms), got ${elapsedMs.toFixed(1)}ms`,
    );

    assert.equal(state.visibility.get("com.acme.batch-test").hidden, true);
    assert.equal(state.snapshot.catalog_version, 2);
    assert.equal(state.auditLog.length, 1);
    assert.equal(state.auditLog[0].action, "visibility.hide");
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("updateNeonPluginVisibility rolls back visibility and catalog writes and preserves cache when audit insert fails", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-vis-rollback-"));
  const prevFetch = neonConfig.fetchFunction;
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnershipFile(ownershipFile);

    const state = makeEmptyState();
    const harness = createInstrumentedNeonHarness(state, { failAuditInsert: true });
    neonConfig.fetchFunction = harness.fetchFn;

    const env = {
      DATABASE_URL: uniqueDbUrl("vis-rollback"),
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: provisioned.keys.privateKey,
    };
    const commonOpts = { env, dir, trustedKeysFile, ownershipFile };

    const v1 = await loadNeonSignedCatalog(commonOpts);
    assert.equal(v1.catalogVersion, 1);

    await assert.rejects(
      () =>
        updateNeonPluginVisibility({
          pluginId: "com.acme.batch-test",
          hidden: true,
          ownerGithubId: 5001,
          ...commonOpts,
        }),
      /Simulated store_audit_log failure/,
    );

    // Transaction rolled back both plugin_visibility and catalog_snapshots
    assert.equal(state.visibility.get("com.acme.batch-test").hidden, false);
    assert.equal(state.snapshot.catalog_version, 1);
    assert.equal(state.auditLog.length, 0);

    // Local cache was not invalidated, so subsequent read still hits conditional cache and returns same object
    const v1After = await loadNeonSignedCatalog(commonOpts);
    assert.strictEqual(v1After, v1);
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("updateNeonPluginVisibility skips snapshot read when signing is unconfigured and preserves ownership error precedence", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-vis-nosign-"));
  const prevFetch = neonConfig.fetchFunction;
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnershipFile(ownershipFile);

    const state = makeEmptyState();
    const harness = createInstrumentedNeonHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const envNoSign = { DATABASE_URL: uniqueDbUrl("vis-nosign") };
    const commonOpts = { env: envNoSign, dir, trustedKeysFile, ownershipFile };

    await ensureNeonStoreInitialized(commonOpts);
    harness.resetMetrics();

    const res = await updateNeonPluginVisibility({
      pluginId: "com.acme.batch-test",
      hidden: true,
      ownerGithubId: 5001,
      ...commonOpts,
    });
    assert.equal(res.ok, true);
    assert.equal(res.signed, false);
    // Only 1 read (plugin_visibility) + 1 batched transaction (UPDATE visibility + INSERT audit)
    assert.equal(harness.requests.length, 2);
    assert.equal(harness.requests[0].isTransaction, false);
    assert.equal(harness.requests[1].isTransaction, true);
    assert.equal(harness.requests[1].statements.length, 2);

    // With signing enabled and snapshot read failing, NOT_PLUGIN_OWNER takes precedence without unhandled rejection
    const failHarness = createInstrumentedNeonHarness(state, { failSnapshotRead: true });
    neonConfig.fetchFunction = failHarness.fetchFn;
    const envWithSign = {
      DATABASE_URL: uniqueDbUrl("vis-err-prec"),
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: provisioned.keys.privateKey,
    };
    await ensureNeonStoreInitialized({ env: envWithSign, dir, trustedKeysFile, ownershipFile });
    await assert.rejects(
      () =>
        updateNeonPluginVisibility({
          pluginId: "com.acme.batch-test",
          hidden: false,
          ownerGithubId: 9999,
          env: envWithSign,
          dir,
          trustedKeysFile,
          ownershipFile,
        }),
      (err) => err?.code === ERROR_CODES.NOT_PLUGIN_OWNER,
    );
    await delay(10);
    assert.equal(unhandled.length, 0);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("updateNeonPluginMetadata runs 1 parallel read round trip and 1 batched sql.transaction write round trip", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-meta-batch-"));
  const prevFetch = neonConfig.fetchFunction;
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnershipFile(ownershipFile);

    const state = makeEmptyState();
    const latencyMs = 40;
    const harness = createInstrumentedNeonHarness(state, { latencyMs });
    neonConfig.fetchFunction = harness.fetchFn;

    const env = {
      DATABASE_URL: uniqueDbUrl("meta-batch"),
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: provisioned.keys.privateKey,
    };
    const commonOpts = { env, dir, trustedKeysFile, ownershipFile };

    await loadNeonSignedCatalog(commonOpts);
    harness.resetMetrics();

    const start = performance.now();
    const res = await updateNeonPluginMetadata({
      pluginId: "com.acme.batch-test",
      metadata: { author: "Batched Studio" },
      ownerGithubId: 5001,
      ...commonOpts,
    });
    const elapsedMs = performance.now() - start;

    assert.equal(res.ok, true);
    assert.equal(res.changed, true);
    assert.equal(res.signed, true);
    assert.equal(res.catalogVersion, 2);
    assert.equal(res.metadata.author, "Batched Studio");

    // 2 parallel reads + 1 batched transaction (catalog_snapshots upsert + store_audit_log insert)
    assert.equal(harness.requests.length, 3);
    assert.equal(harness.requests[0].isTransaction, false);
    assert.equal(harness.requests[1].isTransaction, false);
    assert.equal(harness.requests[2].isTransaction, true);
    assert.equal(harness.requests[2].statements.length, 2);
    assert.ok(harness.requests[2].statements[0].startsWith("INSERT INTO catalog_snapshots"));
    assert.ok(harness.requests[2].statements[1].startsWith("INSERT INTO store_audit_log"));

    assert.equal(harness.getMaxInFlight(), 2);
    assert.ok(
      harness.requests[1].startedAt < harness.requests[0].endedAt,
      "Expected ownership and snapshot reads to overlap concurrently",
    );
    assert.ok(
      elapsedMs < latencyMs * 3.5,
      `Expected ~2 round trips (< ${latencyMs * 3.5}ms), got ${elapsedMs.toFixed(1)}ms`,
    );

    // Cache was invalidated after transaction succeeded
    const afterSnapshot = await loadNeonSignedCatalog(commonOpts);
    assert.equal(afterSnapshot.catalogVersion, 2);
    assert.equal(afterSnapshot.catalog.plugins[0].author, "Batched Studio");
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("updateNeonPluginMetadata rolls back catalog write and preserves cache when audit insert fails", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-meta-rollback-"));
  const prevFetch = neonConfig.fetchFunction;
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnershipFile(ownershipFile);

    const state = makeEmptyState();
    const harness = createInstrumentedNeonHarness(state, { failAuditInsert: true });
    neonConfig.fetchFunction = harness.fetchFn;

    const env = {
      DATABASE_URL: uniqueDbUrl("meta-rollback"),
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: provisioned.keys.privateKey,
    };
    const commonOpts = { env, dir, trustedKeysFile, ownershipFile };

    const v1 = await loadNeonSignedCatalog(commonOpts);
    assert.equal(v1.catalogVersion, 1);

    await assert.rejects(
      () =>
        updateNeonPluginMetadata({
          pluginId: "com.acme.batch-test",
          metadata: { author: "Should Roll Back" },
          ownerGithubId: 5001,
          ...commonOpts,
        }),
      /Simulated store_audit_log failure/,
    );

    assert.equal(state.snapshot.catalog_version, 1);
    assert.equal(state.auditLog.length, 0);

    // Cache was not invalidated because transaction failed
    const v1After = await loadNeonSignedCatalog(commonOpts);
    assert.strictEqual(v1After, v1);
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("togglePluginLike executes in exactly 1 atomic SQL round trip for repeated and concurrent toggles", async () => {
  const prevFetch = neonConfig.fetchFunction;
  try {
    const state = makeEmptyState();
    state.metrics.set("com.acme.batch-test", { downloads: 12, likes: 0 });
    const latencyMs = 35;
    const harness = createInstrumentedNeonHarness(state, { latencyMs });
    neonConfig.fetchFunction = harness.fetchFn;

    const env = { DATABASE_URL: uniqueDbUrl("like-cte") };
    await ensureNeonStoreInitialized({ env });
    harness.resetMetrics();

    // 1st toggle: like
    const start1 = performance.now();
    const first = await togglePluginLike({
      pluginId: "com.acme.batch-test",
      actorKey: "u:100",
      env,
    });
    const elapsed1 = performance.now() - start1;
    assert.deepEqual(first, {
      pluginId: "com.acme.batch-test",
      liked: true,
      downloads: 12,
      likes: 1,
    });
    assert.equal(harness.requests.length, 1);
    assert.equal(harness.requests[0].isTransaction, false);
    assert.ok(harness.requests[0].statements[0].startsWith("WITH deleted AS"));
    assert.ok(
      elapsed1 < latencyMs * 2.5,
      `Expected 1 round trip (< ${latencyMs * 2.5}ms), got ${elapsed1.toFixed(1)}ms`,
    );

    // 2nd toggle: unlike
    harness.resetMetrics();
    const second = await togglePluginLike({
      pluginId: "com.acme.batch-test",
      actorKey: "u:100",
      env,
    });
    assert.deepEqual(second, {
      pluginId: "com.acme.batch-test",
      liked: false,
      downloads: 12,
      likes: 0,
    });
    assert.equal(harness.requests.length, 1);

    // Concurrent toggles from multiple distinct actors: 1 query per call
    harness.resetMetrics();
    const concurrentResults = await Promise.all([
      togglePluginLike({ pluginId: "com.acme.batch-test", actorKey: "u:201", env }),
      togglePluginLike({ pluginId: "com.acme.batch-test", actorKey: "u:202", env }),
      togglePluginLike({ pluginId: "com.acme.batch-test", actorKey: "u:203", env }),
    ]);
    assert.equal(harness.requests.length, 3);
    assert.equal(
      concurrentResults.every((r) => r.liked === true),
      true,
    );
    assert.equal(state.metrics.get("com.acme.batch-test").likes, 3);
  } finally {
    neonConfig.fetchFunction = prevFetch;
  }
});

test("updatePluginMetadata fetches ownership and catalog concurrently and preserves ownership error precedence", async () => {
  const ownershipPayload = {
    format: "turboism.plugin.ownership",
    schemaVersion: 1,
    claims: {
      "com.acme.batch-test": {
        slug: "batch-test",
        ownerGithubId: 5001,
        ownerLogin: "acme-dev",
        repoId: 8801,
        repository: "https://github.com/acme-dev/batch-test",
        claimedAt: "2026-10-01T12:00:00Z",
      },
    },
  };
  const sourceCatalog = makeTestCatalog(4, "active");
  const catalogCanonical = stringifyCanonical(sourceCatalog, "catalog");

  const latencyMs = 40;
  let inFlight = 0;
  let maxInFlight = 0;
  const calls = [];

  const mockFetch = async (url, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const record = { url: String(url), method, startedAt: performance.now(), endedAt: 0 };
    calls.push(record);
    inFlight += 1;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    try {
      await delay(latencyMs);
      if (method === "GET" && String(url).includes("catalog/v2/ownership.json")) {
        return new Response(
          JSON.stringify({
            sha: "ownership-sha-1",
            encoding: "base64",
            content: Buffer.from(JSON.stringify(ownershipPayload), "utf8").toString("base64"),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (method === "GET" && String(url).includes("catalog/v2/catalog.json")) {
        return new Response(
          JSON.stringify({
            sha: "catalog-sha-1",
            encoding: "base64",
            content: Buffer.from(catalogCanonical, "utf8").toString("base64"),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (method === "PUT" && String(url).includes("catalog/v2/catalog.json")) {
        return new Response(
          JSON.stringify({
            commit: {
              sha: "deadbeef1234",
              html_url: "https://github.com/turboism/turboism-plugin-directory/commit/deadbeef1234",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("Not found", { status: 404 });
    } finally {
      record.endedAt = performance.now();
      inFlight -= 1;
    }
  };

  const start = performance.now();
  const res = await updatePluginMetadata({
    pluginId: "com.acme.batch-test",
    metadata: { author: "Parallel GitHub Studio" },
    ownerGithubId: 5001,
    installationToken: "ghs_test_token",
    fetchImpl: mockFetch,
  });
  const elapsedMs = performance.now() - start;

  assert.equal(res.ok, true);
  assert.equal(res.changed, true);
  assert.equal(res.metadata.author, "Parallel GitHub Studio");
  assert.equal(res.commitSha, "deadbeef1234");
  assert.equal(calls.length, 3);
  assert.equal(maxInFlight, 2);
  assert.ok(
    calls[1].startedAt < calls[0].endedAt,
    "Expected ownership.json and catalog.json GET requests to overlap concurrently",
  );
  assert.ok(
    elapsedMs < latencyMs * 3.5,
    `Expected ~2 round trips (< ${latencyMs * 3.5}ms), got ${elapsedMs.toFixed(1)}ms`,
  );

  // Verify NOT_PLUGIN_OWNER and PLUGIN_NOT_FOUND take precedence over catalog fetch errors without unhandled rejections
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const failingCatalogFetch = async (url) => {
      await delay(15);
      if (String(url).includes("catalog/v2/ownership.json")) {
        return new Response(
          JSON.stringify({
            sha: "ownership-sha-1",
            encoding: "base64",
            content: Buffer.from(JSON.stringify(ownershipPayload), "utf8").toString("base64"),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ message: "Catalog server error" }), { status: 500 });
    };

    await assert.rejects(
      () =>
        updatePluginMetadata({
          pluginId: "com.acme.batch-test",
          metadata: { author: "Unauthorized" },
          ownerGithubId: 9999,
          installationToken: "ghs_test_token",
          fetchImpl: failingCatalogFetch,
        }),
      (err) => err?.code === ERROR_CODES.NOT_PLUGIN_OWNER,
    );

    await assert.rejects(
      () =>
        updatePluginMetadata({
          pluginId: "com.acme.missing-plugin",
          metadata: { author: "Unknown" },
          ownerGithubId: 5001,
          installationToken: "ghs_test_token",
          fetchImpl: failingCatalogFetch,
        }),
      (err) => err?.code === ERROR_CODES.PLUGIN_NOT_FOUND,
    );

    await delay(10);
    assert.equal(unhandled.length, 0);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});
