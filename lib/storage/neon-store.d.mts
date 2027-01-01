import type { OwnershipClaim } from "../submissions/ownership.d.mts";
import type {
  EditablePluginMetadata,
  PluginMetadataEditPayload,
} from "../submissions/metadata-edit.d.mts";
import type { RawCatalogV2 } from "../directory-view.d.mts";
import type { PluginMediaManifest, PluginMediaManifestInput } from "../media/media-manifest.d.mts";

export interface NeonStoreOptions {
  env?: Record<string, string | undefined>;
  sqlImpl?: {
    query: (statement: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;
    transaction?: (
      queriesOrFn:
        | Array<unknown>
        | ((txn: { query: (statement: string, params?: unknown[]) => unknown }) => Array<unknown>),
    ) => Promise<Array<unknown>>;
  };
  dir?: string;
  trustedKeysFile?: string;
  ownershipFile?: string;
  force?: boolean;
}

export interface SignedCatalogSnapshot {
  generationId: string;
  catalogVersion: number;
  catalogBytes: Buffer;
  sigBytes: Buffer;
  catalog: RawCatalogV2;
  catalogSha256?: string;
  catalogEtag?: string;
  sigSha256?: string;
  sigEtag?: string;
  envelopeValidated?: boolean;
}

export interface NeonVisibilityUpdateResult {
  ok: true;
  changed: boolean;
  pluginId: string;
  hidden: boolean;
  signed: boolean;
  catalogVersion: number | null;
  commitSha: string | null;
  commitUrl: string | null;
}

export function resolveNeonConnectionString(env?: Record<string, string | undefined>): string;
export function isNeonStoreConfigured(env?: Record<string, string | undefined>): boolean;
export function resolveInstantSigningConfig(env?: Record<string, string | undefined>): {
  configured: boolean;
  privateKeyPem: string;
  keyId: string;
};
export function ensureNeonStoreInitialized(options?: NeonStoreOptions): Promise<boolean>;
export function loadNeonOwnershipClaims(
  options?: NeonStoreOptions,
): Promise<Record<string, OwnershipClaim> | null>;
export function loadNeonSignedCatalog(
  options?: NeonStoreOptions,
): Promise<SignedCatalogSnapshot | null>;
export interface PluginMetricCounts {
  downloads: number;
  likes: number;
  ratingCount: number;
  ratingSum: number;
  ratingAverage: number | null;
}

export function resetNeonSnapshotCacheForTest(): void;
export function getNeonOwnershipCacheVersion(connectionKey?: string): number;
export function resetNeonMetricsCacheForTest(): void;
export function resetMemoryMetricsForTest(): void;
export function prefetchPluginMetrics(options?: NeonStoreOptions): void;
export function loadPluginMetrics(
  pluginId: string,
  options?: NeonStoreOptions,
): Promise<PluginMetricCounts>;
export interface ReadonlyMapLoadOptions extends NeonStoreOptions {
  readonly?: boolean;
}

export function loadPluginMetricsMap(
  options: NeonStoreOptions & { readonly: true },
): Promise<Readonly<Record<string, Readonly<PluginMetricCounts>>>>;
export function loadPluginMetricsMap(
  options?: ReadonlyMapLoadOptions,
): Promise<Record<string, PluginMetricCounts>>;
export function loadActorLikedPluginIds(
  actorKey: string,
  options?: NeonStoreOptions & { pluginId?: string },
): Promise<string[]>;
export function recordPluginDownload(params: {
  pluginId: string;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<{ pluginId: string; downloads: number; likes: number }>;
export function togglePluginLike(params: {
  pluginId: string;
  actorKey: string;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<{ pluginId: string; liked: boolean; downloads: number; likes: number }>;

export interface NeonMetadataUpdateResult {
  ok: true;
  changed: boolean;
  pluginId: string;
  metadata: EditablePluginMetadata;
  signed: boolean;
  catalogVersion: number | null;
  commitSha: string | null;
  commitUrl: string | null;
}

export function updateNeonPluginVisibility(params: {
  pluginId: string;
  hidden: boolean;
  ownerGithubId: number;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
  dir?: string;
  trustedKeysFile?: string;
  ownershipFile?: string;
}): Promise<NeonVisibilityUpdateResult>;

export function updateNeonPluginMetadata(params: {
  pluginId: string;
  metadata: PluginMetadataEditPayload;
  ownerGithubId: number;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
  dir?: string;
  trustedKeysFile?: string;
  ownershipFile?: string;
}): Promise<NeonMetadataUpdateResult>;

export interface StagedMediaUploadResult {
  mediaId: string;
  url: string;
  contentType: string;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  storageKey: string;
}

export interface LoadedMediaBlob {
  mediaId: string;
  contentType: string;
  byteSize: number;
  width: number;
  height: number;
  sha256: string;
  bytes: Buffer | null;
  notModified: boolean;
}

export function resetNeonMediaCacheForTest(): void;
export function resetMemoryMediaForTest(): void;

export function stagePluginMediaUpload(params: {
  ownerGithubId: number;
  pluginId?: string | null;
  contentType: string;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  storageKey: string;
  bytes: Buffer | Uint8Array;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<StagedMediaUploadResult>;

export function loadPluginMediaBlob(
  mediaId: string,
  options?: NeonStoreOptions & { ifNoneMatchSha256?: string | null },
): Promise<LoadedMediaBlob | null>;

export function prefetchPluginMedia(options?: NeonStoreOptions): void;

export function loadPluginMedia(
  pluginId: string,
  options?: NeonStoreOptions,
): Promise<PluginMediaManifest>;

export function loadPluginMediaMap(
  options: NeonStoreOptions & { readonly: true },
): Promise<Readonly<Record<string, Readonly<PluginMediaManifest>>>>;
export function loadPluginMediaMap(
  options?: ReadonlyMapLoadOptions,
): Promise<Record<string, PluginMediaManifest>>;

export function savePluginMediaManifest(params: {
  pluginId: string;
  ownerGithubId: number;
  media: PluginMediaManifestInput;
  requireOwnership?: boolean;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<{ changed: boolean; media: PluginMediaManifest }>;

export interface PluginReviewReplyRecord {
  reviewId: string;
  pluginId: string;
  authorGithubId: number;
  authorLogin: string;
  authorName: string;
  authorAvatarUrl: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface PluginReviewRecord {
  reviewId: string;
  pluginId: string;
  authorProvider: "github" | "discord" | "google";
  authorLogin: string;
  authorName: string;
  authorAvatarUrl: string;
  rating: number;
  body: string;
  pluginVersion: string;
  cubismVersion: string | null;
  createdAt: string;
  updatedAt: string;
  edited: boolean;
  reply: PluginReviewReplyRecord | null;
}

export interface PluginReviewSummary {
  ratingCount: number;
  ratingSum: number;
  ratingAverage: number | null;
  histogram: Record<1 | 2 | 3 | 4 | 5, number>;
  availablePluginVersions: string[];
  availableCubismVersions: string[];
}

export interface PluginReviewsPageResult {
  summary: PluginReviewSummary;
  reviews: PluginReviewRecord[];
  ownReview: PluginReviewRecord | null;
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

export function resetMemoryReviewsForTest(): void;

export function loadPluginOwnerGithubId(
  pluginId: string,
  options?: NeonStoreOptions,
): Promise<number | null>;

export function loadPluginReviewsPage(params: {
  pluginId: string;
  page?: number;
  pageSize?: number;
  sort?: "newest" | "rating-desc" | "rating-asc";
  rating?: number | null;
  pluginVersion?: string | null;
  cubismVersion?: string | null;
  unreplied?: boolean;
  viewerAuthorKey?: string | null;
  summaryCacheTtlMs?: number;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<PluginReviewsPageResult>;

export function upsertPluginReview(params: {
  pluginId: string;
  authorKey: string;
  authorGithubId: number;
  authorProvider?: "github" | "discord" | "google";
  authorLogin: string;
  authorName?: string;
  authorAvatarUrl?: string;
  rating: number;
  /** When omitted (`undefined`), inserts `""` for new rows and preserves existing `body` on conflict updates. */
  body?: string;
  pluginVersion: string;
  cubismVersion?: string | null;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<{
  review: PluginReviewRecord;
  summary: PluginReviewSummary;
  metrics: PluginMetricCounts;
}>;

export function deletePluginReview(params: {
  pluginId: string;
  authorKey: string;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<{
  deleted: boolean;
  summary: PluginReviewSummary;
  metrics: PluginMetricCounts;
}>;

export function upsertPluginReviewReply(params: {
  pluginId: string;
  reviewId: string;
  authorGithubId: number;
  authorLogin: string;
  authorName?: string;
  authorAvatarUrl?: string;
  body: string;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<PluginReviewReplyRecord>;

export interface PluginReviewStats {
  reviewCount: number;
  unrepliedReviewCount: number;
  latestReviewAt: string | null;
}

export function loadPluginReviewStatsMap(
  pluginIds: readonly string[],
  options?: NeonStoreOptions,
): Promise<Record<string, PluginReviewStats>>;

export interface AuthorDashboardData {
  claims: Record<string, OwnershipClaim>;
  mediaMap: Record<string, PluginMediaManifest>;
  metricsMap: Record<string, PluginMetricCounts>;
  reviewStatsMap: Record<string, PluginReviewStats>;
}

export function loadAuthorDashboardData(
  ownerGithubId: number,
  options?: NeonStoreOptions,
): Promise<AuthorDashboardData | null>;

export function deletePluginReviewReply(params: {
  pluginId: string;
  reviewId: string;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<{ deleted: boolean }>;

export interface AuthorProfileRecord {
  actorKey: string;
  provider: "github" | "discord" | "google";
  providerUserId: number;
  login: string;
  nickname: string;
  website: string;
  email: string;
  updatedAt: string | null;
}

export function resetAuthorProfilesMemoryForTest(): void;

export function loadAuthorProfile(params: {
  actorKey: string;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<AuthorProfileRecord | null>;

export function loadAuthorProfilesMap(
  options?: NeonStoreOptions,
): Promise<Record<string, AuthorProfileRecord>>;

export function upsertAuthorProfile(params: {
  actorKey: string;
  provider?: "github" | "discord" | "google";
  providerUserId: number;
  login: string;
  nickname?: string;
  website?: string;
  email?: string;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
}): Promise<AuthorProfileRecord | null>;
