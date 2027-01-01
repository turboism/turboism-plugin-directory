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
  sha256Hex,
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
const MAX_PLUGIN_REVIEW_SUMMARY_CACHE_ENTRIES = 128;
const PLUGIN_REVIEW_SUMMARY_CACHE_TTL_MS = 30_000;
const MAX_PLUGIN_OWNER_CACHE_ENTRIES = 256;
const PLUGIN_OWNER_CACHE_TTL_MS = 30_000;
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
  `CREATE INDEX IF NOT EXISTS idx_plugin_visibility_owner_github_id
    ON plugin_visibility (owner_github_id, plugin_id ASC)`,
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
    rating_count BIGINT NOT NULL DEFAULT 0,
    rating_sum BIGINT NOT NULL DEFAULT 0,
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
  `CREATE TABLE IF NOT EXISTS plugin_download_actors (
    plugin_id TEXT NOT NULL,
    actor_key TEXT NOT NULL,
    version_key TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (plugin_id, actor_key, version_key)
  )`,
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

const REVIEWS_SCHEMA_STATEMENTS = Object.freeze([
  `ALTER TABLE plugin_metrics ADD COLUMN IF NOT EXISTS rating_count BIGINT NOT NULL DEFAULT 0`,
  `ALTER TABLE plugin_metrics ADD COLUMN IF NOT EXISTS rating_sum BIGINT NOT NULL DEFAULT 0`,
  `CREATE TABLE IF NOT EXISTS plugin_reviews (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_reviews_plugin_updated
    ON plugin_reviews (plugin_id, updated_at DESC)
    WHERE hidden = FALSE`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_reviews_plugin_rating
    ON plugin_reviews (plugin_id, rating, updated_at DESC)
    WHERE hidden = FALSE`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_reviews_plugin_version
    ON plugin_reviews (plugin_id, plugin_version, updated_at DESC)
    WHERE hidden = FALSE`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_reviews_plugin_cubism_version
    ON plugin_reviews (plugin_id, cubism_version, updated_at DESC)
    WHERE hidden = FALSE`,
  `CREATE TABLE IF NOT EXISTS plugin_review_replies (
    review_id TEXT PRIMARY KEY REFERENCES plugin_reviews(review_id) ON DELETE CASCADE,
    plugin_id TEXT NOT NULL,
    author_github_id BIGINT NOT NULL,
    author_login TEXT NOT NULL,
    author_name TEXT NOT NULL DEFAULT '',
    author_avatar_url TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_plugin_review_replies_plugin
    ON plugin_review_replies (plugin_id)`,
]);

const AUTHOR_PROFILES_SCHEMA_STATEMENTS = Object.freeze([
  `CREATE TABLE IF NOT EXISTS author_profiles (
    actor_key TEXT PRIMARY KEY,
    provider TEXT NOT NULL DEFAULT 'github'
      CHECK (provider IN ('github', 'discord', 'google')),
    provider_user_id BIGINT NOT NULL,
    login TEXT NOT NULL,
    nickname TEXT NOT NULL DEFAULT '',
    website TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_author_profiles_login_lower
    ON author_profiles (LOWER(login))`,
]);

const MAX_AUTHOR_PROFILES_CACHE_ENTRIES = 8;
const AUTHOR_PROFILES_CACHE_TTL_MS = 30_000;

const initializationPromises = new Map();
const mediaSchemaInitPromises = new Map();
const reviewsSchemaInitPromises = new Map();
const authorProfilesSchemaInitPromises = new Map();
const authorProfilesCache = new Map();
const authorProfilesInflight = new Map();
const authorProfilesCacheEpochs = new Map();
const memoryAuthorProfilesByActor = new Map();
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
const neonReviewSummaryCache = new Map();
const neonReviewSummaryInflight = new Map();
const neonReviewSummaryCacheEpochs = new Map();
const neonPluginOwnerCache = new Map();
const neonPluginOwnerInflight = new Map();
const memoryMetrics = new Map();
const memoryLikesByActor = new Map();
const memoryDownloadActors = new Set();
const MEMORY_REVIEWS_STORE_KEY = Symbol.for("turboism.pluginDirectory.memoryReviewsStore");
const memoryReviewsStore =
  globalThis[MEMORY_REVIEWS_STORE_KEY] ??
  (globalThis[MEMORY_REVIEWS_STORE_KEY] = {
    reviews: new Map(),
    replies: new Map(),
  });
const memoryReviews = memoryReviewsStore.reviews;
const memoryReviewReplies = memoryReviewsStore.replies;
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
  neonPluginOwnerCache.clear();
  neonPluginOwnerInflight.clear();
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

function computeRatingAverage(ratingCount, ratingSum) {
  if (!Number.isFinite(ratingCount) || ratingCount <= 0) return null;
  const safeSum = Number.isFinite(ratingSum) && ratingSum > 0 ? ratingSum : 0;
  return Math.round((safeSum / ratingCount) * 100) / 100;
}

function normalizeMetricCounts(row) {
  const downloads = Number(row?.downloads) || 0;
  const likes = Number(row?.likes) || 0;
  const ratingCount = Math.max(0, Number(row?.rating_count ?? row?.ratingCount) || 0);
  const ratingSum = Math.max(0, Number(row?.rating_sum ?? row?.ratingSum) || 0);
  return {
    downloads,
    likes,
    ratingCount,
    ratingSum,
    ratingAverage: computeRatingAverage(ratingCount, ratingSum),
  };
}

function freezeMetricsMap(metrics) {
  for (const counts of Object.values(metrics)) {
    Object.freeze(counts);
  }
  return Object.freeze(metrics);
}

function cloneMetricsMap(metrics) {
  const out = {};
  for (const [pluginId, counts] of Object.entries(metrics)) {
    out[pluginId] = normalizeMetricCounts(counts);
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

    const catalogSha256 = verified.sha256;
    const catalogEtag = `"${catalogSha256}"`;
    const sigSha256 = sha256Hex(sigBytes);
    const sigEtag = `"${sigSha256}"`;
    const snapshot = {
      generationId: rowGenerationId,
      catalogVersion: rowCatalogVersion,
      catalogBytes,
      sigBytes,
      catalog: verified.catalog,
      catalogSha256,
      catalogEtag,
      sigSha256,
      sigEtag,
      envelopeValidated: true,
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

  const catalogSha256 = verified.sha256;
  const catalogEtag = `"${catalogSha256}"`;
  const sigSha256 = sha256Hex(sigBytes);
  const sigEtag = `"${sigSha256}"`;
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
            catalogSha256,
            catalogEtag,
            sigSha256,
            sigEtag,
            envelopeValidated: true,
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
    entry = { downloads: 0, likes: 0, ratingCount: 0, ratingSum: 0 };
    memoryMetrics.set(pluginId, entry);
  }
  return entry;
}

/** Clears in-memory fallback metrics for isolated unit test runs. */
export function resetMemoryMetricsForTest() {
  memoryMetrics.clear();
  memoryLikesByActor.clear();
  memoryDownloadActors.clear();
  resetNeonMetricsCacheForTest();
}

async function queryPluginMetricsRows(resolved, statement, params = undefined) {
  try {
    return params
      ? await resolved.sql.query(statement, params)
      : await resolved.sql.query(statement);
  } catch (error) {
    // Auto-migrate legacy databases missing rating_count/rating_sum columns (Postgres 42703).
    if (error && typeof error === "object" && error.code === "42703") {
      await ensureNeonReviewsSchemaInitialized(resolved);
      return params
        ? await resolved.sql.query(statement, params)
        : await resolved.sql.query(statement);
    }
    throw error;
  }
}

async function loadCachedNeonMetricsMap(resolved, options) {
  const { connectionKey } = resolved;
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
    const rows = await queryPluginMetricsRows(
      resolved,
      `SELECT plugin_id, downloads, likes, rating_count, rating_sum FROM plugin_metrics`,
    );
    const out = {};
    for (const row of rows ?? []) {
      out[String(row.plugin_id)] = normalizeMetricCounts(row);
    }
    const frozenOut = freezeMetricsMap(out);
    if ((neonMetricsCacheEpochs.get(connectionKey) ?? 0) === currentEpoch) {
      setNeonMetricsMapCacheEntry(connectionKey, {
        metrics: frozenOut,
        expiresAtMs: Date.now() + PLUGIN_METRICS_CACHE_TTL_MS,
      });
    }
    return frozenOut;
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

/** Loads aggregate download, like, and rating counts for a single plugin from Neon or memory fallback. */
export async function loadPluginMetrics(pluginId, options = {}) {
  if (typeof pluginId !== "string" || pluginId.trim().length === 0) {
    return normalizeMetricCounts(null);
  }
  const normalizedId = pluginId.trim();
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const entry = memoryMetrics.get(normalizedId);
    return normalizeMetricCounts(entry);
  }

  if (resolved.connectionKey !== "injected") {
    const metricsMap = await loadCachedNeonMetricsMap(resolved, options);
    const entry = Object.hasOwn(metricsMap, normalizedId) ? metricsMap[normalizedId] : null;
    return normalizeMetricCounts(entry);
  }

  await ensureNeonStoreInitialized(options);
  const rows = await queryPluginMetricsRows(
    resolved,
    `SELECT downloads, likes, rating_count, rating_sum FROM plugin_metrics WHERE plugin_id = $1`,
    [normalizedId],
  );
  return normalizeMetricCounts(rows?.[0] ?? null);
}

/** Loads aggregate download, like, and rating counts for all plugins from Neon or memory fallback. */
export async function loadPluginMetricsMap(options = {}) {
  const readonlyView = options?.readonly === true;
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const out = {};
    for (const [pluginId, counts] of memoryMetrics.entries()) {
      out[pluginId] = normalizeMetricCounts(counts);
    }
    return readonlyView ? freezeMetricsMap(out) : out;
  }

  const { connectionKey } = resolved;
  if (connectionKey !== "injected") {
    const cached = await loadCachedNeonMetricsMap(resolved, options);
    return readonlyView ? cached : cloneMetricsMap(cached);
  }

  await ensureNeonStoreInitialized(options);
  const rows = await queryPluginMetricsRows(
    resolved,
    `SELECT plugin_id, downloads, likes, rating_count, rating_sum FROM plugin_metrics`,
  );
  const out = {};
  for (const row of rows ?? []) {
    out[String(row.plugin_id)] = normalizeMetricCounts(row);
  }
  return readonlyView ? freezeMetricsMap(out) : out;
}

/** Loads plugin IDs liked by the specified actor key, optionally filtered to one plugin ID. */
export async function loadActorLikedPluginIds(actorKey, options = {}) {
  if (typeof actorKey !== "string" || actorKey.length === 0) return [];
  const normalizedPluginId =
    typeof options.pluginId === "string" && options.pluginId.trim().length > 0
      ? options.pluginId.trim()
      : "";
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const set = memoryLikesByActor.get(actorKey);
    if (!set) return [];
    if (normalizedPluginId) {
      return set.has(normalizedPluginId) ? [normalizedPluginId] : [];
    }
    return [...set];
  }

  await ensureNeonStoreInitialized(options);
  const rows = normalizedPluginId
    ? await resolved.sql.query(
        `SELECT plugin_id FROM plugin_like_actors WHERE plugin_id = $1 AND actor_key = $2 LIMIT 1`,
        [normalizedPluginId, actorKey],
      )
    : await resolved.sql.query(`SELECT plugin_id FROM plugin_like_actors WHERE actor_key = $1`, [
        actorKey,
      ]);
  return (rows ?? []).map((row) => String(row.plugin_id));
}

/** Increments a plugin's download count at most once per actor and plugin version. */
export async function recordPluginDownload({
  pluginId,
  actorKey = "",
  versionKey = "",
  env = process.env,
  sqlImpl = undefined,
}) {
  const normalizedActor = String(actorKey || "").trim();
  const normalizedVersion = String(versionKey || "").trim();
  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    const entry = getOrCreateMemoryMetric(pluginId);
    const dedupeKey = `${pluginId}\u0000${normalizedActor}\u0000${normalizedVersion}`;
    if (normalizedActor && memoryDownloadActors.has(dedupeKey)) {
      return { pluginId, downloads: entry.downloads, likes: entry.likes, counted: false };
    }
    if (normalizedActor) memoryDownloadActors.add(dedupeKey);
    entry.downloads += 1;
    return { pluginId, downloads: entry.downloads, likes: entry.likes, counted: true };
  }

  await ensureNeonStoreInitialized({ env, sqlImpl });
  let rows;
  if (!normalizedActor) {
    rows = await resolved.sql.query(
      `INSERT INTO plugin_metrics (plugin_id, downloads, likes, updated_at)
       VALUES ($1, 1, 0, NOW())
       ON CONFLICT (plugin_id) DO UPDATE SET
         downloads = plugin_metrics.downloads + 1,
         updated_at = NOW()
       RETURNING downloads, likes`,
      [pluginId],
    );
  } else {
    rows = await resolved.sql.query(
      `WITH claimed AS (
         INSERT INTO plugin_download_actors (plugin_id, actor_key, version_key)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING
         RETURNING 1
       ), upserted AS (
         INSERT INTO plugin_metrics (plugin_id, downloads, likes, updated_at)
         SELECT $1, 1, 0, NOW() FROM claimed
         ON CONFLICT (plugin_id) DO UPDATE SET
           downloads = plugin_metrics.downloads + 1,
           updated_at = NOW()
         RETURNING downloads, likes
       )
       SELECT downloads, likes, TRUE AS counted FROM upserted
       UNION ALL
       SELECT downloads, likes, FALSE AS counted FROM plugin_metrics
       WHERE plugin_id = $1 AND NOT EXISTS (SELECT 1 FROM claimed)
       LIMIT 1`,
      [pluginId, normalizedActor, normalizedVersion],
    );
  }
  const row = rows?.[0];
  invalidateNeonMetricsMapCacheForConnection(resolved.connectionKey);
  return {
    pluginId,
    downloads: Number(row?.downloads) || 0,
    likes: Number(row?.likes) || 0,
    counted: normalizedActor ? Boolean(row?.counted) : true,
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

function freezeMediaManifest(manifest) {
  if (manifest?.cover) {
    Object.freeze(manifest.cover);
  }
  if (Array.isArray(manifest?.screenshots)) {
    for (const item of manifest.screenshots) {
      Object.freeze(item);
    }
    Object.freeze(manifest.screenshots);
  }
  return Object.freeze(manifest);
}

function freezeMediaMap(mediaMap) {
  for (const manifest of Object.values(mediaMap)) {
    freezeMediaManifest(manifest);
  }
  return Object.freeze(mediaMap);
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
  await executeWriteBatch(sql, [
    {
      statement: `INSERT INTO plugin_media_blobs
       (storage_key, content_type, byte_size, width, height, sha256, bytes, owner_github_id)
     VALUES ($1, $2, $3, $4, $5, $6, decode($7, 'base64'), $8)
     ON CONFLICT (storage_key) DO NOTHING`,
      params: [storageKey, contentType, byteSize, width, height, sha256, bytesB64, ownerGithubId],
    },
    {
      statement: `INSERT INTO plugin_media_staging
       (media_id, owner_github_id, plugin_id, content_type, width, height, sha256, storage_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      params: [
        mediaId,
        ownerGithubId,
        normalizedPluginId,
        contentType,
        width,
        height,
        sha256,
        storageKey,
      ],
    },
  ]);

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

const RE_MEDIA_SHA256 = /^[a-f0-9]{64}$/;

/** Loads a hosted or staged plugin media image blob by mediaId. */
export async function loadPluginMediaBlob(mediaId, options = {}) {
  if (typeof mediaId !== "string" || !RE_MEDIA_ID.test(mediaId.trim())) {
    return null;
  }
  const normalizedId = mediaId.trim();
  const normalizedIfNoneMatchSha256 =
    typeof options.ifNoneMatchSha256 === "string" &&
    RE_MEDIA_SHA256.test(options.ifNoneMatchSha256.trim())
      ? options.ifNoneMatchSha256.trim()
      : null;
  const resolved = resolveSqlClient(options);

  if (!resolved) {
    const formatMemoryBlob = (blob) => {
      const byteSize = Number(blob.byteSize) || blob.bytes.length;
      if (normalizedIfNoneMatchSha256 !== null && blob.sha256 === normalizedIfNoneMatchSha256) {
        return {
          mediaId: normalizedId,
          contentType: blob.contentType,
          byteSize,
          width: blob.width,
          height: blob.height,
          sha256: blob.sha256,
          bytes: null,
          notModified: true,
        };
      }
      return {
        mediaId: normalizedId,
        contentType: blob.contentType,
        byteSize,
        width: blob.width,
        height: blob.height,
        sha256: blob.sha256,
        bytes: Buffer.from(blob.bytes),
        notModified: false,
      };
    };

    for (const manifest of memoryPluginMedia.values()) {
      const allItems = [
        ...(manifest.cover ? [manifest.cover] : []),
        ...(manifest.screenshots ?? []),
      ];
      const match = allItems.find((item) => item.mediaId === normalizedId);
      if (match && match.storageKey) {
        const blob = memoryMediaBlobs.get(match.storageKey);
        if (blob) {
          return formatMemoryBlob(blob);
        }
      }
    }
    const staged = memoryMediaStaging.get(normalizedId);
    if (staged) {
      const blob = memoryMediaBlobs.get(staged.storageKey);
      if (blob) {
        return formatMemoryBlob(blob);
      }
    }
    return null;
  }

  await ensureNeonMediaSchemaInitialized(resolved);
  const rows = await resolved.sql.query(
    `SELECT b.content_type, b.byte_size, b.width, b.height, b.sha256,
            CASE
              WHEN $2::text IS NOT NULL AND b.sha256 = $2 THEN NULL
              ELSE encode(b.bytes, 'base64')
            END AS bytes_b64
     FROM (
       SELECT 1 AS priority, m.storage_key
       FROM plugin_media m
       WHERE m.media_id = $1
       UNION ALL
       SELECT 2 AS priority, s.storage_key
       FROM plugin_media_staging s
       WHERE s.media_id = $1
       ORDER BY priority ASC
       LIMIT 1
     ) AS matched
     INNER JOIN plugin_media_blobs b ON b.storage_key = matched.storage_key`,
    [normalizedId, normalizedIfNoneMatchSha256],
  );
  const row = rows?.[0];
  if (!row) return null;

  const rowSha256 = String(row.sha256);
  if (
    normalizedIfNoneMatchSha256 !== null &&
    rowSha256 === normalizedIfNoneMatchSha256 &&
    row.bytes_b64 == null &&
    row.bytes == null
  ) {
    return {
      mediaId: normalizedId,
      contentType: String(row.content_type),
      byteSize: Number(row.byte_size) || 0,
      width: Number(row.width) || 0,
      height: Number(row.height) || 0,
      sha256: rowSha256,
      bytes: null,
      notModified: true,
    };
  }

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
    sha256: rowSha256,
    bytes,
    notModified: false,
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
    const grouped = freezeMediaMap(groupMediaRowsByPlugin(rows));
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
  const readonlyView = options?.readonly === true;
  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const out = {};
    for (const [pluginId, manifest] of memoryPluginMedia.entries()) {
      out[pluginId] = cloneMediaManifest(manifest);
    }
    return readonlyView ? freezeMediaMap(out) : out;
  }

  if (resolved.connectionKey !== "injected") {
    const cached = await loadCachedNeonMediaMap(resolved);
    return readonlyView ? cached : cloneMediaMap(cached);
  }

  await ensureNeonMediaSchemaInitialized(resolved);
  const rows = await resolved.sql.query(
    `SELECT media_id, plugin_id, kind, content_type, width, height, sha256, alt_text, sort_order
     FROM plugin_media
     ORDER BY plugin_id ASC, kind ASC, sort_order ASC, created_at ASC`,
  );
  const grouped = groupMediaRowsByPlugin(rows);
  return readonlyView ? freezeMediaMap(grouped) : grouped;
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

  const requestedMediaIds = [...new Set(requestedItems.map((item) => item.mediaId))];
  const [ownerOutcome, existingOutcome, stagedOutcome] = await Promise.allSettled([
    requireOwnership
      ? sql.query(`SELECT owner_github_id FROM plugin_visibility WHERE plugin_id = $1`, [
          normalizedId,
        ])
      : Promise.resolve(null),
    sql.query(
      `SELECT media_id, plugin_id, kind, content_type, width, height, sha256, alt_text, storage_key, sort_order
       FROM plugin_media
       WHERE plugin_id = $1
       ORDER BY kind ASC, sort_order ASC, created_at ASC`,
      [normalizedId],
    ),
    requestedMediaIds.length > 0
      ? sql.query(
          `SELECT media_id, owner_github_id, plugin_id, content_type, width, height, sha256, storage_key
           FROM plugin_media_staging
           WHERE media_id = ANY($1::text[]) AND owner_github_id = $2`,
          [requestedMediaIds, ownerGithubId],
        )
      : Promise.resolve([]),
  ]);

  if (requireOwnership) {
    if (ownerOutcome.status === "rejected") {
      throw ownerOutcome.reason;
    }
    const ownerRow = ownerOutcome.value?.[0];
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

  if (existingOutcome.status === "rejected") {
    throw existingOutcome.reason;
  }
  if (stagedOutcome.status === "rejected") {
    throw stagedOutcome.reason;
  }

  const existingRows = existingOutcome.value;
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

  const stagedById = new Map();
  for (const row of stagedOutcome.value ?? []) {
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

function generateReviewId() {
  return `rev_${randomBytes(12).toString("hex")}`;
}

function normalizeIsoTimestamp(value) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && value.length > 0) return value;
  return new Date().toISOString();
}

function mapReviewReplyRow(row) {
  if (!row || !row.reply_body) return null;
  return {
    reviewId: String(row.review_id),
    pluginId: String(row.plugin_id),
    authorGithubId: Number(row.reply_author_github_id) || 0,
    authorLogin: String(row.reply_author_login ?? ""),
    authorName: String(row.reply_author_name ?? ""),
    authorAvatarUrl: String(row.reply_author_avatar_url ?? ""),
    body: String(row.reply_body),
    createdAt: normalizeIsoTimestamp(row.reply_created_at),
    updatedAt: normalizeIsoTimestamp(row.reply_updated_at),
  };
}

function mapReviewRow(row) {
  const createdAt = normalizeIsoTimestamp(row.created_at);
  const updatedAt = normalizeIsoTimestamp(row.updated_at);
  const rawProvider = String(row.author_provider ?? "github");
  const authorProvider =
    rawProvider === "discord" || rawProvider === "google" ? rawProvider : "github";
  return {
    reviewId: String(row.review_id),
    pluginId: String(row.plugin_id),
    authorProvider,
    authorLogin: String(row.author_login),
    authorName: String(row.author_name ?? ""),
    authorAvatarUrl: String(row.author_avatar_url ?? ""),
    rating: Math.max(1, Math.min(5, Math.trunc(Number(row.rating) || 1))),
    body: String(row.body ?? ""),
    pluginVersion: String(row.plugin_version),
    cubismVersion:
      typeof row.cubism_version === "string" && row.cubism_version.trim().length > 0
        ? row.cubism_version.trim()
        : null,
    createdAt,
    updatedAt,
    edited: updatedAt !== createdAt,
    reply: mapReviewReplyRow(row),
  };
}

function createEmptyHistogram() {
  return { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
}

function buildReviewSummaryFromRecords(records) {
  const histogram = createEmptyHistogram();
  const pluginVersions = new Set();
  const cubismVersions = new Set();
  let ratingCount = 0;
  let ratingSum = 0;

  for (const record of records) {
    if (record.hidden) continue;
    const star = Math.max(1, Math.min(5, Math.trunc(Number(record.rating) || 0)));
    if (star >= 1 && star <= 5) {
      histogram[star] += 1;
      ratingCount += 1;
      ratingSum += star;
    }
    if (record.pluginVersion) pluginVersions.add(record.pluginVersion);
    if (record.cubismVersion) cubismVersions.add(record.cubismVersion);
  }

  return {
    ratingCount,
    ratingSum,
    ratingAverage: computeRatingAverage(ratingCount, ratingSum),
    histogram,
    availablePluginVersions: [...pluginVersions].sort((a, b) => b.localeCompare(a)),
    availableCubismVersions: [...cubismVersions].sort((a, b) => b.localeCompare(a)),
  };
}

async function ensureNeonReviewsSchemaInitialized(resolved) {
  const { sql, connectionKey } = resolved;
  const run = async () => {
    if (typeof sql.transaction === "function") {
      await sql.transaction((txn) => REVIEWS_SCHEMA_STATEMENTS.map((stmt) => txn.query(stmt)));
    } else {
      for (const stmt of REVIEWS_SCHEMA_STATEMENTS) {
        await sql.query(stmt);
      }
    }
  };
  if (connectionKey === "injected") {
    await run();
    return;
  }
  const existing = reviewsSchemaInitPromises.get(connectionKey);
  if (existing) {
    await existing;
    return;
  }
  const promise = run().catch((err) => {
    reviewsSchemaInitPromises.delete(connectionKey);
    throw err;
  });
  reviewsSchemaInitPromises.set(connectionKey, promise);
  await promise;
}

/** Clears in-memory fallback reviews and replies for isolated unit test runs. */
export function resetMemoryReviewsForTest() {
  memoryReviews.clear();
  memoryReviewReplies.clear();
  reviewsSchemaInitPromises.clear();
  neonReviewSummaryCache.clear();
  neonReviewSummaryInflight.clear();
  neonReviewSummaryCacheEpochs.clear();
  neonPluginOwnerCache.clear();
  neonPluginOwnerInflight.clear();
}

function pluginScopedCacheKey(connectionKey, pluginId) {
  return `${connectionKey}\0${pluginId}`;
}

function setBoundedMapEntry(map, key, value, maxEntries) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

function cloneReviewSummary(summary) {
  return {
    ratingCount: summary.ratingCount,
    ratingSum: summary.ratingSum,
    ratingAverage: summary.ratingAverage,
    histogram: { ...summary.histogram },
    availablePluginVersions: [...summary.availablePluginVersions],
    availableCubismVersions: [...summary.availableCubismVersions],
  };
}

function resolveReviewSummaryCacheTtlMs(options = {}) {
  const explicit = options.summaryCacheTtlMs;
  if (typeof explicit === "number" && Number.isFinite(explicit) && explicit >= 0) {
    return Math.trunc(explicit);
  }
  const rawEnv = options.env?.PLUGIN_REVIEW_SUMMARY_CACHE_TTL_MS;
  if (typeof rawEnv === "string" && rawEnv.trim().length > 0) {
    const parsed = Number.parseInt(rawEnv.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return PLUGIN_REVIEW_SUMMARY_CACHE_TTL_MS;
}

function invalidateNeonReviewSummaryCacheForPlugin(connectionKey, pluginId) {
  if (!connectionKey || connectionKey === "injected") return;
  const cacheKey = pluginScopedCacheKey(connectionKey, pluginId);
  neonReviewSummaryCache.delete(cacheKey);
  neonReviewSummaryInflight.delete(cacheKey);
  neonReviewSummaryCacheEpochs.set(cacheKey, (neonReviewSummaryCacheEpochs.get(cacheKey) ?? 0) + 1);
}

/** Resolves the verified GitHub owner ID for a plugin from Neon or bundled ownership claims. */
export async function loadPluginOwnerGithubId(pluginId, options = {}) {
  if (typeof pluginId !== "string" || pluginId.trim().length === 0) return null;
  const normalizedId = pluginId.trim();
  const resolved = resolveSqlClient(options);
  if (resolved) {
    const { sql, connectionKey } = resolved;
    const queryOwnerId = async () => {
      await ensureNeonStoreInitialized(options);
      const rows = await sql.query(
        `SELECT owner_github_id FROM plugin_visibility WHERE plugin_id = $1`,
        [normalizedId],
      );
      const row = rows?.[0];
      if (
        row &&
        Number.isSafeInteger(Number(row.owner_github_id)) &&
        Number(row.owner_github_id) > 0
      ) {
        return Number(row.owner_github_id);
      }
      return null;
    };

    if (connectionKey === "injected") {
      return await queryOwnerId();
    }

    const cacheKey = pluginScopedCacheKey(connectionKey, normalizedId);
    const currentVersion = getNeonOwnershipCacheVersion(connectionKey);
    const cached = neonPluginOwnerCache.get(cacheKey);
    if (
      cached !== undefined &&
      cached.version === currentVersion &&
      Date.now() < cached.expiresAtMs
    ) {
      return cached.ownerGithubId;
    }

    const inflight = neonPluginOwnerInflight.get(cacheKey);
    if (inflight !== undefined && inflight.version === currentVersion) {
      return await inflight.promise;
    }

    const fetchPromise = (async () => {
      const ownerGithubId = await queryOwnerId();
      if (getNeonOwnershipCacheVersion(connectionKey) === currentVersion) {
        setBoundedMapEntry(
          neonPluginOwnerCache,
          cacheKey,
          {
            ownerGithubId,
            version: currentVersion,
            expiresAtMs: Date.now() + PLUGIN_OWNER_CACHE_TTL_MS,
          },
          MAX_PLUGIN_OWNER_CACHE_ENTRIES,
        );
      }
      return ownerGithubId;
    })();

    const inflightEntry = { promise: fetchPromise, version: currentVersion };
    neonPluginOwnerInflight.set(cacheKey, inflightEntry);
    try {
      return await fetchPromise;
    } finally {
      if (neonPluginOwnerInflight.get(cacheKey) === inflightEntry) {
        neonPluginOwnerInflight.delete(cacheKey);
      }
    }
  }
  const ownershipFile = options.ownershipFile ?? defaultOwnershipFile();
  const bundledClaims = loadBundledOwnershipClaims(ownershipFile);
  const claim = Object.hasOwn(bundledClaims, normalizedId) ? bundledClaims[normalizedId] : null;
  return claim && Number.isSafeInteger(claim.ownerGithubId) && claim.ownerGithubId > 0
    ? claim.ownerGithubId
    : null;
}

function getMemoryPluginReviewRecords(pluginId) {
  const list = [];
  for (const record of memoryReviews.values()) {
    if (record.pluginId === pluginId && !record.hidden) {
      list.push(record);
    }
  }
  return list;
}

function materializeMemoryReview(record) {
  const replyRecord = memoryReviewReplies.get(record.reviewId) ?? null;
  return {
    reviewId: record.reviewId,
    pluginId: record.pluginId,
    authorProvider: record.authorProvider,
    authorLogin: record.authorLogin,
    authorName: record.authorName,
    authorAvatarUrl: record.authorAvatarUrl,
    rating: record.rating,
    body: record.body,
    pluginVersion: record.pluginVersion,
    cubismVersion: record.cubismVersion,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    edited: record.updatedAt !== record.createdAt,
    reply: replyRecord ? { ...replyRecord } : null,
  };
}

function normalizeVersionFacetArray(raw) {
  if (!Array.isArray(raw)) return [];
  const versions = new Set();
  for (const entry of raw) {
    if (typeof entry === "string" && entry.trim().length > 0) {
      versions.add(entry.trim());
    }
  }
  return [...versions].sort((a, b) => b.localeCompare(a));
}

async function queryPluginReviewSummary(sql, normalizedId) {
  const rows = await sql.query(
    `SELECT
       COUNT(*)::bigint AS rating_count,
       COALESCE(SUM(rating), 0)::bigint AS rating_sum,
       COUNT(*) FILTER (WHERE rating = 1)::bigint AS star_1,
       COUNT(*) FILTER (WHERE rating = 2)::bigint AS star_2,
       COUNT(*) FILTER (WHERE rating = 3)::bigint AS star_3,
       COUNT(*) FILTER (WHERE rating = 4)::bigint AS star_4,
       COUNT(*) FILTER (WHERE rating = 5)::bigint AS star_5,
       COALESCE(
         ARRAY_AGG(DISTINCT BTRIM(plugin_version))
           FILTER (WHERE plugin_version IS NOT NULL AND BTRIM(plugin_version) <> ''),
         ARRAY[]::text[]
       ) AS plugin_versions,
       COALESCE(
         ARRAY_AGG(DISTINCT BTRIM(cubism_version))
           FILTER (WHERE cubism_version IS NOT NULL AND BTRIM(cubism_version) <> ''),
         ARRAY[]::text[]
       ) AS cubism_versions
     FROM plugin_reviews
     WHERE plugin_id = $1 AND hidden = FALSE`,
    [normalizedId],
  );
  const row = rows?.[0] ?? {};
  const histogram = createEmptyHistogram();
  for (let star = 1; star <= 5; star += 1) {
    histogram[star] = Math.max(0, Number(row[`star_${star}`]) || 0);
  }
  const ratingCount = Math.max(0, Number(row.rating_count) || 0);
  const ratingSum = Math.max(0, Number(row.rating_sum) || 0);
  return {
    ratingCount,
    ratingSum,
    ratingAverage: computeRatingAverage(ratingCount, ratingSum),
    histogram,
    availablePluginVersions: normalizeVersionFacetArray(row.plugin_versions),
    availableCubismVersions: normalizeVersionFacetArray(row.cubism_versions),
  };
}

async function loadPluginReviewSummary(resolved, normalizedId, options = {}) {
  const { sql, connectionKey } = resolved;
  const ttlMs = resolveReviewSummaryCacheTtlMs(options);
  if (connectionKey === "injected" || ttlMs <= 0) {
    return await queryPluginReviewSummary(sql, normalizedId);
  }

  const cacheKey = pluginScopedCacheKey(connectionKey, normalizedId);
  const cached = neonReviewSummaryCache.get(cacheKey);
  if (cached !== undefined && Date.now() < cached.expiresAtMs) {
    return cloneReviewSummary(cached.summary);
  }

  const currentEpoch = neonReviewSummaryCacheEpochs.get(cacheKey) ?? 0;
  const inflight = neonReviewSummaryInflight.get(cacheKey);
  if (inflight !== undefined && inflight.epoch === currentEpoch) {
    return cloneReviewSummary(await inflight.promise);
  }

  const fetchPromise = (async () => {
    const summary = await queryPluginReviewSummary(sql, normalizedId);
    if ((neonReviewSummaryCacheEpochs.get(cacheKey) ?? 0) === currentEpoch) {
      setBoundedMapEntry(
        neonReviewSummaryCache,
        cacheKey,
        {
          summary,
          expiresAtMs: Date.now() + ttlMs,
        },
        MAX_PLUGIN_REVIEW_SUMMARY_CACHE_ENTRIES,
      );
    }
    return summary;
  })();

  const inflightEntry = { promise: fetchPromise, epoch: currentEpoch };
  neonReviewSummaryInflight.set(cacheKey, inflightEntry);
  try {
    return cloneReviewSummary(await fetchPromise);
  } finally {
    if (neonReviewSummaryInflight.get(cacheKey) === inflightEntry) {
      neonReviewSummaryInflight.delete(cacheKey);
    }
  }
}

/** Loads rating summary, star histogram, version facets, and paginated reviews for one plugin. */
export async function loadPluginReviewsPage({
  pluginId,
  page = 1,
  pageSize = 10,
  sort = "newest",
  rating = null,
  pluginVersion = null,
  cubismVersion = null,
  unreplied = false,
  viewerAuthorKey = null,
  summaryCacheTtlMs = undefined,
  env = process.env,
  sqlImpl = undefined,
} = {}) {
  const normalizedId = typeof pluginId === "string" ? pluginId.trim() : "";
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const safePageSize = Number.isInteger(pageSize) && pageSize > 0 ? Math.min(pageSize, 50) : 10;
  const safeRating = Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null;
  const safePluginVersion =
    typeof pluginVersion === "string" && pluginVersion.trim().length > 0
      ? pluginVersion.trim()
      : null;
  const safeCubismVersion =
    typeof cubismVersion === "string" && cubismVersion.trim().length > 0
      ? cubismVersion.trim()
      : null;
  const safeUnreplied = Boolean(unreplied);
  const safeSort = sort === "rating-desc" || sort === "rating-asc" ? sort : "newest";

  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    const allRecords = getMemoryPluginReviewRecords(normalizedId);
    const summary = buildReviewSummaryFromRecords(allRecords);
    const filtered = allRecords.filter((rec) => {
      if (safeRating !== null && rec.rating !== safeRating) return false;
      if (safePluginVersion !== null && rec.pluginVersion !== safePluginVersion) return false;
      if (safeCubismVersion !== null && rec.cubismVersion !== safeCubismVersion) return false;
      if (safeUnreplied && memoryReviewReplies.has(rec.reviewId)) return false;
      return true;
    });
    filtered.sort((a, b) => {
      if (safeSort === "rating-desc" && b.rating !== a.rating) return b.rating - a.rating;
      if (safeSort === "rating-asc" && a.rating !== b.rating) return a.rating - b.rating;
      const byUpdated = b.updatedAt.localeCompare(a.updatedAt);
      return byUpdated !== 0 ? byUpdated : b.reviewId.localeCompare(a.reviewId);
    });
    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
    const clampedPage = Math.min(safePage, totalPages);
    const offset = (clampedPage - 1) * safePageSize;
    const reviews = filtered.slice(offset, offset + safePageSize).map(materializeMemoryReview);
    const ownRecord = viewerAuthorKey
      ? (allRecords.find((rec) => rec.authorKey === viewerAuthorKey) ?? null)
      : null;
    return {
      summary,
      reviews,
      ownReview: ownRecord ? materializeMemoryReview(ownRecord) : null,
      pagination: {
        page: clampedPage,
        pageSize: safePageSize,
        totalItems,
        totalPages,
      },
    };
  }

  const { sql } = resolved;
  await ensureNeonReviewsSchemaInitialized(resolved);

  const hasFilters =
    safeRating !== null ||
    safePluginVersion !== null ||
    safeCubismVersion !== null ||
    safeUnreplied;

  const whereClauses = [`r.plugin_id = $1`, `r.hidden = FALSE`];
  const filterParams = [normalizedId];
  if (safeRating !== null) {
    filterParams.push(safeRating);
    whereClauses.push(`r.rating = $${filterParams.length}`);
  }
  if (safePluginVersion !== null) {
    filterParams.push(safePluginVersion);
    whereClauses.push(`r.plugin_version = $${filterParams.length}`);
  }
  if (safeCubismVersion !== null) {
    filterParams.push(safeCubismVersion);
    whereClauses.push(`r.cubism_version = $${filterParams.length}`);
  }
  if (safeUnreplied) {
    whereClauses.push(
      `NOT EXISTS (SELECT 1 FROM plugin_review_replies rr WHERE rr.review_id = r.review_id)`,
    );
  }
  const whereSql = whereClauses.join(" AND ");

  const orderBy =
    safeSort === "rating-desc"
      ? `r.rating DESC, r.updated_at DESC, r.review_id DESC`
      : safeSort === "rating-asc"
        ? `r.rating ASC, r.updated_at DESC, r.review_id DESC`
        : `r.updated_at DESC, r.review_id DESC`;

  const fetchReviewPageRows = (offset, includeTotalCount = false) =>
    sql.query(
      `SELECT
         r.review_id,
         r.plugin_id,
         r.author_provider,
         r.author_login,
         r.author_name,
         r.author_avatar_url,
         r.rating,
         r.body,
         r.plugin_version,
         r.cubism_version,
         r.created_at,
         r.updated_at,
         rr.author_github_id AS reply_author_github_id,
         rr.author_login AS reply_author_login,
         rr.author_name AS reply_author_name,
         rr.author_avatar_url AS reply_author_avatar_url,
         rr.body AS reply_body,
         rr.created_at AS reply_created_at,
         rr.updated_at AS reply_updated_at${
           includeTotalCount ? `,\n         COUNT(*) OVER()::bigint AS total_count` : ""
         }
       FROM plugin_reviews r
       LEFT JOIN plugin_review_replies rr ON rr.review_id = r.review_id
       WHERE ${whereSql}
       ORDER BY ${orderBy}
       LIMIT $${filterParams.length + 1} OFFSET $${filterParams.length + 2}`,
      [...filterParams, safePageSize, offset],
    );

  const optimisticOffset = (safePage - 1) * safePageSize;
  const [summary, initialReviewRows, ownRows] = await Promise.all([
    loadPluginReviewSummary(resolved, normalizedId, { env, summaryCacheTtlMs }),
    fetchReviewPageRows(optimisticOffset, hasFilters),
    viewerAuthorKey
      ? sql.query(
          `SELECT
             r.review_id,
             r.plugin_id,
             r.author_provider,
             r.author_login,
             r.author_name,
             r.author_avatar_url,
             r.rating,
             r.body,
             r.plugin_version,
             r.cubism_version,
             r.created_at,
             r.updated_at,
             rr.author_github_id AS reply_author_github_id,
             rr.author_login AS reply_author_login,
             rr.author_name AS reply_author_name,
             rr.author_avatar_url AS reply_author_avatar_url,
             rr.body AS reply_body,
             rr.created_at AS reply_created_at,
             rr.updated_at AS reply_updated_at
           FROM plugin_reviews r
           LEFT JOIN plugin_review_replies rr ON rr.review_id = r.review_id
           WHERE r.plugin_id = $1 AND r.author_key = $2 AND r.hidden = FALSE
           LIMIT 1`,
          [normalizedId, viewerAuthorKey],
        )
      : Promise.resolve(null),
  ]);

  let totalItems;
  if (!hasFilters) {
    totalItems = summary.ratingCount;
  } else if (Array.isArray(initialReviewRows) && initialReviewRows.length > 0) {
    totalItems = Math.max(initialReviewRows.length, Number(initialReviewRows[0]?.total_count) || 0);
  } else if (safePage === 1 || summary.ratingCount === 0) {
    totalItems = 0;
  } else {
    const fallbackCountRows = await sql.query(
      `SELECT COUNT(*)::bigint AS total FROM plugin_reviews r WHERE ${whereSql}`,
      filterParams,
    );
    totalItems = Math.max(0, Number(fallbackCountRows?.[0]?.total) || 0);
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const clampedPage = Math.min(safePage, totalPages);

  let reviewRows = initialReviewRows;
  if (clampedPage !== safePage && totalItems > 0) {
    const clampedOffset = (clampedPage - 1) * safePageSize;
    reviewRows = await fetchReviewPageRows(clampedOffset, false);
  }

  const ownReview = ownRows?.[0] ? mapReviewRow(ownRows[0]) : null;

  return {
    summary,
    reviews: (reviewRows ?? []).map(mapReviewRow),
    ownReview,
    pagination: {
      page: clampedPage,
      pageSize: safePageSize,
      totalItems,
      totalPages,
    },
  };
}

/** Creates or updates a single user's review for a plugin and atomically updates plugin_metrics. */
export async function upsertPluginReview({
  pluginId,
  authorKey,
  authorGithubId,
  authorProvider = "github",
  authorLogin,
  authorName = "",
  authorAvatarUrl = "",
  rating,
  body,
  pluginVersion,
  cubismVersion = null,
  env = process.env,
  sqlImpl = undefined,
}) {
  const normalizedId = String(pluginId).trim();
  const safeRating = Math.max(1, Math.min(5, Math.trunc(Number(rating))));
  const hasExplicitBody = typeof body === "string";
  const insertBody = hasExplicitBody ? body : "";
  const normalizedProvider =
    authorProvider === "discord" || authorProvider === "google" ? authorProvider : "github";
  const normalizedCubism =
    typeof cubismVersion === "string" && cubismVersion.trim().length > 0
      ? cubismVersion.trim()
      : null;

  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    const nowIso = new Date().toISOString();
    let existing = null;
    for (const rec of memoryReviews.values()) {
      if (rec.pluginId === normalizedId && rec.authorKey === authorKey) {
        existing = rec;
        break;
      }
    }
    const metricEntry = getOrCreateMemoryMetric(normalizedId);
    let record;
    if (existing) {
      const ratingDelta = safeRating - existing.rating;
      existing.rating = safeRating;
      if (hasExplicitBody) {
        existing.body = body;
      }
      existing.pluginVersion = pluginVersion;
      existing.cubismVersion = normalizedCubism;
      existing.authorLogin = authorLogin;
      existing.authorName = authorName;
      existing.authorAvatarUrl = authorAvatarUrl;
      existing.hidden = false;
      existing.updatedAt =
        nowIso === existing.createdAt ? new Date(Date.now() + 1).toISOString() : nowIso;
      metricEntry.ratingSum = Math.max(0, metricEntry.ratingSum + ratingDelta);
      record = existing;
    } else {
      const reviewId = generateReviewId();
      record = {
        reviewId,
        pluginId: normalizedId,
        authorKey,
        authorGithubId,
        authorProvider: normalizedProvider,
        authorLogin,
        authorName,
        authorAvatarUrl,
        rating: safeRating,
        body: insertBody,
        pluginVersion,
        cubismVersion: normalizedCubism,
        hidden: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      memoryReviews.set(reviewId, record);
      metricEntry.ratingCount += 1;
      metricEntry.ratingSum += safeRating;
    }
    const summary = buildReviewSummaryFromRecords(getMemoryPluginReviewRecords(normalizedId));
    return {
      review: materializeMemoryReview(record),
      summary,
      metrics: normalizeMetricCounts(metricEntry),
    };
  }

  const { sql, connectionKey } = resolved;
  await ensureNeonReviewsSchemaInitialized(resolved);

  const reviewId = generateReviewId();
  const rows = await sql.query(
    `WITH existing AS (
       SELECT rating, hidden
       FROM plugin_reviews
       WHERE plugin_id = $2 AND author_key = $3
     ),
     upserted AS (
       INSERT INTO plugin_reviews (
         review_id, plugin_id, author_key, author_github_id, author_provider,
         author_login, author_name, author_avatar_url, rating, body,
         plugin_version, cubism_version, hidden, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, FALSE, NOW(), NOW())
       ON CONFLICT (plugin_id, author_key) DO UPDATE SET
         author_github_id = EXCLUDED.author_github_id,
         author_provider = EXCLUDED.author_provider,
         author_login = EXCLUDED.author_login,
         author_name = EXCLUDED.author_name,
         author_avatar_url = EXCLUDED.author_avatar_url,
         rating = EXCLUDED.rating,
         body = CASE WHEN $13::boolean THEN EXCLUDED.body ELSE plugin_reviews.body END,
         plugin_version = EXCLUDED.plugin_version,
         cubism_version = EXCLUDED.cubism_version,
         hidden = FALSE,
         updated_at = NOW()
       RETURNING
         review_id, plugin_id, author_provider, author_login, author_name,
         author_avatar_url, rating, body, plugin_version, cubism_version,
         created_at, updated_at
     ),
     delta AS (
       SELECT
         CASE
           WHEN NOT EXISTS (SELECT 1 FROM existing) OR (SELECT hidden FROM existing) = TRUE THEN 1
           ELSE 0
         END AS count_delta,
         CASE
           WHEN NOT EXISTS (SELECT 1 FROM existing) OR (SELECT hidden FROM existing) = TRUE THEN $9::bigint
           ELSE ($9::bigint - (SELECT rating::bigint FROM existing))
         END AS sum_delta
     ),
     metrics_upserted AS (
       INSERT INTO plugin_metrics (plugin_id, downloads, likes, rating_count, rating_sum, updated_at)
       SELECT $2, 0, 0, GREATEST(0, delta.count_delta), GREATEST(0, delta.sum_delta), NOW()
       FROM delta
       ON CONFLICT (plugin_id) DO UPDATE SET
         rating_count = GREATEST(0, plugin_metrics.rating_count + (SELECT count_delta FROM delta)),
         rating_sum = GREATEST(0, plugin_metrics.rating_sum + (SELECT sum_delta FROM delta)),
         updated_at = NOW()
       RETURNING downloads, likes, rating_count, rating_sum
     )
     SELECT
       u.review_id,
       u.plugin_id,
       u.author_provider,
       u.author_login,
       u.author_name,
       u.author_avatar_url,
       u.rating,
       u.body,
       u.plugin_version,
       u.cubism_version,
       u.created_at,
       u.updated_at,
       rr.author_github_id AS reply_author_github_id,
       rr.author_login AS reply_author_login,
       rr.author_name AS reply_author_name,
       rr.author_avatar_url AS reply_author_avatar_url,
       rr.body AS reply_body,
       rr.created_at AS reply_created_at,
       rr.updated_at AS reply_updated_at,
       m.downloads,
       m.likes,
       m.rating_count,
       m.rating_sum
     FROM upserted u
     LEFT JOIN plugin_review_replies rr ON rr.review_id = u.review_id
     CROSS JOIN metrics_upserted m`,
    [
      reviewId,
      normalizedId,
      authorKey,
      authorGithubId,
      normalizedProvider,
      authorLogin,
      authorName,
      authorAvatarUrl,
      safeRating,
      insertBody,
      pluginVersion,
      normalizedCubism,
      hasExplicitBody,
    ],
  );

  invalidateNeonMetricsMapCacheForConnection(connectionKey);
  invalidateNeonReviewSummaryCacheForPlugin(connectionKey, normalizedId);
  const row = rows?.[0];
  const review = mapReviewRow(row);
  const metrics = normalizeMetricCounts(row);
  const summary = await loadPluginReviewSummary(resolved, normalizedId, { env });
  return { review, summary, metrics };
}

/** Deletes a user's own review for a plugin and atomically decrements plugin_metrics. */
export async function deletePluginReview({
  pluginId,
  authorKey,
  env = process.env,
  sqlImpl = undefined,
}) {
  const normalizedId = String(pluginId).trim();
  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    let target = null;
    for (const rec of memoryReviews.values()) {
      if (rec.pluginId === normalizedId && rec.authorKey === authorKey) {
        target = rec;
        break;
      }
    }
    const metricEntry = getOrCreateMemoryMetric(normalizedId);
    if (!target) {
      return {
        deleted: false,
        summary: buildReviewSummaryFromRecords(getMemoryPluginReviewRecords(normalizedId)),
        metrics: normalizeMetricCounts(metricEntry),
      };
    }
    memoryReviews.delete(target.reviewId);
    memoryReviewReplies.delete(target.reviewId);
    if (!target.hidden) {
      metricEntry.ratingCount = Math.max(0, metricEntry.ratingCount - 1);
      metricEntry.ratingSum = Math.max(0, metricEntry.ratingSum - target.rating);
    }
    return {
      deleted: true,
      summary: buildReviewSummaryFromRecords(getMemoryPluginReviewRecords(normalizedId)),
      metrics: normalizeMetricCounts(metricEntry),
    };
  }

  const { sql, connectionKey } = resolved;
  await ensureNeonReviewsSchemaInitialized(resolved);

  const rows = await sql.query(
    `WITH deleted AS (
       DELETE FROM plugin_reviews
       WHERE plugin_id = $1 AND author_key = $2
       RETURNING rating, hidden
     ),
     delta AS (
       SELECT
         CASE WHEN EXISTS (SELECT 1 FROM deleted WHERE hidden = FALSE) THEN -1 ELSE 0 END AS count_delta,
         CASE WHEN EXISTS (SELECT 1 FROM deleted WHERE hidden = FALSE) THEN -(SELECT rating::bigint FROM deleted LIMIT 1) ELSE 0 END AS sum_delta,
         EXISTS (SELECT 1 FROM deleted) AS was_deleted
     ),
     metrics_updated AS (
       INSERT INTO plugin_metrics (plugin_id, downloads, likes, rating_count, rating_sum, updated_at)
       VALUES ($1, 0, 0, 0, 0, NOW())
       ON CONFLICT (plugin_id) DO UPDATE SET
         rating_count = GREATEST(0, plugin_metrics.rating_count + (SELECT count_delta FROM delta)),
         rating_sum = GREATEST(0, plugin_metrics.rating_sum + (SELECT sum_delta FROM delta)),
         updated_at = NOW()
       RETURNING downloads, likes, rating_count, rating_sum
     )
     SELECT
       delta.was_deleted,
       m.downloads,
       m.likes,
       m.rating_count,
       m.rating_sum
     FROM delta, metrics_updated m`,
    [normalizedId, authorKey],
  );

  invalidateNeonMetricsMapCacheForConnection(connectionKey);
  invalidateNeonReviewSummaryCacheForPlugin(connectionKey, normalizedId);
  const row = rows?.[0];
  const deleted =
    row?.was_deleted === true || row?.was_deleted === "t" || row?.was_deleted === "true";
  const metrics = normalizeMetricCounts(row);
  const summary = await loadPluginReviewSummary(resolved, normalizedId, { env });
  return { deleted, summary, metrics };
}

/** Creates or updates the official maintainer reply for a specific review. */
export async function upsertPluginReviewReply({
  pluginId,
  reviewId,
  authorGithubId,
  authorLogin,
  authorName = "",
  authorAvatarUrl = "",
  body,
  env = process.env,
  sqlImpl = undefined,
}) {
  const normalizedPluginId = String(pluginId).trim();
  const normalizedReviewId = String(reviewId).trim();

  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    const targetReview = memoryReviews.get(normalizedReviewId);
    if (!targetReview || targetReview.pluginId !== normalizedPluginId || targetReview.hidden) {
      throw createCodedError("review_not_found", "Review was not found for this plugin.");
    }
    const existing = memoryReviewReplies.get(normalizedReviewId);
    const nowIso = new Date().toISOString();
    const reply = {
      reviewId: normalizedReviewId,
      pluginId: normalizedPluginId,
      authorGithubId,
      authorLogin,
      authorName,
      authorAvatarUrl,
      body,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt:
        existing && existing.createdAt === nowIso ? new Date(Date.now() + 1).toISOString() : nowIso,
    };
    memoryReviewReplies.set(normalizedReviewId, reply);
    return { ...reply };
  }

  const { sql } = resolved;
  await ensureNeonReviewsSchemaInitialized(resolved);

  const rows = await sql.query(
    `WITH target_review AS (
       SELECT review_id, plugin_id
       FROM plugin_reviews
       WHERE review_id = $1 AND plugin_id = $2 AND hidden = FALSE
     )
     INSERT INTO plugin_review_replies (
       review_id, plugin_id, author_github_id, author_login, author_name,
       author_avatar_url, body, created_at, updated_at
     )
     SELECT
       target_review.review_id,
       target_review.plugin_id,
       $3, $4, $5, $6, $7, NOW(), NOW()
     FROM target_review
     ON CONFLICT (review_id) DO UPDATE SET
       author_github_id = EXCLUDED.author_github_id,
       author_login = EXCLUDED.author_login,
       author_name = EXCLUDED.author_name,
       author_avatar_url = EXCLUDED.author_avatar_url,
       body = EXCLUDED.body,
       updated_at = NOW()
     RETURNING
       review_id, plugin_id,
       author_github_id AS reply_author_github_id,
       author_login AS reply_author_login,
       author_name AS reply_author_name,
       author_avatar_url AS reply_author_avatar_url,
       body AS reply_body,
       created_at AS reply_created_at,
       updated_at AS reply_updated_at`,
    [
      normalizedReviewId,
      normalizedPluginId,
      authorGithubId,
      authorLogin,
      authorName,
      authorAvatarUrl,
      body,
    ],
  );
  if (!rows?.[0]) {
    throw createCodedError("review_not_found", "Review was not found for this plugin.");
  }
  return mapReviewReplyRow(rows[0]);
}

/** Deletes the official maintainer reply for a specific review. */
export async function deletePluginReviewReply({
  pluginId,
  reviewId,
  env = process.env,
  sqlImpl = undefined,
}) {
  const normalizedPluginId = String(pluginId).trim();
  const normalizedReviewId = String(reviewId).trim();
  const resolved = resolveSqlClient({ env, sqlImpl });
  if (!resolved) {
    const existing = memoryReviewReplies.get(normalizedReviewId);
    if (!existing || existing.pluginId !== normalizedPluginId) {
      return { deleted: false };
    }
    memoryReviewReplies.delete(normalizedReviewId);
    return { deleted: true };
  }

  const { sql } = resolved;
  await ensureNeonReviewsSchemaInitialized(resolved);

  const rows = await sql.query(
    `DELETE FROM plugin_review_replies
     WHERE review_id = $1 AND plugin_id = $2
     RETURNING review_id`,
    [normalizedReviewId, normalizedPluginId],
  );
  return { deleted: Boolean(rows?.[0]) };
}

/**
 * Batch-aggregates visible review counts, unreplied review counts, and latest review timestamps
 * scoped strictly to the provided plugin IDs from Neon or the in-memory fallback store.
 */
export async function loadPluginReviewStatsMap(pluginIds, options = {}) {
  const normalizedIds = [];
  const seen = new Set();
  if (Array.isArray(pluginIds)) {
    for (const rawId of pluginIds) {
      if (typeof rawId !== "string") continue;
      const trimmed = rawId.trim();
      if (trimmed.length === 0 || seen.has(trimmed)) continue;
      seen.add(trimmed);
      normalizedIds.push(trimmed);
    }
  }
  if (normalizedIds.length === 0) {
    return {};
  }

  const resolved = resolveSqlClient(options);
  if (!resolved) {
    const out = {};
    for (const record of memoryReviews.values()) {
      if (record.hidden || !seen.has(record.pluginId)) continue;
      let entry = out[record.pluginId];
      if (!entry) {
        entry = {
          reviewCount: 0,
          unrepliedReviewCount: 0,
          latestReviewAt: null,
        };
        out[record.pluginId] = entry;
      }
      entry.reviewCount += 1;
      if (!memoryReviewReplies.has(record.reviewId)) {
        entry.unrepliedReviewCount += 1;
      }
      const updatedAt = normalizeUpdatedAt(record.updatedAt);
      if (updatedAt && (!entry.latestReviewAt || updatedAt > entry.latestReviewAt)) {
        entry.latestReviewAt = updatedAt;
      }
    }
    return out;
  }

  const { sql } = resolved;
  await ensureNeonReviewsSchemaInitialized(resolved);

  const rows = await sql.query(
    `SELECT
       r.plugin_id,
       COUNT(*)::bigint AS review_count,
       COUNT(*) FILTER (WHERE rr.review_id IS NULL)::bigint AS unreplied_review_count,
       MAX(r.updated_at) AS latest_review_at
     FROM plugin_reviews r
     LEFT JOIN plugin_review_replies rr
       ON rr.review_id = r.review_id
      AND rr.plugin_id = r.plugin_id
     WHERE r.plugin_id = ANY($1::text[])
       AND r.hidden = FALSE
     GROUP BY r.plugin_id`,
    [normalizedIds],
  );

  const out = {};
  for (const row of rows ?? []) {
    const pluginId = String(row.plugin_id);
    out[pluginId] = {
      reviewCount: Math.max(0, Number(row.review_count) || 0),
      unrepliedReviewCount: Math.max(0, Number(row.unreplied_review_count) || 0),
      latestReviewAt: normalizeUpdatedAt(row.latest_review_at),
    };
  }
  return out;
}

/**
 * Loads an author's owned plugins, visibility flags, aggregate metrics, media manifests,
 * and review stats in a single author-scoped CTE/JOIN query against Neon Postgres.
 * Returns null when Neon is not configured so callers can fall back to in-memory stores.
 */
export async function loadAuthorDashboardData(ownerGithubId, options = {}) {
  if (!Number.isSafeInteger(ownerGithubId) || ownerGithubId <= 0) {
    throw new Error("ownerGithubId must be a positive integer.");
  }
  const resolved = resolveSqlClient(options);
  if (!resolved) return null;

  await ensureNeonStoreInitialized(options);
  await Promise.all([
    ensureNeonMediaSchemaInitialized(resolved),
    ensureNeonReviewsSchemaInitialized(resolved),
  ]);

  const rows = await resolved.sql.query(
    `WITH author_plugins AS (
       SELECT
         plugin_id,
         slug,
         owner_github_id,
         owner_login,
         repo_id,
         repository,
         claimed_at,
         hidden
       FROM plugin_visibility
       WHERE owner_github_id = $1
     ),
     author_media AS (
       SELECT
         m.plugin_id,
         json_agg(
           json_build_object(
             'media_id', m.media_id,
             'plugin_id', m.plugin_id,
             'kind', m.kind,
             'content_type', m.content_type,
             'width', m.width,
             'height', m.height,
             'sha256', m.sha256,
             'alt_text', m.alt_text,
             'sort_order', m.sort_order
           )
           ORDER BY m.kind ASC, m.sort_order ASC, m.created_at ASC
         ) AS media_items
       FROM plugin_media m
       INNER JOIN author_plugins ap ON ap.plugin_id = m.plugin_id
       GROUP BY m.plugin_id
     ),
     author_reviews AS (
       SELECT
         r.plugin_id,
         COUNT(*)::bigint AS review_count,
         COUNT(*) FILTER (WHERE rr.review_id IS NULL)::bigint AS unreplied_review_count,
         MAX(r.updated_at) AS latest_review_at
       FROM plugin_reviews r
       INNER JOIN author_plugins ap ON ap.plugin_id = r.plugin_id
       LEFT JOIN plugin_review_replies rr
         ON rr.review_id = r.review_id
        AND rr.plugin_id = r.plugin_id
       WHERE r.hidden = FALSE
       GROUP BY r.plugin_id
     )
     SELECT
       ap.plugin_id,
       ap.slug,
       ap.owner_github_id,
       ap.owner_login,
       ap.repo_id,
       ap.repository,
       ap.claimed_at,
       ap.hidden,
       COALESCE(pm.downloads, 0)::bigint AS downloads,
       COALESCE(pm.likes, 0)::bigint AS likes,
       COALESCE(pm.rating_count, 0)::bigint AS rating_count,
       COALESCE(pm.rating_sum, 0)::bigint AS rating_sum,
       COALESCE(am.media_items, '[]'::json) AS media_items,
       COALESCE(ar.review_count, 0)::bigint AS review_count,
       COALESCE(ar.unreplied_review_count, 0)::bigint AS unreplied_review_count,
       ar.latest_review_at
     FROM author_plugins ap
     LEFT JOIN plugin_metrics pm ON pm.plugin_id = ap.plugin_id
     LEFT JOIN author_media am ON am.plugin_id = ap.plugin_id
     LEFT JOIN author_reviews ar ON ar.plugin_id = ap.plugin_id
     ORDER BY ap.plugin_id ASC`,
    [ownerGithubId],
  );

  const claims = {};
  const mediaMap = {};
  const metricsMap = {};
  const reviewStatsMap = {};

  for (const row of rows ?? []) {
    const pluginId = String(row.plugin_id);
    const claimedAt =
      row.claimed_at instanceof Date
        ? `${row.claimed_at.toISOString().slice(0, 19)}Z`
        : String(row.claimed_at);
    claims[pluginId] = {
      slug: String(row.slug),
      ownerGithubId: Number(row.owner_github_id),
      ownerLogin: String(row.owner_login),
      repoId: Number(row.repo_id),
      repository: String(row.repository),
      claimedAt,
      ...(row.hidden === true ? { hidden: true } : {}),
    };

    metricsMap[pluginId] = normalizeMetricCounts(row);

    let rawMediaItems = [];
    if (Array.isArray(row.media_items)) {
      rawMediaItems = row.media_items;
    } else if (typeof row.media_items === "string" && row.media_items.trim().length > 0) {
      try {
        const parsed = JSON.parse(row.media_items);
        if (Array.isArray(parsed)) rawMediaItems = parsed;
      } catch {
        rawMediaItems = [];
      }
    }
    const manifest = { cover: null, screenshots: [] };
    for (const itemRow of rawMediaItems) {
      if (!itemRow || typeof itemRow !== "object") continue;
      const item = mapMediaRow(itemRow);
      if (item.kind === "cover") {
        if (!manifest.cover) manifest.cover = item;
      } else {
        manifest.screenshots.push(item);
      }
    }
    mediaMap[pluginId] = manifest;

    reviewStatsMap[pluginId] = {
      reviewCount: Math.max(0, Number(row.review_count) || 0),
      unrepliedReviewCount: Math.max(0, Number(row.unreplied_review_count) || 0),
      latestReviewAt: normalizeUpdatedAt(row.latest_review_at),
    };
  }

  return {
    claims,
    mediaMap,
    metricsMap,
    reviewStatsMap,
  };
}

function normalizeAuthorProfileRow(row) {
  if (!row || typeof row !== "object") return null;
  const provider =
    row.provider === "discord" || row.provider === "google" ? row.provider : "github";
  return {
    actorKey: String(row.actor_key ?? ""),
    provider,
    providerUserId: Number(row.provider_user_id) || 0,
    login: String(row.login ?? ""),
    nickname: String(row.nickname ?? ""),
    website: String(row.website ?? ""),
    email: String(row.email ?? ""),
    updatedAt: normalizeUpdatedAt(row.updated_at),
  };
}

async function ensureAuthorProfilesSchema(connectionKey, sql) {
  if (connectionKey === "injected") {
    for (const stmt of AUTHOR_PROFILES_SCHEMA_STATEMENTS) {
      await sql.query(stmt);
    }
    return;
  }
  let initPromise = authorProfilesSchemaInitPromises.get(connectionKey);
  if (!initPromise) {
    initPromise = (async () => {
      for (const stmt of AUTHOR_PROFILES_SCHEMA_STATEMENTS) {
        await sql.query(stmt);
      }
    })().catch((err) => {
      authorProfilesSchemaInitPromises.delete(connectionKey);
      throw err;
    });
    authorProfilesSchemaInitPromises.set(connectionKey, initPromise);
  }
  await initPromise;
}

function setAuthorProfilesCacheEntry(connectionKey, entry) {
  if (authorProfilesCache.has(connectionKey)) {
    authorProfilesCache.delete(connectionKey);
  } else if (authorProfilesCache.size >= MAX_AUTHOR_PROFILES_CACHE_ENTRIES) {
    const oldestKey = authorProfilesCache.keys().next().value;
    if (oldestKey !== undefined) {
      authorProfilesCache.delete(oldestKey);
    }
  }
  authorProfilesCache.set(connectionKey, entry);
}

function invalidateAuthorProfilesCache(connectionKey) {
  if (connectionKey) {
    if (connectionKey === "injected") return;
    authorProfilesCache.delete(connectionKey);
    authorProfilesInflight.delete(connectionKey);
    authorProfilesCacheEpochs.set(
      connectionKey,
      (authorProfilesCacheEpochs.get(connectionKey) ?? 0) + 1,
    );
  } else {
    authorProfilesCache.clear();
    authorProfilesInflight.clear();
    for (const key of authorProfilesCacheEpochs.keys()) {
      authorProfilesCacheEpochs.set(key, (authorProfilesCacheEpochs.get(key) ?? 0) + 1);
    }
  }
}

/** Clears in-memory author profile records for isolated unit tests. */
export function resetAuthorProfilesMemoryForTest() {
  memoryAuthorProfilesByActor.clear();
  authorProfilesCache.clear();
  authorProfilesInflight.clear();
  authorProfilesCacheEpochs.clear();
  authorProfilesSchemaInitPromises.clear();
}

async function loadCachedAuthorProfilesSnapshot(client) {
  const { connectionKey } = client;
  const cached = authorProfilesCache.get(connectionKey);
  if (cached !== undefined && Date.now() < cached.expiresAt) {
    return cached;
  }

  const currentEpoch = authorProfilesCacheEpochs.get(connectionKey) ?? 0;
  const inflight = authorProfilesInflight.get(connectionKey);
  if (inflight !== undefined && inflight.epoch === currentEpoch) {
    return await inflight.promise;
  }

  const fetchPromise = (async () => {
    await ensureAuthorProfilesSchema(connectionKey, client.sql);
    const rows = await client.sql.query(
      `SELECT actor_key, provider, provider_user_id, login, nickname, website, email, updated_at
         FROM author_profiles
        ORDER BY updated_at ASC`,
    );

    const byActor = new Map();
    const byLogin = {};
    for (const row of rows ?? []) {
      const record = normalizeAuthorProfileRow(row);
      if (!record) continue;
      const frozenRecord = Object.freeze(record);
      if (frozenRecord.actorKey) {
        byActor.set(frozenRecord.actorKey, frozenRecord);
      }
      const loginKey = frozenRecord.login.trim().toLowerCase();
      if (loginKey) {
        byLogin[loginKey] = frozenRecord;
      }
    }

    const snapshot = {
      byActor,
      byLogin: Object.freeze(byLogin),
      expiresAt: Date.now() + AUTHOR_PROFILES_CACHE_TTL_MS,
    };
    if ((authorProfilesCacheEpochs.get(connectionKey) ?? 0) === currentEpoch) {
      setAuthorProfilesCacheEntry(connectionKey, snapshot);
    }
    return snapshot;
  })();

  const inflightEntry = { promise: fetchPromise, epoch: currentEpoch };
  authorProfilesInflight.set(connectionKey, inflightEntry);
  try {
    return await fetchPromise;
  } finally {
    if (authorProfilesInflight.get(connectionKey) === inflightEntry) {
      authorProfilesInflight.delete(connectionKey);
    }
  }
}

/** Loads one author profile by actor key, falling back to in-memory storage when Neon is unconfigured. */
export async function loadAuthorProfile({ actorKey, env = process.env, sqlImpl } = {}) {
  const safeActorKey = typeof actorKey === "string" ? actorKey.trim() : "";
  if (!safeActorKey) return null;

  const client = resolveSqlClient({ env, sqlImpl });
  if (!client) {
    return memoryAuthorProfilesByActor.get(safeActorKey) ?? null;
  }

  if (client.connectionKey !== "injected") {
    const snapshot = await loadCachedAuthorProfilesSnapshot(client);
    return snapshot.byActor.get(safeActorKey) ?? null;
  }

  await ensureAuthorProfilesSchema(client.connectionKey, client.sql);
  const rows = await client.sql.query(
    `SELECT actor_key, provider, provider_user_id, login, nickname, website, email, updated_at
       FROM author_profiles
      WHERE actor_key = $1
      LIMIT 1`,
    [safeActorKey],
  );
  return normalizeAuthorProfileRow(rows?.[0] ?? null);
}

/** Loads all author profiles indexed by lowercase login for card and publisher page rendering. */
export async function loadAuthorProfilesMap(options = {}) {
  const client = resolveSqlClient(options);
  if (!client) {
    const result = {};
    for (const record of memoryAuthorProfilesByActor.values()) {
      const loginKey = record.login.trim().toLowerCase();
      if (loginKey) result[loginKey] = { ...record };
    }
    return result;
  }

  if (client.connectionKey !== "injected") {
    const snapshot = await loadCachedAuthorProfilesSnapshot(client);
    return snapshot.byLogin;
  }

  await ensureAuthorProfilesSchema(client.connectionKey, client.sql);
  const rows = await client.sql.query(
    `SELECT actor_key, provider, provider_user_id, login, nickname, website, email, updated_at
       FROM author_profiles
      ORDER BY updated_at ASC`,
  );

  const map = {};
  for (const row of rows ?? []) {
    const record = normalizeAuthorProfileRow(row);
    if (!record) continue;
    const loginKey = record.login.trim().toLowerCase();
    if (loginKey) {
      map[loginKey] = record;
    }
  }
  return map;
}

/** Upserts one author's editable profile fields (nickname, website, email). */
export async function upsertAuthorProfile({
  actorKey,
  provider = "github",
  providerUserId,
  login,
  nickname = "",
  website = "",
  email = "",
  env = process.env,
  sqlImpl,
}) {
  const safeActorKey = String(actorKey ?? "").trim();
  const safeProvider = provider === "discord" || provider === "google" ? provider : "github";
  const safeUserId = Number(providerUserId) || 0;
  const safeLogin = String(login ?? "").trim();
  const safeNickname = String(nickname ?? "").trim();
  const safeWebsite = String(website ?? "").trim();
  const safeEmail = String(email ?? "").trim();
  const nowIso = new Date().toISOString();

  const client = resolveSqlClient({ env, sqlImpl });
  if (!client) {
    const record = {
      actorKey: safeActorKey,
      provider: safeProvider,
      providerUserId: safeUserId,
      login: safeLogin,
      nickname: safeNickname,
      website: safeWebsite,
      email: safeEmail,
      updatedAt: nowIso,
    };
    memoryAuthorProfilesByActor.set(safeActorKey, record);
    return record;
  }

  await ensureAuthorProfilesSchema(client.connectionKey, client.sql);
  const rows = await client.sql.query(
    `INSERT INTO author_profiles (
       actor_key, provider, provider_user_id, login, nickname, website, email, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
     ON CONFLICT (actor_key) DO UPDATE SET
       login = EXCLUDED.login,
       nickname = EXCLUDED.nickname,
       website = EXCLUDED.website,
       email = EXCLUDED.email,
       updated_at = NOW()
     RETURNING actor_key, provider, provider_user_id, login, nickname, website, email, updated_at`,
    [safeActorKey, safeProvider, safeUserId, safeLogin, safeNickname, safeWebsite, safeEmail],
  );
  invalidateAuthorProfilesCache(client.connectionKey);
  return normalizeAuthorProfileRow(rows?.[0] ?? null);
}
