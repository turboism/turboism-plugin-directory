export const GITHUB_OIDC_ISSUER: "https://token.actions.githubusercontent.com";
export const GITHUB_OIDC_JWKS_URL: "https://token.actions.githubusercontent.com/.well-known/jwks";
export const DEFAULT_JWKS_CACHE_TTL_MS: number;
export const DEFAULT_OIDC_CLOCK_SKEW_SECONDS: number;

export const OIDC_ERROR_CODES: Readonly<{
  MISSING_TOKEN: "oidc_token_missing";
  INVALID_TOKEN: "oidc_token_invalid";
  JWKS_FETCH_FAILED: "oidc_jwks_fetch_failed";
  UNKNOWN_KEY_ID: "oidc_unknown_key_id";
  INVALID_SIGNATURE: "oidc_signature_invalid";
  INVALID_ISSUER: "oidc_issuer_invalid";
  INVALID_AUDIENCE: "oidc_audience_invalid";
  TOKEN_EXPIRED: "oidc_token_expired";
  TOKEN_NOT_ACTIVE: "oidc_token_not_active";
  TOKEN_REPLAYED: "oidc_token_replayed";
  INVALID_CLAIMS: "oidc_claims_invalid";
  UNTRUSTED_CONTEXT: "oidc_untrusted_context";
}>;

export interface ParsedJobWorkflowRef {
  repository: string;
  workflowPath: string;
  workflowRef: string;
}

export interface VerifiedGitHubOidcClaims {
  jti: string;
  iss: string;
  aud: string;
  exp: number;
  nbf: number | null;
  iat: number | null;
  repositoryId: number;
  repository: string;
  actorId: number;
  actor: string;
  jobWorkflowRef: string;
  workflowPath: string;
  workflowRef: string;
  ref: string;
  sha: string;
  environment: string | null;
  eventName: string | null;
}

export interface VerifyGitHubOidcOptions {
  expectedAudience: string;
  expectedIssuer?: string;
  jwksUrl?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  clockSkewSeconds?: number;
  cacheTtlMs?: number;
}

export type VerifyGitHubOidcResult =
  | { ok: true; claims: VerifiedGitHubOidcClaims }
  | { ok: false; status: number; code: string; message: string };

export function extractBearerToken(
  requestOrHeader: Request | Headers | string | null | undefined,
): string | null;

export function parseJobWorkflowRef(jobWorkflowRef: unknown): ParsedJobWorkflowRef | null;

export function verifyGitHubOidcToken(
  token: string,
  options: VerifyGitHubOidcOptions,
): Promise<VerifyGitHubOidcResult>;

export function resetGitHubOidcCachesForTest(): void;
