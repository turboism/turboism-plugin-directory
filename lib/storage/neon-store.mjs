// Neon Postgres store for instant plugin visibility updates, atomic Ed25519-signed
// catalog snapshots, and immutable mutation audit logging.
import { randomBytes } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import {
  buildMediaPublicUrl,
  isMediaManifestEqual,
  normalizeMediaManifestInput,
  RE_MEDIA_ID,
} from "../media/media-manifest.mjs";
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
]);

const MEDIA_SCHEMA_STATEMENTS = Object.freeze([
  `CREATE TABLE IF NOT EXISTS plugin_media_blobs (
    storage_key TEXT PRIMARY KEY,
    content_type TEXT NOT NULL,
    byte_size INTEGER NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    bytes BYTEA NOT NULL,
    owner_github_id BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS plugin_media (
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
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (kind <> 'cover' OR sort_order = 0),
    UNIQUE (plugin_id, kind, sort_order)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_media_plugin_kind_order
    ON plugin_media (plugin_id, kind, sort_order ASC, created_at ASC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_plugin_media_single_cover
    ON plugin_media (plugin_id)
    WHERE kind = 'cover'`,
  `CREATE TABLE IF NOT EXISTS plugin_media_staging (
    media_id TEXT PRIMARY KEY,
    owner_github_id BIGINT NOT NULL,
    plugin_id TEXT,
    content_type TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    storage_key TEXT NOT NULL REFERENCES plugin_media_blobs(storage_key),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_media_staging_owner
    ON plugin_media_staging (owner_github_id, created_at DESC)`,
]);

const initializationPromises = new Map();
const mediaSchemaInitPromises = new Map();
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
const MEMORY_MEDIA_STORE_KEY = Symbol.for("turboism.pluginDirectory.memoryMediaStore");
const memoryMediaStore =
  globalThis[MEMORY_MEDIA_STORE_KEY] ??
  (globalThis[MEMORY_MEDIA_STORE_KEY] = {
    blobs: new Map(),
    staging: new Map(),
    manifests: new Map(),
  });
const memoryMediaBlobs = memoryMediaStore.blobs;
const memoryMediaStaging = memoryMediaStore.staging;
const memoryPluginMedia = memoryMediaStore.manifests;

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

function cloneMediaItem(item) {
  return {
    mediaId: item.mediaId,
    url: item.url,
    kind: item.kind,
    contentType: item.contentType,
    width: item.width,
    height: item.height,
    sha256: item.sha256,
    altText: item.altText,
    sortOrder: item.sortOrder,
  };
}

function cloneMediaManifest(manifest) {
  return {
    cover: manifest?.cover ? cloneMediaItem(manifest.cover) : null,
    screenshots: Array.isArray(manifest?.screenshots)
      ? manifest.screenshots.map(cloneMediaItem)
      : [],
  };
}

function cloneMediaMap(mediaMap) {
  const out = {};
  for (const [pluginId, manifest] of Object.entries(mediaMap)) {
    out[pluginId] = cloneMediaManifest(manifest);
  }
  return out;
}

function mapMediaRow(row) {
  const mediaId = String(row.media_id);
  return {
    mediaId,
    url: buildMediaPublicUrl(mediaId),
    kind: row.kind === "cover" ? "cover" : "screenshot",
    contentType: String(row.content_type),
    width: Number(row.width) || 0,
    height: Number(row.height) || 0,
    sha256: String(row.sha256),
    altText: typeof row.alt_text === "string" ? row.alt_text : "",
    sortOrder: Number(row.sort_order) || 0,
  };
}

function groupMediaRowsByPlugin(rows) {
  const map = {};
  for (const row of rows ?? []) {
    const pluginId = String(row.plugin_id);
    if (!map[pluginId]) {
      map[pluginId] = { cover: null, screenshots: [] };
    }
    const item = mapMediaRow(row);
    if (item.kind === "cover") {
      if (!map[pluginId].cover) {
        map[pluginId].cover = item;
      }
    } else {
      map[pluginId].screenshots.push(item);
    }
  }
  return map;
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
  mediaSchemaInitPromises.clear();
}

async function ensureNeonMediaSchemaInitialized(resolved) {
  const { sql, connectionKey } = resolved;
  const run = async () => {
    if (typeof sql.transaction === "function") {
      await sql.transaction((txn) => MEDIA_SCHEMA_STATEMENTS.map((stmt) => txn.query(stmt)));
    } else {
      for (const stmt of MEDIA_SCHEMA_STATEMENTS) {
        await sql.query(stmt);
      }
    }
  };
  if (connectionKey === "injected") {
    await run();
    return;
  }
  const existing = mediaSchemaInitPromises.get(connectionKey);
  if (existing) {
    await existing;
    return;
  }
  const promise = run().catch((err) => {
    mediaSchemaInitPromises.delete(connectionKey);
    throw err;
  });
  mediaSchemaInitPromises.set(connectionKey, promise);
  await promise;
}

/** Clears in-memory fallback media blobs, staging records, and manifests for unit tests. */
export function resetMemoryMediaForTest() {
  memoryMediaBlobs.clear();
  memoryMediaStaging.clear();
  memoryPluginMedia.clear();
  resetNeonMediaCacheForTest();
}

function generateMediaId() {
  return `med_${randomBytes(12).toString("hex")}`;
}

/**
 * Persists a validated, EXIF-stripped image blob and creates a staged media upload record
 * bound to the authenticated author (and optional pluginId).
 */
export async function stagePluginMediaUpload({
  ownerGithubId,
  pluginId = null,
  contentType,
  width,
  height,
  byteSize,
  sha256,
  storageKey,
  bytes,
  env = process.env,
  sqlImpl = undefined,
}) {
  const normalizedPluginId =
    typeof pluginId === "string" && pluginId.trim().length > 0 ? pluginId.trim() : null;
  const mediaId = generateMediaId();
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const resolved = resolveSqlClient({ env, sqlImpl });

  if (!resolved) {
    if (!memoryMediaBlobs.has(storageKey)) {
      memoryMediaBlobs.set(storageKey, {
        storageKey,
        contentType,
        byteSize,
        width,
        height,
        sha256,
        bytes: Buffer.from(buffer),
        ownerGithubId,
      });
    }
    memoryMediaStaging.set(mediaId, {
      mediaId,
      ownerGithubId,
      pluginId: normalizedPluginId,
      contentType,
      width,
      height,
      sha256,
      storageKey,
    });
    return {
      mediaId,
      url: buildMediaPublicUrl(mediaId),
      contentType,
      width,
      height,
      byteSize,
      sha256,
      storageKey,
    };
  }

  const { sql } = resolved;
  await ensureNeonMediaSchemaInitialized(resolved);

  if (normalizedPluginId) {
    const ownerRows = await sql.query(
      `SELECT owner_github_id FROM plugin_visibility WHERE plugin_id = $1`,
      [normalizedPluginId],
    );
    const ownerRow = ownerRows?.[0];
    if (ownerRow && Number(ownerRow.owner_github_id) !== ownerGithubId) {
      throw createCodedError(
        ERROR_CODES.NOT_PLUGIN_OWNER,
        `You do not own plugin "${normalizedPluginId}".`,
      );
    }
  }

  const bytesB64 = buffer.toString("base64");
  await sql.query(
    `INSERT INTO plugin_media_blobs
       (storage_key, content_type, byte_size, width, height, sha256, bytes, owner_github_id)
     VALUES ($1, $2, $3, $4, $5, $6, decode($7, 'base64'), $8)
     ON CONFLICT (storage_key) DO NOTHING`,
    [storageKey, contentType, byteSize, width, height, sha256, bytesB64, ownerGithubId],
  );
  await sql.query(
    `INSERT INTO plugin_media_staging
       (media_id, owner_github_id, plugin_id, content_type, width, height, sha256, storage_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [mediaId, ownerGithubId, normalizedPluginId, contentType, width, height, sha256, storageKey],
  );

  return {
    mediaId,
    url: buildMediaPublicUrl(mediaId),
    contentType,
    width,
    height,
    byteSize,
    sha256,
    storageKey,
  };
}

/** Loads a hosted or staged plugin media image blob by mediaId. */
export async function loadPluginMediaBlob(mediaId, options = {}) {
  if (typeof mediaId !== "string" || !RE_MEDIA_ID.test(mediaId.trim())) {
    return null;
  }
  const normalizedId = mediaId.trim();
  const resolved = resolveSqlClient(options);

  if (!resolved) {
    const staged = memoryMediaStaging.get(normalizedId);
    if (staged) {
      const blob = memoryMediaBlobs.get(staged.storageKey);
      if (blob) {
        return {
          mediaId: normalizedId,
          contentType: blob.contentType,
          byteSize: blob.byteSize,
          width: blob.width,
          height: blob.height,
          sha256: blob.sha256,
          bytes: Buffer.from(blob.bytes),
        };
      }
    }
    for (const manifest of memoryPluginMedia.values()) {
      const allItems = [
        ...(manifest.cover ? [manifest.cover] : []),
        ...(manifest.screenshots ?? []),
      ];
      const match = allItems.find((item) => item.mediaId === normalizedId);
      if (match && match.storageKey) {
        const blob = memoryMediaBlobs.get(match.storageKey);
        if (blob) {
          return {
            mediaId: normalizedId,
            contentType: blob.contentType,
            byteSize: blob.byteSize,
            width: blob.width,
            height: blob.height,
            sha256: blob.sha256,
            bytes: Buffer.from(blob.bytes),
          };
        }
      }
    }
    return null;
  }

  await ensureNeonMediaSchemaInitialized(resolved);
  const rows = await resolved.sql.query(
    `SELECT b.content_type, b.byte_size, b.width, b.height, b.sha256,
            encode(b.bytes, 'base64') AS bytes_b64
     FROM plugin_media m
     INNER JOIN plugin_media_blobs b ON b.storage_key = m.storage_key
     WHERE m.media_id = $1
     LIMIT 1`,
    [normalizedId],
  );
  let row = rows?.[0];
  if (!row) {
    const stagedRows = await resolved.sql.query(
      `SELECT b.content_type, b.byte_size, b.width, b.height, b.sha256,
              encode(b.bytes, 'base64') AS bytes_b64
       FROM plugin_media_staging s
       INNER JOIN plugin_media_blobs b ON b.storage_key = s.storage_key
       WHERE s.media_id = $1
       LIMIT 1`,
      [normalizedId],
    );
    row = stagedRows?.[0];
  }
  if (!row) return null;

  const bytes =
    typeof row.bytes_b64 === "string"
      ? Buffer.from(row.bytes_b64, "base64")
      : Buffer.isBuffer(row.bytes)
        ? row.bytes
        : Buffer.alloc(0);

  return {
    mediaId: normalizedId,
    contentType: String(row.content_type),
    byteSize: Number(row.byte_size) || bytes.length,
    width: Number(row.width) || 0,
    height: Number(row.height) || 0,
    sha256: String(row.sha256),
    bytes,
  };
}

async function loadCachedNeonMediaMap(resolved) {
  const { sql, connectionKey } = resolved;
  const cached = neonMediaMapCache.get(connectionKey);
  if (cached !== undefined && Date.now() < cached.expiresAtMs) {
    return cached.mediaMap;
  }
  const currentEpoch = neonMediaCacheEpochs.get(connectionKey) ?? 0;
  const inflight = neonMediaMapInflight.get(connectionKey);
  if (inflight !== undefined && inflight.epoch === currentEpoch) {
    return await inflight.promise;
  }

  const fetchPromise = (async () => {
    await ensureNeonMediaSchemaInitialized(resolved);
    const rows = await sql.query(
      `SELECT media_id, plugin_id, kind, content_type, width, height, sha256, alt_text, sort_order
       FROM plugin_media
       ORDER BY plugin_id ASC, kind ASC, sort_order ASC, created_at ASC`,
    );
    const grouped = groupMediaRowsByPlugin(rows);
    if ((neonMediaCacheEpochs.get(connectionKey) ?? 0) === currentEpoch) {
      setNeonMediaMapCacheEntry(connectionKey, {
        mediaMap: grouped,
        expiresAtMs: Date.now() + PLUGIN_MEDIA_CACHE_TTL_MS,
      });
    }
    return grouped;
  })();

  const inflightEntry = { promise: fetchPromise, epoch: currentEpoch };
  neonMediaMapInflight.set(connectionKey, inflightEntry);
  try {
    return await fetchPromise;
  } finally {
    if (neonMediaMapInflight.get(connectionKey) === inflightEntry) {
      neonMediaMapInflight.delete(connectionKey);
    }
  }
}

/** Warms the shared Neon plugin media cache in the background without throwing on failure. */
export function prefetchPluginMedia(options = {}) {
  const resolved = resolveSqlClient(options);
  if (!resolved || resolved.connectionKey === "injected") {
    return;
  }
  void loadCachedNeonMediaMap(resolved).catch(() => {});
}

/** Loads the cover and ordered screenshots manifest for a single plugin. */
export async function loadPluginMedia(pluginId, options = {}) {
  if (typeof pluginId !== "string" || pluginId.trim().length === 0) {
    return { cover: null, screenshots: [] };
  }
  const normalizedId = pluginId.trim();
  const resolved = resolveSqlClient(options);

  if (!resolved) {
    const stored = memoryPluginMedia.get(normalizedId);
    return stored ? cloneMediaManifest(stored) : { cover: null, screenshots: [] };
  }

  if (resolved.connectionKey !== "injected") {
    const mediaMap = await loadCachedNeonMediaMap(resolved);
    const entry = Object.hasOwn(mediaMap, normalizedId) ? mediaMap[normalizedId] : null;
    return entry ? cloneMediaManifest(entry) : { cover: null, screenshots: [] };
  }

  await ensureNeonMediaSchemaInitialized(resolved);
  const rows = await resolved.sql.query(
    `SELECT media_id, plugin_id, kind, content_type, width, height, sha256, alt_text, sort_order
     FROM plugin_media
     WHERE plugin_id = $1
     ORDER BY kind ASC, sort_order ASC, created_at ASC`,
    [normalizedId],
  );
  const grouped = groupMediaRowsByPlugin(rows);
  return grouped[normalizedId] ?? { cover: null, screenshots: [] };
}

/** Loads media manifests for all plugins from Neon (cached) or memory fallback. */
export async function loadPluginMediaMap(options = {}) {
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const out = {};
    for (const [pluginId, manifest] of memoryPluginMedia.entries()) {
      out[pluginId] = cloneMediaManifest(manifest);
    }
    return out;
  }

  if (resolved.connectionKey !== "injected") {
    return cloneMediaMap(await loadCachedNeonMediaMap(resolved));
  }

  await ensureNeonMediaSchemaInitialized(resolved);
  const rows = await resolved.sql.query(
    `SELECT media_id, plugin_id, kind, content_type, width, height, sha256, alt_text, sort_order
     FROM plugin_media
     ORDER BY plugin_id ASC, kind ASC, sort_order ASC, created_at ASC`,
  );
  return groupMediaRowsByPlugin(rows);
}

/**
 * Atomically replaces the cover and screenshot manifest for a plugin after verifying
 * ownership (when required) and confirming all referenced media IDs belong to the plugin
 * or were staged by the authenticated author.
 */
export async function savePluginMediaManifest({
  pluginId,
  ownerGithubId,
  media,
  requireOwnership = true,
  env = process.env,
  sqlImpl = undefined,
}) {
  const normalizedId = typeof pluginId === "string" ? pluginId.trim() : "";
  if (!normalizedId) {
    throw createCodedError(ERROR_CODES.INVALID_METADATA_REQUEST, "pluginId is required.");
  }

  const parsed = normalizeMediaManifestInput(media);
  if (!parsed.ok) {
    throw createCodedError(
      ERROR_CODES.INVALID_METADATA_REQUEST,
      parsed.errors[0]?.message ?? "Invalid media manifest.",
    );
  }
  const normalizedMedia = parsed.value;
  const requestedItems = [
    ...(normalizedMedia.cover ? [{ ...normalizedMedia.cover, kind: "cover", sortOrder: 0 }] : []),
    ...normalizedMedia.screenshots.map((shot, index) => ({
      ...shot,
      kind: "screenshot",
      sortOrder: index,
    })),
  ];

  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    const existing = memoryPluginMedia.get(normalizedId) ?? { cover: null, screenshots: [] };
    const existingById = new Map();
    if (existing.cover) existingById.set(existing.cover.mediaId, existing.cover);
    for (const shot of existing.screenshots) existingById.set(shot.mediaId, shot);

    const nextCover = null;
    const nextManifest = { cover: nextCover, screenshots: [] };

    for (const item of requestedItems) {
      const fromExisting = existingById.get(item.mediaId);
      const fromStaged = memoryMediaStaging.get(item.mediaId);
      if (fromExisting) {
        const entry = {
          ...fromExisting,
          kind: item.kind,
          altText: item.altText,
          sortOrder: item.sortOrder,
        };
        if (item.kind === "cover") nextManifest.cover = entry;
        else nextManifest.screenshots.push(entry);
      } else if (
        fromStaged &&
        fromStaged.ownerGithubId === ownerGithubId &&
        (!fromStaged.pluginId || fromStaged.pluginId === normalizedId)
      ) {
        const entry = {
          mediaId: fromStaged.mediaId,
          url: buildMediaPublicUrl(fromStaged.mediaId),
          kind: item.kind,
          contentType: fromStaged.contentType,
          width: fromStaged.width,
          height: fromStaged.height,
          sha256: fromStaged.sha256,
          altText: item.altText,
          storageKey: fromStaged.storageKey,
          sortOrder: item.sortOrder,
        };
        if (item.kind === "cover") nextManifest.cover = entry;
        else nextManifest.screenshots.push(entry);
      } else {
        throw createCodedError(
          ERROR_CODES.INVALID_METADATA_REQUEST,
          `Media item "${item.mediaId}" was not found or is not owned by you.`,
        );
      }
    }

    const changed = !isMediaManifestEqual(existing, nextManifest);
    memoryPluginMedia.set(normalizedId, nextManifest);
    return {
      changed,
      media: cloneMediaManifest(nextManifest),
    };
  }

  const { sql, connectionKey } = resolved;
  await ensureNeonMediaSchemaInitialized(resolved);

  if (requireOwnership) {
    const ownerRows = await sql.query(
      `SELECT owner_github_id FROM plugin_visibility WHERE plugin_id = $1`,
      [normalizedId],
    );
    const ownerRow = ownerRows?.[0];
    if (!ownerRow) {
      throw createCodedError(
        ERROR_CODES.PLUGIN_NOT_FOUND,
        `Plugin "${normalizedId}" is not claimed in the directory.`,
      );
    }
    if (Number(ownerRow.owner_github_id) !== ownerGithubId) {
      throw createCodedError(
        ERROR_CODES.NOT_PLUGIN_OWNER,
        `You do not own plugin "${normalizedId}".`,
      );
    }
  }

  const existingRows = await sql.query(
    `SELECT media_id, plugin_id, kind, content_type, width, height, sha256, alt_text, storage_key, sort_order
     FROM plugin_media
     WHERE plugin_id = $1
     ORDER BY kind ASC, sort_order ASC, created_at ASC`,
    [normalizedId],
  );
  const existingManifest = groupMediaRowsByPlugin(existingRows)[normalizedId] ?? {
    cover: null,
    screenshots: [],
  };
  const existingById = new Map();
  for (const row of existingRows ?? []) {
    existingById.set(String(row.media_id), {
      mediaId: String(row.media_id),
      contentType: String(row.content_type),
      width: Number(row.width) || 0,
      height: Number(row.height) || 0,
      sha256: String(row.sha256),
      storageKey: String(row.storage_key),
    });
  }

  const missingIds = requestedItems
    .map((item) => item.mediaId)
    .filter((id) => !existingById.has(id));

  const stagedById = new Map();
  if (missingIds.length > 0) {
    const stagedRows = await sql.query(
      `SELECT media_id, owner_github_id, plugin_id, content_type, width, height, sha256, storage_key
       FROM plugin_media_staging
       WHERE media_id = ANY($1::text[]) AND owner_github_id = $2`,
      [missingIds, ownerGithubId],
    );
    for (const row of stagedRows ?? []) {
      const stagedPluginId = row.plugin_id ? String(row.plugin_id) : null;
      if (stagedPluginId && stagedPluginId !== normalizedId) continue;
      stagedById.set(String(row.media_id), {
        mediaId: String(row.media_id),
        contentType: String(row.content_type),
        width: Number(row.width) || 0,
        height: Number(row.height) || 0,
        sha256: String(row.sha256),
        storageKey: String(row.storage_key),
      });
    }
  }

  const resolvedRows = [];
  for (const item of requestedItems) {
    const source = existingById.get(item.mediaId) ?? stagedById.get(item.mediaId);
    if (!source) {
      throw createCodedError(
        ERROR_CODES.INVALID_METADATA_REQUEST,
        `Media item "${item.mediaId}" was not found or is not owned by you.`,
      );
    }
    resolvedRows.push({
      ...source,
      kind: item.kind,
      altText: item.altText,
      sortOrder: item.sortOrder,
    });
  }

  const nextManifest = { cover: null, screenshots: [] };
  for (const row of resolvedRows) {
    const mapped = {
      mediaId: row.mediaId,
      url: buildMediaPublicUrl(row.mediaId),
      kind: row.kind,
      contentType: row.contentType,
      width: row.width,
      height: row.height,
      sha256: row.sha256,
      altText: row.altText,
      sortOrder: row.sortOrder,
    };
    if (row.kind === "cover") nextManifest.cover = mapped;
    else nextManifest.screenshots.push(mapped);
  }

  const changed = !isMediaManifestEqual(existingManifest, nextManifest);
  if (!changed) {
    return { changed: false, media: nextManifest };
  }

  const statements = [
    {
      text: `DELETE FROM plugin_media WHERE plugin_id = $1`,
      params: [normalizedId],
    },
    ...resolvedRows.map((row) => ({
      text: `INSERT INTO plugin_media
               (media_id, plugin_id, kind, content_type, width, height, sha256, alt_text, storage_key, sort_order, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())`,
      params: [
        row.mediaId,
        normalizedId,
        row.kind,
        row.contentType,
        row.width,
        row.height,
        row.sha256,
        row.altText,
        row.storageKey,
        row.sortOrder,
      ],
    })),
    {
      text: `INSERT INTO store_audit_log (actor_github_id, action, plugin_id, details_json)
             VALUES ($1, $2, $3, $4)`,
      params: [
        ownerGithubId,
        "media.update",
        normalizedId,
        JSON.stringify({
          hasCover: Boolean(nextManifest.cover),
          screenshotCount: nextManifest.screenshots.length,
        }),
      ],
    },
  ];

  if (typeof sql.transaction === "function") {
    await sql.transaction((txn) => statements.map((stmt) => txn.query(stmt.text, stmt.params)));
  } else {
    for (const stmt of statements) {
      await sql.query(stmt.text, stmt.params);
    }
  }

  invalidateNeonMediaMapCacheForConnection(connectionKey);
  return { changed: true, media: nextManifest };
}
