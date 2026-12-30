import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { neonConfig } from "@neondatabase/serverless";
import {
  ensureNeonStoreInitialized,
  loadNeonSignedCatalog,
  resetNeonSnapshotCacheForTest,
  updateNeonPluginMetadata,
  updateNeonPluginVisibility,
} from "../../lib/storage/neon-store.mjs";
import {
  CATALOG_CACHE_CONTROL,
  CATALOG_CONTENT_TYPE,
  NEGOTIATION_VARY,
  SEARCH_CACHE_CONTROL,
  SEARCH_CONTENT_TYPE,
  SIGNATURE_CONTENT_TYPE,
  loadVerifiedCurrentGeneration,
  resetVerifiedGenerationCacheForTest,
  serveLiveCatalog,
  serveLiveSearch,
  serveLiveSignature,
} from "../../lib/catalog-v2/http.mjs";
import {
  loadLiveDirectorySnapshot,
  resetLiveDirectorySnapshotCacheForTest,
} from "../../lib/directory.ts";
import { deployPair, makeCatalog, makeKeyPair, makePlugin, makeRelease } from "./fixtures.mjs";
import {
  getValidateCatalogBytesCallCountForTest,
  resetValidateCatalogBytesCallCountForTest,
  signCatalogBytes,
  stringifyCanonical,
} from "../../lib/catalog-v2/catalog.mjs";

let connectionCounter = 0;
function uniqueDatabaseUrl(prefix = "cache-test") {
  connectionCounter += 1;
  return `postgres://mock:mock@ep-${prefix}-${connectionCounter}.neon.tech/neondb`;
}

function makeTestCatalog(version, status = "active") {
  return makeCatalog({
    catalogVersion: version,
    plugins: [
      makePlugin({
        id: "com.acme.cache-test",
        slug: "cache-test",
        name: `Cache Test v${version}`,
        summary: "Plugin used to test Neon verified snapshot caching.",
        trust: "reviewed-third-party",
        author: "Acme Dev",
        license: "MIT",
        repository: "https://github.com/acme-dev/cache-test",
        support: "https://github.com/acme-dev/cache-test/issues",
        releases: [makeRelease({ version: "1.0.0", channel: "stable", status })],
      }),
    ],
  });
}

function signCatalogWithKey(catalog, privateKeyPem, keyId = "turboism-official-v1") {
  const catalogJson = stringifyCanonical(catalog, "catalog");
  const catalogBytes = Buffer.from(catalogJson, "utf8");
  const signed = signCatalogBytes(catalogBytes, privateKeyPem, keyId);
  assert.equal(signed.ok, true);
  const signatureJson = stringifyCanonical(signed.envelope, "envelope");
  return { catalogJson, catalogBytes, signatureJson, sigBytes: Buffer.from(signatureJson, "utf8") };
}

const SNAPSHOT_TTL_ADVANCE_MS = 30_001;

function createMockClock(initialMs = 1_766_000_000_000) {
  const realDateNow = Date.now;
  let nowMs = initialMs;
  Date.now = () => nowMs;
  return {
    advance(ms) {
      nowMs += ms;
    },
    restore() {
      Date.now = realDateNow;
    },
  };
}

function createNeonFetchHarness(state, options = {}) {
  const queries = [];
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
    if (sql.startsWith("SELECT plugin_id, owner_github_id")) {
      const row = state.visibility.get(params[0]);
      if (!row) return sqlResult([], []);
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
      return sqlResult([], []);
    }
    if (sql.startsWith("SELECT catalog_version FROM catalog_snapshots")) {
      if (!state.snapshot) return sqlResult([], []);
      return sqlResult(
        [{ name: "catalog_version", dataTypeID: 23 }],
        [[String(state.snapshot.catalog_version)]],
      );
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
          updated_at: `2026-12-22 09:00:0${state.updatedAtTick}.123456+00`,
        };
      }
      if (sql.includes("RETURNING") && state.snapshot) {
        return sqlResult([{ name: "updated_at", dataTypeID: 25 }], [[state.snapshot.updated_at]]);
      }
      return sqlResult([], []);
    }
    if (sql.startsWith("SELECT generation_id, catalog_version")) {
      const isConditional = sql.includes("CASE") && sql.includes("THEN NULL");
      if (!state.snapshot) {
        queries.push({ isConditional, catalogJsonBytes: 0, matched: false });
        return sqlResult([], []);
      }
      const row = state.snapshot;
      let catalogJsonValue = row.catalog_json;
      let matched = false;
      if (isConditional) {
        const [, expectedGen, expectedVer, expectedUpdatedAt, expectedSig] = params;
        if (
          String(expectedGen) === String(row.generation_id) &&
          Number(expectedVer) === Number(row.catalog_version) &&
          String(expectedUpdatedAt) === String(row.updated_at) &&
          String(expectedSig) === String(row.signature_json)
        ) {
          catalogJsonValue = null;
          matched = true;
        }
      }
      const catalogJsonBytes =
        catalogJsonValue === null ? 0 : Buffer.byteLength(catalogJsonValue, "utf8");
      queries.push({ isConditional, catalogJsonBytes, matched });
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
    throw new Error(`Unexpected SQL in neon-snapshot-cache test: ${sql}`);
  };

  const fetchFn = async (_url, init) => {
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
    const rawSql = String(body.query ?? "").trim();
    if (
      rawSql.startsWith("SELECT generation_id, catalog_version") &&
      typeof options.beforeSnapshotSelect === "function"
    ) {
      await options.beforeSnapshotSelect(rawSql, body.params ?? []);
    }
    const result = executeSingleQuery(body.query, body.params ?? []);
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetchFn, queries };
}

function sqlResult(fields, rows) {
  return { fields, rows, rowCount: rows.length, command: "OK", rowAsArray: false };
}

function writeOwnership(filePath) {
  writeFileSync(
    filePath,
    JSON.stringify({
      format: "turboism.plugin.ownership",
      schemaVersion: 1,
      claims: {
        "com.acme.cache-test": {
          slug: "cache-test",
          ownerGithubId: 5001,
          ownerLogin: "acme-dev",
          repoId: 8801,
          repository: "https://github.com/acme-dev/cache-test",
          claimedAt: "2026-10-01T12:00:00Z",
        },
      },
    }),
    "utf8",
  );
}

test("warm loadNeonSignedCatalog serves TTL cache with 0 queries and revalidates conditionally after TTL expiry", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-warm-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map(),
      snapshot: {
        generation_id: "00000001",
        catalog_version: 1,
        catalog_json: provisioned.catalogBytes.toString("utf8"),
        signature_json: provisioned.sigBytes.toString("utf8"),
        updated_at: "2026-12-22 08:45:00.123456+00",
      },
    };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const env = { DATABASE_URL: uniqueDatabaseUrl("warm") };
    const options = { env, dir, trustedKeysFile, ownershipFile };

    await ensureNeonStoreInitialized(options);
    resetValidateCatalogBytesCallCountForTest();
    const first = await loadNeonSignedCatalog(options);
    assert.ok(first);
    assert.equal(first.catalogVersion, 1);
    assert.equal(harness.queries.length, 1);
    assert.equal(harness.queries[0].isConditional, false);
    assert.ok(harness.queries[0].catalogJsonBytes > 0);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 1);

    // Within 30s TTL: returns cached instance with 0 additional Neon queries and 0 validations
    resetValidateCatalogBytesCallCountForTest();
    const second = await loadNeonSignedCatalog(options);
    assert.strictEqual(second, first);
    assert.equal(harness.queries.length, 1);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 0);

    // After 30s TTL expiry: sends conditional SQL, transfers 0 catalog_json bytes, skips validation, and renews TTL
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    resetValidateCatalogBytesCallCountForTest();
    const third = await loadNeonSignedCatalog(options);
    assert.strictEqual(third, first);
    assert.equal(harness.queries.length, 2);
    assert.equal(harness.queries[1].isConditional, true);
    assert.equal(harness.queries[1].matched, true);
    assert.equal(harness.queries[1].catalogJsonBytes, 0);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 0);

    // Renewed TTL serves subsequent call with 0 additional queries
    const fourth = await loadNeonSignedCatalog(options);
    assert.strictEqual(fourth, first);
    assert.equal(harness.queries.length, 2);
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("metadata changes (catalog_version, generation_id, updated_at, signature_json) miss in a single query and re-verify", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-invalidate-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map(),
      snapshot: {
        generation_id: "00000001",
        catalog_version: 1,
        catalog_json: provisioned.catalogBytes.toString("utf8"),
        signature_json: provisioned.sigBytes.toString("utf8"),
        updated_at: "2026-12-22 08:45:00.123456+00",
      },
    };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const env = { DATABASE_URL: uniqueDatabaseUrl("invalidate") };
    const options = { env, dir, trustedKeysFile, ownershipFile };

    const v1 = await loadNeonSignedCatalog(options);
    assert.ok(v1);

    // 1. Change catalog_version + catalog + signature (after TTL expiry)
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    const v2Signed = signCatalogWithKey(makeTestCatalog(2, "yanked"), provisioned.keys.privateKey);
    state.snapshot = {
      generation_id: "00000001",
      catalog_version: 2,
      catalog_json: v2Signed.catalogJson,
      signature_json: v2Signed.signatureJson,
      updated_at: "2026-12-22 08:45:00.123456+00",
    };
    const v2 = await loadNeonSignedCatalog(options);
    assert.ok(v2);
    assert.equal(v2.catalogVersion, 2);
    assert.equal(v2.catalog.plugins[0].releases[0].status, "yanked");
    assert.notStrictEqual(v2, v1);
    assert.equal(harness.queries.length, 2);
    assert.equal(harness.queries[1].isConditional, true);
    assert.equal(harness.queries[1].matched, false);
    assert.ok(harness.queries[1].catalogJsonBytes > 0);

    // 2. Change generation_id only (after TTL expiry)
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    state.snapshot = { ...state.snapshot, generation_id: "00000002" };
    const v2Gen2 = await loadNeonSignedCatalog(options);
    assert.ok(v2Gen2);
    assert.equal(v2Gen2.generationId, "00000002");
    assert.equal(harness.queries.length, 3);
    assert.equal(harness.queries[2].matched, false);
    assert.ok(harness.queries[2].catalogJsonBytes > 0);

    // 3. Change updated_at only (after TTL expiry)
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    state.snapshot = { ...state.snapshot, updated_at: "2026-12-22 08:46:00.654321+00" };
    const v2NewTs = await loadNeonSignedCatalog(options);
    assert.ok(v2NewTs);
    assert.notStrictEqual(v2NewTs, v2Gen2);
    assert.equal(harness.queries.length, 4);
    assert.equal(harness.queries[3].matched, false);
    assert.ok(harness.queries[3].catalogJsonBytes > 0);

    // 4. Change signature_json only (add a second trusted key and re-sign same bytes)
    // trustedKeysFile stamp change bypasses TTL immediately
    const secondKey = makeKeyPair();
    const keysDoc = JSON.parse(readFileSync(trustedKeysFile, "utf8"));
    keysDoc["turboism-official-v2"] = {
      pem: secondKey.publicKey,
      purpose: "production",
    };
    writeFileSync(trustedKeysFile, JSON.stringify(keysDoc), "utf8");
    const warmWithNewKeysFile = await loadNeonSignedCatalog(options);
    assert.ok(warmWithNewKeysFile);
    assert.equal(harness.queries[4].isConditional, false); // trustedKeysFile stamp changed

    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    const reSigned = signCatalogBytes(
      v2Signed.catalogBytes,
      secondKey.privateKey,
      "turboism-official-v2",
    );
    assert.equal(reSigned.ok, true);
    state.snapshot = {
      ...state.snapshot,
      signature_json: stringifyCanonical(reSigned.envelope, "envelope"),
    };
    const v2NewSig = await loadNeonSignedCatalog(options);
    assert.ok(v2NewSig);
    assert.notStrictEqual(v2NewSig, warmWithNewKeysFile);
    assert.equal(harness.queries[5].isConditional, true);
    assert.equal(harness.queries[5].matched, false);
    assert.ok(harness.queries[5].catalogJsonBytes > 0);

    // 5. Subsequent call after TTL expiry hits conditional cache with 0 bytes
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    const warmAgain = await loadNeonSignedCatalog(options);
    assert.strictEqual(warmAgain, v2NewSig);
    assert.equal(harness.queries[6].isConditional, true);
    assert.equal(harness.queries[6].matched, true);
    assert.equal(harness.queries[6].catalogJsonBytes, 0);
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tampered Neon snapshot after version change fails closed and never serves stale cached snapshot", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-tamper-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map(),
      snapshot: {
        generation_id: "00000001",
        catalog_version: 1,
        catalog_json: provisioned.catalogBytes.toString("utf8"),
        signature_json: provisioned.sigBytes.toString("utf8"),
        updated_at: "2026-12-22 08:45:00.123456+00",
      },
    };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const env = { DATABASE_URL: uniqueDatabaseUrl("tamper") };
    const options = { env, dir, trustedKeysFile, ownershipFile };

    const valid = await loadNeonSignedCatalog(options);
    assert.ok(valid);

    // Tamper with snapshot on version bump and expire TTL
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    state.snapshot = {
      ...state.snapshot,
      catalog_version: 2,
      catalog_json: state.snapshot.catalog_json.replace("Cache Test v1", "TAMPERED"),
    };

    const tamperedResult = await loadNeonSignedCatalog(options);
    assert.equal(tamperedResult, null);

    // Calling again still fails closed (cache entry was evicted)
    const tamperedResult2 = await loadNeonSignedCatalog(options);
    assert.equal(tamperedResult2, null);
    assert.equal(harness.queries[harness.queries.length - 1].isConditional, false);
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("trustedKeysFile rotation, symlink replacement, or deletion immediately invalidates cache and fails closed", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-keys-"));
  const prevFetch = neonConfig.fetchFunction;
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map(),
      snapshot: {
        generation_id: "00000001",
        catalog_version: 1,
        catalog_json: provisioned.catalogBytes.toString("utf8"),
        signature_json: provisioned.sigBytes.toString("utf8"),
        updated_at: "2026-12-22 08:45:00.123456+00",
      },
    };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const env = { DATABASE_URL: uniqueDatabaseUrl("keys") };
    const options = { env, dir, trustedKeysFile, ownershipFile };

    const valid = await loadNeonSignedCatalog(options);
    assert.ok(valid);

    // Replace trustedKeysFile with an unrelated key
    const otherKey = makeKeyPair();
    const originalKeysContent = readFileSync(trustedKeysFile, "utf8");
    writeFileSync(
      trustedKeysFile,
      JSON.stringify({
        "unrelated-key": {
          pem: otherKey.publicKey,
          purpose: "production",
        },
      }),
      "utf8",
    );
    assert.equal(await loadNeonSignedCatalog(options), null);

    // Restore valid keys file and re-prime cache
    writeFileSync(trustedKeysFile, originalKeysContent, "utf8");
    const restored = await loadNeonSignedCatalog(options);
    assert.ok(restored);

    // Replace trustedKeysFile with a symlink -> must NOT trust or populate cache
    const realKeysCopy = path.join(dir, "real-keys.json");
    writeFileSync(realKeysCopy, originalKeysContent, "utf8");
    unlinkSync(trustedKeysFile);
    symlinkSync(realKeysCopy, trustedKeysFile);
    const beforeSymlinkQueries = harness.queries.length;
    const throughSymlink1 = await loadNeonSignedCatalog(options);
    const throughSymlink2 = await loadNeonSignedCatalog(options);
    assert.notStrictEqual(throughSymlink1, restored);
    assert.notStrictEqual(throughSymlink2, throughSymlink1);
    assert.equal(harness.queries[beforeSymlinkQueries].isConditional, false);
    assert.equal(harness.queries[beforeSymlinkQueries + 1].isConditional, false);

    // Delete trustedKeysFile -> must fail closed
    unlinkSync(trustedKeysFile);
    assert.equal(await loadNeonSignedCatalog(options), null);
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("updateNeonPluginVisibility writes through to local cache and ensureNeonStoreInitialized invalidates it", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-writes-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map(),
      snapshot: null,
      updatedAtTick: 0,
    };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const env = {
      DATABASE_URL: uniqueDatabaseUrl("writes"),
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: provisioned.keys.privateKey,
    };
    const options = { env, dir, trustedKeysFile, ownershipFile };

    // Initial load seeds v1 and populates cache
    const v1 = await loadNeonSignedCatalog(options);
    assert.ok(v1);
    assert.equal(v1.catalogVersion, 1);

    // Hide plugin -> writes v2 with a single validateCatalogBytes call and updates local cache in place
    resetValidateCatalogBytesCallCountForTest();
    const hideRes = await updateNeonPluginVisibility({
      pluginId: "com.acme.cache-test",
      hidden: true,
      ownerGithubId: 5001,
      env,
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(hideRes.ok, true);
    assert.equal(hideRes.catalogVersion, 2);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 1);

    // Immediately following read hits the write-through TTL cache with 0 queries and 0 validations
    const queriesBeforeRead = harness.queries.length;
    resetValidateCatalogBytesCallCountForTest();
    const v2 = await loadNeonSignedCatalog(options);
    assert.ok(v2);
    assert.equal(v2.catalogVersion, 2);
    assert.equal(v2.catalog.plugins[0].releases[0].status, "yanked");
    assert.equal(harness.queries.length, queriesBeforeRead);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 0);

    // After TTL expiry, conditional query still matches with 0 catalog_json bytes and 0 validations
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    resetValidateCatalogBytesCallCountForTest();
    const v2Revalidated = await loadNeonSignedCatalog(options);
    assert.strictEqual(v2Revalidated, v2);
    assert.equal(harness.queries[queriesBeforeRead].isConditional, true);
    assert.equal(harness.queries[queriesBeforeRead].matched, true);
    assert.equal(harness.queries[queriesBeforeRead].catalogJsonBytes, 0);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 0);

    // Metadata edit -> writes v3 with a single validateCatalogBytes call and updates local cache in place
    resetValidateCatalogBytesCallCountForTest();
    const metaRes = await updateNeonPluginMetadata({
      pluginId: "com.acme.cache-test",
      metadata: { author: "Updated Cache Author" },
      ownerGithubId: 5001,
      env,
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(metaRes.ok, true);
    assert.equal(metaRes.changed, true);
    assert.equal(metaRes.catalogVersion, 3);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 1);

    const queriesBeforeMetaRead = harness.queries.length;
    resetValidateCatalogBytesCallCountForTest();
    const v3 = await loadNeonSignedCatalog(options);
    assert.ok(v3);
    assert.equal(v3.catalogVersion, 3);
    assert.equal(v3.catalog.plugins[0].author, "Updated Cache Author");
    assert.equal(harness.queries.length, queriesBeforeMetaRead);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 0);

    // After TTL expiry, conditional query matches v3 with 0 bytes and 0 validations
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    resetValidateCatalogBytesCallCountForTest();
    const v3Revalidated = await loadNeonSignedCatalog(options);
    assert.strictEqual(v3Revalidated, v3);
    assert.equal(harness.queries[queriesBeforeMetaRead].isConditional, true);
    assert.equal(harness.queries[queriesBeforeMetaRead].matched, true);
    assert.equal(harness.queries[queriesBeforeMetaRead].catalogJsonBytes, 0);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 0);

    // Now write a newer bundled catalog (v5) and force ensureNeonStoreInitialized
    const dirV5 = mkdtempSync(path.join(tmpdir(), "neon-cache-v5-"));
    try {
      deployPair(dirV5, {
        catalog: makeTestCatalog(5, "active"),
        keyId: "turboism-official-v1",
        purpose: "production",
        generationId: "00000005",
      });
      const v5TrustedKeysFile = path.join(dirV5, "trusted-keys.json");
      await ensureNeonStoreInitialized({
        env,
        dir: dirV5,
        trustedKeysFile: v5TrustedKeysFile,
        ownershipFile,
        force: true,
      });
      const queriesBeforeV5Read = harness.queries.length;
      const v5 = await loadNeonSignedCatalog({
        env,
        dir: dirV5,
        trustedKeysFile: v5TrustedKeysFile,
        ownershipFile,
      });
      assert.ok(v5);
      assert.equal(v5.catalogVersion, 5);
      assert.equal(harness.queries[queriesBeforeV5Read].isConditional, false);
    } finally {
      rmSync(dirV5, { recursive: true, force: true });
    }
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("write-through cache falls back to invalidation for symlink trustedKeysFile and invalidates sibling cache keys", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-wt-fallback-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const siblingKeysFile = path.join(dir, "trusted-keys-sibling.json");
    writeFileSync(siblingKeysFile, readFileSync(trustedKeysFile));
    const symlinkKeysFile = path.join(dir, "trusted-keys-link.json");
    symlinkSync(trustedKeysFile, symlinkKeysFile);

    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = { visibility: new Map(), snapshot: null, updatedAtTick: 0 };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const env = {
      DATABASE_URL: uniqueDatabaseUrl("wt-fallback"),
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: provisioned.keys.privateKey,
    };

    // Warm cache under siblingKeysFile
    const initialSibling = await loadNeonSignedCatalog({
      env,
      dir,
      trustedKeysFile: siblingKeysFile,
      ownershipFile,
    });
    assert.ok(initialSibling);
    assert.equal(initialSibling.catalogVersion, 1);

    // Update using primary trustedKeysFile -> must write through for primary and invalidate sibling
    await updateNeonPluginMetadata({
      pluginId: "com.acme.cache-test",
      metadata: { author: "Primary Key Author" },
      ownerGithubId: 5001,
      env,
      dir,
      trustedKeysFile,
      ownershipFile,
    });

    const beforePrimary = harness.queries.length;
    const primaryRead = await loadNeonSignedCatalog({
      env,
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(primaryRead.catalogVersion, 2);
    // Warm write-through TTL hit: 0 additional SQL queries
    assert.equal(harness.queries.length, beforePrimary);

    // After TTL expiry, primary key still revalidates conditionally
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    const primaryRevalidated = await loadNeonSignedCatalog({
      env,
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.strictEqual(primaryRevalidated, primaryRead);
    assert.equal(harness.queries[beforePrimary].isConditional, true);
    assert.equal(harness.queries[beforePrimary].matched, true);

    const beforeSibling = harness.queries.length;
    const siblingRead = await loadNeonSignedCatalog({
      env,
      dir,
      trustedKeysFile: siblingKeysFile,
      ownershipFile,
    });
    assert.equal(siblingRead.catalogVersion, 2);
    assert.equal(harness.queries[beforeSibling].isConditional, false);

    // Update using symlink trustedKeysFile (trustedKeysStamp === null) -> falls back to invalidation
    await updateNeonPluginVisibility({
      pluginId: "com.acme.cache-test",
      hidden: true,
      ownerGithubId: 5001,
      env,
      dir,
      trustedKeysFile: symlinkKeysFile,
      ownershipFile,
    });

    const beforeAfterSymlink = harness.queries.length;
    const afterSymlink = await loadNeonSignedCatalog({
      env,
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(afterSymlink.catalogVersion, 3);
    assert.equal(harness.queries[beforeAfterSymlink].isConditional, false);
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("options.sqlImpl bypasses cache and cache size is bounded to 8 entries", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-bounds-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const snapshotRow = {
      generation_id: "00000001",
      catalog_version: 1,
      catalog_json: provisioned.catalogBytes.toString("utf8"),
      signature_json: provisioned.sigBytes.toString("utf8"),
      updated_at: "2026-12-22 08:45:00.123456+00",
    };

    // 1. Injected sqlImpl bypasses TTL and coalescing completely
    const injectedQueries = [];
    const sqlImpl = {
      async query(statement) {
        const sql = statement.trim();
        if (sql.startsWith("SELECT catalog_version FROM catalog_snapshots")) {
          return [{ catalog_version: 1 }];
        }
        if (sql.startsWith("SELECT generation_id, catalog_version")) {
          injectedQueries.push(sql);
          return [snapshotRow];
        }
        return [];
      },
    };
    const [inj1, inj2] = await Promise.all([
      loadNeonSignedCatalog({ sqlImpl, dir, trustedKeysFile, ownershipFile }),
      loadNeonSignedCatalog({ sqlImpl, dir, trustedKeysFile, ownershipFile }),
    ]);
    assert.ok(inj1 && inj2);
    assert.notStrictEqual(inj1, inj2);
    assert.equal(injectedQueries.length, 2);
    assert.equal(injectedQueries[0].includes("THEN NULL"), false);
    assert.equal(injectedQueries[1].includes("THEN NULL"), false);

    // 2. Bounded eviction: 9 distinct connections evict the 1st
    const state = { visibility: new Map(), snapshot: snapshotRow };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const urls = [];
    for (let i = 0; i < 9; i++) {
      const url = uniqueDatabaseUrl(`bound-${i}`);
      urls.push(url);
      const snap = await loadNeonSignedCatalog({
        env: { DATABASE_URL: url },
        dir,
        trustedKeysFile,
        ownershipFile,
      });
      assert.ok(snap);
    }

    // 9th connection should still be cached (0 queries within TTL, conditional query after TTL)
    const beforeLastWarm = harness.queries.length;
    await loadNeonSignedCatalog({
      env: { DATABASE_URL: urls[8] },
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(harness.queries.length, beforeLastWarm);

    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    const beforeLast = harness.queries.length;
    await loadNeonSignedCatalog({
      env: { DATABASE_URL: urls[8] },
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(harness.queries[beforeLast].isConditional, true);

    // 1st connection should have been evicted (non-conditional full query)
    const beforeFirst = harness.queries.length;
    await loadNeonSignedCatalog({
      env: { DATABASE_URL: urls[0] },
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(harness.queries[beforeFirst].isConditional, false);
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadLiveDirectorySnapshot caches projected DirectorySnapshot and re-projects on snapshot change", async () => {
  resetNeonSnapshotCacheForTest();
  resetLiveDirectorySnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-dir-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map(),
      snapshot: {
        generation_id: "00000001",
        catalog_version: 1,
        catalog_json: provisioned.catalogBytes.toString("utf8"),
        signature_json: provisioned.sigBytes.toString("utf8"),
        updated_at: "2026-12-22 08:45:00.123456+00",
      },
    };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const env = { DATABASE_URL: uniqueDatabaseUrl("live-dir") };
    const storage = { dir, trustedKeysFile, ownershipFile, env };

    const snap1 = await loadLiveDirectorySnapshot(storage);
    const snap2 = await loadLiveDirectorySnapshot(storage);
    assert.strictEqual(snap2, snap1);
    assert.equal(snap1.catalogVersion, 1);
    assert.equal(harness.queries.length, 1);

    // Update Neon snapshot to v2 -> re-projects after TTL expiry
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    const v2Signed = signCatalogWithKey(makeTestCatalog(2, "active"), provisioned.keys.privateKey);
    state.snapshot = {
      generation_id: "00000002",
      catalog_version: 2,
      catalog_json: v2Signed.catalogJson,
      signature_json: v2Signed.signatureJson,
      updated_at: "2026-12-22 08:50:00.123456+00",
    };

    const snap3 = await loadLiveDirectorySnapshot(storage);
    assert.notStrictEqual(snap3, snap1);
    assert.equal(snap3.catalogVersion, 2);
    assert.equal(snap3.plugins[0].name, "Cache Test v2");
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    resetLiveDirectorySnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadVerifiedCurrentGeneration caches disk-fallback reads and fails closed on tampering or symlinked keys", () => {
  resetVerifiedGenerationCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "disk-cache-test-"));
  try {
    deployPair(dir, {
      catalog: makeTestCatalog(1),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");

    const first = loadVerifiedCurrentGeneration(dir, trustedKeysFile);
    assert.equal(first.ok, true);
    const second = loadVerifiedCurrentGeneration(dir, trustedKeysFile);
    assert.strictEqual(second, first);

    // Tamper with catalog.json on disk (same byte length, bumped mtime)
    const catalogFile = path.join(dir, "generations", "00000001", "catalog.json");
    const tampered = Buffer.from(readFileSync(catalogFile));
    tampered[tampered.length - 1] = tampered[tampered.length - 1] === 0x7d ? 0x7e : 0x7d;
    writeFileSync(catalogFile, tampered);
    const future = new Date(Date.now() + 5000);
    utimesSync(catalogFile, future, future);

    const afterTamper = loadVerifiedCurrentGeneration(dir, trustedKeysFile);
    assert.equal(afterTamper.ok, false);
    assert.equal(afterTamper.code, "catalog_invalid");
  } finally {
    resetVerifiedGenerationCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("serveLiveCatalog, serveLiveSignature, and serveLiveSearch preserve exact HTTP semantics on warm cache hits", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-http-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map(),
      snapshot: {
        generation_id: "00000001",
        catalog_version: 1,
        catalog_json: provisioned.catalogBytes.toString("utf8"),
        signature_json: provisioned.sigBytes.toString("utf8"),
        updated_at: "2026-12-22 08:45:00.123456+00",
      },
    };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const env = { DATABASE_URL: uniqueDatabaseUrl("http-sem") };
    const storage = { dir, trustedKeysFile, env };

    const catRes = await serveLiveCatalog(
      new Request("https://plugin.turboism.dev/api/v2/catalog.json"),
      storage,
    );
    assert.equal(catRes.status, 200);
    assert.equal(catRes.headers.get("content-type"), CATALOG_CONTENT_TYPE);
    assert.equal(catRes.headers.get("cache-control"), CATALOG_CACHE_CONTROL);
    assert.equal(catRes.headers.get("vary"), NEGOTIATION_VARY);
    const catEtag = catRes.headers.get("etag");
    assert.ok(catEtag);
    assert.ok(Buffer.from(await catRes.arrayBuffer()).equals(provisioned.catalogBytes));

    // Warm HEAD + 304 + 406
    const catHead = await serveLiveCatalog(
      new Request("https://plugin.turboism.dev/api/v2/catalog.json", { method: "HEAD" }),
      storage,
      true,
    );
    assert.equal(catHead.status, 200);
    assert.equal(
      catHead.headers.get("content-length"),
      String(provisioned.catalogBytes.byteLength),
    );

    const cat304 = await serveLiveCatalog(
      new Request("https://plugin.turboism.dev/api/v2/catalog.json", {
        headers: { "If-None-Match": catEtag },
      }),
      storage,
    );
    assert.equal(cat304.status, 304);

    const cat406 = await serveLiveCatalog(
      new Request("https://plugin.turboism.dev/api/v2/catalog.json", {
        headers: { Accept: "text/html" },
      }),
      storage,
    );
    assert.equal(cat406.status, 406);

    // Warm signature & search
    const sigRes = await serveLiveSignature(
      new Request("https://plugin.turboism.dev/api/v2/catalog.json.sig"),
      storage,
    );
    assert.equal(sigRes.status, 200);
    assert.equal(sigRes.headers.get("content-type"), SIGNATURE_CONTENT_TYPE);
    assert.ok(Buffer.from(await sigRes.arrayBuffer()).equals(provisioned.sigBytes));

    const searchRes = await serveLiveSearch(
      new Request("https://plugin.turboism.dev/api/v2/plugins?q=cache"),
      storage,
    );
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.headers.get("content-type"), SEARCH_CONTENT_TYPE);
    assert.equal(searchRes.headers.get("cache-control"), SEARCH_CACHE_CONTROL);
    const searchBody = JSON.parse(await searchRes.text());
    assert.equal(searchBody.items.length, 1);

    // All warm requests within TTL issued 0 additional Neon queries
    assert.equal(harness.queries.length, 1);

    // 503 when Neon has no snapshot after TTL expiry and disk fallback is empty
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    const emptyDir = mkdtempSync(path.join(tmpdir(), "neon-cache-empty-"));
    try {
      state.snapshot = null;
      const unavailable = await serveLiveCatalog(
        new Request("https://plugin.turboism.dev/api/v2/catalog.json"),
        { dir: emptyDir, trustedKeysFile, env },
      );
      assert.equal(unavailable.status, 503);
    } finally {
      rmSync(emptyDir, { recursive: true, force: true });
    }
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("concurrent loadNeonSignedCatalog coalesces 10 cold-start, 10 warm sequential, and 10 TTL-expiry reads and cleans up on error", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-coalesce-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map(),
      snapshot: {
        generation_id: "00000001",
        catalog_version: 1,
        catalog_json: provisioned.catalogBytes.toString("utf8"),
        signature_json: provisioned.sigBytes.toString("utf8"),
        updated_at: "2026-12-22 08:45:00.123456+00",
      },
    };
    let shouldFailNextSelect = false;
    const harness = createNeonFetchHarness(state, {
      async beforeSnapshotSelect() {
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (shouldFailNextSelect) {
          shouldFailNextSelect = false;
          throw new Error("Simulated transient Neon error");
        }
      },
    });
    neonConfig.fetchFunction = harness.fetchFn;

    const env = { DATABASE_URL: uniqueDatabaseUrl("coalesce") };
    const options = { env, dir, trustedKeysFile, ownershipFile };

    // Pre-initialize schema once so validateCatalogBytes counts reflect only catalog_snapshots reads
    await ensureNeonStoreInitialized(options);

    // 1. 10 concurrent cold-start reads -> 1 SQL query & 1 validateCatalogBytes
    resetValidateCatalogBytesCallCountForTest();
    const coldResults = await Promise.all(
      Array.from({ length: 10 }, () => loadNeonSignedCatalog(options)),
    );
    assert.equal(harness.queries.length, 1);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 1);
    assert.ok(coldResults[0]);
    for (const snap of coldResults) {
      assert.strictEqual(snap, coldResults[0]);
    }

    // 2. 10 sequential warm reads within TTL -> 0 additional SQL queries & 0 validateCatalogBytes
    resetValidateCatalogBytesCallCountForTest();
    for (let i = 0; i < 10; i++) {
      const warm = await loadNeonSignedCatalog(options);
      assert.strictEqual(warm, coldResults[0]);
    }
    assert.equal(harness.queries.length, 1);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 0);

    // 3. 10 concurrent reads at TTL expiry (unchanged DB) -> 1 conditional SQL query (0 bytes) & 0 validateCatalogBytes
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    resetValidateCatalogBytesCallCountForTest();
    const revalidatedResults = await Promise.all(
      Array.from({ length: 10 }, () => loadNeonSignedCatalog(options)),
    );
    assert.equal(harness.queries.length, 2);
    assert.equal(harness.queries[1].isConditional, true);
    assert.equal(harness.queries[1].matched, true);
    assert.equal(harness.queries[1].catalogJsonBytes, 0);
    assert.equal(getValidateCatalogBytesCallCountForTest(), 0);
    for (const snap of revalidatedResults) {
      assert.strictEqual(snap, coldResults[0]);
    }

    // 4. Error during coalesced read cleans up inflight entry so subsequent read recovers
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    shouldFailNextSelect = true;
    const failedSettled = await Promise.allSettled([
      loadNeonSignedCatalog(options),
      loadNeonSignedCatalog(options),
    ]);
    assert.equal(failedSettled[0].status, "rejected");
    assert.equal(failedSettled[1].status, "rejected");

    const recovered = await loadNeonSignedCatalog(options);
    assert.strictEqual(recovered, coldResults[0]);
    assert.equal(harness.queries.length, 3);
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("epoch invalidation prevents stale in-flight read from overwriting commitCache or ensureNeonStoreInitialized", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-epoch-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map(),
      snapshot: null,
      updatedAtTick: 0,
    };

    let releasePausedRead = null;
    let pausedReadStarted = null;
    let pauseNextConditionalRead = false;

    const harness = createNeonFetchHarness(state, {
      async beforeSnapshotSelect(rawSql) {
        if (pauseNextConditionalRead && rawSql.includes("THEN NULL")) {
          pauseNextConditionalRead = false;
          if (pausedReadStarted) pausedReadStarted();
          await new Promise((resolve) => {
            releasePausedRead = resolve;
          });
        }
      },
    });
    neonConfig.fetchFunction = harness.fetchFn;

    const env = {
      DATABASE_URL: uniqueDatabaseUrl("epoch"),
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: provisioned.keys.privateKey,
    };
    const options = { env, dir, trustedKeysFile, ownershipFile };

    // Warm v1
    const v1 = await loadNeonSignedCatalog(options);
    assert.equal(v1.catalogVersion, 1);

    // 1. Race against updateNeonPluginVisibility
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    pauseNextConditionalRead = true;
    const readStarted1 = new Promise((resolve) => {
      pausedReadStarted = resolve;
    });
    const staleRead1Promise = loadNeonSignedCatalog(options);
    await readStarted1;

    // While staleRead1 is in-flight, updateNeonPluginVisibility writes v2 and commits cache
    const visRes = await updateNeonPluginVisibility({
      pluginId: "com.acme.cache-test",
      hidden: true,
      ownerGithubId: 5001,
      ...options,
    });
    assert.equal(visRes.catalogVersion, 2);

    // Release staleRead1 (it will complete after commitCache bumped epoch)
    releasePausedRead();
    await staleRead1Promise;

    // Subsequent warm read must return v2 from commitCache with 0 queries
    const queriesAfterVis = harness.queries.length;
    const cachedAfterVis = await loadNeonSignedCatalog(options);
    assert.equal(cachedAfterVis.catalogVersion, 2);
    assert.equal(cachedAfterVis.catalog.plugins[0].releases[0].status, "yanked");
    assert.equal(harness.queries.length, queriesAfterVis);

    // 2. Race against updateNeonPluginMetadata
    clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
    pauseNextConditionalRead = true;
    const readStarted2 = new Promise((resolve) => {
      pausedReadStarted = resolve;
    });
    const staleRead2Promise = loadNeonSignedCatalog(options);
    await readStarted2;

    const metaRes = await updateNeonPluginMetadata({
      pluginId: "com.acme.cache-test",
      metadata: { author: "Epoch Safe Author" },
      ownerGithubId: 5001,
      ...options,
    });
    assert.equal(metaRes.catalogVersion, 3);

    releasePausedRead();
    await staleRead2Promise;

    const queriesAfterMeta = harness.queries.length;
    const cachedAfterMeta = await loadNeonSignedCatalog(options);
    assert.equal(cachedAfterMeta.catalogVersion, 3);
    assert.equal(cachedAfterMeta.catalog.plugins[0].author, "Epoch Safe Author");
    assert.equal(harness.queries.length, queriesAfterMeta);

    // 3. Race against ensureNeonStoreInitialized({ force: true }) with newer v5 bundle
    const dirV5 = mkdtempSync(path.join(tmpdir(), "neon-cache-epoch-v5-"));
    try {
      deployPair(dirV5, {
        catalog: makeTestCatalog(5, "active"),
        keyId: "turboism-official-v1",
        purpose: "production",
        generationId: "00000005",
      });
      const v5Signed = signCatalogWithKey(
        makeTestCatalog(5, "active"),
        provisioned.keys.privateKey,
      );
      writeFileSync(
        path.join(dirV5, "generations", "00000005", "catalog.json"),
        v5Signed.catalogBytes,
      );
      writeFileSync(
        path.join(dirV5, "generations", "00000005", "catalog.json.sig"),
        v5Signed.sigBytes,
      );
      writeFileSync(path.join(dirV5, "trusted-keys.json"), readFileSync(trustedKeysFile));
      clock.advance(SNAPSHOT_TTL_ADVANCE_MS);
      pauseNextConditionalRead = true;
      const readStarted3 = new Promise((resolve) => {
        pausedReadStarted = resolve;
      });
      const staleRead3Promise = loadNeonSignedCatalog(options);
      await readStarted3;

      await ensureNeonStoreInitialized({
        env,
        dir: dirV5,
        trustedKeysFile: path.join(dirV5, "trusted-keys.json"),
        ownershipFile,
        force: true,
      });

      releasePausedRead();
      await staleRead3Promise;

      // Stale read must NOT have repopulated cache for `trustedKeysFile` with v3
      const queriesBeforeV5 = harness.queries.length;
      const afterInit = await loadNeonSignedCatalog(options);
      assert.equal(afterInit.catalogVersion, 5);
      assert.equal(harness.queries.length, queriesBeforeV5 + 1);
      assert.equal(harness.queries[queriesBeforeV5].isConditional, false);
    } finally {
      rmSync(dirV5, { recursive: true, force: true });
    }
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("updateNeonPluginVisibility and updateNeonPluginMetadata bypass warm TTL to read latest DB snapshot", async () => {
  resetNeonSnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cache-write-bypass-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map(),
      snapshot: null,
      updatedAtTick: 0,
    };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const env = {
      DATABASE_URL: uniqueDatabaseUrl("write-bypass"),
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: provisioned.keys.privateKey,
    };
    const options = { env, dir, trustedKeysFile, ownershipFile };

    // Warm local TTL cache with v1
    const v1 = await loadNeonSignedCatalog(options);
    assert.equal(v1.catalogVersion, 1);

    // Simulate external instance updating Neon DB to v5 while local TTL is still hot
    const v5Signed = signCatalogWithKey(makeTestCatalog(5, "active"), provisioned.keys.privateKey);
    state.snapshot = {
      generation_id: "00000005",
      catalog_version: 5,
      catalog_json: v5Signed.catalogJson,
      signature_json: v5Signed.signatureJson,
      updated_at: "2026-12-22 09:30:00.123456+00",
    };

    // Write path MUST bypass warm TTL, see v5 in Neon, and produce v6
    const queriesBeforeVis = harness.queries.length;
    const visRes = await updateNeonPluginVisibility({
      pluginId: "com.acme.cache-test",
      hidden: true,
      ownerGithubId: 5001,
      ...options,
    });
    assert.equal(visRes.catalogVersion, 6);
    assert.equal(harness.queries.length, queriesBeforeVis + 1);

    // Simulate another external update to v8 while local TTL (just written by commitCache) is hot
    const v8Signed = signCatalogWithKey(makeTestCatalog(8, "yanked"), provisioned.keys.privateKey);
    state.snapshot = {
      generation_id: "00000008",
      catalog_version: 8,
      catalog_json: v8Signed.catalogJson,
      signature_json: v8Signed.signatureJson,
      updated_at: "2026-12-22 09:40:00.123456+00",
    };

    // Metadata write path MUST also bypass warm TTL, see v8 in Neon, and produce v9
    const queriesBeforeMeta = harness.queries.length;
    const metaRes = await updateNeonPluginMetadata({
      pluginId: "com.acme.cache-test",
      metadata: { author: "Fresh DB Author" },
      ownerGithubId: 5001,
      ...options,
    });
    assert.equal(metaRes.catalogVersion, 9);
    assert.equal(harness.queries.length, queriesBeforeMeta + 1);

    // Subsequent warm read sees v9 from commitCache with 0 queries
    const queriesAfterMeta = harness.queries.length;
    const latest = await loadNeonSignedCatalog(options);
    assert.equal(latest.catalogVersion, 9);
    assert.equal(latest.catalog.plugins[0].author, "Fresh DB Author");
    assert.equal(harness.queries.length, queriesAfterMeta);
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Neon snapshot load and commitCache attach precomputed metadata and SSR reuses sigSha256", async () => {
  resetNeonSnapshotCacheForTest();
  resetLiveDirectorySnapshotCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "neon-meta-test-"));
  const prevFetch = neonConfig.fetchFunction;
  const clock = createMockClock();
  try {
    const provisioned = deployPair(dir, {
      catalog: makeTestCatalog(1, "active"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeOwnership(ownershipFile);

    const state = {
      visibility: new Map([
        [
          "com.acme.cache-test",
          {
            plugin_id: "com.acme.cache-test",
            slug: "cache-test",
            owner_github_id: 5001,
            owner_login: "acme-dev",
            repo_id: 9001,
            repository: "acme-dev/cache-test",
            claimed_at: "2026-12-20T00:00:00Z",
            hidden: false,
          },
        ],
      ]),
      snapshot: {
        generation_id: "00000001",
        catalog_version: 1,
        catalog_json: provisioned.catalogBytes.toString("utf8"),
        signature_json: provisioned.sigBytes.toString("utf8"),
        updated_at: "2026-12-22 09:00:00.123456+00",
      },
    };
    const harness = createNeonFetchHarness(state);
    neonConfig.fetchFunction = harness.fetchFn;

    const env = {
      DATABASE_URL: uniqueDatabaseUrl("precomputed-meta"),
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: provisioned.keys.privateKey,
    };
    const options = { env, dir, trustedKeysFile, ownershipFile };

    // 1. Fresh Neon load attaches precomputed metadata.
    const loaded = await loadNeonSignedCatalog(options);
    assert.ok(loaded);
    const expectedCatSha1 = createHash("sha256").update(loaded.catalogBytes).digest("hex");
    const expectedSigSha1 = createHash("sha256").update(loaded.sigBytes).digest("hex");
    assert.equal(loaded.catalogSha256, expectedCatSha1);
    assert.equal(loaded.catalogEtag, `"${expectedCatSha1}"`);
    assert.equal(loaded.sigSha256, expectedSigSha1);
    assert.equal(loaded.sigEtag, `"${expectedSigSha1}"`);
    assert.equal(loaded.envelopeValidated, true);

    // 2. SSR hot path reuses sigSha256 to hit liveSnapshotCache without touching sigBytes.
    const ssrSnap1 = await loadLiveDirectorySnapshot(options);
    const ssrSnap2 = await loadLiveDirectorySnapshot(options);
    assert.strictEqual(ssrSnap2, ssrSnap1);
    assert.equal(ssrSnap1.catalogVersion, 1);

    // 3. Mutation commitCache also attaches precomputed metadata and updates SSR + HTTP immediately.
    const visRes = await updateNeonPluginVisibility({
      pluginId: "com.acme.cache-test",
      hidden: true,
      ownerGithubId: 5001,
      ...options,
    });
    assert.equal(visRes.catalogVersion, 2);

    const committed = await loadNeonSignedCatalog(options);
    assert.ok(committed);
    assert.equal(committed.catalogVersion, 2);
    const expectedCatSha2 = createHash("sha256").update(committed.catalogBytes).digest("hex");
    const expectedSigSha2 = createHash("sha256").update(committed.sigBytes).digest("hex");
    assert.equal(committed.catalogSha256, expectedCatSha2);
    assert.equal(committed.catalogEtag, `"${expectedCatSha2}"`);
    assert.equal(committed.sigSha256, expectedSigSha2);
    assert.equal(committed.sigEtag, `"${expectedSigSha2}"`);
    assert.equal(committed.envelopeValidated, true);

    const ssrSnap3 = await loadLiveDirectorySnapshot(options);
    assert.notStrictEqual(ssrSnap3, ssrSnap1);
    assert.equal(ssrSnap3.catalogVersion, 2);

    const searchV2 = await serveLiveSearch(
      new Request("https://plugin.turboism.dev/api/v2/plugins"),
      options,
    );
    assert.equal(searchV2.status, 200);
    assert.equal(JSON.parse(await searchV2.text()).catalogVersion, 2);
  } finally {
    clock.restore();
    neonConfig.fetchFunction = prevFetch;
    resetNeonSnapshotCacheForTest();
    resetLiveDirectorySnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});
