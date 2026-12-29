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
  projectCatalogToDirectory,
  resolveLocalizedPlugin,
  selectRecommendedRelease,
  sortPlugins,
  type CatalogLocale,
  type CategoryCountEntry,
  type CubismMinorCountEntry,
  type DirectoryPaginationResult,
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
  type PluginReleaseEntry,
  type PluginRuntime,
  type PluginTrust,
  type RawCatalogV2,
  type ReleaseComparisonResult,
  type SortPluginsOptions,
  type TagCountEntry,
  type VerificationState,
} from "./directory-view.mjs";
import {
  getNeonOwnershipCacheVersion,
  isNeonStoreConfigured,
  loadNeonOwnershipClaims,
  loadNeonSignedCatalog,
  loadPluginMediaMap,
  resolveNeonConnectionString,
} from "./storage/neon-store.mjs";
import {
  fetchRemoteOwnershipRegistry,
  resolveSubmissionRuntimeConfig,
  withInstallationAccessToken,
} from "./submissions/github-client.mjs";
import {
  buildNamespacedThirdPartySlug,
  resolvePluginPublicRoutePath,
  type OwnershipClaim,
} from "./submissions/ownership.mjs";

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
  projectCatalogToDirectory,
  resolveLocalizedPlugin,
  selectRecommendedRelease,
  sortPlugins,
  type CatalogLocale,
  type CategoryCountEntry,
  type CubismMinorCountEntry,
  type DirectoryPaginationResult,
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
  type PluginReleaseEntry,
  type PluginRuntime,
  type PluginTrust,
  type RawCatalogV2,
  type ReleaseComparisonResult,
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
const MAX_NEON_OWNERSHIP_CACHE_ENTRIES = 8;
const LIVE_OWNERSHIP_CACHE_TTL_MS = 30_000;

interface CachedSnapshotEntry {
  fingerprint: string;
  snapshot: DirectorySnapshot;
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
let liveOwnershipCache: CachedLiveOwnershipEntry | null = null;
const neonOwnershipCache = new Map<string, CachedNeonOwnershipEntry>();
const neonOwnershipInflight = new Map<string, InflightNeonOwnershipEntry>();
let neonOwnershipInvalidationEpoch = 0;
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
}

/** Records an immediate in-process visibility change and drops stale remote ownership cache. */
export function applyLocalVisibilityOverride(pluginId: string, hidden: boolean): void {
  if (typeof pluginId !== "string" || pluginId.trim().length === 0) return;
  localVisibilityOverrides.set(pluginId.trim(), hidden);
  liveOwnershipCache = null;
  clearNeonOwnershipCache();
}

/** Clears all in-process visibility overrides and cached remote ownership data. */
export function resetLiveOwnershipStateForTest(): void {
  localVisibilityOverrides.clear();
  liveOwnershipCache = null;
  clearNeonOwnershipCache();
}

/** Clears the cached live directory snapshot so subsequent reads observe fresh catalog metadata. */
export function invalidateLiveDirectorySnapshotCache(): void {
  liveSnapshotCache.clear();
}

/** Clears the in-memory projected live directory snapshot cache for isolated tests. */
export function resetLiveDirectorySnapshotCacheForTest(): void {
  liveSnapshotCache.clear();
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
  compatibility?: PluginHostCompatibility[];
  cover?: PluginMediaItem | null;
};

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

function mapDirectoryListingEntry(
  plugin: PluginEntry,
  claims: Record<string, OwnershipClaim>,
  mediaMap?: Record<string, PluginMediaManifest>,
): DirectoryListingEntry {
  const ownerLogin = claims[plugin.id]?.ownerLogin ?? null;
  const media = mediaMap?.[plugin.id] ?? plugin.media;
  const cover = media?.cover ?? media?.screenshots?.[0] ?? null;
  return {
    id: plugin.id,
    slug: plugin.slug,
    routePath: resolvePluginPublicRoutePath(plugin, ownerLogin),
    name: plugin.name,
    summary: plugin.summary,
    localizations: plugin.localizations,
    trust: plugin.trust,
    author: plugin.author,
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
    recommendedVersion: plugin.recommendedVersion,
    recommendedChannel: plugin.recommendedChannel,
    recommendedDownloadUrl: plugin.recommendedDownloadUrl,
    frameworkFloor: plugin.frameworkFloor,
    runtime: plugin.runtime,
    ...(cover ? { cover } : {}),
  };
}

export function getDirectoryListingPlugins(
  storage?: DirectoryStorageOptions,
): DirectoryListingEntry[] {
  const { ownershipFile } = resolveStoragePaths(storage);
  const claims = mergeVisibilityOverrides(loadBundledOwnershipClaims(ownershipFile));
  return loadDirectorySnapshot(storage)
    .plugins.filter((plugin) => claims[plugin.id]?.hidden !== true)
    .map((plugin) => mapDirectoryListingEntry(plugin, claims));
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
        const sigDigest = createHash("sha256").update(neonPair.sigBytes).digest("hex");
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

/** Projects public listing cards using live ownership visibility state and media sidecar. */
export async function getLiveDirectoryListingPlugins(
  storage?: DirectoryStorageOptions,
): Promise<DirectoryListingEntry[]> {
  const env = storage?.env ?? process.env;
  const [claims, snapshot, mediaMap] = await Promise.all([
    loadLiveOwnershipClaims(storage),
    loadLiveDirectorySnapshot(storage),
    loadPluginMediaMap({ env }).catch(() => ({})),
  ]);
  return snapshot.plugins
    .filter((plugin) => claims[plugin.id]?.hidden !== true)
    .map((plugin) => mapDirectoryListingEntry(plugin, claims, mediaMap));
}

export function getDirectoryPluginBySlug(
  slug: string,
  storage?: DirectoryStorageOptions,
): PluginEntry | undefined {
  return getDirectoryPlugins(storage).find((entry) => entry.slug === slug);
}

export interface DependencyPluginTarget {
  slug: string;
  name: string;
  localizations: PluginLocalizations;
}

function buildPluginDetailWithClaims(
  slug: string,
  claims: Record<string, OwnershipClaim>,
  storage?: DirectoryStorageOptions,
  preloadedSnapshot?: DirectorySnapshot,
):
  | {
      plugin: PluginEntry;
      generationId: string;
      readmeBasePath: string;
      changelogBasePath: string;
      dependencyPlugins: Record<string, DependencyPluginTarget>;
      verifiedOwnerLogin: string | null;
    }
  | undefined {
  const snapshot = preloadedSnapshot ?? loadDirectorySnapshot(storage);
  const plugin = snapshot.plugins.find((entry) => entry.slug === slug);
  if (!plugin) return undefined;

  if (claims[plugin.id]?.hidden === true) return undefined;
  const verifiedOwnerLogin = claims[plugin.id]?.ownerLogin ?? null;

  const byId = new Map(snapshot.plugins.map((entry) => [entry.id, entry]));
  const dependencyPlugins: Record<string, DependencyPluginTarget> = {};
  for (const dep of [
    ...plugin.dependencies,
    ...plugin.releases.flatMap((release) => release.dependencies),
  ]) {
    if (dependencyPlugins[dep.id]) continue;
    const target = byId.get(dep.id);
    if (!target) continue;
    dependencyPlugins[dep.id] = {
      slug: target.slug,
      name: target.name,
      localizations: target.localizations,
    };
  }

  return {
    plugin,
    generationId: snapshot.generationId,
    readmeBasePath: `${deploymentBasePath()}/api/v2/generations/${snapshot.generationId}/readmes/${plugin.id}`,
    changelogBasePath: `${deploymentBasePath()}/api/v2/generations/${snapshot.generationId}/changelogs/${plugin.id}`,
    dependencyPlugins,
    verifiedOwnerLogin,
  };
}

/** Reads one plugin detail view using live ownership visibility state and media sidecar. */
export async function getLivePluginDetail(slug: string, storage?: DirectoryStorageOptions) {
  const env = storage?.env ?? process.env;
  const [claims, snapshot, mediaMap] = await Promise.all([
    loadLiveOwnershipClaims(storage),
    loadLiveDirectorySnapshot(storage),
    loadPluginMediaMap({ env }).catch((): Record<string, PluginMediaManifest> => ({})),
  ]);
  const detail = buildPluginDetailWithClaims(slug, claims, storage, snapshot);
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
) {
  const namespacedCandidate = buildNamespacedThirdPartySlug(owner, localSlug);
  const detail = buildPluginDetailWithClaims(
    namespacedCandidate,
    claims,
    storage,
    preloadedSnapshot,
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
        return buildPluginDetailWithClaims(matched.slug, claims, storage, snapshot);
      }
    }
  }
  return undefined;
}

/** Resolves a third-party owner/slug detail view using live ownership visibility state and media sidecar. */
export async function getLivePluginDetailByOwnerAndSlug(
  owner: string,
  localSlug: string,
  storage?: DirectoryStorageOptions,
) {
  const env = storage?.env ?? process.env;
  const [claims, snapshot, mediaMap] = await Promise.all([
    loadLiveOwnershipClaims(storage),
    loadLiveDirectorySnapshot(storage),
    loadPluginMediaMap({ env }).catch((): Record<string, PluginMediaManifest> => ({})),
  ]);
  const detail = resolvePluginDetailByOwnerAndSlugWithClaims(
    owner,
    localSlug,
    claims,
    storage,
    snapshot,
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

function buildLegacyPluginsResponse(
  claims: Record<string, OwnershipClaim>,
  storage?: DirectoryStorageOptions,
): Response {
  const { dir, trustedKeysFile } = resolveStoragePaths(storage);
  const verified = loadVerifiedCurrentGeneration(dir, trustedKeysFile);
  if (!verified.ok) {
    const status = verified.code === "catalog_unavailable" ? 503 : 500;
    return Response.json(
      { error: { code: verified.code, message: verified.message } },
      {
        status,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  }
  const snapshot = projectCatalogToDirectory(
    verified.catalog as RawCatalogV2,
    verified.generationId,
  );
  const visiblePlugins = snapshot.plugins.filter((plugin) => claims[plugin.id]?.hidden !== true);
  return Response.json(visiblePlugins, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": CATALOG_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function serveLegacyPlugins(storage?: DirectoryStorageOptions): Response {
  const { ownershipFile } = resolveStoragePaths(storage);
  const claims = mergeVisibilityOverrides(loadBundledOwnershipClaims(ownershipFile));
  return buildLegacyPluginsResponse(claims, storage);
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
