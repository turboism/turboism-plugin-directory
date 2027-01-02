import { withBasePath } from "../base-path.mjs";
import type { ArchiveNormalizationMode } from "@/lib/submissions/archive-normalizer.d.mts";
import type { BytecodeAuditReport } from "@/lib/submissions/bytecode-scan.d.mts";
import type { DevMockSimulatedPr } from "@/lib/submissions/dev-mock-fixtures.d.mts";
import type {
  AuthorCatalogedPlugin,
  AuthorDashboardSummary,
  AuthorSubmissionPrItem,
  AutoMergeManualReviewReason,
  EligibleRepositoryRelease,
  PublicRepositorySummary,
} from "@/lib/submissions/github-client.d.mts";
import type { EditablePluginMetadata } from "@/lib/submissions/metadata-edit.d.mts";
import type { PreflightIssue, SubmissionManifest } from "@/lib/submissions/preflight.d.mts";
import type { PluginMediaManifest } from "@/lib/media/media-manifest.d.mts";

export const AUTH_CHANGED_EVENT = "turboism:auth-changed";
export const AUTH_SESSION_SYNCED_EVENT = "turboism:auth-session-synced";

export interface AuthSessionSyncedDetail {
  authenticated: boolean;
  identityKey: string | null;
}

let hasKnownAuthSessionState = false;
let lastKnownAuthenticated = false;
let lastKnownAuthIdentityKey: string | null = null;
let inFlightAuthSessionPromise: Promise<AuthSessionState> | null = null;

/** Returns whether an auth session sync has been observed in this window. */
export function hasKnownAuthSession(): boolean {
  return hasKnownAuthSessionState;
}

/** Returns whether the most recent synced auth session in this window was authenticated. */
export function getLastKnownAuthenticated(): boolean {
  return lastKnownAuthenticated;
}

/** Returns the canonical identity key of the most recent synced auth session, if authenticated. */
export function getLastKnownAuthIdentityKey(): string | null {
  return lastKnownAuthIdentityKey;
}

/** Builds a stable identity key for an authenticated session, or null when unauthenticated. */
export function getAuthSessionIdentityKey(
  session: AuthSessionState | null | undefined,
): string | null {
  if (!session?.authenticated || !session.user) {
    return null;
  }
  const provider = session.user.provider ?? "github";
  const idPart =
    typeof session.user.githubId === "number" && Number.isFinite(session.user.githubId)
      ? String(session.user.githubId)
      : session.user.login;
  return `${provider}:${idPart}:${session.user.login}`;
}

function createAbortError(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) {
    return signal.reason;
  }
  return new DOMException("The operation was aborted.", "AbortError");
}

function publishAuthSessionSync(
  authenticated: boolean,
  identityKey: string | null = authenticated ? "__authenticated__" : null,
): void {
  if (
    hasKnownAuthSessionState &&
    authenticated === lastKnownAuthenticated &&
    identityKey === lastKnownAuthIdentityKey
  ) {
    return;
  }
  hasKnownAuthSessionState = true;
  lastKnownAuthenticated = authenticated;
  lastKnownAuthIdentityKey = identityKey;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<AuthSessionSyncedDetail>(AUTH_SESSION_SYNCED_EVENT, {
        detail: { authenticated, identityKey },
      }),
    );
  }
}

export const PUBLISHER_SUMMARY_LOCALES = ["zh", "en", "ja", "ko"] as const;
export type PublisherSummaryLocale = (typeof PUBLISHER_SUMMARY_LOCALES)[number];

const BYTES_PER_KIB = 1024;
const BYTES_PER_MIB = 1024 * 1024;

export interface SessionUser {
  githubId: number;
  login: string;
  name: string;
  avatarUrl: string;
  provider?: "github" | "discord" | "google";
}

export interface SessionCapabilities {
  oauthConfigured: boolean;
  discordOauthConfigured?: boolean;
  googleOauthConfigured?: boolean;
  devMockEnabled: boolean;
  submissionBotConfigured: boolean;
}

export interface AuthSessionState {
  authenticated: boolean;
  user: SessionUser | null;
  capabilities: SessionCapabilities;
}

export interface SubmissionApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    details?: {
      issues?: PreflightIssue[];
      [key: string]: unknown;
    };
  };
}

export interface ReleasesLookupResponse {
  repository: {
    id: number;
    fullName: string;
    url: string;
    defaultBranch: string;
    owner?: {
      id?: number;
      login?: string;
      type?: string;
    };
    isMock?: boolean;
  };
  verificationReason: "repo_owner" | "org_public_member" | "publishers_manifest";
  releases: EligibleRepositoryRelease[];
  catalogedPlugin: {
    pluginId: string;
    slug: string;
    existingVersions: string[];
  } | null;
}

export interface PreflightSuccessResponse {
  ok: true;
  isFirstClaim: boolean;
  manifest: SubmissionManifest;
  preview: {
    card: {
      id: string;
      slug: string;
      name: string;
      summary: string;
      trust: string;
      author: string;
      submitterLogin?: string;
      license: string;
      repository: string;
      support: string;
      latestVersion: string;
      channel: string;
      category: string;
      tags: string[];
    };
    localizations: Record<string, { name: string; summary: string }>;
    permissions: Array<{ id: string; scope: string; reason: string }>;
    bytecodeAudit: BytecodeAuditReport;
    readmesHtml: Record<string, string>;
    changelogsHtml?: Record<string, string>;
    packageNormalization?: {
      mode: ArchiveNormalizationMode;
      assetFileName: string;
      size: number;
    };
  };
}

export type SubmitPrSuccessResponse =
  | {
      ok: true;
      simulated: false;
      pr: {
        ok: true;
        action: "created" | "updated" | "merged";
        autoMerged?: boolean;
        manualReviewReasons?: AutoMergeManualReviewReason[];
        prNumber: number;
        prUrl: string;
        branchName: string;
        filePath: string;
        labelsApplied: boolean;
      };
      manifest: SubmissionManifest;
    }
  | {
      ok: true;
      simulated: true;
      mockSimulatedPr: DevMockSimulatedPr;
      manifest: SubmissionManifest;
    };

export interface SubmissionsMineResponse {
  catalogedPlugins: AuthorCatalogedPlugin[];
  submissions: AuthorSubmissionPrItem[];
  prIntegrationConfigured: boolean;
  summary?: AuthorDashboardSummary;
  user: SessionUser;
}

export interface PluginVisibilityUpdateResponse {
  ok: true;
  simulated: boolean;
  changed: boolean;
  pluginId: string;
  hidden: boolean;
  commitSha: string | null;
  commitUrl: string | null;
}

export interface PluginMetadataUpdateResponse {
  ok: true;
  simulated: boolean;
  changed: boolean;
  pluginId: string;
  metadata: EditablePluginMetadata;
  media?: PluginMediaManifest;
  signed?: boolean;
  catalogVersion?: number | null;
  commitSha: string | null;
  commitUrl: string | null;
}

/**
 * Fetches the current OAuth session state without caching, coalescing concurrent
 * in-flight requests while isolating per-caller AbortSignals.
 */
export function fetchAuthSession(signal?: AbortSignal): Promise<AuthSessionState> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }

  if (!inFlightAuthSessionPromise) {
    let settled = false;
    let requestPromise: Promise<AuthSessionState> | null = null;
    requestPromise = (async () => {
      try {
        const response = await fetch(withBasePath("/api/auth/session"), {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(`Session request failed with status ${response.status}`);
        }
        const session = (await response.json()) as AuthSessionState;
        publishAuthSessionSync(Boolean(session.authenticated), getAuthSessionIdentityKey(session));
        return session;
      } finally {
        settled = true;
        if (inFlightAuthSessionPromise === requestPromise) {
          inFlightAuthSessionPromise = null;
        }
      }
    })();
    if (!settled) {
      inFlightAuthSessionPromise = requestPromise;
    }
    if (!signal) {
      return requestPromise;
    }
    return wrapWithAbortSignal(requestPromise, signal);
  }

  const sharedPromise = inFlightAuthSessionPromise;
  if (!signal) {
    return sharedPromise;
  }
  return wrapWithAbortSignal(sharedPromise, signal);
}

function wrapWithAbortSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(createAbortError(signal));
      return;
    }
    const onAbort = () => {
      reject(createAbortError(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/**
 * Terminates the active session cookie and broadcasts an auth state refresh event.
 */
export async function logoutAuthSession(): Promise<boolean> {
  const response = await fetch(withBasePath("/api/auth/logout"), {
    method: "POST",
    credentials: "same-origin",
  });
  if (response.ok) {
    inFlightAuthSessionPromise = null;
    publishAuthSessionSync(false, null);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT));
    }
    return true;
  }
  return false;
}

/**
 * Builds the login endpoint URL with a basePath-qualified return destination.
 */
export function buildGitHubLoginHref(returnPath: string, options?: { mock?: boolean }): string {
  const resolvedReturnTo = withBasePath(returnPath);
  const params = new URLSearchParams({ returnTo: resolvedReturnTo });
  if (options?.mock) {
    params.set("mock", "1");
  }
  return withBasePath(`/api/auth/github/login?${params.toString()}`);
}

/**
 * Resolves a localized message for a structured submission API error code.
 */
export function resolveSubmissionErrorMessage(
  submissionErrors: Record<string, string>,
  code: string | undefined,
  fallbackMessage?: string,
): string {
  if (code && code in submissionErrors) {
    return submissionErrors[code];
  }
  if (fallbackMessage && fallbackMessage.trim().length > 0) {
    return fallbackMessage;
  }
  return submissionErrors.unknown;
}

/**
 * Formats byte sizes for release assets and JAR inspection summaries.
 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < BYTES_PER_KIB) return `${bytes} B`;
  if (bytes < BYTES_PER_MIB) return `${(bytes / BYTES_PER_KIB).toFixed(1)} KiB`;
  return `${(bytes / BYTES_PER_MIB).toFixed(2)} MiB`;
}

/**
 * Validates that an avatar URL uses an allowed HTTPS or inline image data scheme.
 */
export function isSafeAvatarUrl(url: string | undefined): url is string {
  if (!url) return false;
  return url.startsWith("https://") || url.startsWith("data:image/");
}

/**
 * Extracts "<owner>/<repo>" from a canonical GitHub repository URL.
 */
export function extractRepoFullName(repositoryUrl: string): string {
  return repositoryUrl.replace(/^https:\/\/github\.com\//i, "").replace(/\/+$/, "");
}

export type {
  PublicRepositorySummary,
  EligibleRepositoryRelease,
  PreflightIssue,
  AuthorCatalogedPlugin,
  AuthorDashboardSummary,
  AuthorSubmissionPrItem,
};

/**
 * Builds the Discord login endpoint URL with a basePath-qualified return destination.
 */
export function buildDiscordLoginHref(returnPath = "/plugins"): string {
  const resolvedReturnTo = withBasePath(returnPath);
  const params = new URLSearchParams({ returnTo: resolvedReturnTo });
  return withBasePath(`/api/auth/discord/login?${params.toString()}`);
}

/**
 * Builds the Google login endpoint URL with a basePath-qualified return destination.
 */
export function buildGoogleLoginHref(returnPath = "/plugins"): string {
  const resolvedReturnTo = withBasePath(returnPath);
  const params = new URLSearchParams({ returnTo: resolvedReturnTo });
  return withBasePath(`/api/auth/google/login?${params.toString()}`);
}
