import { createHash } from "node:crypto";
import { deploymentBasePath } from "./base-path.mjs";
import { defaultProductionDir } from "./catalog-v2/catalog.mjs";
import { CATALOG_CACHE_CONTROL, loadVerifiedCurrentGeneration } from "./catalog-v2/http.mjs";
import { loadPluginChangelogs as loadPluginChangelogsFromStorage } from "./catalog-v2/changelog.mjs";
import { loadPluginReadmes as loadPluginReadmesFromStorage } from "./catalog-v2/readme.mjs";
import {
  computeVerifiedGenerationFingerprint,
  defaultOwnershipFile,
  defaultTrustedKeysFile,
  loadBundledOwnershipClaims,
} from "./catalog-v2/storage-files.mjs";
import {
  SYSTEM_PERMISSION_NAMESPACES,
  buildCompactPermissionSummary,
  type DirectoryPermissionSummary,
  type SystemPermissionNamespace,
} from "./permissions/taxonomy.mjs";
import {
  CATALOG_LOCALES,
  DIRECTORY_PAGE_SIZE,
  DIRECTORY_SORT_OPTIONS,
  buildDirectoryReturnHref,
  buildPaginationItems,
  buildPluginDetailHref,
  collectAvailableCategories,
  collectAvailableCubismVersions,
  collectAvailableTags,
  collectCategoryCounts,
  collectCubismMinorCounts,
  collectFacetTagCounts,
  collectTagCounts,
  comparePluginReleases,
  filterPlugins,
  formatFrameworkRequirement,
  formatPluginVersionLabel,
  frameworkFloorOf,
  normalizeCatalogLocale,
  normalizeDirectoryPage,
  normalizeDirectorySort,
  normalizePermissionAccessParam,
  normalizePermissionNamespaceParams,
  normalizeTurboismApiParam,
  paginateDirectoryItems,
  parseDirectoryReturnContext,
  projectCatalogToDirectory,
  resolveLocalizedPlugin,
  sanitizeDirectoryQueryString,
  selectRecommendedRelease,
  selectRelatedPlugins,
  sortPlugins,
  type CatalogLocale,
  type CategoryCountEntry,
  type CubismMinorCountEntry,
  type DirectoryPaginationResult,
  type DirectoryReturnContext,
  type DirectorySnapshot,
  type DirectorySortOption,
  type FilterPluginsOptions,
  type LocalizedPluginText,
  type PaginationItem,
  type PermissionAccessFilter,
  type PluginChannel,
  type PluginDependencyEntry,
  type PluginEntry,
  type PluginHostCompatibility,
  type PluginLocalizations,
  type PluginMediaItem,
  type PluginMediaManifest,
  type PluginPermissionEntry,
  type PluginRelationReason,
  type PluginReleaseEntry,
  type PluginRuntime,
  type PluginTrust,
  type RawCatalogV2,
  type RelatedPluginCandidate,
  type RelatedPluginMatch,
  type ReleaseComparisonResult,
  type SelectRelatedPluginsOptions,
  type SelectRelatedPluginsResult,
  type SortPluginsOptions,
  type TagCountEntry,
  type VerificationState,
} from "./directory-view.mjs";
import {
  type AuthorProfileRecord,
  type NeonStoreOptions,
  getNeonOwnershipCacheVersion,
  isNeonStoreConfigured,
  loadActorLikedPluginIds,
  loadAuthorProfilesMap,
  loadNeonOwnershipClaims,
  loadNeonSignedCatalog,
  loadPluginMediaMap,
  loadPluginMetricsMap,
  resolveNeonConnectionString,
} from "./storage/neon-store.mjs";
import { resolveAuthorDisplayName } from "./profile/author-profile.mjs";
import { computePublisherMetrics, type PublisherAggregateMetrics } from "./publisher-metrics.mjs";
import type { PluginMetricCounts } from "./metrics/client";
import { resolveReadOnlyActorKey } from "./metrics/http.mjs";
import { NO_STORE_CACHE } from "./http/v2-json.mjs";
import {
  fetchRemoteOwnershipRegistry,
  resolveSubmissionRuntimeConfig,
  withInstallationAccessToken,
} from "./submissions/github-client.mjs";
import {
  OFFICIAL_PUBLISHER_SLUG,
  buildNamespacedThirdPartySlug,
  buildPublisherProfilePath,
  resolvePluginPublicRoutePath,
  resolvePluginPublisherSlug,
} from "./submissions/slug-namespace.mjs";
import type { OwnershipClaim } from "./submissions/ownership.mjs";

export {
  CATALOG_LOCALES,
  DIRECTORY_PAGE_SIZE,
  DIRECTORY_SORT_OPTIONS,
  buildDirectoryReturnHref,
  buildPaginationItems,
  buildPluginDetailHref,
  collectAvailableCategories,
  collectAvailableCubismVersions,
  collectAvailableTags,
  collectCategoryCounts,
  collectCubismMinorCounts,
  collectFacetTagCounts,
  collectTagCounts,
  comparePluginReleases,
  filterPlugins,
  formatFrameworkRequirement,
  formatPluginVersionLabel,
  frameworkFloorOf,
  normalizeCatalogLocale,
  normalizeDirectoryPage,
  normalizeDirectorySort,
  normalizeTurboismApiParam,
  paginateDirectoryItems,
  parseDirectoryReturnContext,
  projectCatalogToDirectory,
  resolveLocalizedPlugin,
  sanitizeDirectoryQueryString,
  selectRecommendedRelease,
  selectRelatedPlugins,
  sortPlugins,
  type CatalogLocale,
  type CategoryCountEntry,
  type CubismMinorCountEntry,
  type DirectoryPaginationResult,
  type DirectoryReturnContext,
  type DirectorySnapshot,
  type DirectorySortOption,
  type FilterPluginsOptions,
  type LocalizedPluginText,
  type PaginationItem,
  type PluginChannel,
  type PluginDependencyEntry,
  type PluginEntry,
  type PluginHostCompatibility,
  type PluginLocalizations,
  type PluginMediaItem,
  type PluginMediaManifest,
  type PluginPermissionEntry,
  type PluginRelationReason,
  type PluginReleaseEntry,
  type PluginRuntime,
  type PluginTrust,
  type RawCatalogV2,
  type RelatedPluginCandidate,
  type RelatedPluginMatch,
  type ReleaseComparisonResult,
  type SelectRelatedPluginsOptions,
  type SelectRelatedPluginsResult,
  type SortPluginsOptions,
  type TagCountEntry,
  type VerificationState,
};

export interface DirectoryStorageOptions {
  dir?: string;
  trustedKeysFile?: string;
  ownershipFile?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}

export const PLUGIN_VISIBILITY_CACHE_TAG = "plugin-visibility";

const MAX_SNAPSHOT_CACHE_ENTRIES = 8;
const MAX_LISTING_CACHE_ENTRIES = 8;
const MAX_NEON_OWNERSHIP_CACHE_ENTRIES = 8;
const LIVE_OWNERSHIP_CACHE_TTL_MS = 30_000;
const PUBLIC_DIRECTORY_PAGE_CACHE = "public, s-maxage=30, stale-while-revalidate=60";

interface CachedSnapshotEntry {
  fingerprint: string;
  snapshot: DirectorySnapshot;
}

export interface StaticDirectoryFacets {
  cubismMinorCounts: readonly CubismMinorCountEntry[];
  availableCubismVersions: readonly string[];
}

interface CachedListingProjectionEntry {
  snapshot: DirectorySnapshot;
  claims: Record<string, OwnershipClaim>;
  claimsFingerprint: string | null;
  mediaMap: Readonly<Record<string, Readonly<PluginMediaManifest>>>;
  mediaFingerprint: string | null;
  authorProfilesMap: Readonly<Record<string, AuthorProfileRecord>>;
  authorProfilesFingerprint: string | null;
  visibilityEpoch: number;
  listings: DirectoryListingEntry[];
  staticFacets: StaticDirectoryFacets;
}

interface CachedLiveOwnershipEntry {
  claims: Record<string, OwnershipClaim>;
  expiresAtMs: number;
}

interface CachedNeonOwnershipEntry extends CachedLiveOwnershipEntry {
  version: number;
}

interface InflightNeonOwnershipEntry {
  promise: Promise<Record<string, OwnershipClaim> | null>;
  epoch: number;
  version: number;
}

const snapshotCache = new Map<string, CachedSnapshotEntry>();
const liveSnapshotCache = new Map<string, DirectorySnapshot>();
const liveListingCache = new Map<string, CachedListingProjectionEntry>();
let liveOwnershipCache: CachedLiveOwnershipEntry | null = null;
const neonOwnershipCache = new Map<string, CachedNeonOwnershipEntry>();
const neonOwnershipInflight = new Map<string, InflightNeonOwnershipEntry>();
let neonOwnershipInvalidationEpoch = 0;
let localVisibilityOverrideEpoch = 0;
const localVisibilityOverrides = new Map<string, boolean>();

function resolveStoragePaths(storage?: DirectoryStorageOptions): {
  dir: string;
  trustedKeysFile: string;
  ownershipFile: string;
} {
  return {
    dir: storage?.dir ?? defaultProductionDir(),
    trustedKeysFile: storage?.trustedKeysFile ?? defaultTrustedKeysFile(),
    ownershipFile: storage?.ownershipFile ?? defaultOwnershipFile(),
  };
}

function mergeVisibilityOverrides(
  baseClaims: Record<string, OwnershipClaim>,
): Record<string, OwnershipClaim> {
  if (localVisibilityOverrides.size === 0) {
    return baseClaims;
  }
  const merged: Record<string, OwnershipClaim> = { ...baseClaims };
  for (const [pluginId, hidden] of localVisibilityOverrides.entries()) {
    const existing = merged[pluginId];
    if (!existing) continue;
    merged[pluginId] = hidden ? { ...existing, hidden: true } : { ...existing, hidden: false };
  }
  return merged;
}

function clearNeonOwnershipCache(): void {
  neonOwnershipCache.clear();
  neonOwnershipInflight.clear();
  neonOwnershipInvalidationEpoch += 1;
}

function setNeonOwnershipCacheEntry(connectionKey: string, entry: CachedNeonOwnershipEntry): void {
  if (neonOwnershipCache.has(connectionKey)) {
    neonOwnershipCache.delete(connectionKey);
  } else if (neonOwnershipCache.size >= MAX_NEON_OWNERSHIP_CACHE_ENTRIES) {
    const oldestKey = neonOwnershipCache.keys().next().value;
    if (oldestKey !== undefined) {
      neonOwnershipCache.delete(oldestKey);
    }
  }
  neonOwnershipCache.set(connectionKey, entry);
}

/** Clears the cached remote ownership registry so the next read fetches fresh state. */
export function invalidateLiveOwnershipCache(): void {
  liveOwnershipCache = null;
  clearNeonOwnershipCache();
  liveListingCache.clear();
}

/** Records an immediate in-process visibility change and drops stale remote ownership cache. */
export function applyLocalVisibilityOverride(pluginId: string, hidden: boolean): void {
  if (typeof pluginId !== "string" || pluginId.trim().length === 0) return;
  localVisibilityOverrides.set(pluginId.trim(), hidden);
  localVisibilityOverrideEpoch += 1;
  liveOwnershipCache = null;
  clearNeonOwnershipCache();
  liveListingCache.clear();
}

/** Clears all in-process visibility overrides and cached remote ownership data. */
export function resetLiveOwnershipStateForTest(): void {
  localVisibilityOverrides.clear();
  localVisibilityOverrideEpoch += 1;
  liveOwnershipCache = null;
  clearNeonOwnershipCache();
  liveListingCache.clear();
}

/** Clears the cached live directory snapshot so subsequent reads observe fresh catalog metadata. */
export function invalidateLiveDirectorySnapshotCache(): void {
  liveSnapshotCache.clear();
  liveListingCache.clear();
}

/** Clears the in-memory projected live directory snapshot cache for isolated tests. */
export function resetLiveDirectorySnapshotCacheForTest(): void {
  liveSnapshotCache.clear();
  liveListingCache.clear();
}

/**
 * Loads the freshest ownership claims from Neon Postgres when configured, otherwise
 * querying GitHub when submission bot credentials are present, falling back to disk.
 */
export async function loadLiveOwnershipClaims(
  storage?: DirectoryStorageOptions,
): Promise<Record<string, OwnershipClaim>> {
  const { ownershipFile, dir, trustedKeysFile } = resolveStoragePaths(storage);
  const env = storage?.env ?? process.env;

  if (isNeonStoreConfigured(env)) {
    const connectionKey = resolveNeonConnectionString(env);
    const currentVersion = getNeonOwnershipCacheVersion(connectionKey);
    const now = Date.now();
    const cachedNeon = neonOwnershipCache.get(connectionKey);
    if (
      cachedNeon !== undefined &&
      now < cachedNeon.expiresAtMs &&
      cachedNeon.version === currentVersion
    ) {
      return mergeVisibilityOverrides(cachedNeon.claims);
    }

    try {
      const startEpoch = neonOwnershipInvalidationEpoch;
      const existingInflight = neonOwnershipInflight.get(connectionKey);
      let neonClaims: Record<string, OwnershipClaim> | null;
      if (
        existingInflight !== undefined &&
        existingInflight.epoch === startEpoch &&
        existingInflight.version === currentVersion
      ) {
        neonClaims = await existingInflight.promise;
      } else {
        const fetchPromise = loadNeonOwnershipClaims({
          env,
          dir,
          trustedKeysFile,
          ownershipFile,
        });
        const inflightEntry: InflightNeonOwnershipEntry = {
          promise: fetchPromise,
          epoch: startEpoch,
          version: currentVersion,
        };
        neonOwnershipInflight.set(connectionKey, inflightEntry);
        try {
          neonClaims = await fetchPromise;
        } finally {
          if (neonOwnershipInflight.get(connectionKey) === inflightEntry) {
            neonOwnershipInflight.delete(connectionKey);
          }
        }
      }

      if (neonClaims !== null) {
        for (const [pluginId, expectedHidden] of localVisibilityOverrides.entries()) {
          const remoteHidden = Boolean(neonClaims[pluginId]?.hidden);
          if (remoteHidden === expectedHidden) {
            localVisibilityOverrides.delete(pluginId);
          }
        }
        if (
          neonOwnershipInvalidationEpoch === startEpoch &&
          getNeonOwnershipCacheVersion(connectionKey) === currentVersion
        ) {
          setNeonOwnershipCacheEntry(connectionKey, {
            claims: neonClaims,
            expiresAtMs: Date.now() + LIVE_OWNERSHIP_CACHE_TTL_MS,
            version: currentVersion,
          });
        }
        return mergeVisibilityOverrides(neonClaims);
      }
    } catch {
      // Fall through to GitHub or bundled ownership sidecar on transient DB error.
    }
  }

  const config = resolveSubmissionRuntimeConfig(env);

  if (config.submissionBotConfigured) {
    const now = Date.now();
    if (
      liveOwnershipCache !== null &&
      now < liveOwnershipCache.expiresAtMs &&
      !storage?.fetchImpl
    ) {
      return mergeVisibilityOverrides(liveOwnershipCache.claims);
    }
    try {
      const fetchImpl = storage?.fetchImpl ?? fetch;
      const remote = await withInstallationAccessToken({
        appId: config.githubSubmissionAppId,
        installationId: config.githubSubmissionInstallationId,
        privateKeyPem: config.githubSubmissionPrivateKeyPem,
        fetchImpl,
        run: (installationToken) =>
          fetchRemoteOwnershipRegistry({
            installationToken,
            directoryRepo: config.directoryRepo,
            baseBranch: config.directoryBaseBranch,
            fetchImpl,
          }),
      });
      for (const [pluginId, expectedHidden] of localVisibilityOverrides.entries()) {
        const remoteHidden = Boolean(remote.registry.claims[pluginId]?.hidden);
        if (remoteHidden === expectedHidden) {
          localVisibilityOverrides.delete(pluginId);
        }
      }
      if (!storage?.fetchImpl) {
        liveOwnershipCache = {
          claims: remote.registry.claims,
          expiresAtMs: now + LIVE_OWNERSHIP_CACHE_TTL_MS,
        };
      }
      return mergeVisibilityOverrides(remote.registry.claims);
    } catch {
      // Fall back to the bundled ownership sidecar when remote lookup fails.
    }
  }

  return mergeVisibilityOverrides(loadBundledOwnershipClaims(ownershipFile));
}

export function loadDirectorySnapshot(storage?: DirectoryStorageOptions): DirectorySnapshot {
  const { dir, trustedKeysFile } = resolveStoragePaths(storage);
  const cacheKey = `${dir}\0${trustedKeysFile}`;
  const fingerprint = computeVerifiedGenerationFingerprint(dir, trustedKeysFile);
  if (fingerprint !== null) {
    const cached = snapshotCache.get(cacheKey);
    if (cached !== undefined && cached.fingerprint === fingerprint) {
      return cached.snapshot;
    }
  }
  const verified = loadVerifiedCurrentGeneration(dir, trustedKeysFile);
  if (!verified.ok) {
    snapshotCache.delete(cacheKey);
    throw new Error(
      `Verified catalog generation unavailable (${verified.code}): ${verified.message}`,
    );
  }
  const snapshot = projectCatalogToDirectory(
    verified.catalog as RawCatalogV2,
    verified.generationId,
  );
  if (fingerprint !== null) {
    if (snapshotCache.size >= MAX_SNAPSHOT_CACHE_ENTRIES && !snapshotCache.has(cacheKey)) {
      const oldestKey = snapshotCache.keys().next().value;
      if (oldestKey !== undefined) snapshotCache.delete(oldestKey);
    }
    snapshotCache.set(cacheKey, { fingerprint, snapshot });
  }
  return snapshot;
}

export function getDirectoryPlugins(storage?: DirectoryStorageOptions): PluginEntry[] {
  const { ownershipFile } = resolveStoragePaths(storage);
  const claims = loadBundledOwnershipClaims(ownershipFile);
  return loadDirectorySnapshot(storage).plugins.filter(
    (plugin) => claims[plugin.id]?.hidden !== true,
  );
}

/**
 * The public directory list needs only the fields used by search and card
 * rendering. Keep the full signed release history on detail pages and APIs;
 * serializing it into every listing card bloats the HTML + React payload.
 */
export type DirectoryListingEntry = Pick<
  PluginEntry,
  | "id"
  | "slug"
  | "name"
  | "summary"
  | "localizations"
  | "trust"
  | "author"
  | "license"
  | "category"
  | "tags"
  | "latestVersion"
  | "channel"
  | "publishedAt"
  | "downloadUrl"
  | "turboismApi"
  | "requiresCubism"
  | "cubismVersions"
  | "recommendedVersion"
  | "recommendedChannel"
  | "recommendedDownloadUrl"
  | "frameworkFloor"
  | "runtime"
> & {
  routePath?: string;
  publisherSlug?: string;
  verifiedOwnerLogin?: string;
  authorAliases?: string[];
  compatibility?: PluginHostCompatibility[];
  permissionSummary?: DirectoryPermissionSummary;
  cover?: PluginMediaItem | null;
};

function resolveRecommendedReleasePermissions(
  plugin: Pick<PluginEntry, "releases" | "permissions">,
): readonly PluginPermissionEntry[] {
  const activeReleases = Array.isArray(plugin.releases)
    ? plugin.releases.filter((release) => release.status === "active")
    : [];
  const recommended = selectRecommendedRelease(activeReleases);
  return recommended?.permissions ?? plugin.permissions ?? [];
}

function collectListingCompatibility(plugin: PluginEntry): PluginHostCompatibility[] {
  const seen = new Set<string>();
  const compatibility: PluginHostCompatibility[] = [];
  for (const release of plugin.releases ?? []) {
    if (release.status !== "active") continue;
    const cubismVersions = release.requiresCubism ? [...release.cubismVersions] : [];
    const key = `${release.turboismApi}\0${release.requiresCubism ? "1" : "0"}\0${cubismVersions.join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    compatibility.push({
      turboismApi: release.turboismApi,
      requiresCubism: release.requiresCubism,
      cubismVersions,
    });
  }
  return compatibility;
}

function resolveCardAuthor(
  plugin: Pick<PluginEntry, "trust" | "author">,
  ownerLogin: string | null,
  authorProfilesMap?: Readonly<Record<string, AuthorProfileRecord>>,
): string {
  if (plugin.trust === "official" || authorProfilesMap === undefined) return plugin.author;
  const profile = ownerLogin ? authorProfilesMap[ownerLogin.toLowerCase()] : undefined;
  return resolveAuthorDisplayName({
    nickname: profile?.nickname,
    ownerLogin,
    fallbackAuthor: plugin.author,
  });
}

function mapDirectoryListingEntry(
  plugin: PluginEntry,
  claims: Record<string, OwnershipClaim>,
  mediaMap?: Readonly<Record<string, Readonly<PluginMediaManifest>>>,
  authorProfilesMap?: Readonly<Record<string, AuthorProfileRecord>>,
): DirectoryListingEntry {
  const ownerLogin = claims[plugin.id]?.ownerLogin?.trim() || null;
  const publisherSlug = resolvePluginPublisherSlug(plugin, ownerLogin);
  const resolvedAuthor = resolveCardAuthor(plugin, ownerLogin, authorProfilesMap);
  const manifestAuthor = typeof plugin.author === "string" ? plugin.author.trim() : "";
  const authorAliases =
    manifestAuthor && manifestAuthor.toLowerCase() !== resolvedAuthor.trim().toLowerCase()
      ? [manifestAuthor]
      : undefined;
  const media = mediaMap?.[plugin.id] ?? plugin.media;
  const cover = media?.cover ?? media?.screenshots?.[0] ?? null;
  return {
    id: plugin.id,
    slug: plugin.slug,
    routePath: resolvePluginPublicRoutePath(plugin, ownerLogin),
    ...(publisherSlug ? { publisherSlug } : {}),
    ...(plugin.trust !== "official" && ownerLogin ? { verifiedOwnerLogin: ownerLogin } : {}),
    name: plugin.name,
    summary: plugin.summary,
    localizations: plugin.localizations,
    trust: plugin.trust,
    author: resolvedAuthor,
    ...(authorAliases ? { authorAliases } : {}),
    license: plugin.license,
    category: plugin.category,
    tags: plugin.tags,
    latestVersion: plugin.latestVersion,
    channel: plugin.channel,
    publishedAt: plugin.publishedAt,
    downloadUrl: plugin.downloadUrl,
    turboismApi: plugin.turboismApi,
    requiresCubism: plugin.requiresCubism,
    cubismVersions: plugin.cubismVersions,
    compatibility: collectListingCompatibility(plugin),
    permissionSummary: buildCompactPermissionSummary(resolveRecommendedReleasePermissions(plugin)),
    recommendedVersion: plugin.recommendedVersion,
    recommendedChannel: plugin.recommendedChannel,
    recommendedDownloadUrl: plugin.recommendedDownloadUrl,
    frameworkFloor: plugin.frameworkFloor,
    runtime: plugin.runtime,
    ...(cover ? { cover } : {}),
  };
}

/** Loads the freshest verified directory snapshot, preferring Neon Postgres when configured. */
export async function loadLiveDirectorySnapshot(
  storage?: DirectoryStorageOptions,
): Promise<DirectorySnapshot> {
  const { dir, trustedKeysFile, ownershipFile } = resolveStoragePaths(storage);
  const env = storage?.env ?? process.env;
  if (isNeonStoreConfigured(env)) {
    try {
      const neonPair = await loadNeonSignedCatalog({
        env,
        dir,
        trustedKeysFile,
        ownershipFile,
      });
      if (neonPair !== null) {
        const sigDigest =
          typeof neonPair.sigSha256 === "string" && neonPair.sigSha256.length > 0
            ? neonPair.sigSha256
            : createHash("sha256").update(neonPair.sigBytes).digest("hex");
        const liveKey = `${neonPair.generationId}\0${neonPair.catalogVersion}\0${sigDigest}`;
        const cached = liveSnapshotCache.get(liveKey);
        if (cached !== undefined) {
          return cached;
        }
        const snapshot = projectCatalogToDirectory(neonPair.catalog, neonPair.generationId);
        if (
          liveSnapshotCache.size >= MAX_SNAPSHOT_CACHE_ENTRIES &&
          !liveSnapshotCache.has(liveKey)
        ) {
          const oldestKey = liveSnapshotCache.keys().next().value;
          if (oldestKey !== undefined) liveSnapshotCache.delete(oldestKey);
        }
        liveSnapshotCache.set(liveKey, snapshot);
        return snapshot;
      }
    } catch {
      // Fall back to the verified bundled snapshot on disk.
    }
  }
  return loadDirectorySnapshot(storage);
}

function fingerprintClaimsForListing(claims: Record<string, OwnershipClaim>): string {
  const keys = Object.keys(claims);
  if (keys.length === 0) return "";
  keys.sort();
  let out = "";
  for (let i = 0; i < keys.length; i += 1) {
    const id = keys[i];
    const claim = claims[id];
    const hidden = claim?.hidden === true ? "1" : "0";
    const owner = typeof claim?.ownerLogin === "string" ? claim.ownerLogin.trim() : "";
    out += `${id}\0${hidden}\0${owner}\n`;
  }
  return out;
}

function fingerprintMediaForListing(
  mediaMap: Readonly<Record<string, Readonly<PluginMediaManifest>>>,
): string {
  const keys = Object.keys(mediaMap);
  if (keys.length === 0) return "";
  keys.sort();
  let out = "";
  for (let i = 0; i < keys.length; i += 1) {
    const id = keys[i];
    const media = mediaMap[id];
    const cover = media?.cover ?? media?.screenshots?.[0] ?? null;
    if (!cover) continue;
    out += `${id}\0${cover.url ?? ""}\0${cover.sha256 ?? ""}\0${cover.altText ?? ""}\0${cover.width ?? ""}\0${cover.height ?? ""}\n`;
  }
  return out;
}

function fingerprintAuthorProfilesForListing(
  authorProfilesMap: Readonly<Record<string, AuthorProfileRecord>>,
): string {
  const keys = Object.keys(authorProfilesMap);
  if (keys.length === 0) return "";
  keys.sort();
  let out = "";
  for (let i = 0; i < keys.length; i += 1) {
    const login = keys[i];
    const profile = authorProfilesMap[login];
    const nickname = typeof profile?.nickname === "string" ? profile.nickname : "";
    out += `${login}\0${nickname}\n`;
  }
  return out;
}

function isListingProjectionCacheHit(
  cached: CachedListingProjectionEntry,
  snapshot: DirectorySnapshot,
  claims: Record<string, OwnershipClaim>,
  mediaMap: Readonly<Record<string, Readonly<PluginMediaManifest>>>,
  authorProfilesMap: Readonly<Record<string, AuthorProfileRecord>>,
  visibilityEpoch: number,
): boolean {
  if (cached.snapshot !== snapshot || cached.visibilityEpoch !== visibilityEpoch) {
    return false;
  }
  if (cached.claims !== claims) {
    if (cached.claimsFingerprint === null) {
      cached.claimsFingerprint = fingerprintClaimsForListing(cached.claims);
    }
    if (fingerprintClaimsForListing(claims) !== cached.claimsFingerprint) {
      return false;
    }
  }
  if (cached.mediaMap !== mediaMap) {
    if (cached.mediaFingerprint === null) {
      cached.mediaFingerprint = fingerprintMediaForListing(cached.mediaMap);
    }
    if (fingerprintMediaForListing(mediaMap) !== cached.mediaFingerprint) {
      return false;
    }
  }
  if (cached.authorProfilesMap !== authorProfilesMap) {
    if (cached.authorProfilesFingerprint === null) {
      cached.authorProfilesFingerprint = fingerprintAuthorProfilesForListing(
        cached.authorProfilesMap,
      );
    }
    if (
      fingerprintAuthorProfilesForListing(authorProfilesMap) !== cached.authorProfilesFingerprint
    ) {
      return false;
    }
  }
  return true;
}

function setListingProjectionCacheEntry(
  cacheKey: string,
  entry: CachedListingProjectionEntry,
): void {
  if (liveListingCache.has(cacheKey)) {
    liveListingCache.delete(cacheKey);
  } else if (liveListingCache.size >= MAX_LISTING_CACHE_ENTRIES) {
    const oldestKey = liveListingCache.keys().next().value;
    if (oldestKey !== undefined) {
      liveListingCache.delete(oldestKey);
    }
  }
  liveListingCache.set(cacheKey, entry);
}

interface LiveDirectoryListingProjection {
  listings: DirectoryListingEntry[];
  staticFacets: StaticDirectoryFacets;
}

async function getLiveDirectoryListingProjection(
  storage?: DirectoryStorageOptions,
): Promise<LiveDirectoryListingProjection> {
  const { dir, trustedKeysFile, ownershipFile } = resolveStoragePaths(storage);
  const env = storage?.env ?? process.env;
  const connectionKey = isNeonStoreConfigured(env) ? resolveNeonConnectionString(env) : "";
  const cacheKey = `${dir}\0${trustedKeysFile}\0${ownershipFile}\0${connectionKey}`;
  const visibilityEpoch = localVisibilityOverrideEpoch;

  const [claims, snapshot, mediaMap, authorProfilesMap] = await Promise.all([
    loadLiveOwnershipClaims(storage),
    loadLiveDirectorySnapshot(storage),
    loadPluginMediaMap({ env, readonly: true }).catch(
      (): Readonly<Record<string, Readonly<PluginMediaManifest>>> => ({}),
    ),
    loadAuthorProfilesMap({ env }).catch((): Record<string, AuthorProfileRecord> => ({})),
  ]);

  const cached = liveListingCache.get(cacheKey);
  if (
    cached !== undefined &&
    isListingProjectionCacheHit(
      cached,
      snapshot,
      claims,
      mediaMap,
      authorProfilesMap,
      visibilityEpoch,
    )
  ) {
    return {
      listings: cached.listings,
      staticFacets: cached.staticFacets,
    };
  }

  const listings = snapshot.plugins
    .filter((plugin) => claims[plugin.id]?.hidden !== true)
    .map((plugin) => mapDirectoryListingEntry(plugin, claims, mediaMap, authorProfilesMap));

  const staticFacets: StaticDirectoryFacets = {
    cubismMinorCounts: collectCubismMinorCounts(listings),
    availableCubismVersions: collectAvailableCubismVersions(listings),
  };

  if (localVisibilityOverrideEpoch === visibilityEpoch) {
    setListingProjectionCacheEntry(cacheKey, {
      snapshot,
      claims,
      claimsFingerprint: null,
      mediaMap,
      mediaFingerprint: null,
      authorProfilesMap,
      authorProfilesFingerprint: null,
      visibilityEpoch,
      listings,
      staticFacets,
    });
  }

  return { listings, staticFacets };
}

/** Projects public listing cards using live ownership visibility state, media, and author profiles. */
export async function getLiveDirectoryListingPlugins(
  storage?: DirectoryStorageOptions,
): Promise<DirectoryListingEntry[]> {
  const { listings } = await getLiveDirectoryListingProjection(storage);
  return listings;
}

const RE_DIRECTORY_HOST_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const RE_DIRECTORY_CUBISM_MINOR = /^[0-9]+\.[0-9]+$/;
const SYSTEM_PERMISSION_NAMESPACE_INDEX = new Map<SystemPermissionNamespace, number>(
  SYSTEM_PERMISSION_NAMESPACES.map((namespace, index) => [namespace, index]),
);

export interface PermissionAccessFacetCounts {
  all: number;
  editorOnly: number;
  system: number;
}

export interface PermissionNamespaceFacetCountEntry {
  namespace: SystemPermissionNamespace;
  count: number;
}

export interface DirectoryPageFacets {
  allCategoriesCount: number;
  categoryCounts: CategoryCountEntry[];
  tagCounts: TagCountEntry[];
  cubismMinorCounts: CubismMinorCountEntry[];
  availableCubismVersions: string[];
  permissionAccessCounts: PermissionAccessFacetCounts;
  permissionNamespaceCounts: PermissionNamespaceFacetCountEntry[];
  resolvedAuthorPublisherSlug: string | null;
  totalCatalogCount: number;
}

export interface DirectoryPagePayload {
  items: DirectoryListingEntry[];
  metrics: Record<string, PluginMetricCounts>;
  pagination: Omit<DirectoryPaginationResult<DirectoryListingEntry>, "items">;
  facets: DirectoryPageFacets;
}

export interface DirectoryPageQueryInput {
  q?: string | null;
  category?: string | null;
  tag?: string | readonly string[] | null;
  author?: string | null;
  license?: string | null;
  trust?: string | null;
  runtime?: string | null;
  access?: string | null;
  perm?: string | readonly string[] | null;
  cubism?: string | null;
  cubismVersion?: string | null;
  turboismApi?: string | null;
  sort?: string | null;
  page?: string | number | null;
  locale?: string | null;
  liked?: string | boolean | null;
}

export interface NormalizedDirectoryPageQuery {
  q: string;
  category: string | null;
  tags: string[];
  author: string | null;
  license: string | null;
  trust: PluginTrust | null;
  runtime: PluginRuntime | null;
  access: PermissionAccessFilter | null;
  perms: SystemPermissionNamespace[];
  cubism: string | null;
  cubismVersion: string | null;
  turboismApi: string | null;
  sort: DirectorySortOption;
  page: number;
  locale: CatalogLocale;
  likedOnly: boolean;
}

function normalizeOptionalString(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function normalizeTagList(raw: string | readonly string[] | null | undefined): string[] {
  const rawList = typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    tags.push(trimmed);
  }
  return tags;
}

/** Normalizes directory page query parameters identically to client-side DirectoryBrowser & directory-view. */
export function normalizeDirectoryPageQuery(
  input: DirectoryPageQueryInput = {},
): NormalizedDirectoryPageQuery {
  const q = typeof input.q === "string" ? input.q : "";
  const category = normalizeOptionalString(input.category);
  const tags = normalizeTagList(input.tag);
  const author = normalizeOptionalString(input.author);
  const license = normalizeOptionalString(input.license);
  const rawTrust = normalizeOptionalString(input.trust);
  const trust: PluginTrust | null =
    rawTrust === "official" || rawTrust === "reviewed-third-party" ? rawTrust : null;
  const rawRuntime = normalizeOptionalString(input.runtime);
  const runtime: PluginRuntime | null =
    rawRuntime === "java" || rawRuntime === "python" ? rawRuntime : null;
  const access = normalizePermissionAccessParam(input.access ?? null);
  const perms = normalizePermissionNamespaceParams(input.perm ?? null);
  const rawCubism = normalizeOptionalString(input.cubism);
  const cubism = rawCubism && RE_DIRECTORY_CUBISM_MINOR.test(rawCubism) ? rawCubism : null;
  const rawCubismVersion = normalizeOptionalString(input.cubismVersion);
  const cubismVersion =
    rawCubismVersion && RE_DIRECTORY_HOST_VERSION.test(rawCubismVersion) ? rawCubismVersion : null;
  const turboismApi = normalizeTurboismApiParam(input.turboismApi ?? null);
  const sort = normalizeDirectorySort(input.sort ?? null);
  const page = normalizeDirectoryPage(input.page ?? 1);
  const locale = normalizeCatalogLocale(input.locale ?? "en");
  const likedOnly = input.liked === true || input.liked === "1";

  return {
    q,
    category,
    tags,
    author,
    license,
    trust,
    runtime,
    access,
    perms,
    cubism,
    cubismVersion,
    turboismApi,
    sort,
    page,
    locale,
    likedOnly,
  };
}

/**
 * Pure server-side projection of a paginated directory page, metrics slice, and live facets
 * reusing lib/directory-view.mjs filtering, sorting, pagination, and facet helpers.
 */
export function buildDirectoryPagePayload(
  allPlugins: readonly DirectoryListingEntry[],
  metricsMap: Readonly<Record<string, Readonly<PluginMetricCounts>>> = {},
  queryInput: DirectoryPageQueryInput = {},
  options: {
    likedIds?: ReadonlySet<string> | readonly string[] | null;
    pageSize?: number;
    staticFacets?: StaticDirectoryFacets | null;
  } = {},
): DirectoryPagePayload {
  const query = normalizeDirectoryPageQuery(queryInput);
  const pageSize = options.pageSize ?? DIRECTORY_PAGE_SIZE;

  const hasSearchQuery = query.q.normalize("NFKC").trim().length > 0;
  const hasPermissionFilter = query.access !== null || query.perms.length > 0;
  const hasNonCategoryNonPermissionFilter =
    hasSearchQuery ||
    query.tags.length > 0 ||
    query.author !== null ||
    query.license !== null ||
    query.trust !== null ||
    query.runtime !== null ||
    query.cubismVersion !== null ||
    query.cubism !== null ||
    query.turboismApi !== null ||
    query.likedOnly;

  const categoryBasePlugins =
    !hasNonCategoryNonPermissionFilter && !hasPermissionFilter
      ? allPlugins
      : filterPlugins(
          allPlugins,
          query.q,
          query.tags,
          null,
          query.locale,
          query.author,
          query.license,
          query.trust,
          query.runtime,
          {
            cubismVersion: query.cubismVersion,
            selectedCubism: query.cubism,
            turboismApi: query.turboismApi,
            likedOnly: query.likedOnly,
            likedIds: options.likedIds ?? null,
            permissionAccess: query.access,
            permissionNamespaces: query.perms,
          },
        );

  const filteredPlugins = query.category
    ? categoryBasePlugins.filter((plugin) => plugin.category === query.category)
    : categoryBasePlugins;

  const permissionAccessBasePlugins = !hasPermissionFilter
    ? filteredPlugins
    : !hasNonCategoryNonPermissionFilter
      ? query.category
        ? allPlugins.filter((plugin) => plugin.category === query.category)
        : allPlugins
      : filterPlugins(
          allPlugins,
          query.q,
          query.tags,
          query.category,
          query.locale,
          query.author,
          query.license,
          query.trust,
          query.runtime,
          {
            cubismVersion: query.cubismVersion,
            selectedCubism: query.cubism,
            turboismApi: query.turboismApi,
            likedOnly: query.likedOnly,
            likedIds: options.likedIds ?? null,
          },
        );

  let editorOnlyCount = 0;
  let systemAccessCount = 0;
  for (const plugin of permissionAccessBasePlugins) {
    if (plugin.permissionSummary?.hasSystemAccess) {
      systemAccessCount += 1;
    } else {
      editorOnlyCount += 1;
    }
  }
  const permissionAccessCounts: PermissionAccessFacetCounts = {
    all: permissionAccessBasePlugins.length,
    editorOnly: editorOnlyCount,
    system: systemAccessCount,
  };

  const permissionNamespaceBasePool =
    query.perms.length > 0
      ? filteredPlugins
      : query.access === "editor-only"
        ? []
        : permissionAccessBasePlugins;
  const namespaceCounts = new Array<number>(SYSTEM_PERMISSION_NAMESPACES.length).fill(0);
  if (permissionNamespaceBasePool.length > 0) {
    const seenPerPlugin = new Array<number>(SYSTEM_PERMISSION_NAMESPACES.length).fill(-1);
    for (let pluginIndex = 0; pluginIndex < permissionNamespaceBasePool.length; pluginIndex += 1) {
      const pluginNamespaces =
        permissionNamespaceBasePool[pluginIndex]?.permissionSummary?.systemNamespaces;
      if (!pluginNamespaces || pluginNamespaces.length === 0) continue;
      for (let i = 0; i < pluginNamespaces.length; i += 1) {
        const nsIndex = SYSTEM_PERMISSION_NAMESPACE_INDEX.get(pluginNamespaces[i]);
        if (nsIndex !== undefined && seenPerPlugin[nsIndex] !== pluginIndex) {
          seenPerPlugin[nsIndex] = pluginIndex;
          namespaceCounts[nsIndex] += 1;
        }
      }
    }
  }
  const permissionNamespaceCounts: PermissionNamespaceFacetCountEntry[] =
    SYSTEM_PERMISSION_NAMESPACES.map((namespace, index) => ({
      namespace,
      count: namespaceCounts[index],
    }));

  const sortedPlugins = sortPlugins(filteredPlugins, query.sort, {
    metricsById: metricsMap,
    locale: query.locale,
  });

  const { items, ...pagination } = paginateDirectoryItems(sortedPlugins, query.page, pageSize);

  const metrics: Record<string, PluginMetricCounts> = {};
  for (const plugin of items) {
    if (Object.hasOwn(metricsMap, plugin.id)) {
      metrics[plugin.id] = { ...metricsMap[plugin.id] };
    }
  }

  let resolvedAuthorPublisherSlug: string | null = null;
  if (query.author) {
    const isAuthorOnlyFilter =
      !hasSearchQuery &&
      query.category === null &&
      query.tags.length === 0 &&
      query.license === null &&
      query.trust === null &&
      query.runtime === null &&
      !hasPermissionFilter &&
      query.cubismVersion === null &&
      query.cubism === null &&
      query.turboismApi === null &&
      !query.likedOnly;
    const authorMatches = isAuthorOnlyFilter
      ? filteredPlugins
      : filterPlugins(allPlugins, "", null, null, query.locale, query.author);
    const slugs = new Set<string>();
    for (const plugin of authorMatches) {
      const slug =
        plugin.publisherSlug ??
        resolvePluginPublisherSlug(plugin, plugin.verifiedOwnerLogin ?? null);
      if (slug) slugs.add(slug);
    }
    resolvedAuthorPublisherSlug = slugs.size === 1 ? ([...slugs][0] ?? null) : null;
  }

  const cubismMinorCounts = options.staticFacets
    ? options.staticFacets.cubismMinorCounts.map((entry) => ({ ...entry }))
    : collectCubismMinorCounts(allPlugins);
  const availableCubismVersions = options.staticFacets
    ? [...options.staticFacets.availableCubismVersions]
    : collectAvailableCubismVersions(allPlugins);

  return {
    items,
    metrics,
    pagination,
    facets: {
      allCategoriesCount: categoryBasePlugins.length,
      categoryCounts: collectCategoryCounts(categoryBasePlugins),
      tagCounts: collectFacetTagCounts(allPlugins, filteredPlugins, query.tags),
      cubismMinorCounts,
      availableCubismVersions,
      permissionAccessCounts,
      permissionNamespaceCounts,
      resolvedAuthorPublisherSlug,
      totalCatalogCount: allPlugins.length,
    },
  };
}

export interface DirectoryPageStorageOptions extends DirectoryStorageOptions {
  sqlImpl?: NeonStoreOptions["sqlImpl"];
  likedIds?: ReadonlySet<string> | readonly string[] | null;
}

/** Loads a single paginated directory slice using cached listing projections and readonly metrics. */
export async function getLiveDirectoryPage(
  queryInput: DirectoryPageQueryInput = {},
  storage?: DirectoryPageStorageOptions,
): Promise<DirectoryPagePayload> {
  const env = storage?.env ?? process.env;
  const sqlImpl = storage?.sqlImpl;
  const [{ listings: allPlugins, staticFacets }, metricsMap] = await Promise.all([
    getLiveDirectoryListingProjection(storage),
    loadPluginMetricsMap({ env, sqlImpl, readonly: true }).catch(
      (): Readonly<Record<string, Readonly<PluginMetricCounts>>> => ({}),
    ),
  ]);
  return buildDirectoryPagePayload(allPlugins, metricsMap, queryInput, {
    likedIds: storage?.likedIds ?? null,
    staticFacets,
  });
}

/** Handles GET /api/directory requests with paginated items, metrics slice, facets, and safe caching. */
export async function handleGetDirectoryPage(
  request: Request,
  options: DirectoryPageStorageOptions = {},
): Promise<Response> {
  const env = options.env ?? process.env;
  const sqlImpl = options.sqlImpl;
  const searchParams = new URL(request.url).searchParams;
  const queryInput: DirectoryPageQueryInput = {
    q: searchParams.get("q"),
    category: searchParams.get("category"),
    tag: searchParams.getAll("tag"),
    author: searchParams.get("author"),
    license: searchParams.get("license"),
    trust: searchParams.get("trust"),
    runtime: searchParams.get("runtime"),
    access: searchParams.get("access"),
    perm: searchParams.getAll("perm"),
    cubism: searchParams.get("cubism"),
    cubismVersion: searchParams.get("cubismVersion"),
    turboismApi: searchParams.get("turboismApi"),
    sort: searchParams.get("sort"),
    page: searchParams.get("page"),
    locale: searchParams.get("locale"),
    liked: searchParams.get("liked"),
  };

  const isLikedQuery = queryInput.liked === "1";
  let likedIds: ReadonlySet<string> | readonly string[] | null = options.likedIds ?? null;
  if (isLikedQuery && likedIds === null) {
    const actorKey = resolveReadOnlyActorKey(request, env);
    likedIds = actorKey ? await loadActorLikedPluginIds(actorKey, { env, sqlImpl }) : [];
  }

  const payload = await getLiveDirectoryPage(queryInput, {
    ...options,
    env,
    sqlImpl,
    likedIds,
  });

  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": isLikedQuery ? NO_STORE_CACHE : PUBLIC_DIRECTORY_PAGE_CACHE,
  };
  if (isLikedQuery) {
    headers.Vary = "Cookie, X-Turboism-Client-Id";
  }

  return Response.json(payload, { status: 200, headers });
}

export {
  OFFICIAL_PUBLISHER_SLUG,
  buildPublisherProfilePath,
  computePublisherMetrics,
  resolvePluginPublisherSlug,
  type PublisherAggregateMetrics,
};
export type { DirectoryPermissionSummary, SystemPermissionNamespace };

const OFFICIAL_PUBLISHER_DISPLAY_NAME = "Turboism";
const OFFICIAL_PUBLISHER_GITHUB_URL = "https://github.com/turboism";

export interface PublisherProfile {
  slug: string;
  kind: "official" | "verified-creator";
  displayName: string;
  aliases: string[];
  verifiedOwnerLogin: string | null;
  githubUrl: string;
  website?: string;
  email?: string;
  latestPublishedAt: string;
  plugins: DirectoryListingEntry[];
  metrics: PublisherAggregateMetrics;
}

function parsePublishedTimestampMs(publishedAt: string | null | undefined): number {
  if (typeof publishedAt !== "string") return 0;
  const parsed = Date.parse(publishedAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function sortPluginsByPublishedDesc(plugins: readonly PluginEntry[]): PluginEntry[] {
  if (plugins.length <= 1) return [...plugins];
  const decorated = plugins.map((plugin) => ({
    plugin,
    publishedMs: parsePublishedTimestampMs(plugin.publishedAt),
  }));
  decorated.sort((a, b) => {
    if (b.publishedMs !== a.publishedMs) return b.publishedMs - a.publishedMs;
    return a.plugin.id.localeCompare(b.plugin.id);
  });
  return decorated.map((entry) => entry.plugin);
}

function buildPublisherProfileFromBucket(
  kind: "official" | "verified-creator",
  plugins: readonly PluginEntry[],
  claims: Record<string, OwnershipClaim>,
  metricsMap: Readonly<Record<string, Readonly<PluginMetricCounts>>>,
  mediaMap?: Readonly<Record<string, Readonly<PluginMediaManifest>>>,
  authorProfilesMap?: Readonly<Record<string, AuthorProfileRecord>>,
): PublisherProfile | null {
  const sorted = sortPluginsByPublishedDesc(plugins);
  const latestPlugin = sorted[0];
  if (!latestPlugin) return null;

  const isOfficial = kind === "official";
  const canonicalOwnerLogin = isOfficial
    ? null
    : (claims[latestPlugin.id]?.ownerLogin?.trim() ?? null);
  const slug = isOfficial
    ? OFFICIAL_PUBLISHER_SLUG
    : (canonicalOwnerLogin ?? OFFICIAL_PUBLISHER_SLUG);

  const distinctNames: string[] = [];
  const seenNames = new Set<string>();
  for (const entry of sorted) {
    const trimmedAuthor = typeof entry.author === "string" ? entry.author.trim() : "";
    if (!trimmedAuthor || seenNames.has(trimmedAuthor)) continue;
    seenNames.add(trimmedAuthor);
    distinctNames.push(trimmedAuthor);
  }

  const authorProfile =
    !isOfficial && canonicalOwnerLogin
      ? authorProfilesMap?.[canonicalOwnerLogin.toLowerCase()]
      : undefined;
  const customNickname = authorProfile?.nickname?.trim() || "";
  const displayName = isOfficial
    ? OFFICIAL_PUBLISHER_DISPLAY_NAME
    : customNickname
      ? customNickname
      : authorProfilesMap
        ? (canonicalOwnerLogin ?? distinctNames[0] ?? slug)
        : (distinctNames[0] ?? canonicalOwnerLogin ?? slug);
  const aliases = distinctNames.filter((name) => name !== displayName);
  const listingEntries = sorted.map((plugin) =>
    mapDirectoryListingEntry(plugin, claims, mediaMap, authorProfilesMap),
  );
  const website = authorProfile?.website?.trim() || undefined;
  const email = authorProfile?.email?.trim() || undefined;

  return {
    slug,
    kind,
    displayName,
    aliases,
    verifiedOwnerLogin: canonicalOwnerLogin,
    githubUrl: isOfficial
      ? OFFICIAL_PUBLISHER_GITHUB_URL
      : `https://github.com/${encodeURIComponent(slug)}`,
    ...(website ? { website } : {}),
    ...(email ? { email } : {}),
    latestPublishedAt: latestPlugin.publishedAt,
    plugins: listingEntries,
    metrics: computePublisherMetrics(listingEntries, metricsMap),
  };
}

/**
 * Aggregates visible (non-hidden) plugins into canonical publisher profiles keyed by
 * `"turboism"` (official) or case-insensitive GitHub `ownerLogin` (verified third-party).
 */
export function aggregatePublisherProfiles(
  plugins: readonly PluginEntry[],
  claims: Record<string, OwnershipClaim>,
  metricsMap: Readonly<Record<string, Readonly<PluginMetricCounts>>> = {},
  mediaMap?: Readonly<Record<string, Readonly<PluginMediaManifest>>>,
  authorProfilesMap?: Readonly<Record<string, AuthorProfileRecord>>,
): PublisherProfile[] {
  const grouped = new Map<
    string,
    { kind: "official" | "verified-creator"; plugins: PluginEntry[] }
  >();

  for (const plugin of plugins) {
    if (claims[plugin.id]?.hidden === true) continue;
    const ownerLogin = claims[plugin.id]?.ownerLogin?.trim() || null;
    const canonicalSlug = resolvePluginPublisherSlug(plugin, ownerLogin);
    if (!canonicalSlug) continue;
    const key = canonicalSlug.toLowerCase();
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = {
        kind: plugin.trust === "official" ? "official" : "verified-creator",
        plugins: [],
      };
      grouped.set(key, bucket);
    }
    bucket.plugins.push(plugin);
  }

  const profiles: PublisherProfile[] = [];
  for (const bucket of grouped.values()) {
    const profile = buildPublisherProfileFromBucket(
      bucket.kind,
      bucket.plugins,
      claims,
      metricsMap,
      mediaMap,
      authorProfilesMap,
    );
    if (profile) {
      profiles.push(profile);
    }
  }

  return profiles.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "official" ? -1 : 1;
    if (b.plugins.length !== a.plugins.length) return b.plugins.length - a.plugins.length;
    return a.slug.localeCompare(b.slug);
  });
}

/**
 * Targeted single-publisher aggregation (case-insensitive slug match) that filters visible
 * plugins before sorting, listing projection, and metrics computation.
 */
export function aggregatePublisherProfileBySlug(
  rawSlug: string,
  plugins: readonly PluginEntry[],
  claims: Record<string, OwnershipClaim>,
  metricsMap: Readonly<Record<string, Readonly<PluginMetricCounts>>> = {},
  mediaMap?: Readonly<Record<string, Readonly<PluginMediaManifest>>>,
  authorProfilesMap?: Readonly<Record<string, AuthorProfileRecord>>,
): PublisherProfile | null {
  const normalizedTarget = typeof rawSlug === "string" ? rawSlug.trim().toLowerCase() : "";
  if (!normalizedTarget) return null;

  let kind: "official" | "verified-creator" | null = null;
  const matchedPlugins: PluginEntry[] = [];
  for (const plugin of plugins) {
    if (claims[plugin.id]?.hidden === true) continue;
    const ownerLogin = claims[plugin.id]?.ownerLogin?.trim() || null;
    const canonicalSlug = resolvePluginPublisherSlug(plugin, ownerLogin);
    if (!canonicalSlug || canonicalSlug.toLowerCase() !== normalizedTarget) continue;
    if (kind === null) {
      kind = plugin.trust === "official" ? "official" : "verified-creator";
    }
    matchedPlugins.push(plugin);
  }

  if (kind === null || matchedPlugins.length === 0) return null;
  return buildPublisherProfileFromBucket(
    kind,
    matchedPlugins,
    claims,
    metricsMap,
    mediaMap,
    authorProfilesMap,
  );
}

/** Synchronously lists all active publisher profiles from the bundled catalog & ownership registry. */
export function getDirectoryPublishers(storage?: DirectoryStorageOptions): PublisherProfile[] {
  const { ownershipFile } = resolveStoragePaths(storage);
  const claims = mergeVisibilityOverrides(loadBundledOwnershipClaims(ownershipFile));
  const snapshot = loadDirectorySnapshot(storage);
  return aggregatePublisherProfiles(snapshot.plugins, claims);
}

/** Loads a single live publisher profile (case-insensitive slug lookup) with real-time metrics. */
export async function getLivePublisherProfile(
  rawSlug: string,
  storage?: DirectoryStorageOptions,
): Promise<{
  profile: PublisherProfile;
  pluginMetrics: Record<string, PluginMetricCounts>;
} | null> {
  const normalizedTarget = typeof rawSlug === "string" ? rawSlug.trim().toLowerCase() : "";
  if (!normalizedTarget) return null;

  const env = storage?.env ?? process.env;
  const [claims, snapshot, mediaMap, metricsMap, authorProfilesMap] = await Promise.all([
    loadLiveOwnershipClaims(storage),
    loadLiveDirectorySnapshot(storage),
    loadPluginMediaMap({ env, readonly: true }).catch(
      (): Readonly<Record<string, Readonly<PluginMediaManifest>>> => ({}),
    ),
    loadPluginMetricsMap({ env, readonly: true }).catch(
      (): Readonly<Record<string, Readonly<PluginMetricCounts>>> => ({}),
    ),
    loadAuthorProfilesMap({ env }).catch((): Record<string, AuthorProfileRecord> => ({})),
  ]);

  const matched = aggregatePublisherProfileBySlug(
    normalizedTarget,
    snapshot.plugins,
    claims,
    metricsMap,
    mediaMap,
    authorProfilesMap,
  );
  if (!matched || matched.plugins.length === 0) return null;

  const pluginMetrics: Record<string, PluginMetricCounts> = {};
  for (const plugin of matched.plugins) {
    if (Object.hasOwn(metricsMap, plugin.id)) {
      pluginMetrics[plugin.id] = { ...metricsMap[plugin.id] };
    }
  }

  return { profile: matched, pluginMetrics };
}

export interface DependencyPluginTarget {
  slug: string;
  name: string;
  localizations: PluginLocalizations;
}

export interface RelatedPluginCardItem {
  id: string;
  slug: string;
  routePath: string;
  name: string;
  summary: string;
  localizations: PluginLocalizations;
  category: string;
  tags: string[];
  author: string;
  runtime: PluginRuntime;
  trust: PluginTrust;
  publisherSlug?: string;
  verifiedOwnerLogin?: string;
  cover?: PluginMediaItem;
  reasons: PluginRelationReason[];
  sharedTags: string[];
}

function mapRelatedPluginCardItem(
  match: RelatedPluginMatch<PluginEntry>,
  claims: Record<string, OwnershipClaim>,
  mediaMap?: Readonly<Record<string, Readonly<PluginMediaManifest>>>,
  authorProfilesMap?: Readonly<Record<string, AuthorProfileRecord>>,
): RelatedPluginCardItem {
  const { plugin, reasons, sharedTags } = match;
  const ownerLogin = claims[plugin.id]?.ownerLogin?.trim() || null;
  const publisherSlug = resolvePluginPublisherSlug(plugin, ownerLogin);
  const media = mediaMap?.[plugin.id] ?? plugin.media;
  const cover = media?.cover ?? media?.screenshots?.[0] ?? null;
  return {
    id: plugin.id,
    slug: plugin.slug,
    routePath: resolvePluginPublicRoutePath(plugin, ownerLogin),
    name: plugin.name,
    summary: plugin.summary,
    localizations: plugin.localizations,
    category: plugin.category,
    tags: plugin.tags,
    author: resolveCardAuthor(plugin, ownerLogin, authorProfilesMap),
    runtime: plugin.runtime,
    trust: plugin.trust,
    ...(publisherSlug ? { publisherSlug } : {}),
    ...(plugin.trust !== "official" && ownerLogin ? { verifiedOwnerLogin: ownerLogin } : {}),
    ...(cover ? { cover } : {}),
    reasons,
    sharedTags,
  };
}

function buildPluginDetailWithClaims(
  slug: string,
  claims: Record<string, OwnershipClaim>,
  storage?: DirectoryStorageOptions,
  preloadedSnapshot?: DirectorySnapshot,
  mediaMap?: Readonly<Record<string, Readonly<PluginMediaManifest>>>,
  authorProfilesMap?: Readonly<Record<string, AuthorProfileRecord>>,
):
  | {
      plugin: PluginEntry;
      generationId: string;
      readmeBasePath: string;
      changelogBasePath: string;
      dependencyPlugins: Record<string, DependencyPluginTarget>;
      verifiedOwnerLogin: string | null;
      sameAuthorPlugins: RelatedPluginCardItem[];
      relatedPlugins: RelatedPluginCardItem[];
    }
  | undefined {
  const snapshot = preloadedSnapshot ?? loadDirectorySnapshot(storage);
  const plugin = snapshot.plugins.find((entry) => entry.slug === slug);
  if (!plugin) return undefined;

  if (claims[plugin.id]?.hidden === true) return undefined;
  const verifiedOwnerLogin = claims[plugin.id]?.ownerLogin ?? null;

  const dependencyPlugins: Record<string, DependencyPluginTarget> = {};
  const hasDependencies =
    plugin.dependencies.length > 0 ||
    plugin.releases.some((release) => release.dependencies.length > 0);
  if (hasDependencies) {
    const byId = new Map(snapshot.plugins.map((entry) => [entry.id, entry]));
    const recordDependency = (depId: string) => {
      if (dependencyPlugins[depId]) return;
      const target = byId.get(depId);
      if (!target) return;
      dependencyPlugins[depId] = {
        slug: target.slug,
        name: target.name,
        localizations: target.localizations,
      };
    };
    for (const dep of plugin.dependencies) {
      recordDependency(dep.id);
    }
    for (const release of plugin.releases) {
      for (const dep of release.dependencies) {
        recordDependency(dep.id);
      }
    }
  }

  const { sameAuthor, related } = selectRelatedPlugins(plugin, snapshot.plugins, {
    maxSameAuthor: 4,
    maxRelated: 4,
    claims,
  });
  const sameAuthorPlugins = sameAuthor.map((match) =>
    mapRelatedPluginCardItem(match, claims, mediaMap, authorProfilesMap),
  );
  const relatedPlugins = related.map((match) =>
    mapRelatedPluginCardItem(match, claims, mediaMap, authorProfilesMap),
  );
  const resolvedPlugin: PluginEntry = {
    ...plugin,
    author: resolveCardAuthor(plugin, verifiedOwnerLogin, authorProfilesMap),
  };

  return {
    plugin: resolvedPlugin,
    generationId: snapshot.generationId,
    readmeBasePath: `${deploymentBasePath()}/api/v2/generations/${snapshot.generationId}/readmes/${plugin.id}`,
    changelogBasePath: `${deploymentBasePath()}/api/v2/generations/${snapshot.generationId}/changelogs/${plugin.id}`,
    dependencyPlugins,
    verifiedOwnerLogin,
    sameAuthorPlugins,
    relatedPlugins,
  };
}

/** Reads one plugin detail view using live ownership visibility state, media, and author profiles. */
export async function getLivePluginDetail(slug: string, storage?: DirectoryStorageOptions) {
  const env = storage?.env ?? process.env;
  const [claims, snapshot, mediaMap, authorProfilesMap] = await Promise.all([
    loadLiveOwnershipClaims(storage),
    loadLiveDirectorySnapshot(storage),
    loadPluginMediaMap({ env, readonly: true }).catch(
      (): Readonly<Record<string, Readonly<PluginMediaManifest>>> => ({}),
    ),
    loadAuthorProfilesMap({ env }).catch((): Record<string, AuthorProfileRecord> => ({})),
  ]);
  const detail = buildPluginDetailWithClaims(
    slug,
    claims,
    storage,
    snapshot,
    mediaMap,
    authorProfilesMap,
  );
  if (!detail) return undefined;
  const media = Object.hasOwn(mediaMap, detail.plugin.id)
    ? mediaMap[detail.plugin.id]
    : { cover: null, screenshots: [] };
  return {
    ...detail,
    plugin: {
      ...detail.plugin,
      media,
    },
  };
}

export function getThirdPartyOwnerSlugParams(
  storage?: DirectoryStorageOptions,
): Array<{ owner: string; slug: string }> {
  const { ownershipFile } = resolveStoragePaths(storage);
  const claims = loadBundledOwnershipClaims(ownershipFile);
  const params: Array<{ owner: string; slug: string }> = [];
  for (const plugin of getDirectoryPlugins(storage)) {
    if (plugin.trust === "official") continue;
    const ownerLogin = claims[plugin.id]?.ownerLogin;
    if (!ownerLogin) continue;
    const routePath = resolvePluginPublicRoutePath(plugin, ownerLogin);
    const segments = routePath.replace(/^\/+/, "").split("/");
    if (segments.length === 2 && segments[0] && segments[1]) {
      params.push({ owner: segments[0], slug: segments[1] });
    }
  }
  return params;
}

function resolvePluginDetailByOwnerAndSlugWithClaims(
  owner: string,
  localSlug: string,
  claims: Record<string, OwnershipClaim>,
  storage?: DirectoryStorageOptions,
  preloadedSnapshot?: DirectorySnapshot,
  mediaMap?: Readonly<Record<string, Readonly<PluginMediaManifest>>>,
  authorProfilesMap?: Readonly<Record<string, AuthorProfileRecord>>,
) {
  const namespacedCandidate = buildNamespacedThirdPartySlug(owner, localSlug);
  const detail = buildPluginDetailWithClaims(
    namespacedCandidate,
    claims,
    storage,
    preloadedSnapshot,
    mediaMap,
    authorProfilesMap,
  );
  if (detail) {
    const claimOwner = claims[detail.plugin.id]?.ownerLogin;
    if (!claimOwner || claimOwner.toLowerCase() === owner.toLowerCase()) {
      return detail;
    }
  }
  for (const [pluginId, claim] of Object.entries(claims)) {
    if (
      claim.ownerLogin.toLowerCase() === owner.toLowerCase() &&
      claim.slug === localSlug.toLowerCase()
    ) {
      const snapshot = preloadedSnapshot ?? loadDirectorySnapshot(storage);
      const matched = snapshot.plugins.find((p) => p.id === pluginId);
      if (matched) {
        return buildPluginDetailWithClaims(
          matched.slug,
          claims,
          storage,
          snapshot,
          mediaMap,
          authorProfilesMap,
        );
      }
    }
  }
  return undefined;
}

/** Resolves a third-party owner/slug detail view using live ownership visibility state, media, and author profiles. */
export async function getLivePluginDetailByOwnerAndSlug(
  owner: string,
  localSlug: string,
  storage?: DirectoryStorageOptions,
) {
  const env = storage?.env ?? process.env;
  const [claims, snapshot, mediaMap, authorProfilesMap] = await Promise.all([
    loadLiveOwnershipClaims(storage),
    loadLiveDirectorySnapshot(storage),
    loadPluginMediaMap({ env, readonly: true }).catch(
      (): Readonly<Record<string, Readonly<PluginMediaManifest>>> => ({}),
    ),
    loadAuthorProfilesMap({ env }).catch((): Record<string, AuthorProfileRecord> => ({})),
  ]);
  const detail = resolvePluginDetailByOwnerAndSlugWithClaims(
    owner,
    localSlug,
    claims,
    storage,
    snapshot,
    mediaMap,
    authorProfilesMap,
  );
  if (!detail) return undefined;
  const media = Object.hasOwn(mediaMap, detail.plugin.id)
    ? mediaMap[detail.plugin.id]
    : { cover: null, screenshots: [] };
  return {
    ...detail,
    plugin: {
      ...detail.plugin,
      media,
    },
  };
}

export interface PluginReadmeOptions extends DirectoryStorageOptions {
  generationId?: string | null;
}

export function getPluginReadmes(
  pluginId: string,
  version: string,
  storageOrGenerationId?: PluginReadmeOptions | string | null,
): Record<string, string> {
  const storage =
    typeof storageOrGenerationId === "string" || storageOrGenerationId == null
      ? undefined
      : storageOrGenerationId;
  const generationId =
    typeof storageOrGenerationId === "string"
      ? storageOrGenerationId
      : (storageOrGenerationId?.generationId ?? undefined);
  const { dir } = resolveStoragePaths(storage);
  return loadPluginReadmesFromStorage(pluginId, version, { dir, generationId });
}

export function getPluginChangelogs(
  pluginId: string,
  version: string,
  storageOrGenerationId?: PluginReadmeOptions | string | null,
): Record<string, string> {
  const storage =
    typeof storageOrGenerationId === "string" || storageOrGenerationId == null
      ? undefined
      : storageOrGenerationId;
  const generationId =
    typeof storageOrGenerationId === "string"
      ? storageOrGenerationId
      : (storageOrGenerationId?.generationId ?? undefined);
  const { dir } = resolveStoragePaths(storage);
  return loadPluginChangelogsFromStorage(pluginId, version, { dir, generationId });
}

/**
 * Resolves a visible (non-hidden) plugin and specific release version from the
 * live verified catalog snapshot so server-side document rendering only uses
 * verified repository and release metadata.
 */
export async function resolveVisiblePluginRelease(
  pluginId: string,
  version: string,
  storage?: DirectoryStorageOptions,
): Promise<{
  plugin: PluginEntry;
  release: PluginReleaseEntry;
  generationId: string;
} | null> {
  const [claims, snapshot] = await Promise.all([
    loadLiveOwnershipClaims(storage),
    loadLiveDirectorySnapshot(storage),
  ]);
  const plugin = snapshot.plugins.find((entry) => entry.id === pluginId);
  if (!plugin) return null;
  if (claims[plugin.id]?.hidden === true) return null;
  const release = plugin.releases.find((entry) => entry.version === version);
  if (!release) return null;
  return {
    plugin,
    release,
    generationId: snapshot.generationId,
  };
}

/** Serves the legacy plugin array endpoint filtered by live ownership visibility state. */
export async function serveLiveLegacyPlugins(storage?: DirectoryStorageOptions): Promise<Response> {
  const [claims, snapshot] = await Promise.all([
    loadLiveOwnershipClaims(storage),
    loadLiveDirectorySnapshot(storage),
  ]);
  const visiblePlugins = snapshot.plugins.filter((plugin) => claims[plugin.id]?.hidden !== true);
  return Response.json(visiblePlugins, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": CATALOG_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
