export const OWNERSHIP_FORMAT: "turboism.plugin.ownership";
export const OWNERSHIP_SCHEMA_VERSION: 1;
export const PUBLISHERS_MANIFEST_PATH: ".github/turboism-publishers.json";
export const DIRECTORY_HOSTED_REPO_FULL_NAME: "turboism/turboism-plugin-directory";
export const DIRECTORY_HOSTED_REPO_URL: "https://github.com/turboism/turboism-plugin-directory";
export const DIRECTORY_HOSTED_REPO_ID: number;
export const RESERVED_CORE_PLUGIN_ID: "dev.turboism.core";
export const RESERVED_TURBOISM_NAMESPACE_PREFIX: "dev.turboism.";
export const RETIRED_CLIENT_PLUGIN_IDS: readonly string[];
export const RESERVED_ROUTE_SLUGS: readonly string[];

export interface OwnershipClaim {
  slug: string;
  ownerGithubId: number;
  ownerLogin: string;
  repoId: number;
  repository: string;
  claimedAt: string;
  hidden?: boolean;
}

export interface OwnershipRegistry {
  format: "turboism.plugin.ownership";
  schemaVersion: 1;
  claims: Record<string, OwnershipClaim>;
}

export interface OwnershipIssue {
  path: string;
  message: string;
}

export type ParseOwnershipResult =
  { ok: true; registry: OwnershipRegistry } | { ok: false; errors: OwnershipIssue[] };

export interface NamespaceValidationInput {
  pluginId: string;
  slug: string;
  submitterGithubId: number;
  repoId: number;
  repositoryUrl: string;
  catalog: { plugins: Array<Record<string, unknown>> };
  ownership: OwnershipRegistry;
  allowSameOwnerHostedSwitch?: boolean;
}

export type NamespaceValidationResult =
  | { ok: true; isFirstClaim: boolean; existingClaim: OwnershipClaim | null }
  | { ok: false; errors: OwnershipIssue[] };

export interface TrustedWorkflowRule {
  workflow: string;
  environment: string | null;
}

export type ParsePublishersManifestResult =
  | { ok: true; publishers: Array<number | string>; trustedWorkflows: TrustedWorkflowRule[] }
  | { ok: false; error: string };

export interface PublisherVerificationInput {
  submitter: {
    githubId: number;
    login: string;
    provider?: string;
  };
  repo: {
    private?: boolean;
    archived?: boolean;
    disabled?: boolean;
    owner?: {
      id?: number;
      type?: string;
      login?: string;
    };
  };
  isPublicOrgMember?: boolean;
  publishersFileContent?: string | Buffer | Uint8Array | null;
  ciWorkflow?: {
    workflowPath: string;
    environment?: string | null;
  } | null;
}

export type PublisherVerificationResult =
  | {
      ok: true;
      reason: "repo_owner" | "org_public_member" | "publishers_manifest" | "trusted_ci_workflow";
    }
  | { ok: false; error: string };

export type AuthorDisplayNameValidationResult =
  { ok: true; name: string } | { ok: false; error: string };

export function isReservedOrRetiredPluginId(pluginId: string): boolean;
export function normalizeGitHubRepositoryUrl(rawUrl: unknown): string | null;
export function normalizeCustomHttpsUrl(rawUrl: unknown): string | null;
export function validateThirdPartyAuthorDisplayName(
  rawName: unknown,
): AuthorDisplayNameValidationResult;
export function parseOwnershipRegistry(
  input: Buffer | Uint8Array | string | unknown,
): ParseOwnershipResult;
export function serializeOwnershipRegistry(registry: OwnershipRegistry): string;
export function validatePluginNamespaceAndOwnership(
  input: NamespaceValidationInput,
): NamespaceValidationResult;
export function parsePublishersManifest(
  content: string | Buffer | Uint8Array,
): ParsePublishersManifestResult;
export function verifyRepositoryPublisher(
  input: PublisherVerificationInput,
): PublisherVerificationResult;

export function buildNamespacedThirdPartySlug(ownerLogin: string, rawSlug: string): string;
export function resolvePluginPublicRoutePath(
  plugin: { slug: string; trust?: string },
  verifiedOwnerLogin?: string | null,
): string;
