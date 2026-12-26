import type { OwnershipClaim } from "../submissions/ownership.d.mts";
import type {
  EditablePluginMetadata,
  PluginMetadataEditPayload,
} from "../submissions/metadata-edit.d.mts";
import type { PluginMediaItem, PluginMediaManifest, RawCatalogV2 } from "../directory-view.d.mts";
import type { NormalizedPluginMediaManifestInput } from "../media/manifest.d.mts";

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
export function loadPluginMetricsMap(
  options?: NeonStoreOptions,
): Promise<Record<string, PluginMetricCounts>>;
export function loadActorLikedPluginIds(
  actorKey: string,
  options?: NeonStoreOptions,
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

export interface LoadedPluginMediaBlob {
  mediaId: string;
  contentType: string;
  sha256: string;
  byteSize: number;
  bytes: Buffer;
}

export interface SavePluginMediaManifestResult {
  ok: true;
  changed: boolean;
  pluginId: string;
  media: PluginMediaManifest;
}

export function resetNeonMediaCacheForTest(): void;
export function resetMemoryMediaForTest(): void;

export function storeUploadedPluginMedia(params: {
  mediaId: string;
  pluginId?: string | null;
  ownerGithubId: number;
  role?: "cover" | "screenshot";
  contentType: string;
  width: number;
  height: number;
  byteSize: number;
  sha256: string;
  altText?: string;
  storageKey: string;
  bytes: Buffer | Uint8Array;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
  dir?: string;
  trustedKeysFile?: string;
  ownershipFile?: string;
}): Promise<PluginMediaItem>;

export function loadPluginMediaBlob(
  mediaId: string,
  options?: NeonStoreOptions,
): Promise<LoadedPluginMediaBlob | null>;

export function loadPluginMedia(
  pluginId: string,
  options?: NeonStoreOptions,
): Promise<PluginMediaManifest>;

export function loadPluginMediaMap(
  options?: NeonStoreOptions,
): Promise<Record<string, PluginMediaManifest>>;

export function savePluginMediaManifest(params: {
  pluginId: string;
  ownerGithubId: number;
  media: NormalizedPluginMediaManifestInput;
  requireClaimedOwnership?: boolean;
  env?: Record<string, string | undefined>;
  sqlImpl?: NeonStoreOptions["sqlImpl"];
  dir?: string;
  trustedKeysFile?: string;
  ownershipFile?: string;
}): Promise<SavePluginMediaManifestResult>;
