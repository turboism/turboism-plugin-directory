export type PluginTrust = "official" | "reviewed-third-party";
export type PluginChannel = "stable" | "preview";
export type PluginRuntime = "java" | "python";
export type VerificationState = "verified" | "pending-current-version" | "withdrawn";
export type CatalogLocale = "en" | "zh-Hans" | "zh-Hant" | "ja" | "ko";

export const CATALOG_LOCALES: readonly CatalogLocale[];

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
export function collectCategoryCounts(
  entries: readonly Pick<PluginEntry, "category">[],
): CategoryCountEntry[];
export function collectTagCounts(entries: readonly Pick<PluginEntry, "tags">[]): TagCountEntry[];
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
  > & { trust?: PluginTrust; runtime?: PluginRuntime },
>(
  entries: readonly T[],
  query: string,
  selectedTag?: string | null,
  selectedCategory?: string | null,
  locale?: string,
  selectedAuthor?: string | null,
  selectedLicense?: string | null,
  selectedTrust?: PluginTrust | null,
  selectedRuntime?: PluginRuntime | null,
): T[];

export function resolveExternalPluginLink(
  rawUrl: string | null | undefined,
  options?: {
    trust?: PluginTrust;
    verifiedOwnerLogin?: string | null;
  },
): string | null;
