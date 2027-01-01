import type { OwnershipRegistry } from "./ownership.d.mts";

export interface SubmissionRouteOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  catalog?: { plugins: Array<Record<string, unknown>> };
  ownership?: OwnershipRegistry;
  catalogPath?: string;
  ownershipPath?: string;
  scheduleAfter?: ((task: () => Promise<void>) => void) | null;
}

export { verifySameOriginMutation } from "../auth/session.d.mts";
export type { VerifySameOriginResult } from "../auth/session.d.mts";

export function handleAuthGitHubLogin(
  request: Request,
  options?: Pick<SubmissionRouteOptions, "env">,
): Promise<Response>;

export function handleAuthGitHubCallback(
  request: Request,
  options?: Pick<SubmissionRouteOptions, "env" | "fetchImpl">,
): Promise<Response>;

export function handleAuthDiscordLogin(
  request: Request,
  options?: Pick<SubmissionRouteOptions, "env">,
): Promise<Response>;

export function handleAuthDiscordCallback(
  request: Request,
  options?: Pick<SubmissionRouteOptions, "env" | "fetchImpl">,
): Promise<Response>;

export function handleAuthGoogleLogin(
  request: Request,
  options?: Pick<SubmissionRouteOptions, "env">,
): Promise<Response>;

export function handleAuthGoogleCallback(
  request: Request,
  options?: Pick<SubmissionRouteOptions, "env" | "fetchImpl">,
): Promise<Response>;

export function handleAuthSession(
  request: Request,
  options?: Pick<SubmissionRouteOptions, "env"> & {
    sqlImpl?: { query: (sql: string, params?: unknown[]) => Promise<unknown[]> };
  },
): Promise<Response>;

export function handleAuthLogout(
  request: Request,
  options?: Pick<SubmissionRouteOptions, "env">,
): Promise<Response>;

export function handleSubmissionsRepos(
  request: Request,
  options?: Pick<SubmissionRouteOptions, "env" | "fetchImpl">,
): Promise<Response>;

export function handleSubmissionsReleases(
  request: Request,
  options?: SubmissionRouteOptions,
): Promise<Response>;

export function handleSubmissionsUploadChunk(
  request: Request,
  options?: Pick<SubmissionRouteOptions, "env" | "fetchImpl">,
): Promise<Response>;

export function handleSubmissionsPreflight(
  request: Request,
  options?: SubmissionRouteOptions,
): Promise<Response>;

export interface CiReleaseRouteOptions extends SubmissionRouteOptions {
  nowMs?: number;
  jwksUrl?: string;
}

export function handleSubmissionsSubmit(
  request: Request,
  options?: SubmissionRouteOptions,
): Promise<Response>;

export function handleSubmissionsCiRelease(
  request: Request,
  options?: CiReleaseRouteOptions,
): Promise<Response>;

export function handleSubmissionsMine(
  request: Request,
  options?: SubmissionRouteOptions,
): Promise<Response>;

export function handleSubmissionsVisibility(
  request: Request,
  options?: SubmissionRouteOptions,
): Promise<Response>;

export function handleSubmissionsMetadata(
  request: Request,
  options?: SubmissionRouteOptions,
): Promise<Response>;

export function handleMediaUpload(
  request: Request,
  options?: SubmissionRouteOptions & { sqlImpl?: unknown },
): Promise<Response>;

export function handleMediaServe(
  request: Request,
  mediaId: string,
  options?: Pick<SubmissionRouteOptions, "env"> & { sqlImpl?: unknown },
): Promise<Response>;
