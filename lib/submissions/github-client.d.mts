import type { OwnershipRegistry } from "./ownership.d.mts";
import type { EditablePluginMetadata, PluginMetadataEditPayload } from "./metadata-edit.d.mts";
import type { SubmissionManifest } from "./preflight.d.mts";
import type { PluginMediaManifest } from "../media/media-manifest.d.mts";

export const DEFAULT_DIRECTORY_REPO: string;
export const DEFAULT_DIRECTORY_BASE_BRANCH: string;
export const MAX_OPEN_SUBMISSION_PRS_PER_AUTHOR: number;
export const MAX_RELEASE_REDIRECTS: number;
export const ALLOWED_RELEASE_DOWNLOAD_HOSTS: readonly string[];

export const LABEL_PLUGIN_SUBMISSION: string;
export const LABEL_DIRECT_UPLOAD: string;
export const LABEL_NEEDS_SECURITY_REVIEW: string;
export const LABEL_AUTHOR_ID_PREFIX: string;
export const LABEL_SLUG_PREFIX: string;
export const SUBMISSION_BRANCH_PREFIX: string;
export const SUBMISSION_DIR_PREFIX: string;
export const OWNERSHIP_FILE_PATH: string;
export const SOURCE_CATALOG_FILE_PATH: string;
export const HOSTED_SUBMISSION_TAG_PREFIX: string;

export const ERROR_CODES: Readonly<{
  GITHUB_OAUTH_CONFIG_MISSING: "github_oauth_config_missing";
  GITHUB_OAUTH_EXCHANGE_FAILED: "github_oauth_exchange_failed";
  GITHUB_USER_FETCH_FAILED: "github_user_fetch_failed";
  GITHUB_APP_CONFIG_MISSING: "github_app_config_missing";
  GITHUB_API_ERROR: "github_api_error";
  SUBMISSION_RATE_LIMITED: "submission_rate_limited";
  SLUG_COLLISION: "slug_collision";
  UNTRUSTED_DOWNLOAD_HOST: "untrusted_download_host";
  REDIRECT_LIMIT_EXCEEDED: "redirect_limit_exceeded";
  ARTIFACT_SIZE_INVALID: "artifact_size_invalid";
  ARTIFACT_HASH_CONFLICT: "artifact_hash_conflict";
  TAG_RESOLUTION_FAILED: "tag_resolution_failed";
  INVALID_MANIFEST: "invalid_manifest";
  PLUGIN_NOT_FOUND: "plugin_not_found";
  NOT_PLUGIN_OWNER: "not_plugin_owner";
  INVALID_METADATA_REQUEST: "invalid_metadata_request";
  CATALOG_SIGNING_NOT_CONFIGURED: "catalog_signing_not_configured";
}>;

export interface SubmissionRuntimeConfig {
  githubOAuthClientId: string;
  githubOAuthClientSecret: string;
  authSessionSecret: string;
  hasConfiguredSessionSecret: boolean;
  githubSubmissionAppId: string;
  githubSubmissionInstallationId: string;
  githubSubmissionPrivateKeyPem: string;
  directoryRepo: string;
  directoryBaseBranch: string;
  publicAppOrigin: string;
  devMockEnabled: boolean;
  oauthConfigured: boolean;
  discordClientId: string;
  discordClientSecret: string;
  discordOauthConfigured: boolean;
  googleClientId: string;
  googleClientSecret: string;
  googleOauthConfigured: boolean;
  submissionBotConfigured: boolean;
}

export interface AuthenticatedGitHubUser {
  githubId: number;
  login: string;
  name: string;
  avatarUrl: string;
}

export interface PublicRepositorySummary {
  id: number;
  name: string;
  fullName: string;
  htmlUrl: string;
  description: string;
  defaultBranch: string;
  private: boolean;
  archived: boolean;
  disabled: boolean;
  updatedAt: string;
  owner: {
    id: number;
    login: string;
    type: string;
  };
  isMock?: boolean;
}

export interface RemotePublisherVerificationResult {
  ok: boolean;
  reason?: "repo_owner" | "org_public_member" | "publishers_manifest";
  error?: string;
  repo?: {
    id: number;
    fullName: string;
    url: string;
    defaultBranch: string;
    owner: {
      id: number;
      login: string;
      type: string;
    };
  };
}

export interface EligibleReleaseAsset {
  id: number;
  name: string;
  size: number;
  contentType: string;
  browserDownloadUrl: string;
}

export interface EligibleRepositoryRelease {
  id: number;
  tagName: string;
  name: string;
  body?: string;
  htmlUrl: string;
  prerelease: boolean;
  channel: "stable" | "preview";
  publishedAt: string;
  sourceRevision: string;
  isMock?: boolean;
  assets: EligibleReleaseAsset[];
}

export type AutoMergeManualReviewReasonCode =
  | "high_risk_level"
  | "undeclared_capabilities"
  | "native_extension_binaries"
  | "skipped_python_audit";

export interface AutoMergeManualReviewReason {
  code: AutoMergeManualReviewReasonCode;
  message: string;
  details?: string[];
}

export interface AutoMergeEligibility {
  eligible: boolean;
  manualReviewReasons: AutoMergeManualReviewReason[];
}

export interface SubmissionPrPayload {
  branchName: string;
  filePath: string;
  labels: string[];
  title: string;
  body: string;
  contentText: string;
  autoMergeEligible: boolean;
  manualReviewReasons: AutoMergeManualReviewReason[];
}

export interface SubmissionPrecheckPullRequest {
  number: number;
  html_url?: string;
  [key: string]: unknown;
}

export interface SubmissionPrecheckContext {
  existingPr: SubmissionPrecheckPullRequest | null;
  baseSha: string;
  slugCollisionVerified: boolean;
  rateLimitChecked: boolean;
}

export type StageDirectUploadReleaseResult =
  | {
      ok: true;
      repoId: number;
      repoFullName: string;
      repoUrl: string;
      defaultBranch: string;
      releaseTag: string;
      releaseUrl: string;
      artifactUrl: string;
      publishedAt: string;
      sourceRevision: string;
      sha256: string;
      size: number;
      precheckContext: SubmissionPrecheckContext;
    }
  | {
      ok: false;
      code: "submission_rate_limited";
      message: string;
      details?: Record<string, unknown>;
    };

export type CreateOrUpdateSubmissionPrResult =
  | {
      ok: true;
      action: "created" | "updated" | "merged";
      autoMerged?: boolean;
      manualReviewReasons?: AutoMergeManualReviewReason[];
      prNumber: number;
      prUrl: string;
      branchName: string;
      filePath: string;
      labelsApplied: boolean;
    }
  | {
      ok: false;
      code: "submission_rate_limited";
      message: string;
      details?: Record<string, unknown>;
    };

export interface AuthorCatalogedPlugin {
  pluginId: string;
  slug: string;
  name: string;
  author?: string;
  summary?: string;
  support?: string;
  category?: string;
  tags?: string[];
  localizations?: Record<string, { name: string; summary: string }>;
  trust: string;
  repository: string;
  releaseHostRepository?: string;
  isDirectHosted?: boolean;
  claimedAt: string;
  latestVersion: string | null;
  releasesCount: number;
  hidden?: boolean;
  media?: PluginMediaManifest;
  downloads?: number;
  likes?: number;
  ratingCount?: number;
  ratingAverage?: number | null;
  unrepliedReviewCount?: number;
  latestReviewAt?: string | null;
}

export interface AuthorDashboardSummary {
  totalDownloads: number;
  totalLikes: number;
  totalRatingCount: number;
  weightedRatingAverage: number | null;
  totalUnrepliedReviewCount: number;
  hiddenUnrepliedReviewCount?: number;
  metricsAvailable?: boolean;
  reviewStatsAvailable?: boolean;
}

export interface AuthorSubmissionPrItem {
  number: number;
  title: string;
  htmlUrl: string;
  state: string;
  mergedAt: string | null;
  createdAt: string;
  updatedAt: string;
  slug: string | null;
  labels: string[];
}

export interface AuthorSubmissionsResult {
  catalogedPlugins: AuthorCatalogedPlugin[];
  submissions: AuthorSubmissionPrItem[];
  prIntegrationConfigured: boolean;
}

export function resolveSubmissionRuntimeConfig(
  env?: Record<string, string | undefined>,
): SubmissionRuntimeConfig;

export function buildGitHubAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string;

export function exchangeGitHubOAuthCode(params: {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  fetchImpl?: typeof fetch;
}): Promise<{ accessToken: string; tokenType: string; scope: string }>;

export function fetchAuthenticatedGitHubUser(params: {
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<AuthenticatedGitHubUser>;

export function createGitHubAppJwt(params: {
  appId: string | number;
  privateKeyPem: string;
  nowSeconds?: number;
}): string;

export function createInstallationAccessToken(params: {
  appId: string | number;
  installationId: string | number;
  privateKeyPem: string;
  fetchImpl?: typeof fetch;
  nowSeconds?: number;
}): Promise<{ token: string; expiresAt: string; permissions: Record<string, string> }>;

export function invalidateInstallationAccessToken(params: {
  appId: string | number;
  installationId: string | number;
  privateKeyPem: string;
  fetchImpl?: typeof fetch;
}): boolean;

export function clearInstallationAccessTokenCache(): void;

export function getPrivateKeyParseCount(): number;

export function withInstallationAccessToken<T>(params: {
  appId: string | number;
  installationId: string | number;
  privateKeyPem: string;
  fetchImpl?: typeof fetch;
  run: (installationToken: string) => Promise<T>;
}): Promise<T>;

export function listPublicUserRepositories(params: {
  login: string;
  fetchImpl?: typeof fetch;
  authToken?: string;
}): Promise<PublicRepositorySummary[]>;

export function verifyRemoteRepositoryPublisher(params: {
  owner: string;
  repo: string;
  submitter: { githubId: number; login: string };
  fetchImpl?: typeof fetch;
  authToken?: string;
}): Promise<RemotePublisherVerificationResult>;

export function resolveReleaseTagCommitSha(params: {
  owner: string;
  repo: string;
  tagName: string;
  fetchImpl?: typeof fetch;
  authToken?: string;
}): Promise<string>;

export function getEligibleRepositoryReleaseByTag(params: {
  owner: string;
  repo: string;
  tagName: string;
  fetchImpl?: typeof fetch;
  authToken?: string;
}): Promise<EligibleRepositoryRelease | null>;

export function listEligibleRepositoryReleases(params: {
  owner: string;
  repo: string;
  fetchImpl?: typeof fetch;
  authToken?: string;
}): Promise<EligibleRepositoryRelease[]>;

export function downloadGitHubReleaseJarBytes(params: {
  url: string;
  expectedSize?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ bytes: Buffer; size: number; sha256: string }>;

export function downloadGitHubReleaseJar(params: {
  url: string;
  expectedSize?: number;
  destPath: string;
  fetchImpl?: typeof fetch;
}): Promise<{ path: string; size: number; sha256: string }>;

export function buildHostedSubmissionReleaseTag(slug: string, version: string): string;

export function stageDirectUploadReleaseAsset(params: {
  slug: string;
  pluginId: string;
  pluginName: string;
  version: string;
  channel: "stable" | "preview";
  assetFileName: string;
  jarBytes: Buffer | Uint8Array;
  artifactSha256?: string;
  submitter: { githubId: number; login: string };
  installationToken: string;
  directoryRepo?: string;
  baseBranch?: string;
  catalog?: { plugins?: Array<Record<string, unknown>> };
  fetchImpl?: typeof fetch;
}): Promise<StageDirectUploadReleaseResult>;

export function evaluateAutoMergeEligibility(manifest: SubmissionManifest): AutoMergeEligibility;

export function buildSubmissionPrPayload(manifest: SubmissionManifest): SubmissionPrPayload;

export function createOrUpdateSubmissionPr(params: {
  manifest: SubmissionManifest;
  installationToken: string;
  directoryRepo?: string;
  baseBranch?: string;
  fetchImpl?: typeof fetch;
  precheckContext?: SubmissionPrecheckContext | null;
}): Promise<CreateOrUpdateSubmissionPrResult>;

export interface UpdatePluginVisibilityResult {
  ok: true;
  changed: boolean;
  pluginId: string;
  hidden: boolean;
  commitSha: string | null;
  commitUrl: string | null;
}

export function fetchRemoteOwnershipRegistry(params: {
  installationToken: string;
  directoryRepo?: string;
  baseBranch?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ registry: OwnershipRegistry; sha: string }>;

export function updatePluginVisibility(params: {
  pluginId: string;
  hidden: boolean;
  ownerGithubId: number;
  installationToken: string;
  directoryRepo?: string;
  baseBranch?: string;
  fetchImpl?: typeof fetch;
}): Promise<UpdatePluginVisibilityResult>;

export interface UpdatePluginMetadataResult {
  ok: true;
  changed: boolean;
  pluginId: string;
  metadata: EditablePluginMetadata;
  commitSha: string | null;
  commitUrl: string | null;
}

export function fetchRemoteSourceCatalog(params: {
  installationToken: string;
  directoryRepo?: string;
  baseBranch?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ catalog: Record<string, unknown>; sha: string }>;

export function updatePluginMetadata(params: {
  pluginId: string;
  metadata: PluginMetadataEditPayload;
  ownerGithubId: number;
  installationToken: string;
  directoryRepo?: string;
  baseBranch?: string;
  fetchImpl?: typeof fetch;
}): Promise<UpdatePluginMetadataResult>;

export function listAuthorSubmissions(params: {
  githubId: number;
  installationToken?: string;
  directoryRepo?: string;
  baseBranch?: string;
  catalog:
    | { plugins: Array<Record<string, unknown>> }
    | Promise<{ plugins: Array<Record<string, unknown>> }>;
  ownership: OwnershipRegistry;
  resolvedOwnershipClaims?:
    Record<string, OwnershipClaim> | null | Promise<Record<string, OwnershipClaim> | null>;
  skipRemoteOwnership?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<AuthorSubmissionsResult>;
