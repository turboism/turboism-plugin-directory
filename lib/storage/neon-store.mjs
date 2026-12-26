// Neon Postgres store for instant plugin visibility updates, atomic Ed25519-signed
// catalog snapshots, and immutable mutation audit logging.
import { neon } from "@neondatabase/serverless";
import {
  defaultProductionDir,
  loadTrustedKeys,
  signValidatedCatalogBytes,
  stringifyCanonical,
  validateCatalogBytes,
  verifyCatalogBytes,
  verifyCatalogSignatureBytes,
} from "../catalog-v2/catalog.mjs";
import { loadCurrentGeneration } from "../catalog-v2/storage.mjs";
import {
  defaultOwnershipFile,
  defaultTrustedKeysFile,
  loadBundledOwnershipClaims,
  readRegularFileStamp,
} from "../catalog-v2/storage-files.mjs";
import { ERROR_CODES } from "../submissions/github-client.mjs";
import {
  applyPluginMetadataToCatalog,
  extractEditablePluginMetadata,
} from "../submissions/metadata-edit.mjs";
import { buildPluginMediaUrl, normalizePluginMediaInput } from "../media/manifest.mjs";

const NEON_CONNECTION_ENV_KEYS = Object.freeze([
  "DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
]);
const SIGNING_KEY_ENV_VAR = "PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM";
const SIGNING_KEY_ID_ENV_VAR = "PLUGIN_CATALOG_SIGNING_KEY_ID";
const DEFAULT_SIGNING_KEY_ID = "turboism-official-v1";
const CATALOG_SINGLETON_ID = 1;
const GENERATION_ID_PAD_LENGTH = 8;
const MAX_NEON_SNAPSHOT_CACHE_ENTRIES = 8;
const NEON_SNAPSHOT_CACHE_TTL_MS = 30_000;
const MAX_PLUGIN_METRICS_CACHE_ENTRIES = 8;
const PLUGIN_METRICS_CACHE_TTL_MS = 30_000;
const MAX_PLUGIN_MEDIA_CACHE_ENTRIES = 8;
const PLUGIN_MEDIA_CACHE_TTL_MS = 30_000;
const OWNERSHIP_INSERT_BATCH_SIZE = 1000;
const RELEASE_STATUS_ACTIVE = "active";
const RELEASE_STATUS_YANKED = "yanked";

const SCHEMA_STATEMENTS = Object.freeze([
  `CREATE TABLE IF NOT EXISTS plugin_visibility (
    plugin_id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    owner_github_id BIGINT NOT NULL,
    owner_login TEXT NOT NULL,
    repo_id BIGINT NOT NULL,
    repository TEXT NOT NULL,
    claimed_at TIMESTAMPTZ NOT NULL,
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS catalog_snapshots (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    generation_id TEXT NOT NULL,
    catalog_version INTEGER NOT NULL,
    catalog_json TEXT NOT NULL,
    signature_json TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS store_audit_log (
    id BIGSERIAL PRIMARY KEY,
    actor_github_id BIGINT NOT NULL,
    action TEXT NOT NULL,
    plugin_id TEXT NOT NULL,
    details_json TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_store_audit_log_plugin_created
    ON store_audit_log (plugin_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS plugin_metrics (
    plugin_id TEXT PRIMARY KEY,
    downloads BIGINT NOT NULL DEFAULT 0,
    likes BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS plugin_like_actors (
    plugin_id TEXT NOT NULL,
    actor_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (plugin_id, actor_key)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_like_actors_actor
    ON plugin_like_actors (actor_key)`,
  `CREATE TABLE IF NOT EXISTS plugin_media (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_media_plugin_role_sort
    ON plugin_media (plugin_id, role, sort_order ASC, created_at ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_media_owner_created
    ON plugin_media (owner_github_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS plugin_media_blobs (
    storage_key TEXT PRIMARY KEY,
    content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/jpeg', 'image/webp')),
    bytes_base64 TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
]);

const initializationPromises = new Map();
const neonSnapshotCache = new Map();
const neonSnapshotInflight = new Map();
const neonSnapshotCacheEpochs = new Map();
const neonOwnershipVersions = new Map();
const neonMetricsMapCache = new Map();
const neonMetricsMapInflight = new Map();
const neonMetricsCacheEpochs = new Map();
const neonMediaMapCache = new Map();
const neonMediaMapInflight = new Map();
const neonMediaCacheEpochs = new Map();
const memoryMetrics = new Map();
const memoryLikesByActor = new Map();

function getMemoryMediaStore() {
  const key = "__turboismPluginMediaMemoryStore";
  if (!globalThis[key]) {
    globalThis[key] = {
      items: new Map(),
      blobs: new Map(),
    };
  }
  return globalThis[key];
}

function normalizeUpdatedAt(value) {
  if (value instanceof Date) return value.toISOString();
  if (value === null || value === undefined) return null;
  return String(value);
}

function neonSnapshotCacheKey(connectionKey, trustedKeysFile) {
  return `${connectionKey}\0${trustedKeysFile}`;
}

function setNeonSnapshotCacheEntry(cacheKey, entry) {
  if (neonSnapshotCache.has(cacheKey)) {
    neonSnapshotCache.delete(cacheKey);
  } else if (neonSnapshotCache.size >= MAX_NEON_SNAPSHOT_CACHE_ENTRIES) {
    const oldestKey = neonSnapshotCache.keys().next().value;
    if (oldestKey !== undefined) {
      neonSnapshotCache.delete(oldestKey);
    }
  }
  neonSnapshotCache.set(cacheKey, entry);
}

function invalidateNeonSnapshotCacheForConnection(connectionKey) {
  if (!connectionKey || connectionKey === "injected") return;
  const prefix = `${connectionKey}\0`;
  for (const key of neonSnapshotCache.keys()) {
    if (key.startsWith(prefix)) {
      neonSnapshotCache.delete(key);
    }
  }
  for (const key of neonSnapshotInflight.keys()) {
    if (key.startsWith(prefix)) {
      neonSnapshotInflight.delete(key);
    }
  }
  neonSnapshotCacheEpochs.set(connectionKey, (neonSnapshotCacheEpochs.get(connectionKey) ?? 0) + 1);
}

/** Clears the in-memory verified Neon snapshot cache for isolated unit test runs. */
export function resetNeonSnapshotCacheForTest() {
  neonSnapshotCache.clear();
  neonSnapshotInflight.clear();
  neonSnapshotCacheEpochs.clear();
}

/** Returns the monotonic ownership mutation version for a Neon connection key. */
export function getNeonOwnershipCacheVersion(connectionKey) {
  if (!connectionKey || connectionKey === "injected") return 0;
  return neonOwnershipVersions.get(connectionKey) ?? 0;
}

function bumpNeonOwnershipCacheVersion(connectionKey, env) {
  const effectiveKey =
    connectionKey && connectionKey !== "injected"
      ? connectionKey
      : resolveNeonConnectionString(env);
  if (!effectiveKey) return;
  neonOwnershipVersions.set(effectiveKey, (neonOwnershipVersions.get(effectiveKey) ?? 0) + 1);
}

function cloneMetricsMap(metrics) {
  const out = {};
  for (const [pluginId, counts] of Object.entries(metrics)) {
    out[pluginId] = { downloads: counts.downloads, likes: counts.likes };
  }
  return out;
}

function setNeonMetricsMapCacheEntry(connectionKey, entry) {
  if (neonMetricsMapCache.has(connectionKey)) {
    neonMetricsMapCache.delete(connectionKey);
  } else if (neonMetricsMapCache.size >= MAX_PLUGIN_METRICS_CACHE_ENTRIES) {
    const oldestKey = neonMetricsMapCache.keys().next().value;
    if (oldestKey !== undefined) {
      neonMetricsMapCache.delete(oldestKey);
    }
  }
  neonMetricsMapCache.set(connectionKey, entry);
}

function invalidateNeonMetricsMapCacheForConnection(connectionKey) {
  if (!connectionKey || connectionKey === "injected") return;
  neonMetricsMapCache.delete(connectionKey);
  neonMetricsMapInflight.delete(connectionKey);
  neonMetricsCacheEpochs.set(connectionKey, (neonMetricsCacheEpochs.get(connectionKey) ?? 0) + 1);
}

/** Clears the in-memory Neon plugin metrics map cache for isolated unit test runs. */
export function resetNeonMetricsCacheForTest() {
  neonMetricsMapCache.clear();
  neonMetricsMapInflight.clear();
  neonMetricsCacheEpochs.clear();
}

function createCodedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function readTrimmedEnv(env, key) {
  const value = env?.[key];
  return typeof value === "string" ? value.trim() : "";
}

function normalizePemValue(rawPem) {
  if (!rawPem) return "";
  return rawPem.replace(/\\n/g, "\n").trim();
}

function formatGenerationId(catalogVersion) {
  return String(catalogVersion).padStart(GENERATION_ID_PAD_LENGTH, "0");
}

function readBundledSignedCatalog(dir, trustedKeysFile) {
  const loaded = loadCurrentGeneration(dir);
  if (!loaded.ok) return null;
  const keysCheck = loadTrustedKeys(trustedKeysFile);
  if (!keysCheck.ok) return null;
  const verified = verifyCatalogBytes(loaded.catalogBytes, loaded.sigBytes, keysCheck.keys, {
    requireProduction: true,
  });
  if (!verified.ok) return null;
  return {
    generationId: loaded.generationId,
    catalogVersion: verified.catalog.catalogVersion,
    catalogBytes: loaded.catalogBytes,
    sigBytes: loaded.sigBytes,
    catalog: verified.catalog,
  };
}

/** Resolves the configured Neon Postgres connection string from supported environment variables. */
export function resolveNeonConnectionString(env = process.env) {
  for (const key of NEON_CONNECTION_ENV_KEYS) {
    const value = readTrimmedEnv(env, key);
    if (value.length > 0) return value;
  }
  return "";
}

/** Reports whether Neon Postgres credentials are configured in the active runtime environment. */
export function isNeonStoreConfigured(env = process.env) {
  return resolveNeonConnectionString(env).length > 0;
}

/** Resolves the Ed25519 signing private key and key ID for on-demand catalog re-signing. */
export function resolveInstantSigningConfig(env = process.env) {
  const privateKeyPem = normalizePemValue(readTrimmedEnv(env, SIGNING_KEY_ENV_VAR));
  const keyId = readTrimmedEnv(env, SIGNING_KEY_ID_ENV_VAR) || DEFAULT_SIGNING_KEY_ID;
  return {
    configured: privateKeyPem.length > 0,
    privateKeyPem,
    keyId,
  };
}

function resolveSqlClient(options = {}) {
  if (options.sqlImpl && typeof options.sqlImpl.query === "function") {
    return { sql: options.sqlImpl, connectionKey: "injected" };
  }
  const connectionString = resolveNeonConnectionString(options.env ?? process.env);
  if (!connectionString) {
    return null;
  }
  return { sql: neon(connectionString), connectionKey: connectionString };
}

function buildOwnershipInsertStatements(bundledClaims) {
  const entries = Object.entries(bundledClaims);
  if (entries.length === 0) return [];

  const statements = [];
  for (let offset = 0; offset < entries.length; offset += OWNERSHIP_INSERT_BATCH_SIZE) {
    const chunk = entries.slice(offset, offset + OWNERSHIP_INSERT_BATCH_SIZE);
    const placeholders = [];
    const params = [];
    for (let i = 0; i < chunk.length; i += 1) {
      const [pluginId, claim] = chunk[i];
      const base = i * 8;
      placeholders.push(
        `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8})`,
      );
      params.push(
        pluginId,
        claim.slug,
        claim.ownerGithubId,
        claim.ownerLogin,
        claim.repoId,
        claim.repository,
        claim.claimedAt,
        Boolean(claim.hidden),
      );
    }
    statements.push({
      statement: `INSERT INTO plugin_visibility (
        plugin_id, slug, owner_github_id, owner_login, repo_id, repository, claimed_at, hidden
      ) VALUES ${placeholders.join(", ")}
      ON CONFLICT (plugin_id) DO NOTHING`,
      params,
    });
  }
  return statements;
}

function buildCatalogSnapshotUpsertStatement(bundledCatalog) {
  return {
    statement: `INSERT INTO catalog_snapshots (
      id, generation_id, catalog_version, catalog_json, signature_json, updated_at
    ) VALUES ($1, $2, $3, $4, $5, NOW())
    ON CONFLICT (id) DO UPDATE SET
      generation_id = EXCLUDED.generation_id,
      catalog_version = EXCLUDED.catalog_version,
      catalog_json = EXCLUDED.catalog_json,
      signature_json = EXCLUDED.signature_json,
      updated_at = NOW()
    WHERE catalog_snapshots.catalog_version < EXCLUDED.catalog_version`,
    params: [
      CATALOG_SINGLETON_ID,
      bundledCatalog.generationId,
      bundledCatalog.catalogVersion,
      bundledCatalog.catalogBytes.toString("utf8"),
      bundledCatalog.sigBytes.toString("utf8"),
    ],
  };
}

async function executeWriteBatch(sql, statements) {
  if (statements.length === 0) return [];
  if (typeof sql.transaction === "function") {
    return sql.transaction((txn) =>
      statements.map(({ statement, params }) =>
        params ? txn.query(statement, params) : txn.query(statement),
      ),
    );
  }
  const results = [];
  for (const { statement, params } of statements) {
    results.push(params ? await sql.query(statement, params) : await sql.query(statement));
  }
  return results;
}

async function runNeonStoreInitialization(sql, connectionKey, options) {
  const statements = SCHEMA_STATEMENTS.map((statement) => ({ statement, params: undefined }));

  const ownershipFile = options.ownershipFile ?? defaultOwnershipFile();
  const bundledClaims = loadBundledOwnershipClaims(ownershipFile);
  statements.push(...buildOwnershipInsertStatements(bundledClaims));

  const dir = options.dir ?? defaultProductionDir();
  const trustedKeysFile = options.trustedKeysFile ?? defaultTrustedKeysFile();
  const bundledCatalog = readBundledSignedCatalog(dir, trustedKeysFile);
  if (bundledCatalog) {
    statements.push(buildCatalogSnapshotUpsertStatement(bundledCatalog));
  }

  await executeWriteBatch(sql, statements);

  if (bundledCatalog) {
    invalidateNeonSnapshotCacheForConnection(connectionKey);
  }

  return true;
}

/**
 * Ensures required Neon tables exist and seeds initial ownership and catalog rows
 * from the bundled repository artifacts when missing or superseded by a newer build.
 */
export async function ensureNeonStoreInitialized(options = {}) {
  const resolved = resolveSqlClient(options);
  if (!resolved) return false;
  const { sql, connectionKey } = resolved;

  if (connectionKey === "injected") {
    return runNeonStoreInitialization(sql, connectionKey, options);
  }

  if (!options.force) {
    const existing = initializationPromises.get(connectionKey);
    if (existing) {
      return existing;
    }
  }

  const initPromise = runNeonStoreInitialization(sql, connectionKey, options).catch((error) => {
    if (initializationPromises.get(connectionKey) === initPromise) {
      initializationPromises.delete(connectionKey);
    }
    throw error;
  });
  initializationPromises.set(connectionKey, initPromise);
  return initPromise;
}

/** Loads all plugin ownership and visibility claims from Neon Postgres. */
export async function loadNeonOwnershipClaims(options = {}) {
  const resolved = resolveSqlClient(options);
  if (!resolved) return null;

  await ensureNeonStoreInitialized(options);
  const rows = await resolved.sql.query(
    `SELECT plugin_id, slug, owner_github_id, owner_login, repo_id, repository, claimed_at, hidden
     FROM plugin_visibility
     ORDER BY plugin_id ASC`,
  );

  const claims = {};
  for (const row of rows ?? []) {
    const claimedAt =
      row.claimed_at instanceof Date
        ? `${row.claimed_at.toISOString().slice(0, 19)}Z`
        : String(row.claimed_at);
    claims[row.plugin_id] = {
      slug: String(row.slug),
      ownerGithubId: Number(row.owner_github_id),
      ownerLogin: String(row.owner_login),
      repoId: Number(row.repo_id),
      repository: String(row.repository),
      claimedAt,
      ...(row.hidden === true ? { hidden: true } : {}),
    };
  }
  return claims;
}

async function loadNeonSignedCatalogWithClient({
  sql,
  connectionKey,
  trustedKeysFile,
  bypassTtl = false,
}) {
  const cacheEnabled = connectionKey !== "injected";
  const resolvedTrustedKeysFile = trustedKeysFile ?? defaultTrustedKeysFile();
  const cacheKey = neonSnapshotCacheKey(connectionKey, resolvedTrustedKeysFile);
  const trustedKeysStamp = readRegularFileStamp(resolvedTrustedKeysFile);
  if (cacheEnabled && trustedKeysStamp === null) {
    neonSnapshotCache.delete(cacheKey);
    neonSnapshotInflight.delete(cacheKey);
  }

  const rawCached =
    cacheEnabled && trustedKeysStamp !== null ? neonSnapshotCache.get(cacheKey) : undefined;
  if (cacheEnabled && rawCached !== undefined && rawCached.trustedKeysStamp !== trustedKeysStamp) {
    neonSnapshotCache.delete(cacheKey);
  }
  const cached =
    rawCached !== undefined && rawCached.trustedKeysStamp === trustedKeysStamp
      ? rawCached
      : undefined;

  if (
    !bypassTtl &&
    cacheEnabled &&
    trustedKeysStamp !== null &&
    cached !== undefined &&
    Date.now() < cached.expiresAtMs
  ) {
    return cached.snapshot;
  }

  const startEpoch = cacheEnabled ? (neonSnapshotCacheEpochs.get(connectionKey) ?? 0) : 0;
  const canCoalesce = !bypassTtl && cacheEnabled && trustedKeysStamp !== null;
  if (canCoalesce) {
    const existingInflight = neonSnapshotInflight.get(cacheKey);
    if (
      existingInflight !== undefined &&
      existingInflight.epoch === startEpoch &&
      existingInflight.trustedKeysStamp === trustedKeysStamp
    ) {
      return existingInflight.promise;
    }
  }

  const isSameEpoch = () => (neonSnapshotCacheEpochs.get(connectionKey) ?? 0) === startEpoch;
  const canUseConditionalQuery = cached !== undefined && cached.updatedAt !== null;

  const executeLoad = async () => {
    const rows = canUseConditionalQuery
      ? await sql.query(
          `SELECT generation_id, catalog_version, signature_json, updated_at::text AS updated_at,
             CASE
               WHEN generation_id = $2
                AND catalog_version = $3
                AND updated_at::text = $4
                AND signature_json = $5
               THEN NULL
               ELSE catalog_json
             END AS catalog_json
           FROM catalog_snapshots
           WHERE id = $1`,
          [
            CATALOG_SINGLETON_ID,
            cached.generationId,
            cached.catalogVersion,
            cached.updatedAt,
            cached.signatureJson,
          ],
        )
      : await sql.query(
          `SELECT generation_id, catalog_version, catalog_json, signature_json, updated_at::text AS updated_at
           FROM catalog_snapshots
           WHERE id = $1`,
          [CATALOG_SINGLETON_ID],
        );

    if (!Array.isArray(rows) || rows.length === 0) {
      if (cacheEnabled && isSameEpoch()) neonSnapshotCache.delete(cacheKey);
      return null;
    }

    const row = rows[0];
    const rowGenerationId = String(row.generation_id);
    const rowCatalogVersion = Number(row.catalog_version);
    const rowUpdatedAt = normalizeUpdatedAt(row.updated_at);
    const rowSignatureJson = String(row.signature_json);

    if (row.catalog_json === null) {
      if (
        canUseConditionalQuery &&
        rowGenerationId === cached.generationId &&
        rowCatalogVersion === cached.catalogVersion &&
        rowUpdatedAt !== null &&
        rowUpdatedAt === cached.updatedAt &&
        rowSignatureJson === cached.signatureJson
      ) {
        if (
          cacheEnabled &&
          trustedKeysStamp !== null &&
          isSameEpoch() &&
          readRegularFileStamp(resolvedTrustedKeysFile) === trustedKeysStamp
        ) {
          setNeonSnapshotCacheEntry(cacheKey, {
            ...cached,
            expiresAtMs: Date.now() + NEON_SNAPSHOT_CACHE_TTL_MS,
          });
        }
        return cached.snapshot;
      }
      if (cacheEnabled && isSameEpoch()) neonSnapshotCache.delete(cacheKey);
      return null;
    }

    const catalogBytes = Buffer.from(String(row.catalog_json), "utf8");
    const sigBytes = Buffer.from(rowSignatureJson, "utf8");
    const keysCheck = loadTrustedKeys(resolvedTrustedKeysFile);
    if (!keysCheck.ok) {
      if (cacheEnabled && isSameEpoch()) neonSnapshotCache.delete(cacheKey);
      return null;
    }
    const verified = verifyCatalogBytes(catalogBytes, sigBytes, keysCheck.keys, {
      requireProduction: true,
    });
    if (!verified.ok) {
      if (cacheEnabled && isSameEpoch()) neonSnapshotCache.delete(cacheKey);
      return null;
    }

    const snapshot = {
      generationId: rowGenerationId,
      catalogVersion: rowCatalogVersion,
      catalogBytes,
      sigBytes,
      catalog: verified.catalog,
    };

    if (cacheEnabled && isSameEpoch()) {
      if (
        trustedKeysStamp !== null &&
        rowUpdatedAt !== null &&
        readRegularFileStamp(resolvedTrustedKeysFile) === trustedKeysStamp
      ) {
        setNeonSnapshotCacheEntry(cacheKey, {
          trustedKeysStamp,
          generationId: rowGenerationId,
          catalogVersion: rowCatalogVersion,
          updatedAt: rowUpdatedAt,
          signatureJson: rowSignatureJson,
          expiresAtMs: Date.now() + NEON_SNAPSHOT_CACHE_TTL_MS,
          snapshot,
        });
      } else {
        neonSnapshotCache.delete(cacheKey);
      }
    }

    return snapshot;
  };

  if (!canCoalesce) {
    return executeLoad();
  }

  const fetchPromise = executeLoad();
  const inflightEntry = {
    promise: fetchPromise,
    epoch: startEpoch,
    trustedKeysStamp,
  };
  neonSnapshotInflight.set(cacheKey, inflightEntry);
  try {
    return await fetchPromise;
  } finally {
    if (neonSnapshotInflight.get(cacheKey) === inflightEntry) {
      neonSnapshotInflight.delete(cacheKey);
    }
  }
}

/**
 * Loads and verifies the latest Ed25519-signed catalog snapshot from Neon Postgres.
 * Returns null when Neon is not configured or contains no verified snapshot.
 */
export async function loadNeonSignedCatalog(options = {}) {
  const resolved = resolveSqlClient(options);
  if (!resolved) return null;
  const { sql, connectionKey } = resolved;

  await ensureNeonStoreInitialized(options);

  return loadNeonSignedCatalogWithClient({
    sql,
    connectionKey,
    trustedKeysFile: options.trustedKeysFile,
    bypassTtl: options.bypassTtl === true,
  });
}

function prepareSignedCatalogSnapshotStatement({
  connectionKey,
  trustedKeysFile,
  nextCatalog,
  signingConfig,
  keysCheck,
  invalidCatalogErrorCode = null,
}) {
  const cacheEnabled = Boolean(connectionKey) && connectionKey !== "injected";
  const trustedKeysStamp =
    cacheEnabled && typeof trustedKeysFile === "string" && trustedKeysFile.length > 0
      ? readRegularFileStamp(trustedKeysFile)
      : null;

  const canonicalCatalog = stringifyCanonical(nextCatalog, "catalog");
  const catalogBytes = Buffer.from(canonicalCatalog, "utf8");
  const validated = validateCatalogBytes(catalogBytes);
  if (!validated.ok) {
    if (invalidCatalogErrorCode) {
      const detail = validated.errors.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
      throw createCodedError(
        invalidCatalogErrorCode,
        `Updated catalog failed schema validation: ${detail}`,
      );
    }
    throw new Error("Re-signed catalog failed v2 schema validation.");
  }
  const signedEnvelope = signValidatedCatalogBytes(
    catalogBytes,
    signingConfig.privateKeyPem,
    signingConfig.keyId,
  );
  if (!signedEnvelope.ok) {
    throw new Error("Failed to sign updated catalog with Ed25519 key.");
  }
  const canonicalEnvelope = stringifyCanonical(signedEnvelope.envelope, "envelope");
  const sigBytes = Buffer.from(canonicalEnvelope, "utf8");
  const verified = verifyCatalogSignatureBytes(catalogBytes, sigBytes, keysCheck.keys, {
    requireProduction: true,
  });
  if (!verified.ok) {
    throw new Error("Re-signed catalog failed production signature verification.");
  }

  const generationId = formatGenerationId(nextCatalog.catalogVersion);
  return {
    statement: `INSERT INTO catalog_snapshots (
      id, generation_id, catalog_version, catalog_json, signature_json, updated_at
    ) VALUES ($1, $2, $3, $4, $5, NOW())
    ON CONFLICT (id) DO UPDATE SET
      generation_id = EXCLUDED.generation_id,
      catalog_version = EXCLUDED.catalog_version,
      catalog_json = EXCLUDED.catalog_json,
      signature_json = EXCLUDED.signature_json,
      updated_at = NOW()
    RETURNING updated_at::text AS updated_at`,
    params: [
      CATALOG_SINGLETON_ID,
      generationId,
      nextCatalog.catalogVersion,
      canonicalCatalog,
      canonicalEnvelope,
    ],
    commitCache(upsertRows) {
      invalidateNeonSnapshotCacheForConnection(connectionKey);
      const rowUpdatedAt =
        Array.isArray(upsertRows) && upsertRows.length > 0
          ? normalizeUpdatedAt(upsertRows[0]?.updated_at)
          : null;
      if (cacheEnabled && trustedKeysStamp !== null && rowUpdatedAt !== null) {
        const cacheKey = neonSnapshotCacheKey(connectionKey, trustedKeysFile);
        setNeonSnapshotCacheEntry(cacheKey, {
          trustedKeysStamp,
          generationId,
          catalogVersion: nextCatalog.catalogVersion,
          updatedAt: rowUpdatedAt,
          signatureJson: canonicalEnvelope,
          expiresAtMs: Date.now() + NEON_SNAPSHOT_CACHE_TTL_MS,
          snapshot: {
            generationId,
            catalogVersion: nextCatalog.catalogVersion,
            catalogBytes,
            sigBytes,
            catalog: validated.catalog,
          },
        });
      }
    },
  };
}

async function prepareNeonOwnerMutation({
  pluginId,
  ownerGithubId,
  env = process.env,
  sqlImpl = undefined,
  dir = undefined,
  trustedKeysFile = undefined,
  ownershipFile = undefined,
  includeHiddenColumn = false,
  loadSnapshot = true,
  validateInput = undefined,
}) {
  if (typeof pluginId !== "string" || pluginId.trim().length === 0) {
    throw createCodedError(ERROR_CODES.PLUGIN_NOT_FOUND, "pluginId is required.");
  }
  validateInput?.();
  if (!Number.isSafeInteger(ownerGithubId) || ownerGithubId <= 0) {
    throw new Error("ownerGithubId must be a positive integer.");
  }

  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    throw new Error("Neon Postgres connection string is not configured.");
  }
  const { sql, connectionKey } = resolved;

  await ensureNeonStoreInitialized({ env, sqlImpl, dir, trustedKeysFile, ownershipFile });

  const keysFile = trustedKeysFile ?? defaultTrustedKeysFile();
  const claimColumns = includeHiddenColumn
    ? "plugin_id, owner_github_id, hidden"
    : "plugin_id, owner_github_id";
  const [claimOutcome, snapshotOutcome] = await Promise.allSettled([
    sql.query(`SELECT ${claimColumns} FROM plugin_visibility WHERE plugin_id = $1`, [pluginId]),
    loadSnapshot
      ? loadNeonSignedCatalogWithClient({
          sql,
          connectionKey,
          trustedKeysFile: keysFile,
          bypassTtl: true,
        })
      : Promise.resolve(null),
  ]);

  if (claimOutcome.status === "rejected") {
    throw claimOutcome.reason;
  }

  const claimRows = claimOutcome.value;
  if (!Array.isArray(claimRows) || claimRows.length === 0) {
    throw createCodedError(
      ERROR_CODES.PLUGIN_NOT_FOUND,
      `Plugin "${pluginId}" is not claimed in the directory.`,
    );
  }
  const claimRow = claimRows[0];
  if (Number(claimRow.owner_github_id) !== ownerGithubId) {
    throw createCodedError(ERROR_CODES.NOT_PLUGIN_OWNER, `You do not own plugin "${pluginId}".`);
  }

  return {
    sql,
    connectionKey,
    keysFile,
    claimRow,
    resolveActiveSnapshot() {
      if (snapshotOutcome.status === "rejected") {
        throw snapshotOutcome.reason;
      }
      return (
        snapshotOutcome.value ?? readBundledSignedCatalog(dir ?? defaultProductionDir(), keysFile)
      );
    },
  };
}

function loadTrustedKeysForSigning(keysFile) {
  const keysCheck = loadTrustedKeys(keysFile);
  if (!keysCheck.ok) {
    throw new Error("Trusted key allowlist is unavailable for instant signing.");
  }
  return keysCheck;
}

async function commitNeonOwnerMutation({
  sql,
  writeStatements,
  preparedSnapshot = null,
  snapshotStatementIndex = -1,
  ownerGithubId,
  action,
  pluginId,
  details,
}) {
  const batchResults = await executeWriteBatch(sql, [
    ...writeStatements,
    {
      statement: `INSERT INTO store_audit_log (actor_github_id, action, plugin_id, details_json)
     VALUES ($1, $2, $3, $4)`,
      params: [ownerGithubId, action, pluginId, JSON.stringify(details)],
    },
  ]);
  if (preparedSnapshot && snapshotStatementIndex >= 0) {
    preparedSnapshot.commitCache(batchResults[snapshotStatementIndex]);
  }
}

/**
 * Updates a plugin's visibility flag in Neon Postgres and immediately re-signs the v2 catalog
 * when the Ed25519 private key is configured in the runtime environment.
 */
export async function updateNeonPluginVisibility({
  pluginId,
  hidden,
  ownerGithubId,
  env = process.env,
  sqlImpl = undefined,
  dir = undefined,
  trustedKeysFile = undefined,
  ownershipFile = undefined,
}) {
  const signingConfig = resolveInstantSigningConfig(env);
  const { sql, connectionKey, keysFile, claimRow, resolveActiveSnapshot } =
    await prepareNeonOwnerMutation({
      pluginId,
      ownerGithubId,
      env,
      sqlImpl,
      dir,
      trustedKeysFile,
      ownershipFile,
      includeHiddenColumn: true,
      loadSnapshot: signingConfig.configured,
      validateInput() {
        if (typeof hidden !== "boolean") {
          throw new Error("hidden must be a boolean.");
        }
      },
    });

  if ((claimRow.hidden === true) === hidden) {
    return {
      ok: true,
      changed: false,
      pluginId,
      hidden,
      signed: false,
      catalogVersion: null,
      commitSha: null,
      commitUrl: null,
    };
  }

  const writeStatements = [
    {
      statement: `UPDATE plugin_visibility
       SET hidden = $2, updated_at = NOW()
       WHERE plugin_id = $1`,
      params: [pluginId, hidden],
    },
  ];

  let signed = false;
  let nextCatalogVersion = null;
  let preparedSnapshot = null;
  let snapshotStatementIndex = -1;
  if (signingConfig.configured) {
    const keysCheck = loadTrustedKeysForSigning(keysFile);
    const activeSnapshot = resolveActiveSnapshot();
    if (activeSnapshot) {
      const nextCatalog = structuredClone(activeSnapshot.catalog);
      const targetStatus = hidden ? RELEASE_STATUS_YANKED : RELEASE_STATUS_ACTIVE;
      let catalogMutated = false;

      for (const plugin of nextCatalog.plugins ?? []) {
        if (!plugin || plugin.id !== pluginId) continue;
        for (const release of plugin.releases ?? []) {
          if (release.status !== targetStatus) {
            release.status = targetStatus;
            catalogMutated = true;
          }
        }
      }

      if (catalogMutated) {
        nextCatalog.catalogVersion = activeSnapshot.catalog.catalogVersion + 1;
        preparedSnapshot = prepareSignedCatalogSnapshotStatement({
          connectionKey,
          trustedKeysFile: keysFile,
          nextCatalog,
          signingConfig,
          keysCheck,
        });
        snapshotStatementIndex = writeStatements.length;
        writeStatements.push(preparedSnapshot);
        signed = true;
        nextCatalogVersion = nextCatalog.catalogVersion;
      }
    }
  }

  await commitNeonOwnerMutation({
    sql,
    writeStatements,
    preparedSnapshot,
    snapshotStatementIndex,
    ownerGithubId,
    action: hidden ? "visibility.hide" : "visibility.show",
    pluginId,
    details: { hidden, signed, catalogVersion: nextCatalogVersion },
  });
  bumpNeonOwnershipCacheVersion(connectionKey, env);
  invalidateNeonMetricsMapCacheForConnection(connectionKey);
  return {
    ok: true,
    changed: true,
    pluginId,
    hidden,
    signed,
    catalogVersion: nextCatalogVersion,
    commitSha: null,
    commitUrl: null,
  };
}

/**
 * Updates editable basic metadata for an owned plugin in Neon Postgres by atomically
 * re-signing the v2 catalog snapshot and recording an immutable audit log entry.
 */
export async function updateNeonPluginMetadata({
  pluginId,
  metadata,
  ownerGithubId,
  env = process.env,
  sqlImpl = undefined,
  dir = undefined,
  trustedKeysFile = undefined,
  ownershipFile = undefined,
}) {
  const { sql, connectionKey, keysFile, resolveActiveSnapshot } = await prepareNeonOwnerMutation({
    pluginId,
    ownerGithubId,
    env,
    sqlImpl,
    dir,
    trustedKeysFile,
    ownershipFile,
    includeHiddenColumn: false,
    loadSnapshot: true,
  });

  const activeSnapshot = resolveActiveSnapshot();
  if (!activeSnapshot) {
    throw new Error("Verified catalog snapshot is unavailable for metadata update.");
  }

  const applied = applyPluginMetadataToCatalog(activeSnapshot.catalog, pluginId, metadata, {
    validate: false,
  });
  if (!applied.ok) {
    throw createCodedError(
      applied.code === ERROR_CODES.PLUGIN_NOT_FOUND
        ? ERROR_CODES.PLUGIN_NOT_FOUND
        : ERROR_CODES.INVALID_METADATA_REQUEST,
      applied.message,
    );
  }

  const editable = extractEditablePluginMetadata(applied.plugin);
  if (!applied.changed) {
    return {
      ok: true,
      changed: false,
      pluginId,
      metadata: editable,
      signed: false,
      catalogVersion: activeSnapshot.catalog.catalogVersion,
      commitSha: null,
      commitUrl: null,
    };
  }

  const signingConfig = resolveInstantSigningConfig(env);
  if (!signingConfig.configured) {
    throw createCodedError(
      ERROR_CODES.CATALOG_SIGNING_NOT_CONFIGURED,
      "Catalog Ed25519 signing key is not configured for instant metadata updates.",
    );
  }

  const keysCheck = loadTrustedKeysForSigning(keysFile);
  applied.catalog.catalogVersion = activeSnapshot.catalog.catalogVersion + 1;
  const snapshotStatement = prepareSignedCatalogSnapshotStatement({
    connectionKey,
    trustedKeysFile: keysFile,
    nextCatalog: applied.catalog,
    signingConfig,
    keysCheck,
    invalidCatalogErrorCode: ERROR_CODES.INVALID_METADATA_REQUEST,
  });

  await commitNeonOwnerMutation({
    sql,
    writeStatements: [snapshotStatement],
    preparedSnapshot: snapshotStatement,
    snapshotStatementIndex: 0,
    ownerGithubId,
    action: "metadata.update",
    pluginId,
    details: {
      fields: Object.keys(metadata),
      catalogVersion: applied.catalog.catalogVersion,
    },
  });

  return {
    ok: true,
    changed: true,
    pluginId,
    metadata: editable,
    signed: true,
    catalogVersion: applied.catalog.catalogVersion,
    commitSha: null,
    commitUrl: null,
  };
}

function getOrCreateMemoryMetric(pluginId) {
  let entry = memoryMetrics.get(pluginId);
  if (!entry) {
    entry = { downloads: 0, likes: 0 };
    memoryMetrics.set(pluginId, entry);
  }
  return entry;
}

/** Clears in-memory fallback metrics for isolated unit test runs. */
export function resetMemoryMetricsForTest() {
  memoryMetrics.clear();
  memoryLikesByActor.clear();
  resetNeonMetricsCacheForTest();
}

async function loadCachedNeonMetricsMap(resolved, options) {
  const { sql, connectionKey } = resolved;
  const cached = neonMetricsMapCache.get(connectionKey);
  if (cached !== undefined && Date.now() < cached.expiresAtMs) {
    return cached.metrics;
  }
  const currentEpoch = neonMetricsCacheEpochs.get(connectionKey) ?? 0;
  const inflight = neonMetricsMapInflight.get(connectionKey);
  if (inflight !== undefined && inflight.epoch === currentEpoch) {
    return await inflight.promise;
  }

  const fetchPromise = (async () => {
    await ensureNeonStoreInitialized(options);
    const rows = await sql.query(`SELECT plugin_id, downloads, likes FROM plugin_metrics`);
    const out = {};
    for (const row of rows ?? []) {
      out[String(row.plugin_id)] = {
        downloads: Number(row.downloads) || 0,
        likes: Number(row.likes) || 0,
      };
    }
    if ((neonMetricsCacheEpochs.get(connectionKey) ?? 0) === currentEpoch) {
      setNeonMetricsMapCacheEntry(connectionKey, {
        metrics: out,
        expiresAtMs: Date.now() + PLUGIN_METRICS_CACHE_TTL_MS,
      });
    }
    return out;
  })();

  const inflightEntry = { promise: fetchPromise, epoch: currentEpoch };
  neonMetricsMapInflight.set(connectionKey, inflightEntry);
  try {
    return await fetchPromise;
  } finally {
    if (neonMetricsMapInflight.get(connectionKey) === inflightEntry) {
      neonMetricsMapInflight.delete(connectionKey);
    }
  }
}

/** Warms the shared Neon plugin metrics cache in the background without throwing on failure. */
export function prefetchPluginMetrics(options = {}) {
  const resolved = resolveSqlClient(options);
  if (!resolved || resolved.connectionKey === "injected") {
    return;
  }
  void loadCachedNeonMetricsMap(resolved, options).catch(() => {});
}

/** Loads aggregate download and like counts for a single plugin from Neon or memory fallback. */
export async function loadPluginMetrics(pluginId, options = {}) {
  if (typeof pluginId !== "string" || pluginId.trim().length === 0) {
    return { downloads: 0, likes: 0 };
  }
  const normalizedId = pluginId.trim();
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const entry = memoryMetrics.get(normalizedId);
    return entry ? { downloads: entry.downloads, likes: entry.likes } : { downloads: 0, likes: 0 };
  }

  if (resolved.connectionKey !== "injected") {
    const metricsMap = await loadCachedNeonMetricsMap(resolved, options);
    const entry = Object.hasOwn(metricsMap, normalizedId) ? metricsMap[normalizedId] : null;
    return entry ? { downloads: entry.downloads, likes: entry.likes } : { downloads: 0, likes: 0 };
  }

  await ensureNeonStoreInitialized(options);
  const rows = await resolved.sql.query(
    `SELECT downloads, likes FROM plugin_metrics WHERE plugin_id = $1`,
    [normalizedId],
  );
  const row = rows?.[0];
  if (!row) {
    return { downloads: 0, likes: 0 };
  }
  return {
    downloads: Number(row.downloads) || 0,
    likes: Number(row.likes) || 0,
  };
}

/** Loads aggregate download and like counts for all plugins from Neon or memory fallback. */
export async function loadPluginMetricsMap(options = {}) {
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const out = {};
    for (const [pluginId, counts] of memoryMetrics.entries()) {
      out[pluginId] = { downloads: counts.downloads, likes: counts.likes };
    }
    return out;
  }

  const { sql, connectionKey } = resolved;
  if (connectionKey !== "injected") {
    return cloneMetricsMap(await loadCachedNeonMetricsMap(resolved, options));
  }

  await ensureNeonStoreInitialized(options);
  const rows = await sql.query(`SELECT plugin_id, downloads, likes FROM plugin_metrics`);
  const out = {};
  for (const row of rows ?? []) {
    out[String(row.plugin_id)] = {
      downloads: Number(row.downloads) || 0,
      likes: Number(row.likes) || 0,
    };
  }
  return out;
}

/** Loads plugin IDs liked by the specified actor key. */
export async function loadActorLikedPluginIds(actorKey, options = {}) {
  if (typeof actorKey !== "string" || actorKey.length === 0) return [];
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const set = memoryLikesByActor.get(actorKey);
    return set ? [...set] : [];
  }

  await ensureNeonStoreInitialized(options);
  const rows = await resolved.sql.query(
    `SELECT plugin_id FROM plugin_like_actors WHERE actor_key = $1`,
    [actorKey],
  );
  return (rows ?? []).map((row) => String(row.plugin_id));
}

/** Increments a plugin's download count atomically in Neon or memory fallback. */
export async function recordPluginDownload({ pluginId, env = process.env, sqlImpl = undefined }) {
  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    const entry = getOrCreateMemoryMetric(pluginId);
    entry.downloads += 1;
    return { pluginId, downloads: entry.downloads, likes: entry.likes };
  }

  await ensureNeonStoreInitialized({ env, sqlImpl });
  const rows = await resolved.sql.query(
    `INSERT INTO plugin_metrics (plugin_id, downloads, likes, updated_at)
     VALUES ($1, 1, 0, NOW())
     ON CONFLICT (plugin_id) DO UPDATE SET
       downloads = plugin_metrics.downloads + 1,
       updated_at = NOW()
     RETURNING downloads, likes`,
    [pluginId],
  );
  const row = rows?.[0];
  invalidateNeonMetricsMapCacheForConnection(resolved.connectionKey);
  return {
    pluginId,
    downloads: Number(row?.downloads) || 1,
    likes: Number(row?.likes) || 0,
  };
}

/** Toggles a plugin's like state for one actor atomically and returns updated counts. */
export async function togglePluginLike({
  pluginId,
  actorKey,
  env = process.env,
  sqlImpl = undefined,
}) {
  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    const entry = getOrCreateMemoryMetric(pluginId);
    let actorSet = memoryLikesByActor.get(actorKey);
    if (!actorSet) {
      actorSet = new Set();
      memoryLikesByActor.set(actorKey, actorSet);
    }
    let liked;
    if (actorSet.has(pluginId)) {
      actorSet.delete(pluginId);
      entry.likes = Math.max(0, entry.likes - 1);
      liked = false;
    } else {
      actorSet.add(pluginId);
      entry.likes += 1;
      liked = true;
    }
    return { pluginId, liked, downloads: entry.downloads, likes: entry.likes };
  }

  await ensureNeonStoreInitialized({ env, sqlImpl });
  const rows = await resolved.sql.query(
    `WITH deleted AS (
       DELETE FROM plugin_like_actors
       WHERE plugin_id = $1 AND actor_key = $2
       RETURNING 1
     ),
     inserted AS (
       INSERT INTO plugin_like_actors (plugin_id, actor_key)
       SELECT $1, $2
       WHERE NOT EXISTS (SELECT 1 FROM deleted)
       ON CONFLICT (plugin_id, actor_key) DO NOTHING
       RETURNING 1
     ),
     delta AS (
       SELECT
         CASE
           WHEN EXISTS (SELECT 1 FROM inserted) THEN 1
           WHEN EXISTS (SELECT 1 FROM deleted) THEN -1
           ELSE 0
         END AS like_delta,
         NOT EXISTS (SELECT 1 FROM deleted) AS liked
     ),
     upserted AS (
       INSERT INTO plugin_metrics (plugin_id, downloads, likes, updated_at)
       SELECT $1, 0, GREATEST(0, delta.like_delta), NOW()
       FROM delta
       ON CONFLICT (plugin_id) DO UPDATE SET
         likes = GREATEST(0, plugin_metrics.likes + (SELECT like_delta FROM delta)),
         updated_at = NOW()
       RETURNING downloads, likes
     )
     SELECT
       delta.liked,
       upserted.downloads,
       upserted.likes
     FROM delta, upserted`,
    [pluginId, actorKey],
  );
  const row = rows?.[0];
  const liked = row?.liked === true || row?.liked === "t" || row?.liked === "true";
  invalidateNeonMetricsMapCacheForConnection(resolved.connectionKey);
  return {
    pluginId,
    liked,
    downloads: Number(row?.downloads) || 0,
    likes: Number(row?.likes) || 0,
  };
}

function toPublicMediaItem(row) {
  const mediaId = String(row.media_id ?? row.mediaId);
  return {
    mediaId,
    url: buildPluginMediaUrl(mediaId),
    contentType: String(row.content_type ?? row.contentType),
    width: Number(row.width) || 0,
    height: Number(row.height) || 0,
    sha256: String(row.sha256 ?? ""),
    altText: String(row.alt_text ?? row.altText ?? ""),
  };
}

function emptyPluginMediaManifest() {
  return { cover: null, screenshots: [] };
}

function clonePluginMediaManifest(manifest) {
  return {
    cover: manifest?.cover ? { ...manifest.cover } : null,
    screenshots: Array.isArray(manifest?.screenshots)
      ? manifest.screenshots.map((item) => ({ ...item }))
      : [],
  };
}

function cloneMediaMap(mediaMap) {
  const out = {};
  for (const [pluginId, manifest] of Object.entries(mediaMap)) {
    out[pluginId] = clonePluginMediaManifest(manifest);
  }
  return out;
}

function groupMediaRowsToMap(rows) {
  const grouped = {};
  for (const row of rows ?? []) {
    const pluginId = row.plugin_id ?? row.pluginId;
    if (!pluginId) continue;
    const key = String(pluginId);
    if (!grouped[key]) {
      grouped[key] = { cover: null, screenshots: [] };
    }
    const item = toPublicMediaItem(row);
    if (row.role === "cover") {
      if (!grouped[key].cover) {
        grouped[key].cover = item;
      }
    } else {
      grouped[key].screenshots.push(item);
    }
  }
  return grouped;
}

function setNeonMediaMapCacheEntry(connectionKey, entry) {
  if (neonMediaMapCache.has(connectionKey)) {
    neonMediaMapCache.delete(connectionKey);
  } else if (neonMediaMapCache.size >= MAX_PLUGIN_MEDIA_CACHE_ENTRIES) {
    const oldestKey = neonMediaMapCache.keys().next().value;
    if (oldestKey !== undefined) {
      neonMediaMapCache.delete(oldestKey);
    }
  }
  neonMediaMapCache.set(connectionKey, entry);
}

function invalidateNeonMediaMapCacheForConnection(connectionKey) {
  if (!connectionKey || connectionKey === "injected") return;
  neonMediaMapCache.delete(connectionKey);
  neonMediaMapInflight.delete(connectionKey);
  neonMediaCacheEpochs.set(connectionKey, (neonMediaCacheEpochs.get(connectionKey) ?? 0) + 1);
}

/** Clears the in-memory Neon plugin media map cache for isolated unit test runs. */
export function resetNeonMediaCacheForTest() {
  neonMediaMapCache.clear();
  neonMediaMapInflight.clear();
  neonMediaCacheEpochs.clear();
}

/** Clears in-memory fallback media items and blobs for isolated unit test runs. */
export function resetMemoryMediaForTest() {
  const store = getMemoryMediaStore();
  store.items.clear();
  store.blobs.clear();
  resetNeonMediaCacheForTest();
}

/**
 * Persists a validated, EXIF-stripped image upload to Neon Postgres (or memory fallback).
 */
export async function storeUploadedPluginMedia({
  mediaId,
  pluginId = null,
  ownerGithubId,
  role = "screenshot",
  contentType,
  width,
  height,
  byteSize,
  sha256,
  altText = "",
  storageKey,
  bytes,
  env = process.env,
  sqlImpl = undefined,
  dir = undefined,
  trustedKeysFile = undefined,
  ownershipFile = undefined,
}) {
  const normalizedPluginId =
    typeof pluginId === "string" && pluginId.trim().length > 0 ? pluginId.trim() : null;
  const normalizedRole = role === "cover" ? "cover" : "screenshot";
  const bufferBytes = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);

  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    const store = getMemoryMediaStore();
    store.blobs.set(storageKey, {
      storageKey,
      contentType,
      bytes: Buffer.from(bufferBytes),
    });
    const record = {
      mediaId,
      pluginId: normalizedPluginId,
      ownerGithubId,
      role: normalizedRole,
      contentType,
      width,
      height,
      byteSize,
      sha256,
      altText,
      storageKey,
      sortOrder: 0,
      createdAt: Date.now(),
    };
    store.items.set(mediaId, record);
    return toPublicMediaItem(record);
  }

  const { sql, connectionKey } = resolved;
  await ensureNeonStoreInitialized({ env, sqlImpl, dir, trustedKeysFile, ownershipFile });

  const bytesBase64 = bufferBytes.toString("base64");
  await executeWriteBatch(sql, [
    {
      statement: `INSERT INTO plugin_media_blobs (storage_key, content_type, bytes_base64)
        VALUES ($1, $2, $3)
        ON CONFLICT (storage_key) DO NOTHING`,
      params: [storageKey, contentType, bytesBase64],
    },
    {
      statement: `INSERT INTO plugin_media (
          media_id, plugin_id, owner_github_id, role, content_type,
          width, height, byte_size, sha256, alt_text, storage_key, sort_order
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0)`,
      params: [
        mediaId,
        normalizedPluginId,
        ownerGithubId,
        normalizedRole,
        contentType,
        width,
        height,
        byteSize,
        sha256,
        altText,
        storageKey,
      ],
    },
  ]);

  if (normalizedPluginId) {
    invalidateNeonMediaMapCacheForConnection(connectionKey);
  }

  return toPublicMediaItem({
    media_id: mediaId,
    content_type: contentType,
    width,
    height,
    sha256,
    alt_text: altText,
  });
}

/**
 * Loads binary bytes and metadata for one hosted media item by mediaId.
 */
export async function loadPluginMediaBlob(mediaId, options = {}) {
  if (typeof mediaId !== "string" || mediaId.trim().length === 0) {
    return null;
  }
  const normalizedId = mediaId.trim();
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const store = getMemoryMediaStore();
    const item = store.items.get(normalizedId);
    if (!item) return null;
    const blob = store.blobs.get(item.storageKey);
    if (!blob) return null;
    return {
      mediaId: item.mediaId,
      contentType: item.contentType,
      sha256: item.sha256,
      byteSize: blob.bytes.length,
      bytes: Buffer.from(blob.bytes),
    };
  }

  await ensureNeonStoreInitialized(options);
  const rows = await resolved.sql.query(
    `SELECT m.media_id, m.content_type, m.sha256, m.byte_size, b.bytes_base64
     FROM plugin_media m
     INNER JOIN plugin_media_blobs b ON b.storage_key = m.storage_key
     WHERE m.media_id = $1`,
    [normalizedId],
  );
  const row = rows?.[0];
  if (!row || typeof row.bytes_base64 !== "string") {
    return null;
  }
  const bytes = Buffer.from(row.bytes_base64, "base64");
  return {
    mediaId: String(row.media_id),
    contentType: String(row.content_type),
    sha256: String(row.sha256),
    byteSize: bytes.length,
    bytes,
  };
}

/**
 * Loads the cover image and ordered screenshot list for a single plugin.
 */
export async function loadPluginMedia(pluginId, options = {}) {
  if (typeof pluginId !== "string" || pluginId.trim().length === 0) {
    return emptyPluginMediaManifest();
  }
  const normalizedId = pluginId.trim();
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const store = getMemoryMediaStore();
    const matching = [...store.items.values()]
      .filter((item) => item.pluginId === normalizedId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
    return groupMediaRowsToMap(matching)[normalizedId] ?? emptyPluginMediaManifest();
  }

  await ensureNeonStoreInitialized(options);
  const rows = await resolved.sql.query(
    `SELECT media_id, plugin_id, role, content_type, width, height, sha256, alt_text, sort_order
     FROM plugin_media
     WHERE plugin_id = $1
     ORDER BY role ASC, sort_order ASC, created_at ASC`,
    [normalizedId],
  );
  return groupMediaRowsToMap(rows)[normalizedId] ?? emptyPluginMediaManifest();
}

/**
 * Loads media manifests for all plugins keyed by pluginId (cached for 30s on Neon).
 */
export async function loadPluginMediaMap(options = {}) {
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const store = getMemoryMediaStore();
    const bound = [...store.items.values()]
      .filter((item) => Boolean(item.pluginId))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
    return groupMediaRowsToMap(bound);
  }

  const { sql, connectionKey } = resolved;
  const cacheEnabled = connectionKey !== "injected";

  if (cacheEnabled) {
    const cached = neonMediaMapCache.get(connectionKey);
    if (cached !== undefined && Date.now() < cached.expiresAtMs) {
      return cloneMediaMap(cached.mediaMap);
    }
    const currentEpoch = neonMediaCacheEpochs.get(connectionKey) ?? 0;
    const inflight = neonMediaMapInflight.get(connectionKey);
    if (inflight !== undefined && inflight.epoch === currentEpoch) {
      return cloneMediaMap(await inflight.promise);
    }

    const fetchPromise = (async () => {
      await ensureNeonStoreInitialized(options);
      const rows = await sql.query(
        `SELECT media_id, plugin_id, role, content_type, width, height, sha256, alt_text, sort_order
         FROM plugin_media
         WHERE plugin_id IS NOT NULL
         ORDER BY plugin_id ASC, role ASC, sort_order ASC, created_at ASC`,
      );
      const mediaMap = groupMediaRowsToMap(rows);
      if ((neonMediaCacheEpochs.get(connectionKey) ?? 0) === currentEpoch) {
        setNeonMediaMapCacheEntry(connectionKey, {
          mediaMap,
          expiresAtMs: Date.now() + PLUGIN_MEDIA_CACHE_TTL_MS,
        });
      }
      return mediaMap;
    })();

    const inflightEntry = { promise: fetchPromise, epoch: currentEpoch };
    neonMediaMapInflight.set(connectionKey, inflightEntry);
    try {
      return cloneMediaMap(await fetchPromise);
    } finally {
      if (neonMediaMapInflight.get(connectionKey) === inflightEntry) {
        neonMediaMapInflight.delete(connectionKey);
      }
    }
  }

  await ensureNeonStoreInitialized(options);
  const rows = await sql.query(
    `SELECT media_id, plugin_id, role, content_type, width, height, sha256, alt_text, sort_order
     FROM plugin_media
     WHERE plugin_id IS NOT NULL
     ORDER BY plugin_id ASC, role ASC, sort_order ASC, created_at ASC`,
  );
  return groupMediaRowsToMap(rows);
}

/**
 * Atomically binds, reorders, updates alt text, and prunes media items for a plugin.
 * Verifies ownership of both the plugin (when claimed/required) and every referenced mediaId.
 */
export async function savePluginMediaManifest({
  pluginId,
  ownerGithubId,
  media,
  requireClaimedOwnership = true,
  env = process.env,
  sqlImpl = undefined,
  dir = undefined,
  trustedKeysFile = undefined,
  ownershipFile = undefined,
}) {
  if (typeof pluginId !== "string" || pluginId.trim().length === 0) {
    throw createCodedError(ERROR_CODES.PLUGIN_NOT_FOUND, "pluginId is required.");
  }
  if (!Number.isSafeInteger(ownerGithubId) || ownerGithubId <= 0) {
    throw new Error("ownerGithubId must be a positive integer.");
  }

  const normalizedPluginId = pluginId.trim();
  const checked = normalizePluginMediaInput(media);
  if (!checked.ok) {
    throw createCodedError(
      ERROR_CODES.INVALID_METADATA_REQUEST,
      checked.errors[0]?.message ?? "Invalid plugin media manifest.",
    );
  }

  const desiredItems = [];
  if (checked.media.cover) {
    desiredItems.push({
      mediaId: checked.media.cover.mediaId,
      role: "cover",
      sortOrder: 0,
      altText: checked.media.cover.altText,
    });
  }
  for (let i = 0; i < checked.media.screenshots.length; i += 1) {
    const shot = checked.media.screenshots[i];
    desiredItems.push({
      mediaId: shot.mediaId,
      role: "screenshot",
      sortOrder: i,
      altText: shot.altText,
    });
  }
  const desiredIdSet = new Set(desiredItems.map((item) => item.mediaId));

  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    const store = getMemoryMediaStore();
    for (const item of desiredItems) {
      const existing = store.items.get(item.mediaId);
      if (!existing) {
        throw createCodedError(
          ERROR_CODES.INVALID_METADATA_REQUEST,
          `Media item "${item.mediaId}" was not found.`,
        );
      }
      if (existing.ownerGithubId !== ownerGithubId) {
        throw createCodedError(
          ERROR_CODES.NOT_PLUGIN_OWNER,
          `You do not own media item "${item.mediaId}".`,
        );
      }
      if (existing.pluginId !== null && existing.pluginId !== normalizedPluginId) {
        throw createCodedError(
          ERROR_CODES.NOT_PLUGIN_OWNER,
          `Media item "${item.mediaId}" belongs to another plugin.`,
        );
      }
    }

    // Remove old items for this plugin that are no longer referenced
    for (const [existingId, existing] of store.items.entries()) {
      if (existing.pluginId === normalizedPluginId && !desiredIdSet.has(existingId)) {
        store.items.delete(existingId);
        store.blobs.delete(existing.storageKey);
      }
    }

    for (const item of desiredItems) {
      const existing = store.items.get(item.mediaId);
      existing.pluginId = normalizedPluginId;
      existing.role = item.role;
      existing.sortOrder = item.sortOrder;
      existing.altText = item.altText;
    }

    const updated = await loadPluginMedia(normalizedPluginId, { env, sqlImpl });
    return {
      ok: true,
      changed: true,
      pluginId: normalizedPluginId,
      media: updated,
    };
  }

  const { sql, connectionKey } = resolved;
  await ensureNeonStoreInitialized({ env, sqlImpl, dir, trustedKeysFile, ownershipFile });

  const claimRows = await sql.query(
    `SELECT plugin_id, owner_github_id FROM plugin_visibility WHERE plugin_id = $1`,
    [normalizedPluginId],
  );
  const claimRow = claimRows?.[0] ?? null;
  if (requireClaimedOwnership && !claimRow) {
    throw createCodedError(
      ERROR_CODES.PLUGIN_NOT_FOUND,
      `Plugin "${normalizedPluginId}" is not claimed in the directory.`,
    );
  }
  if (claimRow && Number(claimRow.owner_github_id) !== ownerGithubId) {
    throw createCodedError(
      ERROR_CODES.NOT_PLUGIN_OWNER,
      `You do not own plugin "${normalizedPluginId}".`,
    );
  }

  const referencedIds = desiredItems.map((item) => item.mediaId);
  if (referencedIds.length > 0) {
    const placeholders = referencedIds.map((_, idx) => `$${idx + 1}`).join(", ");
    const existingRows = await sql.query(
      `SELECT media_id, plugin_id, owner_github_id
       FROM plugin_media
       WHERE media_id IN (${placeholders})`,
      referencedIds,
    );
    const byId = new Map((existingRows ?? []).map((row) => [String(row.media_id), row]));
    for (const item of desiredItems) {
      const row = byId.get(item.mediaId);
      if (!row) {
        throw createCodedError(
          ERROR_CODES.INVALID_METADATA_REQUEST,
          `Media item "${item.mediaId}" was not found.`,
        );
      }
      if (Number(row.owner_github_id) !== ownerGithubId) {
        throw createCodedError(
          ERROR_CODES.NOT_PLUGIN_OWNER,
          `You do not own media item "${item.mediaId}".`,
        );
      }
      if (row.plugin_id !== null && String(row.plugin_id) !== normalizedPluginId) {
        throw createCodedError(
          ERROR_CODES.NOT_PLUGIN_OWNER,
          `Media item "${item.mediaId}" belongs to another plugin.`,
        );
      }
    }
  }

  const currentPluginRows = await sql.query(
    `SELECT media_id, storage_key FROM plugin_media WHERE plugin_id = $1`,
    [normalizedPluginId],
  );
  const removedRows = (currentPluginRows ?? []).filter(
    (row) => !desiredIdSet.has(String(row.media_id)),
  );

  const writeStatements = [];
  for (const row of removedRows) {
    writeStatements.push({
      statement: `DELETE FROM plugin_media WHERE media_id = $1`,
      params: [String(row.media_id)],
    });
    writeStatements.push({
      statement: `DELETE FROM plugin_media_blobs WHERE storage_key = $1`,
      params: [String(row.storage_key)],
    });
  }

  for (const item of desiredItems) {
    writeStatements.push({
      statement: `UPDATE plugin_media
        SET plugin_id = $2, role = $3, sort_order = $4, alt_text = $5, updated_at = NOW()
        WHERE media_id = $1 AND owner_github_id = $6`,
      params: [
        item.mediaId,
        normalizedPluginId,
        item.role,
        item.sortOrder,
        item.altText,
        ownerGithubId,
      ],
    });
  }

  await commitNeonOwnerMutation({
    sql,
    writeStatements,
    ownerGithubId,
    action: "media.update",
    pluginId: normalizedPluginId,
    details: {
      coverMediaId: checked.media.cover?.mediaId ?? null,
      screenshotCount: checked.media.screenshots.length,
      removedCount: removedRows.length,
    },
  });

  invalidateNeonMediaMapCacheForConnection(connectionKey);
  const updated = await loadPluginMedia(normalizedPluginId, { env, sqlImpl });
  return {
    ok: true,
    changed: true,
    pluginId: normalizedPluginId,
    media: updated,
  };
}
