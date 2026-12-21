import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { deploymentBasePath } from "./base-path.mjs";
import { defaultProductionDir } from "./catalog-v2/catalog.mjs";
import { CATALOG_CACHE_CONTROL, loadVerifiedCurrentGeneration } from "./catalog-v2/http.mjs";
import { loadPluginReadmes as loadPluginReadmesFromStorage } from "./catalog-v2/readme.mjs";
import {
  CATALOG_LOCALES,
  collectAvailableCategories,
  collectAvailableTags,
  filterPlugins,
  formatFrameworkRequirement,
  formatPluginVersionLabel,
  frameworkFloorOf,
  normalizeCatalogLocale,
  projectCatalogToDirectory,
  resolveLocalizedPlugin,
  selectRecommendedRelease,
  type CatalogLocale,
  type DirectorySnapshot,
  type LocalizedPluginText,
  type PluginChannel,
  type PluginDependencyEntry,
  type PluginEntry,
  type PluginLocalizations,
  type PluginPermissionEntry,
  type PluginReleaseEntry,
  type PluginTrust,
  type RawCatalogV2,
  type VerificationState,
} from "./directory-view.mjs";
import {
  buildNamespacedThirdPartySlug,
  parseOwnershipRegistry,
  resolvePluginPublicRoutePath,
  type OwnershipClaim,
} from "./submissions/ownership.mjs";

export {
  CATALOG_LOCALES,
  collectAvailableCategories,
  collectAvailableTags,
  filterPlugins,
  formatFrameworkRequirement,
  formatPluginVersionLabel,
  frameworkFloorOf,
  normalizeCatalogLocale,
  projectCatalogToDirectory,
  resolveLocalizedPlugin,
  selectRecommendedRelease,
  type CatalogLocale,
  type DirectorySnapshot,
  type LocalizedPluginText,
  type PluginChannel,
  type PluginDependencyEntry,
  type PluginEntry,
  type PluginLocalizations,
  type PluginPermissionEntry,
  type PluginReleaseEntry,
  type PluginTrust,
  type RawCatalogV2,
  type VerificationState,
};

export interface DirectoryStorageOptions {
  dir?: string;
  trustedKeysFile?: string;
  ownershipFile?: string;
}

const MAX_OWNERSHIP_SIDE_BYTES = 2 * 1024 * 1024;
const MAX_SNAPSHOT_CACHE_ENTRIES = 8;
const CURRENT_POINTER_FILENAME = "current";
const GENERATIONS_DIR_NAME = "generations";
const CATALOG_FILENAME = "catalog.json";
const SIGNATURE_FILENAME = "catalog.json.sig";
const RE_SAFE_GENERATION_ID = /^[0-9A-Za-z._-]+$/;

interface CachedSnapshotEntry {
  fingerprint: string;
  snapshot: DirectorySnapshot;
}

const snapshotCache = new Map<string, CachedSnapshotEntry>();

function readRegularFileStamp(filePath: string): string | null {
  try {
    const stats = lstatSync(filePath);
    if (stats.isSymbolicLink() || !stats.isFile()) return null;
    return `${stats.mtimeMs}:${stats.size}`;
  } catch {
    return null;
  }
}

/** Computes a stat-validated fingerprint so cached snapshots invalidate on any generation or key mutation. */
function computeSnapshotFingerprint(dir: string, trustedKeysFile: string): string | null {
  const currentPath = path.join(dir, CURRENT_POINTER_FILENAME);
  const currentStamp = readRegularFileStamp(currentPath);
  if (currentStamp === null) return null;
  let generationId: string;
  try {
    generationId = readFileSync(currentPath, "utf8").trim();
  } catch {
    return null;
  }
  if (!RE_SAFE_GENERATION_ID.test(generationId)) return null;
  const genDir = path.join(dir, GENERATIONS_DIR_NAME, generationId);
  const catalogStamp = readRegularFileStamp(path.join(genDir, CATALOG_FILENAME));
  const signatureStamp = readRegularFileStamp(path.join(genDir, SIGNATURE_FILENAME));
  const keysStamp = readRegularFileStamp(trustedKeysFile);
  if (catalogStamp === null || signatureStamp === null || keysStamp === null) return null;
  return `${generationId}|${currentStamp}|${catalogStamp}|${signatureStamp}|${keysStamp}`;
}

function defaultTrustedKeysFile(): string {
  return path.join(process.cwd(), "lib", "catalog-v2", "trusted-keys.json");
}

function defaultOwnershipFile(): string {
  return path.join(process.cwd(), "catalog", "v2", "ownership.json");
}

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

function loadOwnershipClaimsById(ownershipFile: string): Record<string, OwnershipClaim> {
  try {
    const stats = lstatSync(ownershipFile);
    if (stats.isSymbolicLink() || !stats.isFile() || stats.size > MAX_OWNERSHIP_SIDE_BYTES) {
      return {};
    }
    const parsed = parseOwnershipRegistry(readFileSync(ownershipFile));
    return parsed.ok ? parsed.registry.claims : {};
  } catch {
    return {};
  }
}

export function loadDirectorySnapshot(storage?: DirectoryStorageOptions): DirectorySnapshot {
  const { dir, trustedKeysFile } = resolveStoragePaths(storage);
  const cacheKey = `${dir}\0${trustedKeysFile}`;
  const fingerprint = computeSnapshotFingerprint(dir, trustedKeysFile);
  if (fingerprint !== null) {
    const cached = snapshotCache.get(cacheKey);
    if (cached !== undefined && cached.fingerprint === fingerprint) {
      return cached.snapshot;
    }
  }
  const verified = loadVerifiedCurrentGeneration(dir, trustedKeysFile);
  if (!verified.ok) {
    snapshotCache.delete(cacheKey);
    throw new Error(`Verified catalog generation unavailable (${verified.code}): ${verified.message}`);
  }
  const snapshot = projectCatalogToDirectory(verified.catalog as RawCatalogV2, verified.generationId);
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
  const claims = loadOwnershipClaimsById(ownershipFile);
  return loadDirectorySnapshot(storage).plugins.filter((plugin) => claims[plugin.id]?.hidden !== true);
}

/**
 * The public directory list needs only the fields used by search and card
 * rendering. Keep the full signed release history on detail pages and APIs;
 * serializing it into every listing card bloats the HTML + React payload.
 */
export type DirectoryListingEntry = Pick<PluginEntry,
  "id" | "slug" | "name" | "summary" | "localizations" | "trust" |
  "author" | "license" | "category" | "tags" | "latestVersion" |
  "channel" | "downloadUrl" | "cubismVersions" |
  "recommendedVersion" | "recommendedChannel" | "recommendedDownloadUrl" | "frameworkFloor"
> & {
  routePath?: string;
};

export function getDirectoryListingPlugins(storage?: DirectoryStorageOptions): DirectoryListingEntry[] {
  const { ownershipFile } = resolveStoragePaths(storage);
  const claims = loadOwnershipClaimsById(ownershipFile);
  return getDirectoryPlugins(storage).map((plugin) => {
    const ownerLogin = claims[plugin.id]?.ownerLogin ?? null;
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
    downloadUrl: plugin.downloadUrl,
    cubismVersions: plugin.cubismVersions,
    recommendedVersion: plugin.recommendedVersion,
    recommendedChannel: plugin.recommendedChannel,
    recommendedDownloadUrl: plugin.recommendedDownloadUrl,
    frameworkFloor: plugin.frameworkFloor,
  };
  });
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

/**
 * Reads one plugin together with the generation that owns its README files and optional
 * verified GitHub submitter provenance (`ownerLogin`) from `catalog/v2/ownership.json`.
 */
export function getPluginDetail(
  slug: string,
  storage?: DirectoryStorageOptions,
):
  | {
      plugin: PluginEntry;
      readmeBasePath: string;
      dependencyPlugins: Record<string, DependencyPluginTarget>;
      verifiedOwnerLogin: string | null;
    }
  | undefined {
  const { ownershipFile } = resolveStoragePaths(storage);
  const snapshot = loadDirectorySnapshot(storage);
  const plugin = snapshot.plugins.find((entry) => entry.slug === slug);
  if (!plugin) return undefined;

  const claims = loadOwnershipClaimsById(ownershipFile);
  if (claims[plugin.id]?.hidden === true) return undefined;
  const verifiedOwnerLogin = claims[plugin.id]?.ownerLogin ?? null;

  const byId = new Map(snapshot.plugins.map((entry) => [entry.id, entry]));
  const dependencyPlugins: Record<string, DependencyPluginTarget> = {};
  for (const dep of [...plugin.dependencies, ...plugin.releases.flatMap((release) => release.dependencies)]) {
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
    readmeBasePath: `${deploymentBasePath()}/api/v2/generations/${snapshot.generationId}/readmes/${plugin.id}`,
    dependencyPlugins,
    verifiedOwnerLogin,
  };
}


export function getThirdPartyOwnerSlugParams(
  storage?: DirectoryStorageOptions,
): Array<{ owner: string; slug: string }> {
  const { ownershipFile } = resolveStoragePaths(storage);
  const claims = loadOwnershipClaimsById(ownershipFile);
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

export function getPluginDetailByOwnerAndSlug(
  owner: string,
  localSlug: string,
  storage?: DirectoryStorageOptions,
) {
  const { ownershipFile } = resolveStoragePaths(storage);
  const claims = loadOwnershipClaimsById(ownershipFile);
  const namespacedCandidate = buildNamespacedThirdPartySlug(owner, localSlug);
  const detail = getPluginDetail(namespacedCandidate, storage);
  if (detail) {
    const claimOwner = claims[detail.plugin.id]?.ownerLogin;
    if (!claimOwner || claimOwner.toLowerCase() === owner.toLowerCase()) {
      return detail;
    }
  }
  // Fallback lookup if a legacy claim stored an unprefixed slug owned by `owner`
  for (const [pluginId, claim] of Object.entries(claims)) {
    if (claim.ownerLogin.toLowerCase() === owner.toLowerCase() && claim.slug === localSlug.toLowerCase()) {
      const snapshot = loadDirectorySnapshot(storage);
      const matched = snapshot.plugins.find((p) => p.id === pluginId);
      if (matched) {
        return getPluginDetail(matched.slug, storage);
      }
    }
  }
  return undefined;
}

export function getPluginReadmes(
  pluginId: string,
  version: string,
  storage?: DirectoryStorageOptions,
): Record<string, string> {
  const { dir } = resolveStoragePaths(storage);
  return loadPluginReadmesFromStorage(pluginId, version, { dir });
}

export function serveLegacyPlugins(storage?: DirectoryStorageOptions): Response {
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
  const snapshot = projectCatalogToDirectory(verified.catalog as RawCatalogV2, verified.generationId);
  return Response.json(snapshot.plugins, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": CATALOG_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

const initialSnapshot = loadDirectorySnapshot();

export const plugins: PluginEntry[] = initialSnapshot.plugins;
export const availableTags: string[] = initialSnapshot.availableTags;
export const availableCategories: string[] = initialSnapshot.availableCategories;
