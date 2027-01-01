// Zero-dependency GitHub Actions OIDC JWT verifier using Node.js native crypto
// and cached JWKS lookup for headless plugin directory CI releases.
import { createPublicKey, verify as cryptoVerify } from "node:crypto";
import { parseStrictJson } from "../catalog-v2/catalog.mjs";

export const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
export const GITHUB_OIDC_JWKS_URL = "https://token.actions.githubusercontent.com/.well-known/jwks";
export const DEFAULT_JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_JWKS_REFRESH_COOLDOWN_MS = 30 * 1000;
export const DEFAULT_OIDC_CLOCK_SKEW_SECONDS = 60;

const MAX_OIDC_TOKEN_BYTES = 16 * 1024;
const MAX_JWKS_BYTES = 256 * 1024;
const DEFAULT_JWKS_TIMEOUT_MS = 10_000;
const MAX_JTI_LENGTH = 256;
const MAX_REPLAY_CACHE_ENTRIES = 10_000;
const MILLISECONDS_PER_SECOND = 1000;

const RE_BASE64URL = /^[A-Za-z0-9_-]+$/;
const RE_REPO_FULL_NAME = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const RE_GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;
const RE_POSITIVE_INT_STRING = /^[1-9]\d{0,15}$/;
const RE_HEX_SHA_40 = /^[0-9a-f]{40}$/i;
const RE_JOB_WORKFLOW_REF =
  /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(\.github\/workflows\/[A-Za-z0-9._-]+\.(?:ya?ml))@(.+)$/;
const RE_CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

const DISALLOWED_PR_EVENTS = new Set([
  "pull_request",
  "pull_request_target",
  "pull_request_review",
  "pull_request_review_comment",
]);

export const OIDC_ERROR_CODES = Object.freeze({
  MISSING_TOKEN: "oidc_token_missing",
  INVALID_TOKEN: "oidc_token_invalid",
  JWKS_FETCH_FAILED: "oidc_jwks_fetch_failed",
  UNKNOWN_KEY_ID: "oidc_unknown_key_id",
  INVALID_SIGNATURE: "oidc_signature_invalid",
  INVALID_ISSUER: "oidc_issuer_invalid",
  INVALID_AUDIENCE: "oidc_audience_invalid",
  TOKEN_EXPIRED: "oidc_token_expired",
  TOKEN_NOT_ACTIVE: "oidc_token_not_active",
  TOKEN_REPLAYED: "oidc_token_replayed",
  INVALID_CLAIMS: "oidc_claims_invalid",
  UNTRUSTED_CONTEXT: "oidc_untrusted_context",
});

/** @type {Map<string, { keysByKid: Map<string, import("node:crypto").KeyObject>, fetchedAtMs: number, expiresAtMs: number }>} */
const jwksCache = new Map();

/** @type {Map<string, Promise<{ ok: true, keysByKid: Map<string, import("node:crypto").KeyObject> } | { ok: false, status: number, code: string, message: string }>>} */
const jwksInFlight = new Map();

/** @type {Map<string, number>} */
const seenJtiExpirySec = new Map();

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fromBase64Url(encoded) {
  if (typeof encoded !== "string" || encoded.length === 0 || !RE_BASE64URL.test(encoded)) {
    return null;
  }
  const buffer = Buffer.from(encoded, "base64url");
  if (buffer.toString("base64url") !== encoded) {
    return null;
  }
  return buffer;
}

function decodeJwtJsonPart(encoded) {
  const bytes = fromBase64Url(encoded);
  if (bytes === null) {
    return null;
  }
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  try {
    const parsed = parseStrictJson(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parsePositiveIntClaim(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string" && RE_POSITIVE_INT_STRING.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function normalizeNowMs(nowMs) {
  const value = nowMs === undefined ? Date.now() : nowMs;
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("nowMs must be a non-negative finite number.");
  }
  return value;
}

function normalizeRefreshCooldownMs(refreshCooldownMs) {
  const value =
    refreshCooldownMs === undefined ? DEFAULT_JWKS_REFRESH_COOLDOWN_MS : refreshCooldownMs;
  if (!Number.isFinite(value) || value < 0) {
    throw new Error("refreshCooldownMs must be a non-negative finite number.");
  }
  return value;
}

function pruneExpiredJtis(nowSec) {
  for (const [jti, expiresAtSec] of seenJtiExpirySec) {
    if (expiresAtSec <= nowSec) {
      seenJtiExpirySec.delete(jti);
    }
  }
  while (seenJtiExpirySec.size >= MAX_REPLAY_CACHE_ENTRIES) {
    const oldestKey = seenJtiExpirySec.keys().next().value;
    if (oldestKey === undefined) break;
    seenJtiExpirySec.delete(oldestKey);
  }
}

async function readBoundedText(response, maxBytes) {
  const contentLengthHeader = response.headers?.get?.("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel?.().catch(() => {});
      throw new Error(`JWKS response exceeds ${maxBytes} bytes.`);
    }
  }
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`JWKS response exceeds ${maxBytes} bytes.`);
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`JWKS response exceeds ${maxBytes} bytes.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

function parseJwksKeys(rawText) {
  const parsed = parseStrictJson(rawText);
  if (!isPlainObject(parsed) || !Array.isArray(parsed.keys)) {
    throw new Error("JWKS payload must contain a keys array.");
  }
  const keysByKid = new Map();
  for (const jwk of parsed.keys) {
    if (!isPlainObject(jwk)) continue;
    if (jwk.kty !== "RSA") continue;
    if (typeof jwk.kid !== "string" || jwk.kid.length === 0) continue;
    if (typeof jwk.n !== "string" || typeof jwk.e !== "string") continue;
    if (jwk.use !== undefined && jwk.use !== "sig") continue;
    if (jwk.alg !== undefined && jwk.alg !== "RS256") continue;
    try {
      const publicKey = createPublicKey({
        key: { kty: "RSA", n: jwk.n, e: jwk.e },
        format: "jwk",
      });
      keysByKid.set(jwk.kid, publicKey);
    } catch {
      // Skip malformed JWK entries rather than failing valid sibling keys.
    }
  }
  if (keysByKid.size === 0) {
    throw new Error("JWKS payload contained no usable RSA signing keys.");
  }
  return keysByKid;
}

function fetchJwksKeys({ jwksUrl, fetchImpl, nowMs, cacheTtlMs }) {
  const existingInFlight = jwksInFlight.get(jwksUrl);
  if (existingInFlight) {
    return existingInFlight;
  }

  let settled = false;
  const loadPromise = (async () => {
    try {
      let response;
      try {
        response = await fetchImpl(jwksUrl, {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(DEFAULT_JWKS_TIMEOUT_MS),
        });
      } catch (error) {
        return {
          ok: false,
          status: 503,
          code: OIDC_ERROR_CODES.JWKS_FETCH_FAILED,
          message: `Failed to fetch GitHub OIDC JWKS: ${error instanceof Error ? error.message : String(error)}`,
        };
      }

      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {});
        return {
          ok: false,
          status: 503,
          code: OIDC_ERROR_CODES.JWKS_FETCH_FAILED,
          message: `GitHub OIDC JWKS endpoint returned HTTP ${response.status}.`,
        };
      }

      let keysByKid;
      try {
        const rawText = await readBoundedText(response, MAX_JWKS_BYTES);
        keysByKid = parseJwksKeys(rawText);
      } catch (error) {
        return {
          ok: false,
          status: 503,
          code: OIDC_ERROR_CODES.JWKS_FETCH_FAILED,
          message: `Invalid GitHub OIDC JWKS payload: ${error instanceof Error ? error.message : String(error)}`,
        };
      }

      if (jwksInFlight.get(jwksUrl) === loadPromise) {
        jwksCache.set(jwksUrl, {
          keysByKid,
          fetchedAtMs: nowMs,
          expiresAtMs: nowMs + cacheTtlMs,
        });
      }

      return { ok: true, keysByKid };
    } finally {
      settled = true;
      if (jwksInFlight.get(jwksUrl) === loadPromise) {
        jwksInFlight.delete(jwksUrl);
      }
    }
  })();

  if (!settled) {
    jwksInFlight.set(jwksUrl, loadPromise);
  }
  return loadPromise;
}

async function resolveSigningKey({
  kid,
  jwksUrl,
  fetchImpl,
  nowMs,
  cacheTtlMs,
  refreshCooldownMs,
  forceRefresh = false,
}) {
  const cached = jwksCache.get(jwksUrl);
  const hasFreshCache = Boolean(cached && cached.expiresAtMs > nowMs);
  if (!forceRefresh && hasFreshCache) {
    const hit = cached.keysByKid.get(kid);
    if (hit) {
      return { ok: true, key: hit, fromCache: true };
    }
  }

  const inRefreshCooldown =
    hasFreshCache &&
    refreshCooldownMs > 0 &&
    nowMs - cached.fetchedAtMs < refreshCooldownMs &&
    !jwksInFlight.has(jwksUrl);

  if (inRefreshCooldown) {
    if (forceRefresh) {
      return { ok: true, key: null, fromCache: true, skippedRefresh: true };
    }
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.UNKNOWN_KEY_ID,
      message: `OIDC signing key "${kid}" was not found in GitHub JWKS.`,
    };
  }

  const fetched = await fetchJwksKeys({
    jwksUrl,
    fetchImpl,
    nowMs,
    cacheTtlMs,
  });
  if (!fetched.ok) {
    return fetched;
  }

  const key = fetched.keysByKid.get(kid) ?? null;
  if (!key) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.UNKNOWN_KEY_ID,
      message: `OIDC signing key "${kid}" was not found in GitHub JWKS.`,
    };
  }
  return { ok: true, key, fromCache: false };
}

/**
 * Extracts a Bearer token from an Authorization header or Web API Request.
 * @param {Request | Headers | string | null | undefined} requestOrHeader
 * @returns {string | null}
 */
export function extractBearerToken(requestOrHeader) {
  let rawHeader = "";
  if (typeof requestOrHeader === "string") {
    rawHeader = requestOrHeader;
  } else if (requestOrHeader && typeof requestOrHeader.get === "function") {
    rawHeader = requestOrHeader.get("authorization") ?? "";
  } else if (
    requestOrHeader &&
    requestOrHeader.headers &&
    typeof requestOrHeader.headers.get === "function"
  ) {
    rawHeader = requestOrHeader.headers.get("authorization") ?? "";
  }
  const match = /^\s*Bearer\s+([^\s]+)\s*$/i.exec(rawHeader);
  return match ? match[1] : null;
}

/**
 * Parses and validates a GitHub Actions `job_workflow_ref` claim.
 * Expected format: `<owner>/<repo>/.github/workflows/<file>.(yml|yaml)@<ref>`.
 * @param {unknown} jobWorkflowRef
 * @returns {{ repository: string, workflowPath: string, workflowRef: string } | null}
 */
export function parseJobWorkflowRef(jobWorkflowRef) {
  if (
    typeof jobWorkflowRef !== "string" ||
    jobWorkflowRef.length === 0 ||
    jobWorkflowRef.length > 512 ||
    RE_CONTROL_CHARS.test(jobWorkflowRef)
  ) {
    return null;
  }
  const match = RE_JOB_WORKFLOW_REF.exec(jobWorkflowRef);
  if (!match) {
    return null;
  }
  const repository = match[1];
  const workflowPath = match[2];
  const workflowRef = match[3];
  const repoParts = RE_REPO_FULL_NAME.exec(repository);
  if (
    !repoParts ||
    repoParts[1] === "." ||
    repoParts[1] === ".." ||
    repoParts[2] === "." ||
    repoParts[2] === ".."
  ) {
    return null;
  }
  if (workflowPath.includes("..") || workflowRef.length === 0 || workflowRef.includes(" ")) {
    return null;
  }
  return {
    repository,
    workflowPath,
    workflowRef,
  };
}

/**
 * Verifies a GitHub Actions OIDC RS256 JWT against GitHub's JWKS and enforces
 * issuer, audience, expiry, not-before, anti-replay (`jti`), and non-PR context checks.
 * @param {string} token
 * @param {{ expectedAudience: string, expectedIssuer?: string, jwksUrl?: string, fetchImpl?: typeof fetch, nowMs?: number, clockSkewSeconds?: number, cacheTtlMs?: number, refreshCooldownMs?: number }} options
 */
export async function verifyGitHubOidcToken(
  token,
  {
    expectedAudience,
    expectedIssuer = GITHUB_OIDC_ISSUER,
    jwksUrl = GITHUB_OIDC_JWKS_URL,
    fetchImpl = fetch,
    nowMs = undefined,
    clockSkewSeconds = DEFAULT_OIDC_CLOCK_SKEW_SECONDS,
    cacheTtlMs = DEFAULT_JWKS_CACHE_TTL_MS,
    refreshCooldownMs = DEFAULT_JWKS_REFRESH_COOLDOWN_MS,
  },
) {
  if (typeof expectedAudience !== "string" || expectedAudience.trim().length === 0) {
    throw new Error("expectedAudience must be a non-empty string.");
  }
  if (typeof token !== "string" || token.trim().length === 0) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.MISSING_TOKEN,
      message: "GitHub Actions OIDC Bearer token is required.",
    };
  }
  if (Buffer.byteLength(token, "utf8") > MAX_OIDC_TOKEN_BYTES) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_TOKEN,
      message: "OIDC token exceeds maximum allowed size.",
    };
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_TOKEN,
      message: "OIDC token must be a compact 3-part JWS.",
    };
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodeJwtJsonPart(encodedHeader);
  const payload = decodeJwtJsonPart(encodedPayload);
  const signatureBytes = fromBase64Url(encodedSignature);
  if (!header || !payload || !signatureBytes) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_TOKEN,
      message: "OIDC token header, payload, or signature encoding is invalid.",
    };
  }

  if (header.alg !== "RS256") {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_TOKEN,
      message: `Unsupported OIDC signing algorithm "${String(header.alg ?? "")}"; expected RS256.`,
    };
  }
  if (header.typ !== undefined && header.typ !== "JWT") {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_TOKEN,
      message: `Unsupported OIDC token type "${String(header.typ)}".`,
    };
  }
  if (typeof header.kid !== "string" || header.kid.length === 0 || header.kid.length > 256) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_TOKEN,
      message: "OIDC token header must include a valid kid.",
    };
  }

  const resolvedNowMs = normalizeNowMs(nowMs);
  const resolvedRefreshCooldownMs = normalizeRefreshCooldownMs(refreshCooldownMs);
  const nowSec = Math.floor(resolvedNowMs / MILLISECONDS_PER_SECOND);

  const keyLookup = await resolveSigningKey({
    kid: header.kid,
    jwksUrl,
    fetchImpl,
    nowMs: resolvedNowMs,
    cacheTtlMs,
    refreshCooldownMs: resolvedRefreshCooldownMs,
  });
  if (!keyLookup.ok) {
    return keyLookup;
  }

  const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, "utf8");
  let signatureValid = cryptoVerify("RSA-SHA256", signingInput, keyLookup.key, signatureBytes);
  if (!signatureValid && keyLookup.fromCache) {
    const refreshed = await resolveSigningKey({
      kid: header.kid,
      jwksUrl,
      fetchImpl,
      nowMs: resolvedNowMs,
      cacheTtlMs,
      refreshCooldownMs: resolvedRefreshCooldownMs,
      forceRefresh: true,
    });
    if (!refreshed.ok) {
      return refreshed;
    }
    if (!refreshed.skippedRefresh && refreshed.key) {
      signatureValid = cryptoVerify("RSA-SHA256", signingInput, refreshed.key, signatureBytes);
    }
  }

  if (!signatureValid) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_SIGNATURE,
      message: "OIDC token signature verification failed.",
    };
  }

  if (payload.iss !== expectedIssuer) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_ISSUER,
      message: `OIDC token issuer must be "${expectedIssuer}".`,
    };
  }

  const normalizedAudience = expectedAudience.trim();
  const audMatches =
    payload.aud === normalizedAudience ||
    (Array.isArray(payload.aud) && payload.aud.includes(normalizedAudience));
  if (!audMatches) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_AUDIENCE,
      message: `OIDC token audience must include "${normalizedAudience}".`,
    };
  }

  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp)) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_CLAIMS,
      message: "OIDC token must include a numeric exp claim.",
    };
  }
  if (nowSec > payload.exp + clockSkewSeconds) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.TOKEN_EXPIRED,
      message: "OIDC token has expired.",
    };
  }

  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== "number" || !Number.isFinite(payload.nbf)) {
      return {
        ok: false,
        status: 401,
        code: OIDC_ERROR_CODES.INVALID_CLAIMS,
        message: "OIDC token nbf claim must be numeric.",
      };
    }
    if (nowSec + clockSkewSeconds < payload.nbf) {
      return {
        ok: false,
        status: 401,
        code: OIDC_ERROR_CODES.TOKEN_NOT_ACTIVE,
        message: "OIDC token is not yet valid (nbf).",
      };
    }
  }

  if (payload.iat !== undefined) {
    if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat)) {
      return {
        ok: false,
        status: 401,
        code: OIDC_ERROR_CODES.INVALID_CLAIMS,
        message: "OIDC token iat claim must be numeric.",
      };
    }
    if (nowSec + clockSkewSeconds < payload.iat) {
      return {
        ok: false,
        status: 401,
        code: OIDC_ERROR_CODES.TOKEN_NOT_ACTIVE,
        message: "OIDC token issued-at timestamp is in the future.",
      };
    }
  }

  if (
    typeof payload.jti !== "string" ||
    payload.jti.length === 0 ||
    payload.jti.length > MAX_JTI_LENGTH ||
    RE_CONTROL_CHARS.test(payload.jti)
  ) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.INVALID_CLAIMS,
      message: "OIDC token must include a non-empty jti claim.",
    };
  }

  const repositoryId = parsePositiveIntClaim(payload.repository_id);
  const repository = typeof payload.repository === "string" ? payload.repository.trim() : "";
  const repoMatch = RE_REPO_FULL_NAME.exec(repository);
  if (
    repositoryId === null ||
    !repoMatch ||
    repoMatch[1] === "." ||
    repoMatch[1] === ".." ||
    repoMatch[2] === "." ||
    repoMatch[2] === ".."
  ) {
    return {
      ok: false,
      status: 403,
      code: OIDC_ERROR_CODES.INVALID_CLAIMS,
      message: "OIDC token must include valid repository and repository_id claims.",
    };
  }

  const actorId = parsePositiveIntClaim(payload.actor_id);
  const actor = typeof payload.actor === "string" ? payload.actor.trim() : "";
  if (actorId === null || !RE_GITHUB_LOGIN.test(actor)) {
    return {
      ok: false,
      status: 403,
      code: OIDC_ERROR_CODES.INVALID_CLAIMS,
      message: "OIDC token must include valid actor and actor_id claims.",
    };
  }

  const parsedWorkflowRef = parseJobWorkflowRef(payload.job_workflow_ref);
  if (!parsedWorkflowRef) {
    return {
      ok: false,
      status: 403,
      code: OIDC_ERROR_CODES.INVALID_CLAIMS,
      message: "OIDC token must include a valid job_workflow_ref claim.",
    };
  }

  const ref = typeof payload.ref === "string" ? payload.ref.trim() : "";
  const sha = typeof payload.sha === "string" ? payload.sha.trim().toLowerCase() : "";
  if (ref.length === 0 || RE_CONTROL_CHARS.test(ref) || !RE_HEX_SHA_40.test(sha)) {
    return {
      ok: false,
      status: 403,
      code: OIDC_ERROR_CODES.INVALID_CLAIMS,
      message: "OIDC token must include valid ref and 40-character hex sha claims.",
    };
  }

  const eventName =
    typeof payload.event_name === "string" && payload.event_name.trim().length > 0
      ? payload.event_name.trim()
      : null;
  const headRef =
    typeof payload.head_ref === "string" && payload.head_ref.trim().length > 0
      ? payload.head_ref.trim()
      : null;
  const environment =
    typeof payload.environment === "string" && payload.environment.trim().length > 0
      ? payload.environment.trim()
      : null;

  if (
    (eventName !== null && DISALLOWED_PR_EVENTS.has(eventName)) ||
    ref.startsWith("refs/pull/") ||
    headRef !== null
  ) {
    return {
      ok: false,
      status: 403,
      code: OIDC_ERROR_CODES.UNTRUSTED_CONTEXT,
      message: "Pull request and fork workflow contexts are not permitted for CI releases.",
    };
  }

  if (parsedWorkflowRef.repository.toLowerCase() !== repository.toLowerCase()) {
    return {
      ok: false,
      status: 403,
      code: OIDC_ERROR_CODES.UNTRUSTED_CONTEXT,
      message: "OIDC job_workflow_ref must belong to the same repository as the release.",
    };
  }

  pruneExpiredJtis(nowSec);
  const existingReplayExpiry = seenJtiExpirySec.get(payload.jti);
  if (existingReplayExpiry !== undefined && existingReplayExpiry > nowSec) {
    return {
      ok: false,
      status: 401,
      code: OIDC_ERROR_CODES.TOKEN_REPLAYED,
      message: "OIDC token jti has already been used.",
    };
  }
  seenJtiExpirySec.set(payload.jti, Math.ceil(payload.exp + clockSkewSeconds));

  return {
    ok: true,
    claims: {
      jti: payload.jti,
      iss: payload.iss,
      aud: normalizedAudience,
      exp: payload.exp,
      nbf: payload.nbf ?? null,
      iat: payload.iat ?? null,
      repositoryId,
      repository,
      actorId,
      actor,
      jobWorkflowRef: payload.job_workflow_ref,
      workflowPath: parsedWorkflowRef.workflowPath,
      workflowRef: parsedWorkflowRef.workflowRef,
      ref,
      sha,
      environment,
      eventName,
    },
  };
}

/**
 * Resets internal JWKS and jti replay caches. Intended for unit tests.
 */
export function resetGitHubOidcCachesForTest() {
  jwksCache.clear();
  jwksInFlight.clear();
  seenJtiExpirySec.clear();
}
