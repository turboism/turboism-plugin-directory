import type { PluginMediaItem, PluginMediaManifest } from "./media/media-manifest.d.mts";
import type {
  DirectoryPermissionSummary,
  SystemPermissionNamespace,
} from "./permissions/taxonomy.d.mts";

export type { PluginMediaItem, PluginMediaManifest };

export type PluginTrust = "official" | "reviewed-third-party";
export type PluginChannel = "stable" | "preview";
export type PluginRuntime = "java" | "python";
export type PermissionAccessFilter = "editor-only" | "system";
export type VerificationState = "verified" | "pending-current-version" | "withdrawn";
export type CatalogLocale = "en" | "zh-Hans" | "zh-Hant" | "ja" | "ko";
export type DirectorySortOption =
  | "published-desc"
  | "downloads-desc"
  | "likes-desc"
  | "rating-desc"
  | "name-asc"
  | "name-desc"
  | "published-asc"
  | "downloads-asc"
  | "likes-asc"
  | "rating-asc";

export const CATALOG_LOCALES: readonly CatalogLocale[];
export const PERMISSION_ACCESS_FILTERS: readonly PermissionAccessFilter[];
export const DIRECTORY_PAGE_SIZE: number;
export const DIRECTORY_SORT_OPTIONS: readonly DirectorySortOption[];

export type PaginationItem = number | "ellipsis";

export interface DirectoryPaginationResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startItem: number;
  endItem: number;
  hasPrevious: boolean;
  hasNext: boolean;
}

export interface PluginHostCompatibility {
  turboismApi: string;
  requiresCubism: boolean;
  cubismVersions: string[];
}

export interface FilterPluginsOptions {
  cubismVersion?: string | null;
  selectedCubism?: string | null;
  turboismApi?: string | null;
  likedOnly?: boolean;
  likedIds?: ReadonlySet<string> | readonly string[] | Iterable<string> | null;
  permissionAccess?: PermissionAccessFilter | string | null;
  permissionNamespaces?:
    SystemPermissionNamespace | string | readonly (SystemPermissionNamespace | string)[] | null;
}

export interface SortPluginsOptions {
  metricsById?: Readonly<
    Record<
      string,
      {
        downloads?: number;
        likes?: number;
        ratingCount?: number;
        ratingSum?: number;
        ratingAverage?: number | null;
      }
    >
  >;
  locale?: string;
}

export interface LocalizedPluginText {
  name: string;
  summary: string;
}

export type PluginLocalizations = Partial<Record<CatalogLocale, LocalizedPluginText>>;

export interface PluginDependencyEntry {
  id: string;
  version: string;
  type: "required" | "optional";
  ordering: "none" | "before" | "after";
  reason?: string;
}

export interface PluginPermissionEntry {
  id: string;
  scope: "application" | "user";
  reason: string;
}

export interface PluginReleaseEntry {
  version: string;
  channel: PluginChannel;
  status: "active" | "yanked";
  publishedAt: string;
  category: string;
  tags: string[];
  turboismApi: string;
  requiresCubism: boolean;
  cubismVersions: string[];
  platforms: string[];
  dependencies: PluginDependencyEntry[];
  permissions: PluginPermissionEntry[];
  releaseUrl: string;
  sourceRevision?: string;
  downloadUrl: string;
  fileName: string;
  sha256: string;
  descriptorSha256: string;
  size: number;
  hotReload?: boolean;
  runtime: PluginRuntime;
  requiresPython?: string;
}

export interface PluginEntry {
  id: string;
  slug: string;
  name: string;
  summary: string;
  localizations: PluginLocalizations;
  trust: PluginTrust;
  author: string;
  license: string;
  repository: string;
  support: string;
  category: string;
  tags: string[];
  latestVersion: string;
  channel: PluginChannel;
  recommendedVersion: string;
  recommendedChannel: PluginChannel;
  recommendedDownloadUrl: string;
  recommendedReleaseUrl: string;
  frameworkFloor: string | null;
  publishedAt: string;
  turboismApi: string;
  requiresCubism: boolean;
  cubismVersions: string[];
  platforms: string[];
  dependencies: PluginDependencyEntry[];
  permissions: PluginPermissionEntry[];
  releaseUrl: string;
  downloadUrl: string;
  fileName: string;
  sha256: string;
  descriptorSha256: string;
  size: number;
  hotReload: boolean;
  runtime: PluginRuntime;
  requiresPython?: string;
  sourceRevision?: string;
  releases: PluginReleaseEntry[];
  verifiedRelease: string;
  verifiedAgainst: string;
  verifiedOn: string;
  checksum: string;
  verification: VerificationState;
  warning?: string;
  media?: PluginMediaManifest;
}

export interface DirectorySnapshot {
  generationId: string;
  catalogVersion: number;
  publishedAt: string;
  plugins: PluginEntry[];
  availableTags: string[];
  availableCategories: string[];
}

export interface RawCatalogV2 {
  format: string;
  schemaVersion: number;
  catalogVersion: number;
  publishedAt: string;
  plugins: unknown[];
}

export function normalizeCatalogLocale(
  locale: string | null | undefined,
  browserHint?: string | null,
): CatalogLocale;

export function resolveLocalizedPlugin(
  plugin: Pick<PluginEntry, "name" | "summary" | "localizations">,
  locale: string | null | undefined,
  browserHint?: string | null,
): LocalizedPluginText & { locale: CatalogLocale };

export interface CategoryCountEntry {
  category: string;
  count: number;
}

export interface TagCountEntry {
  tag: string;
  count: number;
}

export interface CubismMinorCountEntry {
  version: string;
  count: number;
}

export interface ReleaseComparisonResult {
  frameworkFloor: {
    selected: string;
    latest: string;
    selectedApi: string;
    latestApi: string;
    changed: boolean;
  };
  cubism: {
    selectedRange: string | null;
    latestRange: string | null;
    selectedVersions: string[];
    latestVersions: string[];
    changed: boolean;
  };
  permissions: {
    selected: PluginPermissionEntry[];
    latest: PluginPermissionEntry[];
    addedInLatest: PluginPermissionEntry[];
    removedInLatest: PluginPermissionEntry[];
    changed: boolean;
  };
  dependencies: {
    selected: PluginDependencyEntry[];
    latest: PluginDependencyEntry[];
    addedInLatest: PluginDependencyEntry[];
    removedInLatest: PluginDependencyEntry[];
    changed: boolean;
  };
  sha256: {
    selected: string;
    latest: string;
    selectedFileName: string;
    latestFileName: string;
    changed: boolean;
  };
}

export function collectAvailableTags(entries: readonly Pick<PluginEntry, "tags">[]): string[];
export function collectAvailableCategories(
  entries: readonly Pick<PluginEntry, "category">[],
): string[];
export function collectAvailableCubismVersions(
  entries: readonly (Partial<Pick<PluginEntry, "cubismVersions" | "releases">> & {
    compatibility?: readonly PluginHostCompatibility[];
  })[],
): string[];
export function collectCubismMinorCounts(
  entries: readonly (Partial<
    Pick<PluginEntry, "requiresCubism" | "cubismVersions" | "releases">
  > & {
    compatibility?: readonly PluginHostCompatibility[];
  })[],
): CubismMinorCountEntry[];
export function normalizeDirectorySort(sortBy?: string | null): DirectorySortOption;
export function normalizeDirectoryPage(rawPage?: string | number | null): number;
export function normalizeTurboismApiParam(rawVersion?: string | null): string | null;
export function normalizePermissionAccessParam(
  rawAccess?: string | null,
): PermissionAccessFilter | null;
export function normalizePermissionNamespaceParams(
  rawNamespaces?: string | readonly string[] | null,
): SystemPermissionNamespace[];
export function paginateDirectoryItems<T>(
  entries: readonly T[],
  requestedPage?: string | number | null,
  pageSize?: number,
): DirectoryPaginationResult<T>;
export function buildPaginationItems(
  currentPage: number,
  totalPages: number,
  siblingCount?: number,
): PaginationItem[];
export function sortPlugins<
  T extends Pick<PluginEntry, "id" | "name" | "summary" | "localizations"> & {
    publishedAt?: string;
  },
>(
  entries: readonly T[],
  sortBy?: DirectorySortOption | string | null,
  options?: SortPluginsOptions,
): T[];
export function collectCategoryCounts(
  entries: readonly Pick<PluginEntry, "category">[],
): CategoryCountEntry[];
export function collectTagCounts(entries: readonly Pick<PluginEntry, "tags">[]): TagCountEntry[];
export function collectFacetTagCounts(
  allEntries: readonly Pick<PluginEntry, "tags">[],
  filteredEntries: readonly Pick<PluginEntry, "tags">[],
  selectedTag?: string | readonly string[] | null,
): TagCountEntry[];
export function comparePluginReleases(
  selectedRelease: PluginReleaseEntry,
  latestRelease: PluginReleaseEntry,
  channelHeads?: FrameworkChannelHeads,
): ReleaseComparisonResult;
export function projectCatalogToDirectory(
  catalog: RawCatalogV2,
  generationId?: string,
): DirectorySnapshot;

/** Framework channel heads keyed by channel name, for example { stable: "0.67.4" }. */
export type FrameworkChannelHeads = Record<string, string>;

export interface FrameworkRequirement {
  label: string;
  kind: "stable" | "beta" | "nightly" | "unknown";
}

export function frameworkFloorOf(turboismApi: string | null | undefined): string | null;
export function selectRecommendedRelease<T extends { version: string; channel: PluginChannel }>(
  activeReleases: readonly T[],
): T | null;
export function formatPluginVersionLabel(version: string | null | undefined): string;
export function formatFrameworkHeadLabel(version: string | null | undefined): string;
export function formatFrameworkRequirement(
  floor: string | null | undefined,
  channelHeads?: FrameworkChannelHeads,
): FrameworkRequirement | null;
export function filterPlugins<
  T extends Pick<
    PluginEntry,
    | "id"
    | "slug"
    | "name"
    | "summary"
    | "localizations"
    | "author"
    | "license"
    | "category"
    | "tags"
    | "latestVersion"
    | "cubismVersions"
  > & {
    trust?: PluginTrust;
    runtime?: PluginRuntime;
    publisherSlug?: string;
    verifiedOwnerLogin?: string;
    authorAliases?: readonly string[];
    requiresCubism?: boolean;
    turboismApi?: string;
    releases?: readonly Pick<
      PluginReleaseEntry,
      "status" | "turboismApi" | "requiresCubism" | "cubismVersions"
    >[];
    compatibility?: readonly PluginHostCompatibility[];
    permissionSummary?: DirectoryPermissionSummary;
    permissions?: readonly Pick<PluginPermissionEntry, "id">[];
  },
>(
  entries: readonly T[],
  query: string,
  selectedTag?: string | readonly string[] | null,
  selectedCategory?: string | null,
  locale?: string,
  selectedAuthor?: string | null,
  selectedLicense?: string | null,
  selectedTrust?: PluginTrust | null,
  selectedRuntime?: PluginRuntime | null,
  options?: FilterPluginsOptions,
): T[];

export function resolveExternalPluginLink(
  rawUrl: string | null | undefined,
  options?: {
    trust?: PluginTrust;
    verifiedOwnerLogin?: string | null;
  },
): string | null;

export function sanitizeDirectoryQueryString(rawQuery: string | null | undefined): string;

export interface DirectoryReturnContext {
  kind: "directory" | "publisher";
  basePath: string;
  publisherSlug: string | null;
  query: string;
  href: string;
  fromParam: string;
}

export function parseDirectoryReturnContext(
  rawFrom: string | null | undefined,
): DirectoryReturnContext;

export function buildPluginDetailHref(
  routePath: string | null | undefined,
  directorySearch?: string | null,
  returnBasePath?: string | null,
): string;

export function buildDirectoryReturnHref(rawFrom: string | null | undefined): string;

export type PluginRelationReason = "same-author" | "same-category" | "shared-tags" | "same-runtime";

export interface RelatedPluginCandidate {
  id: string;
  category?: string | null;
  tags?: readonly string[];
  author?: string | null;
  runtime?: PluginRuntime | string | null;
  trust?: PluginTrust | string | null;
  publisherSlug?: string | null;
  verifiedOwnerLogin?: string | null;
  publishedAt?: string | null;
  hidden?: boolean;
}

export interface RelatedPluginMatch<T extends RelatedPluginCandidate> {
  plugin: T;
  score: number;
  reasons: PluginRelationReason[];
  sharedTags: string[];
}

export interface SelectRelatedPluginsOptions {
  maxRelated?: number;
  maxSameAuthor?: number;
  claims?: Readonly<Record<string, { hidden?: boolean; ownerLogin?: string | null }>> | null;
  excludeSameAuthorFromRelated?: boolean;
}

export interface SelectRelatedPluginsResult<T extends RelatedPluginCandidate> {
  sameAuthor: RelatedPluginMatch<T>[];
  related: RelatedPluginMatch<T>[];
}

export function selectRelatedPlugins<T extends RelatedPluginCandidate>(
  currentPlugin: RelatedPluginCandidate | null | undefined,
  candidates: readonly T[],
  options?: SelectRelatedPluginsOptions,
): SelectRelatedPluginsResult<T>;

export const DIRECTORY_REPORT_URL: string;
export const SECURITY_ADVISORY_URL: string;

export interface PluginReportUrlInput {
  pluginId?: string | null;
  pluginSlug?: string | null;
  pluginName?: string | null;
  pluginUrl?: string | null;
  version?: string | null;
  sha256?: string | null;
}

export function buildPluginReportUrl(input?: PluginReportUrlInput): string;

export type LikedSyncStatus = "idle" | "loading" | "synced" | "error";
export type LikedSyncEvent = "start" | "success" | "error" | "signed-out";

export const LIKED_SYNC_STATUSES: readonly LikedSyncStatus[];

export interface LikedSyncTransitionOptions {
  aborted?: boolean;
}

export interface ShouldAutoSyncLikedMetricsInput {
  status?: LikedSyncStatus;
  hasInitialMetrics?: boolean;
  hasClientLikeIdentity?: boolean;
  isAuthenticated?: boolean;
  likedOnly?: boolean;
}

export function transitionLikedSyncStatus(
  currentStatus: LikedSyncStatus,
  event: LikedSyncEvent,
  options?: LikedSyncTransitionOptions,
): LikedSyncStatus;

export function shouldAutoSyncLikedMetrics(input?: ShouldAutoSyncLikedMetricsInput): boolean;

export type DirectoryAuthSyncAction = "sync" | "signed-out" | "noop";

export interface ResolveDirectoryAuthSyncActionInput {
  status?: LikedSyncStatus;
  wasKnown?: boolean;
  wasAuthenticated?: boolean;
  previousIdentityKey?: string | null;
  authenticated?: boolean;
  identityKey?: string | null;
  hasClientLikeIdentity?: boolean;
  isServerPaginated?: boolean;
  likedOnly?: boolean;
}

export interface DirectoryAuthSyncDecision {
  action: DirectoryAuthSyncAction;
  refreshServerPage: boolean;
}

export function resolveDirectoryAuthSyncAction(
  input?: ResolveDirectoryAuthSyncActionInput,
): DirectoryAuthSyncDecision;

export function parsePublishedTimestampMs(publishedAt: string | null | undefined): number;

export function sortPluginsByPublishedDesc<T extends { id: string; publishedAt?: string | null }>(
  plugins: readonly T[],
): T[];
