import type { OwnershipClaim } from "../submissions/ownership.d.mts";
import type { RawCatalogV2 } from "../directory-view.d.mts";

export interface NeonStoreOptions {
  env?: Record<string, string | undefined>;
  sqlImpl?: {
    query: (statement: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;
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
