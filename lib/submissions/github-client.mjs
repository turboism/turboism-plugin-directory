// Zero-dependency GitHub OAuth, GitHub App authentication, repository/release
// verification, bounded JAR download, hosted direct-upload release staging,
// and submission PR orchestration layer.
import { createHash, createPrivateKey, createSign, randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, rmSync, writeSync } from "node:fs";
import path from "node:path";
import { DEFAULT_PUBLIC_ORIGIN, isDevMockAuthEnabled } from "../auth/session.mjs";
import {
  MAX_ARTIFACT_SIZE,
  decodeUtf8Fatal,
  parseStrictJson,
  sha256Hex,
  stringifyCanonical,
  validateCatalogBytes,
} from "../catalog-v2/catalog.mjs";
import { formatBytecodeAuditMarkdown } from "./bytecode-scan.mjs";
import { applyPluginMetadataToCatalog, extractEditablePluginMetadata } from "./metadata-edit.mjs";
import {
  DIRECTORY_HOSTED_REPO_ID,
  PUBLISHERS_MANIFEST_PATH,
  parseOwnershipRegistry,
  serializeOwnershipRegistry,
  verifyRepositoryPublisher,
} from "./ownership.mjs";
import { validateSubmissionManifest } from "./preflight.mjs";

export const DEFAULT_DIRECTORY_REPO = "turboism/turboism-plugin-directory";
export const DEFAULT_DIRECTORY_BASE_BRANCH = "main";
export const MAX_OPEN_SUBMISSION_PRS_PER_AUTHOR = 3;
export const MAX_RELEASE_REDIRECTS = 5;
export const ALLOWED_RELEASE_DOWNLOAD_HOSTS = Object.freeze([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

export const LABEL_PLUGIN_SUBMISSION = "plugin-submission";
export const LABEL_DIRECT_UPLOAD = "direct-upload";
export const LABEL_NEEDS_SECURITY_REVIEW = "needs-security-review";
export const LABEL_AUTHOR_ID_PREFIX = "author-id:";
export const LABEL_SLUG_PREFIX = "slug:";
export const SUBMISSION_BRANCH_PREFIX = "submission/";
export const SUBMISSION_DIR_PREFIX = "catalog/v2/submissions";
export const OWNERSHIP_FILE_PATH = "catalog/v2/ownership.json";
export const SOURCE_CATALOG_FILE_PATH = "catalog/v2/catalog.json";
export const HOSTED_SUBMISSION_TAG_PREFIX = "third-party-";
export const GITHUB_APP_CLIENT_ID_PREFIX = "Iv";

export const ERROR_CODES = Object.freeze({
  GITHUB_OAUTH_CONFIG_MISSING: "github_oauth_config_missing",
  GITHUB_OAUTH_EXCHANGE_FAILED: "github_oauth_exchange_failed",
  GITHUB_USER_FETCH_FAILED: "github_user_fetch_failed",
  GITHUB_APP_CONFIG_MISSING: "github_app_config_missing",
  GITHUB_API_ERROR: "github_api_error",
  SUBMISSION_RATE_LIMITED: "submission_rate_limited",
  SLUG_COLLISION: "slug_collision",
  UNTRUSTED_DOWNLOAD_HOST: "untrusted_download_host",
  REDIRECT_LIMIT_EXCEEDED: "redirect_limit_exceeded",
  ARTIFACT_SIZE_INVALID: "artifact_size_invalid",
  ARTIFACT_HASH_CONFLICT: "artifact_hash_conflict",
  TAG_RESOLUTION_FAILED: "tag_resolution_failed",
  INVALID_MANIFEST: "invalid_manifest",
  PLUGIN_NOT_FOUND: "plugin_not_found",
  NOT_PLUGIN_OWNER: "not_plugin_owner",
  INVALID_METADATA_REQUEST: "invalid_metadata_request",
  CATALOG_SIGNING_NOT_CONFIGURED: "catalog_signing_not_configured",
});

const GITHUB_WEB_ORIGIN = "https://github.com";
const GITHUB_API_ORIGIN = "https://api.github.com";
const GITHUB_UPLOAD_HOST = "uploads.github.com";
const GITHUB_OAUTH_AUTHORIZE_URL = `${GITHUB_WEB_ORIGIN}/login/oauth/authorize`;
const GITHUB_OAUTH_TOKEN_URL = `${GITHUB_WEB_ORIGIN}/login/oauth/access_token`;
const GITHUB_OAUTH_SCOPE = "read:user";
const GITHUB_PKCE_METHOD = "S256";
const GITHUB_API_VERSION = "2022-11-28";
const GITHUB_API_ACCEPT = "application/vnd.github+json";
const GITHUB_RAW_ACCEPT = "application/vnd.github.raw+json";
const USER_AGENT_HEADER = "turboism-plugin-directory/1.0";

const JWT_HEADER_ENCODED = Buffer.from(
  JSON.stringify({ alg: "RS256", typ: "JWT" }),
  "utf8",
).toString("base64url");
const JWT_CLOCK_DRIFT_SECONDS = 60;
const JWT_TTL_SECONDS = 9 * 60;
const MILLISECONDS_PER_SECOND = 1000;
const INSTALLATION_TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;
const MAX_CACHED_INSTALLATION_TOKENS = 16;
const MAX_CACHED_PRIVATE_KEYS = 16;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DOWNLOAD_REQUEST_TIMEOUT_MS = 30_000;
const MAX_API_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_PUBLISHERS_MANIFEST_BYTES = 64 * 1024;
const MAX_TAG_DEREF_DEPTH = 5;
const MAX_TAG_RESOLUTION_CONCURRENCY = 6;
const REPOS_PER_PAGE = 100;
const RELEASES_PER_PAGE = 30;
const TAGS_PER_PAGE = 100;
const ISSUES_PER_PAGE = 100;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const RE_REPO_SLUG = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;
const RE_STAGED_ARTIFACT_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jar|zip)$/;
const RE_HEX_SHA_40 = /^[0-9a-f]{40}$/;
const RE_UTC_TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;
const RE_SUBMITTER_GITHUB_ID_MARKER = /<!--\s*submitter-github-id:(\d+)\s*-->/;
const RE_RECORDED_JAR_SHA256 = /-\s+\*\*JAR SHA-256\*\*:\s+`([0-9a-f]{64})`/i;

const DEV_EPHEMERAL_SESSION_SECRET = randomBytes(32).toString("hex");

/** @type {Map<string, import("node:crypto").KeyObject>} */
const parsedPrivateKeyCache = new Map();

let privateKeyParseCount = 0;

/**
 * @typedef {{ token: string, expiresAt: string, permissions: Record<string, string>, refreshAfterMs: number }} CachedInstallationToken
 * @typedef {{ tokens: Map<string, CachedInstallationToken>, inFlight: Map<string, Promise<{ token: string, expiresAt: string, permissions: Record<string, string> }>> }} InstallationTokenCacheScope
 */

/** @type {WeakMap<object, InstallationTokenCacheScope>} */
let installationTokenCacheByFetch = new WeakMap();

function setBoundedMapEntry(map, key, value, maxSize) {
  if (map.has(key)) {
    map.delete(key);
  }
  while (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
  map.set(key, value);
}

function fingerprintPem(normalizedPem) {
  return createHash("sha256").update(normalizedPem, "utf8").digest("hex");
}

function getCachedPrivateKey(normalizedPem, pemFingerprint) {
  const cached = parsedPrivateKeyCache.get(pemFingerprint);
  if (cached) {
    parsedPrivateKeyCache.delete(pemFingerprint);
    parsedPrivateKeyCache.set(pemFingerprint, cached);
    return cached;
  }
  const key = createPrivateKey(normalizedPem);
  privateKeyParseCount += 1;
  setBoundedMapEntry(parsedPrivateKeyCache, pemFingerprint, key, MAX_CACHED_PRIVATE_KEYS);
  return key;
}

function getInstallationTokenCacheScope(fetchImpl) {
  if (typeof fetchImpl !== "function" && (typeof fetchImpl !== "object" || fetchImpl === null)) {
    return null;
  }
  let scope = installationTokenCacheByFetch.get(fetchImpl);
  if (!scope) {
    scope = {
      tokens: new Map(),
      inFlight: new Map(),
    };
    installationTokenCacheByFetch.set(fetchImpl, scope);
  }
  return scope;
}

function buildInstallationTokenCacheKey(appId, installationId, pemFingerprint) {
  return `${appId}:${installationId}:${pemFingerprint}`;
}

function parseExpirationMs(rawExpiresAt) {
  if (typeof rawExpiresAt !== "string" || rawExpiresAt.trim().length === 0) {
    return null;
  }
  const parsedMs = Date.parse(rawExpiresAt);
  if (!Number.isFinite(parsedMs)) {
    return null;
  }
  return parsedMs;
}

function clonePermissions(permissions) {
  if (permissions && typeof permissions === "object" && !Array.isArray(permissions)) {
    return { ...permissions };
  }
  return { contents: "write", pull_requests: "write" };
}

function cloneTokenResult(result) {
  return {
    token: result.token,
    expiresAt: result.expiresAt,
    permissions: clonePermissions(result.permissions),
  };
}

function createCodedError(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) {
    error.details = details;
  }
  return error;
}

function readTrimmedEnv(env, key) {
  const value = env?.[key];
  return typeof value === "string" ? value.trim() : "";
}

function normalizePemValue(rawPem) {
  if (!rawPem) return "";
  return rawPem.replace(/\\n/g, "\n").trim();
}

function parseRepoSlug(fullName) {
  if (typeof fullName !== "string") return null;
  const match = RE_REPO_SLUG.exec(fullName.trim());
  if (!match) return null;
  const owner = match[1];
  const repo = match[2];
  if (owner === "." || owner === ".." || repo === "." || repo === "..") {
    return null;
  }
  return { owner, repo, fullName: `${owner}/${repo}` };
}

function normalizeIsoSecondTimestamp(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!RE_UTC_TIMESTAMP.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

function encodePathSegments(rawPath) {
  return String(rawPath)
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function readResponseTextBounded(response, maxBytes, label) {
  const contentLengthHeader = response.headers?.get?.("content-length");
  if (contentLengthHeader !== null && contentLengthHeader !== undefined) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel?.().catch(() => {});
      throw createCodedError(
        ERROR_CODES.GITHUB_API_ERROR,
        `${label} response exceeds ${maxBytes} bytes.`,
      );
    }
  }
  if (!response.body || typeof response.body.getReader !== "function") {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw createCodedError(
        ERROR_CODES.GITHUB_API_ERROR,
        `${label} response exceeds ${maxBytes} bytes.`,
      );
    }
    return decodeUtf8Fatal(buffer);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw createCodedError(
          ERROR_CODES.GITHUB_API_ERROR,
          `${label} response exceeds ${maxBytes} bytes.`,
        );
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock?.();
  }
  return decodeUtf8Fatal(Buffer.concat(chunks, totalBytes));
}

async function fetchGitHubJson(
  url,
  {
    fetchImpl = fetch,
    token = "",
    method = "GET",
    body = undefined,
    rawBody = undefined,
    contentType = "application/json",
    accept = GITHUB_API_ACCEPT,
  } = {},
) {
  const headers = {
    Accept: accept,
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
    "User-Agent": USER_AGENT_HEADER,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  let payloadBody;
  if (rawBody !== undefined) {
    headers["Content-Type"] = contentType;
    payloadBody = rawBody;
  } else if (body !== undefined) {
    headers["Content-Type"] = contentType;
    payloadBody = JSON.stringify(body);
  }
  const response = await fetchImpl(url, {
    method,
    headers,
    body: payloadBody,
    cache: "no-store",
    signal: AbortSignal.timeout(
      rawBody !== undefined ? DOWNLOAD_REQUEST_TIMEOUT_MS : DEFAULT_REQUEST_TIMEOUT_MS,
    ),
  });
  const text = await readResponseTextBounded(response, MAX_API_RESPONSE_BYTES, url);
  if (!response.ok) {
    const error = createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      `GitHub API ${method} ${url} failed with HTTP ${response.status}.`,
      { status: response.status, body: text.slice(0, 500) },
    );
    error.status = response.status;
    throw error;
  }
  if (text.trim().length === 0) {
    return null;
  }
  try {
    return parseStrictJson(text);
  } catch (error) {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      `GitHub API returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * Resolves GitHub OAuth, GitHub App, directory target, and origin settings from environment variables.
 * @param {Record<string, string | undefined>} [env]
 */
export function resolveSubmissionRuntimeConfig(env = process.env) {
  const githubOAuthClientId = readTrimmedEnv(env, "GITHUB_OAUTH_CLIENT_ID");
  const githubOAuthClientSecret = readTrimmedEnv(env, "GITHUB_OAUTH_CLIENT_SECRET");
  const discordClientId = readTrimmedEnv(env, "DISCORD_CLIENT_ID");
  const discordClientSecret = readTrimmedEnv(env, "DISCORD_CLIENT_SECRET");
  const googleClientId = readTrimmedEnv(env, "GOOGLE_CLIENT_ID");
  const googleClientSecret = readTrimmedEnv(env, "GOOGLE_CLIENT_SECRET");
  const configuredSessionSecret = readTrimmedEnv(env, "AUTH_SESSION_SECRET");
  const githubSubmissionAppId = readTrimmedEnv(env, "GITHUB_SUBMISSION_APP_ID");
  const githubSubmissionInstallationId = readTrimmedEnv(env, "GITHUB_SUBMISSION_INSTALLATION_ID");
  const githubSubmissionPrivateKeyPem = normalizePemValue(
    readTrimmedEnv(env, "GITHUB_SUBMISSION_PRIVATE_KEY_PEM"),
  );

  const rawDirectoryRepo = readTrimmedEnv(env, "GITHUB_DIRECTORY_REPO") || DEFAULT_DIRECTORY_REPO;
  const directoryRepo = parseRepoSlug(rawDirectoryRepo)?.fullName ?? DEFAULT_DIRECTORY_REPO;
  const directoryBaseBranch =
    readTrimmedEnv(env, "GITHUB_DIRECTORY_BASE_BRANCH") || DEFAULT_DIRECTORY_BASE_BRANCH;
  const publicAppOrigin = readTrimmedEnv(env, "PUBLIC_APP_ORIGIN") || DEFAULT_PUBLIC_ORIGIN;
  const devMockEnabled = isDevMockAuthEnabled(env);
  const authSessionSecret =
    configuredSessionSecret || (devMockEnabled ? DEV_EPHEMERAL_SESSION_SECRET : "");

  return Object.freeze({
    githubOAuthClientId,
    githubOAuthClientSecret,
    authSessionSecret,
    hasConfiguredSessionSecret: configuredSessionSecret.length > 0,
    githubSubmissionAppId,
    githubSubmissionInstallationId,
    githubSubmissionPrivateKeyPem,
    directoryRepo,
    directoryBaseBranch,
    publicAppOrigin,
    devMockEnabled,
    oauthConfigured: Boolean(githubOAuthClientId && githubOAuthClientSecret && authSessionSecret),
    discordClientId,
    discordClientSecret,
    discordOauthConfigured: Boolean(discordClientId && discordClientSecret && authSessionSecret),
    googleClientId,
    googleClientSecret,
    googleOauthConfigured: Boolean(googleClientId && googleClientSecret && authSessionSecret),
    submissionBotConfigured: Boolean(
      githubSubmissionAppId && githubSubmissionInstallationId && githubSubmissionPrivateKeyPem,
    ),
  });
}

/**
 * Builds the GitHub OAuth authorize URL with PKCE S256 and omits scope for GitHub App clients.
 * @param {{ clientId: string, redirectUri: string, state: string, codeChallenge: string }} params
 * @returns {string}
 */
export function buildGitHubAuthorizeUrl({ clientId, redirectUri, state, codeChallenge }) {
  if (!clientId || !redirectUri || !state || !codeChallenge) {
    throw createCodedError(
      ERROR_CODES.GITHUB_OAUTH_CONFIG_MISSING,
      "GitHub authorize URL requires clientId, redirectUri, state, and codeChallenge.",
    );
  }
  const url = new URL(GITHUB_OAUTH_AUTHORIZE_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  // GitHub App user-to-server OAuth uses configured app permissions instead of classic OAuth scopes.
  if (!clientId.startsWith(GITHUB_APP_CLIENT_ID_PREFIX)) {
    url.searchParams.set("scope", GITHUB_OAUTH_SCOPE);
  }
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", GITHUB_PKCE_METHOD);
  return url.toString();
}

/**
 * Exchanges a GitHub OAuth authorization code and PKCE verifier for an access token.
 * @param {{ clientId: string, clientSecret: string, code: string, redirectUri: string, codeVerifier: string, fetchImpl?: typeof fetch }} params
 */
export async function exchangeGitHubOAuthCode({
  clientId,
  clientSecret,
  code,
  redirectUri,
  codeVerifier,
  fetchImpl = fetch,
}) {
  if (!clientId || !clientSecret || !code || !redirectUri || !codeVerifier) {
    throw createCodedError(
      ERROR_CODES.GITHUB_OAUTH_EXCHANGE_FAILED,
      "OAuth code exchange requires client credentials, code, redirectUri, and codeVerifier.",
    );
  }
  const response = await fetchImpl(GITHUB_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT_HEADER,
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
  });
  const rawBody = await readResponseTextBounded(
    response,
    MAX_API_RESPONSE_BYTES,
    GITHUB_OAUTH_TOKEN_URL,
  );
  if (!response.ok) {
    throw createCodedError(
      ERROR_CODES.GITHUB_OAUTH_EXCHANGE_FAILED,
      `GitHub OAuth token endpoint returned HTTP ${response.status}.`,
    );
  }
  let parsed;
  try {
    parsed = parseStrictJson(rawBody);
  } catch {
    throw createCodedError(
      ERROR_CODES.GITHUB_OAUTH_EXCHANGE_FAILED,
      "GitHub OAuth token endpoint returned invalid JSON.",
    );
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof parsed.access_token !== "string" ||
    parsed.access_token.length === 0
  ) {
    const oauthError =
      typeof parsed?.error_description === "string"
        ? parsed.error_description
        : typeof parsed?.error === "string"
          ? parsed.error
          : "Missing access_token in OAuth exchange response.";
    throw createCodedError(ERROR_CODES.GITHUB_OAUTH_EXCHANGE_FAILED, oauthError);
  }
  return {
    accessToken: parsed.access_token,
    tokenType: typeof parsed.token_type === "string" ? parsed.token_type : "bearer",
    scope: typeof parsed.scope === "string" ? parsed.scope : "",
  };
}

/**
 * Fetches and strictly validates the authenticated GitHub user profile.
 * @param {{ accessToken: string, fetchImpl?: typeof fetch }} params
 */
export async function fetchAuthenticatedGitHubUser({ accessToken, fetchImpl = fetch }) {
  if (typeof accessToken !== "string" || accessToken.length === 0) {
    throw createCodedError(ERROR_CODES.GITHUB_USER_FETCH_FAILED, "Access token is required.");
  }
  const user = await fetchGitHubJson(`${GITHUB_API_ORIGIN}/user`, {
    fetchImpl,
    token: accessToken,
  });
  if (!user || typeof user !== "object" || !Number.isSafeInteger(user.id) || user.id <= 0) {
    throw createCodedError(
      ERROR_CODES.GITHUB_USER_FETCH_FAILED,
      "GitHub user profile is missing a positive integer id.",
    );
  }
  if (typeof user.login !== "string" || user.login.trim().length === 0) {
    throw createCodedError(
      ERROR_CODES.GITHUB_USER_FETCH_FAILED,
      "GitHub user profile is missing a login.",
    );
  }
  const avatarUrl =
    typeof user.avatar_url === "string" && user.avatar_url.startsWith("https://")
      ? user.avatar_url
      : "";
  return {
    githubId: user.id,
    login: user.login.trim(),
    name: typeof user.name === "string" ? user.name.trim() : "",
    avatarUrl,
  };
}

/**
 * Signs an RS256 GitHub App JWT with a 60-second clock-drift backdate and 9-minute lifetime.
 * @param {{ appId: string | number, privateKeyPem: string, nowSeconds?: number }} params
 * @returns {string}
 */
export function createGitHubAppJwt({ appId, privateKeyPem, nowSeconds }) {
  const normalizedAppId = String(appId ?? "").trim();
  const normalizedPem = normalizePemValue(privateKeyPem);
  if (!normalizedAppId || !normalizedPem) {
    throw createCodedError(
      ERROR_CODES.GITHUB_APP_CONFIG_MISSING,
      "GitHub App JWT generation requires appId and PEM credentials.",
    );
  }
  const currentSec =
    nowSeconds === undefined ? Math.floor(Date.now() / MILLISECONDS_PER_SECOND) : nowSeconds;
  if (!Number.isSafeInteger(currentSec) || currentSec < 0) {
    throw new Error("nowSeconds must be a non-negative integer.");
  }
  const claims = {
    iat: currentSec - JWT_CLOCK_DRIFT_SECONDS,
    exp: currentSec + JWT_TTL_SECONDS,
    iss: normalizedAppId,
  };
  const encodedClaims = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const signingInput = `${JWT_HEADER_ENCODED}.${encodedClaims}`;
  const pemFingerprint = fingerprintPem(normalizedPem);
  const key = getCachedPrivateKey(normalizedPem, pemFingerprint);
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput, "utf8");
  const signature = signer.sign(key).toString("base64url");
  return `${signingInput}.${signature}`;
}

async function mintInstallationAccessToken({
  appId,
  installationId,
  privateKeyPem,
  fetchImpl,
  nowSeconds,
}) {
  const appJwt = createGitHubAppJwt({ appId, privateKeyPem, nowSeconds });
  const url = `${GITHUB_API_ORIGIN}/app/installations/${encodeURIComponent(installationId)}/access_tokens`;
  const payload = await fetchGitHubJson(url, {
    fetchImpl,
    token: appJwt,
    method: "POST",
    body: {
      permissions: {
        contents: "write",
        pull_requests: "write",
      },
    },
  });
  if (!payload || typeof payload.token !== "string" || payload.token.length === 0) {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      "GitHub App installation token response did not contain a token.",
    );
  }
  return {
    token: payload.token,
    expiresAt: typeof payload.expires_at === "string" ? payload.expires_at : "",
    permissions: clonePermissions(payload.permissions),
  };
}

/**
 * Evicts a cached GitHub App installation token (and any in-flight mint for the same key)
 * so a caller recovering from an unexpected HTTP 401 can mint a fresh token.
 * @param {{ appId: string | number, installationId: string | number, privateKeyPem: string, fetchImpl?: typeof fetch }} params
 * @returns {boolean}
 */
export function invalidateInstallationAccessToken({
  appId,
  installationId,
  privateKeyPem,
  fetchImpl = fetch,
}) {
  const normalizedAppId = String(appId ?? "").trim();
  const normalizedInstallId = String(installationId ?? "").trim();
  const normalizedPem = normalizePemValue(privateKeyPem);
  if (!normalizedAppId || !normalizedInstallId || !normalizedPem) {
    return false;
  }
  const scope = installationTokenCacheByFetch.get(fetchImpl);
  if (!scope) {
    return false;
  }
  const cacheKey = buildInstallationTokenCacheKey(
    normalizedAppId,
    normalizedInstallId,
    fingerprintPem(normalizedPem),
  );
  const deletedToken = scope.tokens.delete(cacheKey);
  const deletedInFlight = scope.inFlight.delete(cacheKey);
  return deletedToken || deletedInFlight;
}

/**
 * Clears all in-process cached GitHub App installation tokens and parsed PEM keys.
 * Intended for test isolation.
 */
export function clearInstallationAccessTokenCache() {
  installationTokenCacheByFetch = new WeakMap();
  parsedPrivateKeyCache.clear();
  privateKeyParseCount = 0;
}

/**
 * Returns how many PEM private keys have been parsed into signing keys, reset by
 * `clearInstallationAccessTokenCache`.
 * @returns {number}
 */
export function getPrivateKeyParseCount() {
  return privateKeyParseCount;
}

/**
 * Mints a least-privilege GitHub App installation token scoped to contents and pull_requests write,
 * reusing a valid cached in-process token until 5 minutes before expiry and deduplicating concurrent misses.
 * @param {{ appId: string | number, installationId: string | number, privateKeyPem: string, fetchImpl?: typeof fetch, nowSeconds?: number }} params
 */
export async function createInstallationAccessToken({
  appId,
  installationId,
  privateKeyPem,
  fetchImpl = fetch,
  nowSeconds,
}) {
  const normalizedInstallId = String(installationId ?? "").trim();
  if (!normalizedInstallId) {
    throw createCodedError(
      ERROR_CODES.GITHUB_APP_CONFIG_MISSING,
      "GitHub App installationId is required.",
    );
  }
  const normalizedAppId = String(appId ?? "").trim();
  const normalizedPem = normalizePemValue(privateKeyPem);
  if (!normalizedAppId || !normalizedPem) {
    throw createCodedError(
      ERROR_CODES.GITHUB_APP_CONFIG_MISSING,
      "GitHub App JWT generation requires appId and PEM credentials.",
    );
  }

  if (nowSeconds !== undefined) {
    return mintInstallationAccessToken({
      appId: normalizedAppId,
      installationId: normalizedInstallId,
      privateKeyPem: normalizedPem,
      fetchImpl,
      nowSeconds,
    });
  }

  const scope = getInstallationTokenCacheScope(fetchImpl);
  if (!scope) {
    return mintInstallationAccessToken({
      appId: normalizedAppId,
      installationId: normalizedInstallId,
      privateKeyPem: normalizedPem,
      fetchImpl,
      nowSeconds,
    });
  }

  const cacheKey = buildInstallationTokenCacheKey(
    normalizedAppId,
    normalizedInstallId,
    fingerprintPem(normalizedPem),
  );

  const cached = scope.tokens.get(cacheKey);
  if (cached) {
    if (Date.now() < cached.refreshAfterMs) {
      scope.tokens.delete(cacheKey);
      scope.tokens.set(cacheKey, cached);
      return cloneTokenResult(cached);
    }
    scope.tokens.delete(cacheKey);
  }

  const existingInFlight = scope.inFlight.get(cacheKey);
  if (existingInFlight) {
    const sharedResult = await existingInFlight;
    return cloneTokenResult(sharedResult);
  }

  const mintPromise = (async () => {
    try {
      const result = await mintInstallationAccessToken({
        appId: normalizedAppId,
        installationId: normalizedInstallId,
        privateKeyPem: normalizedPem,
        fetchImpl,
        nowSeconds,
      });
      if (scope.inFlight.get(cacheKey) === mintPromise) {
        const expiresAtMs = parseExpirationMs(result.expiresAt);
        if (expiresAtMs !== null) {
          const refreshAfterMs = expiresAtMs - INSTALLATION_TOKEN_REFRESH_MARGIN_MS;
          if (Date.now() < refreshAfterMs) {
            setBoundedMapEntry(
              scope.tokens,
              cacheKey,
              {
                token: result.token,
                expiresAt: result.expiresAt,
                permissions: clonePermissions(result.permissions),
                refreshAfterMs,
              },
              MAX_CACHED_INSTALLATION_TOKENS,
            );
          }
        }
      }
      return result;
    } finally {
      if (scope.inFlight.get(cacheKey) === mintPromise) {
        scope.inFlight.delete(cacheKey);
      }
    }
  })();

  scope.inFlight.set(cacheKey, mintPromise);
  const minted = await mintPromise;
  return cloneTokenResult(minted);
}

/**
 * Reports whether a GitHub call failed because the installation token was rejected.
 * @param {unknown} error
 * @returns {boolean}
 */
function isUnauthorizedGitHubError(error) {
  const status = error?.status ?? error?.details?.status;
  return status === 401;
}

/**
 * Runs an operation with a GitHub App installation token, evicting the cached token and retrying
 * exactly once with a freshly minted token when GitHub answers the operation with HTTP 401.
 * @template T
 * @param {{ appId: string | number, installationId: string | number, privateKeyPem: string, fetchImpl?: typeof fetch, run: (installationToken: string) => Promise<T> }} params
 * @returns {Promise<T>}
 */
export async function withInstallationAccessToken({
  appId,
  installationId,
  privateKeyPem,
  fetchImpl = fetch,
  run,
}) {
  if (typeof run !== "function") {
    throw new Error("withInstallationAccessToken requires a run callback.");
  }
  const credentials = { appId, installationId, privateKeyPem, fetchImpl };
  const initial = await createInstallationAccessToken(credentials);
  try {
    return await run(initial.token);
  } catch (error) {
    if (!isUnauthorizedGitHubError(error)) {
      throw error;
    }
    invalidateInstallationAccessToken(credentials);
    const refreshed = await createInstallationAccessToken(credentials);
    return run(refreshed.token);
  }
}

/**
 * Lists active public, non-archived, non-disabled repositories accessible for the given GitHub login.
 * @param {{ login: string, fetchImpl?: typeof fetch, authToken?: string }} params
 */
export async function listPublicUserRepositories({ login, fetchImpl = fetch, authToken = "" }) {
  if (typeof login !== "string" || login.trim().length === 0) {
    throw new Error("GitHub login is required to list repositories.");
  }
  const url = `${GITHUB_API_ORIGIN}/users/${encodeURIComponent(login.trim())}/repos?type=all&sort=updated&per_page=${REPOS_PER_PAGE}`;
  const repos = await fetchGitHubJson(url, { fetchImpl, token: authToken });
  if (!Array.isArray(repos)) {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      "Unexpected repository list response from GitHub.",
    );
  }
  return repos
    .filter(
      (repo) => repo && repo.private === false && repo.archived !== true && repo.disabled !== true,
    )
    .map((repo) => ({
      id: repo.id,
      name: repo.name,
      fullName: repo.full_name,
      htmlUrl: repo.html_url,
      description: typeof repo.description === "string" ? repo.description : "",
      defaultBranch:
        typeof repo.default_branch === "string" && repo.default_branch
          ? repo.default_branch
          : "main",
      private: false,
      archived: false,
      disabled: false,
      updatedAt: typeof repo.updated_at === "string" ? repo.updated_at : "",
      owner: {
        id: repo.owner?.id,
        login: repo.owner?.login ?? "",
        type: repo.owner?.type ?? "User",
      },
    }));
}

/**
 * Verifies repository visibility and submitter publishing authority via owner, public org membership,
 * or default-branch .github/turboism-publishers.json manifest.
 * @param {{ owner: string, repo: string, submitter: { githubId: number, login: string, provider?: string }, fetchImpl?: typeof fetch, authToken?: string }} params
 */
export async function verifyRemoteRepositoryPublisher({
  owner,
  repo,
  submitter,
  fetchImpl = fetch,
  authToken = "",
}) {
  if (submitter?.provider !== undefined && submitter.provider !== "github") {
    return {
      ok: false,
      error: "GitHub authentication is required to verify repository publishing authority.",
    };
  }
  const parsedSlug = parseRepoSlug(`${owner}/${repo}`);
  if (!parsedSlug) {
    return { ok: false, error: "Invalid repository owner or name." };
  }
  const repoUrl = `${GITHUB_API_ORIGIN}/repos/${encodeURIComponent(parsedSlug.owner)}/${encodeURIComponent(parsedSlug.repo)}`;
  const repoData = await fetchGitHubJson(repoUrl, { fetchImpl, token: authToken });

  if (repoData.private !== false || repoData.archived === true || repoData.disabled === true) {
    return verifyRepositoryPublisher({ submitter, repo: repoData });
  }

  const isDirectOwner =
    repoData.owner?.type === "User" && repoData.owner?.id === submitter.githubId;
  const isOrgRepo =
    repoData.owner?.type === "Organization" && typeof repoData.owner?.login === "string";

  const fetchPublishersManifest = async () => {
    const defaultBranch =
      typeof repoData.default_branch === "string" && repoData.default_branch
        ? repoData.default_branch
        : "main";
    const manifestUrl = `${GITHUB_API_ORIGIN}/repos/${encodeURIComponent(parsedSlug.owner)}/${encodeURIComponent(parsedSlug.repo)}/contents/${PUBLISHERS_MANIFEST_PATH}?ref=${encodeURIComponent(defaultBranch)}`;
    const manifestResponse = await fetchImpl(manifestUrl, {
      method: "GET",
      headers: {
        Accept: GITHUB_RAW_ACCEPT,
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
        "User-Agent": USER_AGENT_HEADER,
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
    });
    if (manifestResponse.status === 200) {
      return readResponseTextBounded(
        manifestResponse,
        MAX_PUBLISHERS_MANIFEST_BYTES,
        PUBLISHERS_MANIFEST_PATH,
      );
    }
    await manifestResponse.body?.cancel?.().catch(() => {});
    return null;
  };

  let isPublicOrgMember = false;
  let publishersFileContent = null;
  if (!isDirectOwner) {
    if (isOrgRepo) {
      const checkPublicOrgMember = async () => {
        const memberUrl = `${GITHUB_API_ORIGIN}/orgs/${encodeURIComponent(repoData.owner.login)}/public_members/${encodeURIComponent(submitter.login)}`;
        const memberResponse = await fetchImpl(memberUrl, {
          method: "GET",
          headers: {
            Accept: GITHUB_API_ACCEPT,
            "X-GitHub-Api-Version": GITHUB_API_VERSION,
            "User-Agent": USER_AGENT_HEADER,
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          redirect: "manual",
          signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
        });
        await memberResponse.body?.cancel?.().catch(() => {});
        return memberResponse.status === 204;
      };

      const [memberResult, manifestResult] = await Promise.allSettled([
        checkPublicOrgMember(),
        fetchPublishersManifest(),
      ]);
      if (memberResult.status === "rejected") {
        throw memberResult.reason;
      }
      isPublicOrgMember = memberResult.value;
      if (!isPublicOrgMember) {
        if (manifestResult.status === "rejected") {
          throw manifestResult.reason;
        }
        publishersFileContent = manifestResult.value;
      }
    } else {
      publishersFileContent = await fetchPublishersManifest();
    }
  }

  const verification = verifyRepositoryPublisher({
    submitter,
    repo: repoData,
    isPublicOrgMember,
    publishersFileContent,
  });
  if (!verification.ok) {
    return verification;
  }

  return {
    ok: true,
    reason: verification.reason,
    repo: {
      id: repoData.id,
      fullName: repoData.full_name ?? parsedSlug.fullName,
      url: `${GITHUB_WEB_ORIGIN}/${repoData.full_name ?? parsedSlug.fullName}`,
      defaultBranch:
        typeof repoData.default_branch === "string" && repoData.default_branch
          ? repoData.default_branch
          : "main",
      owner: {
        id: repoData.owner?.id,
        login: repoData.owner?.login ?? parsedSlug.owner,
        type: repoData.owner?.type ?? "User",
      },
    },
  };
}

/**
 * Resolves a GitHub tag reference to its underlying 40-character commit SHA,
 * dereferencing annotated tag objects recursively up to a bounded depth.
 * @param {{ owner: string, repo: string, tagName: string, fetchImpl?: typeof fetch, authToken?: string }} params
 * @returns {Promise<string>}
 */
export async function resolveReleaseTagCommitSha({
  owner,
  repo,
  tagName,
  fetchImpl = fetch,
  authToken = "",
}) {
  const parsedSlug = parseRepoSlug(`${owner}/${repo}`);
  if (!parsedSlug || typeof tagName !== "string" || tagName.length === 0) {
    throw createCodedError(
      ERROR_CODES.TAG_RESOLUTION_FAILED,
      "Repository and tagName are required.",
    );
  }
  const refUrl = `${GITHUB_API_ORIGIN}/repos/${encodeURIComponent(parsedSlug.owner)}/${encodeURIComponent(parsedSlug.repo)}/git/ref/tags/${encodeURIComponent(tagName)}`;
  const refData = await fetchGitHubJson(refUrl, { fetchImpl, token: authToken });
  const targetRef = Array.isArray(refData)
    ? refData.find((entry) => entry?.ref === `refs/tags/${tagName}`)
    : refData;
  let currentObject = targetRef?.object;
  let depth = 0;

  while (currentObject && currentObject.type === "tag" && depth < MAX_TAG_DEREF_DEPTH) {
    const tagUrl = `${GITHUB_API_ORIGIN}/repos/${encodeURIComponent(parsedSlug.owner)}/${encodeURIComponent(parsedSlug.repo)}/git/tags/${encodeURIComponent(currentObject.sha)}`;
    const tagData = await fetchGitHubJson(tagUrl, { fetchImpl, token: authToken });
    currentObject = tagData?.object;
    depth += 1;
  }

  if (
    !currentObject ||
    currentObject.type !== "commit" ||
    typeof currentObject.sha !== "string" ||
    !RE_HEX_SHA_40.test(currentObject.sha)
  ) {
    throw createCodedError(
      ERROR_CODES.TAG_RESOLUTION_FAILED,
      `Could not resolve tag "${tagName}" to a 40-character commit SHA.`,
    );
  }
  return currentObject.sha;
}

function extractEligibleReleaseCandidate(release, parsedSlug) {
  if (
    !release ||
    release.draft === true ||
    typeof release.tag_name !== "string" ||
    release.tag_name.length === 0
  ) {
    return null;
  }
  const assets = Array.isArray(release.assets)
    ? release.assets
        .filter(
          (asset) =>
            asset &&
            typeof asset.name === "string" &&
            RE_STAGED_ARTIFACT_FILE_NAME.test(asset.name) &&
            Number.isSafeInteger(asset.size) &&
            asset.size >= 1 &&
            asset.size <= MAX_ARTIFACT_SIZE &&
            typeof asset.browser_download_url === "string" &&
            asset.browser_download_url.startsWith("https://"),
        )
        .map((asset) => ({
          id: asset.id,
          name: asset.name,
          size: asset.size,
          contentType:
            typeof asset.content_type === "string"
              ? asset.content_type
              : typeof asset.name === "string" && asset.name.toLowerCase().endsWith(".zip")
                ? "application/zip"
                : "application/java-archive",
          browserDownloadUrl: asset.browser_download_url,
        }))
    : [];

  if (assets.length === 0) {
    return null;
  }

  const publishedAt = normalizeIsoSecondTimestamp(release.published_at ?? release.created_at);
  if (!publishedAt) {
    return null;
  }

  return {
    id: release.id,
    tagName: release.tag_name,
    name: typeof release.name === "string" && release.name ? release.name : release.tag_name,
    body: typeof release.body === "string" ? release.body : "",
    htmlUrl:
      typeof release.html_url === "string"
        ? release.html_url
        : `${GITHUB_WEB_ORIGIN}/${parsedSlug.fullName}/releases/tag/${release.tag_name}`,
    prerelease: Boolean(release.prerelease),
    channel: release.prerelease ? "preview" : "stable",
    publishedAt,
    assets,
  };
}

function buildEligibleRepositoryRelease(candidate, sourceRevision) {
  return {
    id: candidate.id,
    tagName: candidate.tagName,
    name: candidate.name,
    body: typeof candidate.body === "string" ? candidate.body : "",
    htmlUrl: candidate.htmlUrl,
    prerelease: candidate.prerelease,
    channel: candidate.channel,
    publishedAt: candidate.publishedAt,
    sourceRevision,
    assets: candidate.assets,
  };
}

async function runWithConcurrency(items, maxConcurrency, worker) {
  if (items.length === 0) {
    return;
  }
  const workerCount = Math.max(1, Math.min(maxConcurrency, items.length));
  let nextIndex = 0;
  let failed = false;

  async function runWorker() {
    while (!failed) {
      const index = nextIndex;
      if (index >= items.length) {
        return;
      }
      nextIndex += 1;
      try {
        await worker(items[index], index);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }

  const workers = Array.from({ length: workerCount }, () => runWorker());
  await Promise.all(workers);
}

/**
 * Fetches a single public GitHub Release by tag name, verifies eligibility, and resolves
 * only that tag to its immutable 40-character commit SHA. Returns null on HTTP 404 or
 * when the release fails eligibility checks; rethrows all other GitHub API errors.
 * @param {{ owner: string, repo: string, tagName: string, fetchImpl?: typeof fetch, authToken?: string }} params
 */
export async function getEligibleRepositoryReleaseByTag({
  owner,
  repo,
  tagName,
  fetchImpl = fetch,
  authToken = "",
}) {
  const parsedSlug = parseRepoSlug(`${owner}/${repo}`);
  if (!parsedSlug) {
    throw createCodedError(ERROR_CODES.GITHUB_API_ERROR, "Invalid repository slug.");
  }
  if (typeof tagName !== "string" || tagName.length === 0) {
    return null;
  }

  const releaseUrl = `${GITHUB_API_ORIGIN}/repos/${encodeURIComponent(parsedSlug.owner)}/${encodeURIComponent(parsedSlug.repo)}/releases/tags/${encodeURIComponent(tagName)}`;
  const [releaseResult, tagShaResult] = await Promise.allSettled([
    fetchGitHubJson(releaseUrl, { fetchImpl, token: authToken }),
    resolveReleaseTagCommitSha({
      owner: parsedSlug.owner,
      repo: parsedSlug.repo,
      tagName,
      fetchImpl,
      authToken,
    }),
  ]);

  if (releaseResult.status === "rejected") {
    if (releaseResult.reason?.status === 404) {
      return null;
    }
    throw releaseResult.reason;
  }

  const release = releaseResult.value;
  if (!release || typeof release !== "object" || Array.isArray(release)) {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      "GitHub release-by-tag endpoint returned unexpected payload.",
    );
  }

  const candidate = extractEligibleReleaseCandidate(release, parsedSlug);
  if (!candidate) {
    return null;
  }

  let sourceRevision;
  if (candidate.tagName === tagName) {
    if (tagShaResult.status === "rejected") {
      throw tagShaResult.reason;
    }
    sourceRevision = tagShaResult.value;
  } else {
    sourceRevision = await resolveReleaseTagCommitSha({
      owner: parsedSlug.owner,
      repo: parsedSlug.repo,
      tagName: candidate.tagName,
      fetchImpl,
      authToken,
    });
  }

  return buildEligibleRepositoryRelease(candidate, sourceRevision);
}

/**
 * Lists non-draft public GitHub Releases that contain at least one valid bounded .jar asset,
 * resolving each release tag to its immutable commit SHA via batch /tags lookup with a
 * bounded parallel fallback.
 * @param {{ owner: string, repo: string, fetchImpl?: typeof fetch, authToken?: string }} params
 */
export async function listEligibleRepositoryReleases({
  owner,
  repo,
  fetchImpl = fetch,
  authToken = "",
}) {
  const parsedSlug = parseRepoSlug(`${owner}/${repo}`);
  if (!parsedSlug) {
    throw createCodedError(ERROR_CODES.GITHUB_API_ERROR, "Invalid repository slug.");
  }
  const releasesUrl = `${GITHUB_API_ORIGIN}/repos/${encodeURIComponent(parsedSlug.owner)}/${encodeURIComponent(parsedSlug.repo)}/releases?per_page=${RELEASES_PER_PAGE}`;
  const tagsUrl = `${GITHUB_API_ORIGIN}/repos/${encodeURIComponent(parsedSlug.owner)}/${encodeURIComponent(parsedSlug.repo)}/tags?per_page=${TAGS_PER_PAGE}`;
  const [releasesResult, tagsResult] = await Promise.allSettled([
    fetchGitHubJson(releasesUrl, { fetchImpl, token: authToken }),
    fetchGitHubJson(tagsUrl, { fetchImpl, token: authToken }),
  ]);

  if (releasesResult.status === "rejected") {
    throw releasesResult.reason;
  }
  const releases = releasesResult.value;
  if (!Array.isArray(releases)) {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      "GitHub releases endpoint returned unexpected payload.",
    );
  }

  const candidates = [];
  for (const release of releases) {
    const candidate = extractEligibleReleaseCandidate(release, parsedSlug);
    if (candidate) {
      candidates.push(candidate);
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  const tagShaByName = new Map();
  if (tagsResult.status === "fulfilled" && Array.isArray(tagsResult.value)) {
    for (const tagEntry of tagsResult.value) {
      const name = tagEntry?.name;
      const sha = tagEntry?.commit?.sha;
      if (
        typeof name === "string" &&
        name.length > 0 &&
        typeof sha === "string" &&
        RE_HEX_SHA_40.test(sha)
      ) {
        if (!tagShaByName.has(name)) {
          tagShaByName.set(name, sha);
        }
      }
    }
  }

  const missingTagNames = [];
  const seenMissingTags = new Set();
  for (const candidate of candidates) {
    if (!tagShaByName.has(candidate.tagName) && !seenMissingTags.has(candidate.tagName)) {
      seenMissingTags.add(candidate.tagName);
      missingTagNames.push(candidate.tagName);
    }
  }

  if (missingTagNames.length > 0) {
    await runWithConcurrency(missingTagNames, MAX_TAG_RESOLUTION_CONCURRENCY, async (tagName) => {
      const sha = await resolveReleaseTagCommitSha({
        owner: parsedSlug.owner,
        repo: parsedSlug.repo,
        tagName,
        fetchImpl,
        authToken,
      });
      tagShaByName.set(tagName, sha);
    });
  }

  return candidates.map((candidate) =>
    buildEligibleRepositoryRelease(candidate, tagShaByName.get(candidate.tagName)),
  );
}

function assertAllowedReleaseDownloadUrl(rawUrl, contextLabel) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw createCodedError(
      ERROR_CODES.UNTRUSTED_DOWNLOAD_HOST,
      `${contextLabel} is not a valid URL.`,
    );
  }
  if (parsed.protocol !== "https:") {
    throw createCodedError(ERROR_CODES.UNTRUSTED_DOWNLOAD_HOST, `${contextLabel} must use HTTPS.`);
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!ALLOWED_RELEASE_DOWNLOAD_HOSTS.includes(hostname)) {
    throw createCodedError(
      ERROR_CODES.UNTRUSTED_DOWNLOAD_HOST,
      `${contextLabel} host "${hostname}" is not in the release download allowlist.`,
    );
  }
  return parsed;
}

async function fetchValidatedReleaseAssetResponse({ url, expectedSize, fetchImpl = fetch }) {
  if (
    expectedSize !== undefined &&
    (!Number.isSafeInteger(expectedSize) || expectedSize < 1 || expectedSize > MAX_ARTIFACT_SIZE)
  ) {
    throw createCodedError(
      ERROR_CODES.ARTIFACT_SIZE_INVALID,
      `expectedSize must be between 1 and ${MAX_ARTIFACT_SIZE} bytes.`,
    );
  }

  let currentUrl = assertAllowedReleaseDownloadUrl(url, "Initial release download URL").href;
  let response = null;

  for (let hop = 0; hop <= MAX_RELEASE_REDIRECTS; hop += 1) {
    const candidate = await fetchImpl(currentUrl, {
      method: "GET",
      redirect: "manual",
      headers: { "User-Agent": USER_AGENT_HEADER },
      signal: AbortSignal.timeout(DOWNLOAD_REQUEST_TIMEOUT_MS),
    });

    if (REDIRECT_STATUSES.has(candidate.status)) {
      const location = candidate.headers?.get?.("location");
      await candidate.body?.cancel?.().catch(() => {});
      if (hop >= MAX_RELEASE_REDIRECTS) {
        throw createCodedError(
          ERROR_CODES.REDIRECT_LIMIT_EXCEEDED,
          `Release download exceeded ${MAX_RELEASE_REDIRECTS} redirects.`,
        );
      }
      if (!location) {
        throw createCodedError(
          ERROR_CODES.GITHUB_API_ERROR,
          "Redirect response is missing Location header.",
        );
      }
      const nextUrl = new URL(location, currentUrl);
      assertAllowedReleaseDownloadUrl(nextUrl.href, "Release download redirect target");
      currentUrl = nextUrl.href;
      continue;
    }

    response = candidate;
    break;
  }

  if (!response || !response.ok) {
    const status = response?.status ?? 0;
    await response?.body?.cancel?.().catch(() => {});
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      `Release asset download failed with HTTP ${status}.`,
    );
  }

  const declaredSizeHeader = response.headers?.get?.("content-length");
  if (declaredSizeHeader !== null && declaredSizeHeader !== undefined) {
    const declaredSize = Number(declaredSizeHeader);
    if (!Number.isFinite(declaredSize) || declaredSize < 1 || declaredSize > MAX_ARTIFACT_SIZE) {
      await response.body?.cancel?.().catch(() => {});
      throw createCodedError(
        ERROR_CODES.ARTIFACT_SIZE_INVALID,
        `Release asset Content-Length ${declaredSizeHeader} exceeds bounded limits.`,
      );
    }
    if (expectedSize !== undefined && declaredSize !== expectedSize) {
      await response.body?.cancel?.().catch(() => {});
      throw createCodedError(
        ERROR_CODES.ARTIFACT_SIZE_INVALID,
        `Release asset Content-Length ${declaredSize} does not match expected size ${expectedSize}.`,
      );
    }
  }

  return {
    response,
    sizeCap: expectedSize ?? MAX_ARTIFACT_SIZE,
  };
}

/**
 * Downloads a release JAR with strict HTTPS host allowlisting across redirects and
 * a hard 32 MiB streaming cap aggregated directly into a bounded in-memory Buffer.
 * @param {{ url: string, expectedSize?: number, fetchImpl?: typeof fetch }} params
 */
export async function downloadGitHubReleaseJarBytes({ url, expectedSize, fetchImpl = fetch }) {
  const { response, sizeCap } = await fetchValidatedReleaseAssetResponse({
    url,
    expectedSize,
    fetchImpl,
  });

  const hash = createHash("sha256");
  let totalBytes = 0;
  let bytes;

  if (!response.body || typeof response.body.getReader !== "function") {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength < 1 || buffer.byteLength > sizeCap) {
      throw createCodedError(
        ERROR_CODES.ARTIFACT_SIZE_INVALID,
        `Release asset size ${buffer.byteLength} exceeds allowed bounds.`,
      );
    }
    if (expectedSize !== undefined && buffer.byteLength !== expectedSize) {
      throw createCodedError(
        ERROR_CODES.ARTIFACT_SIZE_INVALID,
        `Downloaded release asset size ${buffer.byteLength} does not match expected size ${expectedSize}.`,
      );
    }
    hash.update(buffer);
    totalBytes = buffer.byteLength;
    bytes = buffer;
  } else {
    const chunks = [];
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = Buffer.from(value);
        if (chunk.byteLength === 0) continue;
        totalBytes += chunk.byteLength;
        if (totalBytes > sizeCap) {
          chunks.length = 0;
          await reader.cancel().catch(() => {});
          throw createCodedError(
            ERROR_CODES.ARTIFACT_SIZE_INVALID,
            `Release asset stream exceeded ${sizeCap} bytes.`,
          );
        }
        chunks.push(chunk);
        hash.update(chunk);
      }
    } catch (error) {
      chunks.length = 0;
      throw error;
    } finally {
      reader.releaseLock?.();
    }

    if (totalBytes < 1 || (expectedSize !== undefined && totalBytes !== expectedSize)) {
      chunks.length = 0;
      throw createCodedError(
        ERROR_CODES.ARTIFACT_SIZE_INVALID,
        `Downloaded release asset size ${totalBytes} does not match expected size ${expectedSize ?? ">=1"}.`,
      );
    }

    bytes = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalBytes);
  }

  return {
    bytes,
    size: totalBytes,
    sha256: hash.digest("hex"),
  };
}

/**
 * Downloads a release JAR with strict HTTPS host allowlisting across redirects and
 * a hard 32 MiB streaming cap written directly to destPath.
 * @param {{ url: string, expectedSize?: number, destPath: string, fetchImpl?: typeof fetch }} params
 */
export async function downloadGitHubReleaseJar({ url, expectedSize, destPath, fetchImpl = fetch }) {
  if (typeof destPath !== "string" || destPath.length === 0) {
    throw new Error("destPath is required.");
  }

  const { response, sizeCap } = await fetchValidatedReleaseAssetResponse({
    url,
    expectedSize,
    fetchImpl,
  });

  const resolvedDest = path.resolve(destPath);
  mkdirSync(path.dirname(resolvedDest), { recursive: true });
  const hash = createHash("sha256");
  let totalBytes = 0;
  let fd = null;

  try {
    fd = openSync(resolvedDest, "w", 0o600);
    if (!response.body || typeof response.body.getReader !== "function") {
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength < 1 || buffer.byteLength > sizeCap) {
        throw createCodedError(
          ERROR_CODES.ARTIFACT_SIZE_INVALID,
          `Release asset size ${buffer.byteLength} exceeds allowed bounds.`,
        );
      }
      writeSync(fd, buffer);
      hash.update(buffer);
      totalBytes = buffer.byteLength;
    } else {
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = Buffer.from(value);
          totalBytes += chunk.byteLength;
          if (totalBytes > sizeCap) {
            await reader.cancel().catch(() => {});
            throw createCodedError(
              ERROR_CODES.ARTIFACT_SIZE_INVALID,
              `Release asset stream exceeded ${sizeCap} bytes.`,
            );
          }
          writeSync(fd, chunk);
          hash.update(chunk);
        }
      } finally {
        reader.releaseLock?.();
      }
    }

    if (totalBytes < 1 || (expectedSize !== undefined && totalBytes !== expectedSize)) {
      throw createCodedError(
        ERROR_CODES.ARTIFACT_SIZE_INVALID,
        `Downloaded release asset size ${totalBytes} does not match expected size ${expectedSize ?? ">=1"}.`,
      );
    }
  } catch (error) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close failures during cleanup.
      }
      fd = null;
    }
    try {
      rmSync(resolvedDest, { force: true });
    } catch {
      // Ignore unlink failures during cleanup.
    }
    throw error;
  }

  if (fd !== null) {
    closeSync(fd);
  }

  return {
    path: resolvedDest,
    size: totalBytes,
    sha256: hash.digest("hex"),
  };
}

function buildSafeReleaseAssetUploadUrl(uploadUrlTemplate, parsedRepo, assetName) {
  if (typeof uploadUrlTemplate !== "string" || uploadUrlTemplate.length === 0) {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      "GitHub Release response is missing upload_url.",
    );
  }
  const stripped = uploadUrlTemplate.replace(/\{[^}]*\}$/, "");
  let parsed;
  try {
    parsed = new URL(stripped);
  } catch {
    throw createCodedError(ERROR_CODES.GITHUB_API_ERROR, "GitHub Release upload_url is invalid.");
  }
  const expectedPrefix = `/repos/${parsedRepo.owner}/${parsedRepo.repo}/releases/`;
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== GITHUB_UPLOAD_HOST ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    !parsed.pathname.startsWith(expectedPrefix) ||
    !parsed.pathname.endsWith("/assets")
  ) {
    throw createCodedError(
      ERROR_CODES.UNTRUSTED_DOWNLOAD_HOST,
      `GitHub Release upload_url "${uploadUrlTemplate}" is outside the approved ${GITHUB_UPLOAD_HOST} endpoint.`,
    );
  }
  parsed.searchParams.set("name", assetName);
  return parsed.toString();
}

/**
 * Computes the canonical hosted release tag name for a direct-uploaded third-party plugin release.
 * @param {string} slug
 * @param {string} version
 * @returns {string}
 */
export function buildHostedSubmissionReleaseTag(slug, version) {
  return `${HOSTED_SUBMISSION_TAG_PREFIX}${slug}-v${version}`;
}

/**
 * Stages a direct-uploaded, preflight-verified plugin JAR onto an immutable GitHub Release
 * (`third-party-<slug>-v<version>`) on `directoryRepo`, enforcing the per-author open PR limit
 * beforehand and refusing to overwrite conflicting JAR bytes if the tag already exists unless
 * owned by the same submitter for an unmerged PR update.
 *
 * @param {{
 *   slug: string,
 *   pluginId: string,
 *   pluginName: string,
 *   version: string,
 *   channel: "stable" | "preview",
 *   assetFileName: string,
 *   jarBytes: Buffer | Uint8Array,
 *   submitter: { githubId: number, login: string },
 *   installationToken: string,
 *   directoryRepo?: string,
 *   baseBranch?: string,
 *   catalog?: { plugins?: Array<object> },
 *   fetchImpl?: typeof fetch
 * }} params
 */

/**
 * Rejects a directory slug already claimed by another author's pending submission.
 * @returns {Promise<boolean>} true only when the open-slug issue scan actually completed.
 */
async function verifyNoCrossAuthorSlugCollision({
  parsedRepo,
  slug,
  submitterGithubId,
  installationToken,
  fetchImpl,
}) {
  const slugLabel = `${LABEL_SLUG_PREFIX}${slug}`;
  const authorLabel = `${LABEL_AUTHOR_ID_PREFIX}${submitterGithubId}`;
  const url = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/issues?state=open&labels=${encodeURIComponent(`${LABEL_PLUGIN_SUBMISSION},${slugLabel}`)}&per_page=${ISSUES_PER_PAGE}`;
  const openSlugIssues = await fetchGitHubJson(url, { fetchImpl, token: installationToken });
  if (!Array.isArray(openSlugIssues)) {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      `Unexpected response while checking cross-author slug collisions for "${slug}".`,
    );
  }
  for (const item of openSlugIssues) {
    if (!item || !item.pull_request) continue;
    const labels = Array.isArray(item.labels)
      ? item.labels.map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean)
      : [];
    const otherAuthorLabel = labels.find(
      (l) => l.startsWith(LABEL_AUTHOR_ID_PREFIX) && l !== authorLabel,
    );
    if (otherAuthorLabel) {
      throw createCodedError(
        ERROR_CODES.SLUG_COLLISION,
        `Directory slug "${slug}" is already claimed by another author's pending submission (#${item.number}). Please choose a distinct slug.`,
      );
    }
  }
  return true;
}

export async function stageDirectUploadReleaseAsset({
  slug,
  pluginId,
  pluginName,
  version,
  channel,
  assetFileName,
  jarBytes,
  artifactSha256 = undefined,
  submitter,
  installationToken,
  directoryRepo = DEFAULT_DIRECTORY_REPO,
  baseBranch = DEFAULT_DIRECTORY_BASE_BRANCH,
  catalog = { plugins: [] },
  fetchImpl = fetch,
}) {
  if (typeof installationToken !== "string" || installationToken.length === 0) {
    throw createCodedError(
      ERROR_CODES.GITHUB_APP_CONFIG_MISSING,
      "GitHub App installation token is required.",
    );
  }
  const parsedRepo = parseRepoSlug(directoryRepo);
  if (!parsedRepo) {
    throw new Error(`Invalid directoryRepo "${directoryRepo}".`);
  }
  const buffer = Buffer.isBuffer(jarBytes) ? jarBytes : Buffer.from(jarBytes);
  if (buffer.byteLength < 1 || buffer.byteLength > MAX_ARTIFACT_SIZE) {
    throw createCodedError(
      ERROR_CODES.ARTIFACT_SIZE_INVALID,
      `JAR size must be between 1 and ${MAX_ARTIFACT_SIZE} bytes.`,
    );
  }
  if (!RE_STAGED_ARTIFACT_FILE_NAME.test(assetFileName)) {
    throw createCodedError(
      ERROR_CODES.ARTIFACT_SIZE_INVALID,
      `Invalid artifact asset filename "${assetFileName}".`,
    );
  }

  // Check if this version is already in the signed catalog (never mutate cataloged releases!)
  const catalogPlugin = (catalog?.plugins ?? []).find(
    (p) => p && (p.id === pluginId || p.slug === slug),
  );
  const alreadyCatalogedRelease = catalogPlugin?.releases?.find((r) => r && r.version === version);
  if (alreadyCatalogedRelease) {
    throw createCodedError(
      ERROR_CODES.ARTIFACT_HASH_CONFLICT,
      `Version ${version} of "${slug}" is already published in the catalog; bump version in plugin.json first.`,
    );
  }

  const branchName = `${SUBMISSION_BRANCH_PREFIX}${slug}-v${version}`;
  const authorLabel = `${LABEL_AUTHOR_ID_PREFIX}${submitter.githubId}`;
  const releaseTag = buildHostedSubmissionReleaseTag(slug, version);
  const expectedSha256 = sha256Hex(buffer);
  if (artifactSha256 !== undefined && artifactSha256 !== expectedSha256) {
    throw createCodedError(
      ERROR_CODES.ARTIFACT_HASH_CONFLICT,
      "Provided artifact SHA-256 does not match the uploaded archive bytes.",
    );
  }
  const expectedArtifactUrl = `${GITHUB_WEB_ORIGIN}/${parsedRepo.fullName}/releases/download/${releaseTag}/${assetFileName}`;
  const expectedReleaseUrl = `${GITHUB_WEB_ORIGIN}/${parsedRepo.fullName}/releases/tag/${releaseTag}`;

  const existingOpenPrsUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/pulls?state=open&head=${encodeURIComponent(`${parsedRepo.owner}:${branchName}`)}&base=${encodeURIComponent(baseBranch)}`;
  const authorIssuesUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/issues?state=open&labels=${encodeURIComponent(`${LABEL_PLUGIN_SUBMISSION},${authorLabel}`)}&per_page=${ISSUES_PER_PAGE}`;
  const repoInfoUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}`;
  const baseRefUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/git/ref/heads/${encodePathSegments(baseBranch)}`;
  const tagLookupUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/releases/tags/${encodeURIComponent(releaseTag)}`;

  // Run all independent read-only GitHub pre-checks concurrently, then enforce fail-fast order before mutations.
  const [
    slugCollisionResult,
    branchPrsResult,
    authorIssuesResult,
    repoInfoResult,
    baseRefResult,
    tagLookupResult,
  ] = await Promise.allSettled([
    verifyNoCrossAuthorSlugCollision({
      parsedRepo,
      slug,
      submitterGithubId: submitter.githubId,
      installationToken,
      fetchImpl,
    }),
    fetchGitHubJson(existingOpenPrsUrl, {
      fetchImpl,
      token: installationToken,
    }),
    fetchGitHubJson(authorIssuesUrl, {
      fetchImpl,
      token: installationToken,
    }),
    fetchGitHubJson(repoInfoUrl, {
      fetchImpl,
      token: installationToken,
    }),
    fetchGitHubJson(baseRefUrl, {
      fetchImpl,
      token: installationToken,
    }),
    (async () => {
      const resp = await fetchImpl(tagLookupUrl, {
        method: "GET",
        headers: {
          Accept: GITHUB_API_ACCEPT,
          Authorization: `Bearer ${installationToken}`,
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
          "User-Agent": USER_AGENT_HEADER,
        },
        signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
      });
      if (resp.status === 200) {
        const text = await readResponseTextBounded(resp, MAX_API_RESPONSE_BYTES, tagLookupUrl);
        return { status: 200, release: parseStrictJson(text) };
      }
      await resp.body?.cancel?.().catch(() => {});
      return { status: resp.status, release: null };
    })(),
  ]);

  if (slugCollisionResult.status === "rejected") {
    throw slugCollisionResult.reason;
  }
  const slugCollisionVerified = slugCollisionResult.value === true;
  if (branchPrsResult.status === "rejected") {
    throw branchPrsResult.reason;
  }

  // Enforce per-author open PR rate limit BEFORE creating any hosted GitHub Release!
  const matchingBranchPrs = branchPrsResult.value;
  const existingPr =
    Array.isArray(matchingBranchPrs) && matchingBranchPrs.length > 0 ? matchingBranchPrs[0] : null;

  if (existingPr === null) {
    if (authorIssuesResult.status === "rejected") {
      throw authorIssuesResult.reason;
    }
    const openAuthorIssues = authorIssuesResult.value;
    const openAuthorPrCount = Array.isArray(openAuthorIssues)
      ? openAuthorIssues.filter((item) => item && item.pull_request).length
      : 0;
    if (openAuthorPrCount >= MAX_OPEN_SUBMISSION_PRS_PER_AUTHOR) {
      return {
        ok: false,
        code: ERROR_CODES.SUBMISSION_RATE_LIMITED,
        message: `Author ${submitter.githubId} already has ${openAuthorPrCount} open plugin submission PRs (limit: ${MAX_OPEN_SUBMISSION_PRS_PER_AUTHOR}).`,
        details: {
          openCount: openAuthorPrCount,
          limit: MAX_OPEN_SUBMISSION_PRS_PER_AUTHOR,
        },
      };
    }
  }

  if (repoInfoResult.status === "rejected") {
    throw repoInfoResult.reason;
  }
  const repoInfo = repoInfoResult.value;
  const repoId =
    Number.isSafeInteger(repoInfo?.id) && repoInfo.id > 0 ? repoInfo.id : DIRECTORY_HOSTED_REPO_ID;

  if (baseRefResult.status === "rejected") {
    throw baseRefResult.reason;
  }
  const baseRef = baseRefResult.value;
  const baseSha = baseRef?.object?.sha;
  if (typeof baseSha !== "string" || !RE_HEX_SHA_40.test(baseSha)) {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      `Base branch "${baseBranch}" did not resolve to a commit SHA.`,
    );
  }

  if (tagLookupResult.status === "rejected") {
    throw tagLookupResult.reason;
  }
  const tagLookup = tagLookupResult.value;

  let releaseRecord;
  let createdNewRelease = false;
  if (tagLookup.status === 200) {
    releaseRecord = tagLookup.release;
    // Strictly parse the embedded submitter GitHub ID marker and fail closed if missing or mismatched.
    const existingBody = typeof releaseRecord?.body === "string" ? releaseRecord.body : "";
    const ownerMatch = RE_SUBMITTER_GITHUB_ID_MARKER.exec(existingBody);
    if (!ownerMatch || ownerMatch[1] !== String(submitter.githubId)) {
      throw createCodedError(
        ERROR_CODES.ARTIFACT_HASH_CONFLICT,
        `Hosted release tag "${releaseTag}" is already staged by another submitter or lacks verifiable owner metadata.`,
      );
    }
  } else if (tagLookup.status === 404) {
    createdNewRelease = true;
    const releaseBody = [
      `Hosted third-party plugin package staged for Turboism Plugin Directory review.`,
      ``,
      `- **Plugin**: ${pluginName} (\`${pluginId}\`)`,
      `- **Slug**: \`${slug}\``,
      `- **Version**: \`${version}\` (\`${channel}\`)`,
      `- **Submitted By**: @${submitter.login} (<!-- submitter-github-id:${submitter.githubId} --> \`${submitter.githubId}\`)`,
      `- **JAR SHA-256**: \`${expectedSha256}\` (${buffer.byteLength} bytes)`,
      ``,
      `> **Note**: Clients trust only entries signed into \`catalog.json\` after maintainer Pull Request review and merge.`,
    ].join("\n");

    releaseRecord = await fetchGitHubJson(
      `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/releases`,
      {
        fetchImpl,
        token: installationToken,
        method: "POST",
        body: {
          tag_name: releaseTag,
          target_commitish: baseSha,
          name: `${pluginName} v${version} (${slug})`,
          body: releaseBody,
          draft: false,
          prerelease: true,
          make_latest: "false",
        },
      },
    );
  } else {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      `Failed to inspect hosted release tag "${releaseTag}" (HTTP ${tagLookup.status}).`,
    );
  }

  const existingAssets = Array.isArray(releaseRecord?.assets) ? releaseRecord.assets : [];
  const matchingAsset = existingAssets.find((item) => item && item.name === assetFileName);
  if (matchingAsset) {
    if (matchingAsset.size !== buffer.byteLength) {
      throw createCodedError(
        ERROR_CODES.ARTIFACT_HASH_CONFLICT,
        `Hosted release "${releaseTag}" already contains "${assetFileName}" with different byte size (${matchingAsset.size} vs ${buffer.byteLength}). Bump the plugin version instead of overwriting an existing tag.`,
      );
    }
    const recordedShaMatch =
      typeof releaseRecord?.body === "string"
        ? RE_RECORDED_JAR_SHA256.exec(releaseRecord.body)
        : null;
    if (!recordedShaMatch || recordedShaMatch[1].toLowerCase() !== expectedSha256) {
      throw createCodedError(
        ERROR_CODES.ARTIFACT_HASH_CONFLICT,
        `Hosted release "${releaseTag}" already contains "${assetFileName}" whose recorded SHA-256 does not match the uploaded archive. Bump the plugin version instead of overwriting an existing tag.`,
      );
    }
  } else {
    const uploadUrl = buildSafeReleaseAssetUploadUrl(
      releaseRecord?.upload_url,
      parsedRepo,
      assetFileName,
    );
    const uploaded = await fetchGitHubJson(uploadUrl, {
      fetchImpl,
      token: installationToken,
      method: "POST",
      rawBody: buffer,
      contentType: assetFileName.toLowerCase().endsWith(".zip")
        ? "application/zip"
        : "application/java-archive",
    });
    if (!uploaded || uploaded.name !== assetFileName || uploaded.size !== buffer.byteLength) {
      throw createCodedError(
        ERROR_CODES.GITHUB_API_ERROR,
        `Uploaded hosted asset "${assetFileName}" metadata did not match expected size.`,
      );
    }
  }

  const publishedAt =
    normalizeIsoSecondTimestamp(releaseRecord?.published_at ?? releaseRecord?.created_at) ??
    `${new Date().toISOString().slice(0, 19)}Z`;
  let sourceRevision = baseSha;
  if (!createdNewRelease) {
    try {
      sourceRevision = await resolveReleaseTagCommitSha({
        owner: parsedRepo.owner,
        repo: parsedRepo.repo,
        tagName: releaseTag,
        fetchImpl,
        authToken: installationToken,
      });
    } catch {
      sourceRevision = baseSha;
    }
  }

  return {
    ok: true,
    repoId,
    repoFullName: parsedRepo.fullName,
    repoUrl: `${GITHUB_WEB_ORIGIN}/${parsedRepo.fullName}`,
    defaultBranch: baseBranch,
    releaseTag,
    releaseUrl: expectedReleaseUrl,
    artifactUrl: expectedArtifactUrl,
    publishedAt,
    sourceRevision,
    sha256: expectedSha256,
    size: buffer.byteLength,
    precheckContext: {
      existingPr,
      baseSha,
      slugCollisionVerified,
      rateLimitChecked: true,
    },
  };
}

/**
 * Pure policy gate evaluating whether a validated SubmissionManifest is eligible for
 * automatic squash-merge or must be held for manual maintainer security review.
 * @param {object} manifest
 * @returns {{ eligible: boolean, manualReviewReasons: Array<{ code: string, message: string, details?: string[] }> }}
 */
export function evaluateAutoMergeEligibility(manifest) {
  const audit = manifest?.bytecodeAudit;
  const manualReviewReasons = [];

  if (!audit || typeof audit !== "object") {
    manualReviewReasons.push({
      code: "missing_security_audit",
      message: "Static security audit report is missing.",
    });
    return {
      eligible: false,
      manualReviewReasons,
    };
  }

  if (audit?.riskLevel === "high") {
    manualReviewReasons.push({
      code: "high_risk_level",
      message: "Static security audit reported high risk level.",
    });
  }

  const undeclared = Array.isArray(audit?.undeclaredCapabilities)
    ? audit.undeclaredCapabilities.filter((item) => typeof item === "string" && item.length > 0)
    : [];
  if (undeclared.length > 0) {
    manualReviewReasons.push({
      code: "undeclared_capabilities",
      message: `Undeclared sensitive capabilities detected: ${undeclared.join(", ")}.`,
      details: [...undeclared],
    });
  }

  const nativeExtensionFiles = Array.isArray(audit?.nativeExtensionFiles)
    ? audit.nativeExtensionFiles.filter((item) => typeof item === "string" && item.length > 0)
    : [];
  if (nativeExtensionFiles.length > 0) {
    manualReviewReasons.push({
      code: "native_extension_binaries",
      message: `Package contains native extension binaries: ${nativeExtensionFiles.join(", ")}.`,
      details: [...nativeExtensionFiles],
    });
  }

  if (audit?.status === "skipped-python") {
    manualReviewReasons.push({
      code: "skipped_python_audit",
      message: "Python static AST audit was skipped.",
    });
  }

  return {
    eligible: manualReviewReasons.length === 0,
    manualReviewReasons,
  };
}

/**
 * Formats the Pull Request title, body, branch, file path, and labels for a SubmissionManifest.
 * @param {object} manifest
 */
export function buildSubmissionPrPayload(manifest) {
  const check = validateSubmissionManifest(manifest);
  if (!check.ok) {
    throw createCodedError(
      ERROR_CODES.INVALID_MANIFEST,
      check.errors.map((issue) => `${issue.path}: ${issue.message}`).join("; "),
    );
  }
  const slug = manifest.plugin.slug;
  const version = manifest.release.version;
  const githubId = manifest.submitter.githubId;
  const isDirectUpload = manifest.submitter.verificationReason === "direct_package_upload";
  const autoMergeEligibility = evaluateAutoMergeEligibility(manifest);
  const branchName = `${SUBMISSION_BRANCH_PREFIX}${slug}-v${version}`;
  const filePath = `${SUBMISSION_DIR_PREFIX}/${slug}/${version}.json`;
  const labels = [
    LABEL_PLUGIN_SUBMISSION,
    ...(isDirectUpload ? [LABEL_DIRECT_UPLOAD] : []),
    ...(!autoMergeEligibility.eligible ? [LABEL_NEEDS_SECURITY_REVIEW] : []),
    `${LABEL_AUTHOR_ID_PREFIX}${githubId}`,
    `${LABEL_SLUG_PREFIX}${slug}`,
  ];
  const title = `submission(${slug}): ${manifest.plugin.name} v${version}`;

  const permissions = Array.isArray(manifest.release.permissions)
    ? manifest.release.permissions
    : [];
  const permissionLines =
    permissions.length === 0
      ? ["No elevated runtime permissions declared."]
      : [
          "| Permission ID | Scope | Reason |",
          "|---|---|---|",
          ...permissions.map(
            (perm) =>
              `| \`${perm.id}\` | \`${perm.scope ?? "application"}\` | ${String(perm.reason ?? "")
                .replace(/\|/g, "\\|")
                .replace(/\r?\n/g, " ")} |`,
          ),
        ];

  const manualReviewSection = !autoMergeEligibility.eligible
    ? [
        "### Manual Security Review Required",
        "",
        "Automatic merge was skipped because this submission triggered one or more security review gates:",
        "",
        ...autoMergeEligibility.manualReviewReasons.map(
          (reason) => `- **\`${reason.code}\`**: ${reason.message}`,
        ),
        "",
      ]
    : [];

  const auditMarkdown = formatBytecodeAuditMarkdown(manifest.bytecodeAudit);
  const body = [
    "## Third-Party Plugin Submission",
    "",
    ...manualReviewSection,
    autoMergeEligibility.eligible
      ? "> **Disclaimer**: This third-party community plugin is published automatically via the Turboism Directory App Bot. Turboism does not guarantee the security, reliability, or compatibility of third-party plugins."
      : "> **Disclaimer**: This third-party community plugin was queued for manual maintainer security review by the Turboism Directory App Bot. Turboism does not guarantee the security, reliability, or compatibility of third-party plugins.",
    "",
    "### Metadata Summary",
    "",
    `- **Submission Channel**: ${isDirectUpload ? "Direct Package Upload (Directory-Hosted Release)" : "GitHub Release Import"}`,
    `- **Plugin ID**: \`${manifest.plugin.id}\``,
    `- **Slug**: \`${slug}\``,
    `- **Display Name**: ${manifest.plugin.name}`,
    `- **Version**: \`${version}\` (\`${manifest.release.channel}\`)`,
    `- **Trust Tier**: \`${manifest.plugin.trust}\``,
    `- **Public Author Display Name**: ${manifest.plugin.author}`,
    `- **Verified Submitter**: @${manifest.submitter.login} (GitHub ID: \`${githubId}\`, verification: \`${manifest.submitter.verificationReason}\`)`,
    `- **License**: ${manifest.plugin.license}`,
    `- **Project / Homepage URL**: ${manifest.plugin.repository}`,
    `- **Support URL**: ${manifest.plugin.support}`,
    "",
    "### Source & Release Anchor",
    "",
    `- **Release Host Repository**: ${manifest.repository.url} (repo ID: \`${manifest.repository.id}\`)`,
    `- **Release Tag**: \`${manifest.repository.releaseTag}\` (${manifest.repository.releaseUrl})`,
    `- **Commit SHA**: \`${manifest.repository.sourceRevision}\``,
    `- **Artifact**: ${manifest.release.artifact.url}`,
    `- **Artifact SHA-256**: \`${manifest.release.artifact.sha256}\` (${manifest.release.artifact.size} bytes)`,
    "",
    "### Declared Permissions",
    "",
    ...permissionLines,
    "",
    auditMarkdown,
    "",
    "### Maintainer Review Checklist",
    "",
    "- [ ] Confirm `reviewed-third-party` copy and author display name avoid implying official affiliation, security certification, or ongoing compatibility support",
    "- [ ] Verify project/support URLs and release artifact integrity",
    "- [ ] Review declared permissions and bytecode audit findings above",
    "- [ ] Confirm automated `validate-submission` checks passed before merge",
  ].join("\n");

  return {
    branchName,
    filePath,
    labels,
    title,
    body,
    contentText: `${JSON.stringify(manifest, null, 2)}\n`,
    autoMergeEligible: autoMergeEligibility.eligible,
    manualReviewReasons: autoMergeEligibility.manualReviewReasons,
  };
}

/**
 * Creates or updates a GitOps submission branch, manifest commit, and Pull Request on the directory repository.
 * Enforces the per-author open PR concurrency cap for new submissions.
 * @param {{ manifest: object, installationToken: string, directoryRepo?: string, baseBranch?: string, fetchImpl?: typeof fetch, precheckContext?: { existingPr: object | null, baseSha: string, slugCollisionVerified: boolean, rateLimitChecked: boolean } | null, scheduleAfter?: ((task: () => Promise<void>) => void) | null }} params
 */
export async function createOrUpdateSubmissionPr({
  manifest,
  installationToken,
  directoryRepo = DEFAULT_DIRECTORY_REPO,
  baseBranch = DEFAULT_DIRECTORY_BASE_BRANCH,
  fetchImpl = fetch,
  precheckContext = null,
  scheduleAfter = null,
}) {
  if (typeof installationToken !== "string" || installationToken.length === 0) {
    throw createCodedError(
      ERROR_CODES.GITHUB_APP_CONFIG_MISSING,
      "GitHub App installation token is required.",
    );
  }
  const parsedRepo = parseRepoSlug(directoryRepo);
  if (!parsedRepo) {
    throw new Error(`Invalid directoryRepo "${directoryRepo}".`);
  }

  const payload = buildSubmissionPrPayload(manifest);
  const githubId = manifest.submitter.githubId;
  const authorLabel = `${LABEL_AUTHOR_ID_PREFIX}${githubId}`;

  const hasVerifiedSlugCollision = precheckContext?.slugCollisionVerified === true;
  const hasVerifiedRateLimit =
    precheckContext?.rateLimitChecked === true &&
    (precheckContext.existingPr === null ||
      (typeof precheckContext.existingPr === "object" &&
        Number.isSafeInteger(precheckContext.existingPr?.number)));
  const hasValidBaseSha =
    typeof precheckContext?.baseSha === "string" && RE_HEX_SHA_40.test(precheckContext.baseSha);

  const existingOpenPrsUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/pulls?state=open&head=${encodeURIComponent(`${parsedRepo.owner}:${payload.branchName}`)}&base=${encodeURIComponent(baseBranch)}`;
  const authorIssuesUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/issues?state=open&labels=${encodeURIComponent(`${LABEL_PLUGIN_SUBMISSION},${authorLabel}`)}&per_page=${ISSUES_PER_PAGE}`;
  const baseRefUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/git/ref/heads/${encodePathSegments(baseBranch)}`;

  const [slugCollisionResult, branchPrsResult, authorIssuesResult, baseRefResult] =
    await Promise.allSettled([
      hasVerifiedSlugCollision
        ? Promise.resolve()
        : verifyNoCrossAuthorSlugCollision({
            parsedRepo,
            slug: manifest.plugin.slug,
            submitterGithubId: githubId,
            installationToken,
            fetchImpl,
          }),
      hasVerifiedRateLimit
        ? Promise.resolve(null)
        : fetchGitHubJson(existingOpenPrsUrl, {
            fetchImpl,
            token: installationToken,
          }),
      hasVerifiedRateLimit
        ? Promise.resolve(null)
        : fetchGitHubJson(authorIssuesUrl, {
            fetchImpl,
            token: installationToken,
          }),
      hasValidBaseSha
        ? Promise.resolve(null)
        : fetchGitHubJson(baseRefUrl, {
            fetchImpl,
            token: installationToken,
          }),
    ]);

  if (slugCollisionResult.status === "rejected") {
    throw slugCollisionResult.reason;
  }

  let existingPr;
  if (hasVerifiedRateLimit) {
    existingPr = precheckContext.existingPr;
  } else {
    if (branchPrsResult.status === "rejected") {
      throw branchPrsResult.reason;
    }
    const matchingBranchPrs = branchPrsResult.value;
    existingPr =
      Array.isArray(matchingBranchPrs) && matchingBranchPrs.length > 0
        ? matchingBranchPrs[0]
        : null;

    if (existingPr === null) {
      if (authorIssuesResult.status === "rejected") {
        throw authorIssuesResult.reason;
      }
      const openAuthorIssues = authorIssuesResult.value;
      const openAuthorPrCount = Array.isArray(openAuthorIssues)
        ? openAuthorIssues.filter((item) => item && item.pull_request).length
        : 0;

      if (openAuthorPrCount >= MAX_OPEN_SUBMISSION_PRS_PER_AUTHOR) {
        return {
          ok: false,
          code: ERROR_CODES.SUBMISSION_RATE_LIMITED,
          message: `Author ${githubId} already has ${openAuthorPrCount} open plugin submission PRs (limit: ${MAX_OPEN_SUBMISSION_PRS_PER_AUTHOR}).`,
          details: {
            openCount: openAuthorPrCount,
            limit: MAX_OPEN_SUBMISSION_PRS_PER_AUTHOR,
          },
        };
      }
    }
  }

  let baseSha;
  if (hasValidBaseSha) {
    baseSha = precheckContext.baseSha;
  } else {
    if (baseRefResult.status === "rejected") {
      throw baseRefResult.reason;
    }
    baseSha = baseRefResult.value?.object?.sha;
    if (typeof baseSha !== "string" || !RE_HEX_SHA_40.test(baseSha)) {
      throw createCodedError(
        ERROR_CODES.GITHUB_API_ERROR,
        `Base branch "${baseBranch}" did not resolve to a commit SHA.`,
      );
    }
  }

  const targetRefCheckUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/git/ref/heads/${encodePathSegments(payload.branchName)}`;
  const targetRefResponse = await fetchImpl(targetRefCheckUrl, {
    method: "GET",
    headers: {
      Accept: GITHUB_API_ACCEPT,
      Authorization: `Bearer ${installationToken}`,
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
      "User-Agent": USER_AGENT_HEADER,
    },
    signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
  });
  await targetRefResponse.body?.cancel?.().catch(() => {});

  let createdBranch = false;
  if (targetRefResponse.status === 404) {
    await fetchGitHubJson(`${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/git/refs`, {
      fetchImpl,
      token: installationToken,
      method: "POST",
      body: {
        ref: `refs/heads/${payload.branchName}`,
        sha: baseSha,
      },
    });
    createdBranch = true;
  } else if (!targetRefResponse.ok) {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      `Failed to inspect submission branch "${payload.branchName}" (HTTP ${targetRefResponse.status}).`,
    );
  }

  const contentEndpoint = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/contents/${payload.filePath}`;
  let existingFileSha;
  if (!createdBranch) {
    const existingContentResponse = await fetchImpl(
      `${contentEndpoint}?ref=${encodeURIComponent(payload.branchName)}`,
      {
        method: "GET",
        headers: {
          Accept: GITHUB_API_ACCEPT,
          Authorization: `Bearer ${installationToken}`,
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
          "User-Agent": USER_AGENT_HEADER,
        },
        signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
      },
    );
    if (existingContentResponse.status === 200) {
      const existingText = await readResponseTextBounded(
        existingContentResponse,
        MAX_API_RESPONSE_BYTES,
        payload.filePath,
      );
      const existingMeta = parseStrictJson(existingText);
      if (typeof existingMeta?.sha === "string") {
        existingFileSha = existingMeta.sha;
      }
      if (typeof existingMeta?.content === "string") {
        try {
          const prevManifest = JSON.parse(
            Buffer.from(existingMeta.content.replace(/\s+/g, ""), "base64").toString("utf8"),
          );
          const prevAuthorId = prevManifest?.submitter?.githubId;
          if (Number.isSafeInteger(prevAuthorId) && prevAuthorId !== githubId) {
            throw createCodedError(
              ERROR_CODES.SLUG_COLLISION,
              `Directory slug "${manifest.plugin.slug}" is already claimed by another author.`,
            );
          }
        } catch (err) {
          if (err?.code === ERROR_CODES.SLUG_COLLISION) throw err;
        }
      }
    } else {
      await existingContentResponse.body?.cancel?.().catch(() => {});
    }
  }

  await fetchGitHubJson(contentEndpoint, {
    fetchImpl,
    token: installationToken,
    method: "PUT",
    body: {
      message: `chore(submissions): submit ${manifest.plugin.id} v${manifest.release.version}`,
      content: Buffer.from(payload.contentText, "utf8").toString("base64"),
      branch: payload.branchName,
      ...(existingFileSha ? { sha: existingFileSha } : {}),
    },
  });

  let prRecord;
  let action;
  if (existingPr !== null) {
    action = "updated";
    prRecord = await fetchGitHubJson(
      `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/pulls/${existingPr.number}`,
      {
        fetchImpl,
        token: installationToken,
        method: "PATCH",
        body: {
          title: payload.title,
          body: payload.body,
        },
      },
    );
  } else {
    action = "created";
    prRecord = await fetchGitHubJson(`${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/pulls`, {
      fetchImpl,
      token: installationToken,
      method: "POST",
      body: {
        title: payload.title,
        body: payload.body,
        head: payload.branchName,
        base: baseBranch,
      },
    });
  }

  const prNumber = prRecord?.number;
  const autoMergeEligibility = evaluateAutoMergeEligibility(manifest);
  let labelsApplied = false;
  let autoMerged = false;
  if (Number.isSafeInteger(prNumber) && prNumber > 0) {
    const labelsPromise = fetchGitHubJson(
      `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/issues/${prNumber}/labels`,
      {
        fetchImpl,
        token: installationToken,
        method: "POST",
        body: { labels: payload.labels },
      },
    )
      .then(() => true)
      .catch(() => false);

    if (autoMergeEligibility.eligible) {
      const mergeUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/pulls/${prNumber}/merge`;
      const mergePromise = fetchImpl(mergeUrl, {
        method: "PUT",
        headers: {
          Accept: GITHUB_API_ACCEPT,
          Authorization: `Bearer ${installationToken}`,
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
          "User-Agent": USER_AGENT_HEADER,
        },
        body: JSON.stringify({
          commit_title: `${payload.title} (#${prNumber})`,
          merge_method: "squash",
        }),
        signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
      })
        .then(async (mergeResp) => {
          await mergeResp.body?.cancel?.().catch(() => {});
          return Boolean(mergeResp.ok);
        })
        .catch(() => false);

      [labelsApplied, autoMerged] = await Promise.all([labelsPromise, mergePromise]);

      if (autoMerged) {
        // Best-effort cleanup of the merged submission branch outside the response critical path
        const deleteBranchTask = () =>
          fetchImpl(
            `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/git/refs/heads/${encodePathSegments(payload.branchName)}`,
            {
              method: "DELETE",
              headers: {
                Accept: GITHUB_API_ACCEPT,
                Authorization: `Bearer ${installationToken}`,
                "X-GitHub-Api-Version": GITHUB_API_VERSION,
                "User-Agent": USER_AGENT_HEADER,
              },
              signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
            },
          )
            .then((r) => r.body?.cancel?.().catch(() => {}))
            .catch(() => {});

        if (typeof scheduleAfter === "function") {
          try {
            scheduleAfter(deleteBranchTask);
          } catch {
            void deleteBranchTask();
          }
        } else {
          void deleteBranchTask();
        }
      }
    } else {
      labelsApplied = await labelsPromise;
      autoMerged = false;
    }
  }

  return {
    ok: true,
    action: autoMerged ? "merged" : action,
    autoMerged,
    manualReviewReasons: autoMergeEligibility.manualReviewReasons,
    prNumber,
    prUrl: prRecord?.html_url ?? "",
    branchName: payload.branchName,
    filePath: payload.filePath,
    labelsApplied,
  };
}

/**
 * Reads and validates catalog/v2/ownership.json directly from the directory repository branch.
 * @param {{ installationToken: string, directoryRepo?: string, baseBranch?: string, fetchImpl?: typeof fetch }} params
 */
export async function fetchRemoteOwnershipRegistry({
  installationToken,
  directoryRepo = DEFAULT_DIRECTORY_REPO,
  baseBranch = DEFAULT_DIRECTORY_BASE_BRANCH,
  fetchImpl = fetch,
}) {
  if (!installationToken) {
    throw createCodedError(
      ERROR_CODES.GITHUB_APP_CONFIG_MISSING,
      "GitHub App installation token is required.",
    );
  }
  const parsedRepo = parseRepoSlug(directoryRepo);
  if (!parsedRepo) {
    throw new Error(`Invalid directoryRepo "${directoryRepo}".`);
  }
  const url = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/contents/${encodePathSegments(OWNERSHIP_FILE_PATH)}?ref=${encodeURIComponent(baseBranch)}`;
  const meta = await fetchGitHubJson(url, { fetchImpl, token: installationToken });
  if (!meta || typeof meta.content !== "string" || typeof meta.sha !== "string") {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      "Remote ownership registry payload is missing content or sha.",
    );
  }
  const decoded = Buffer.from(meta.content.replace(/\s+/g, ""), "base64").toString("utf8");
  const parsed = parseOwnershipRegistry(decoded);
  if (!parsed.ok) {
    const detail = parsed.errors.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      `Remote ownership registry is invalid: ${detail}`,
    );
  }
  return {
    registry: parsed.registry,
    sha: meta.sha,
  };
}

function validateOwnerMutationParams({ pluginId, ownerGithubId, directoryRepo, validateExtra }) {
  if (typeof pluginId !== "string" || pluginId.trim().length === 0) {
    throw createCodedError(ERROR_CODES.PLUGIN_NOT_FOUND, "pluginId is required.");
  }
  validateExtra?.();
  if (!Number.isSafeInteger(ownerGithubId) || ownerGithubId <= 0) {
    throw new Error("ownerGithubId must be a positive integer.");
  }
  const parsedRepo = parseRepoSlug(directoryRepo);
  if (!parsedRepo) {
    throw new Error(`Invalid directoryRepo "${directoryRepo}".`);
  }
  return parsedRepo;
}

function assertOwnedRegistryClaim(registry, pluginId, ownerGithubId) {
  const existingClaim = Object.prototype.hasOwnProperty.call(registry.claims, pluginId)
    ? registry.claims[pluginId]
    : null;
  if (!existingClaim) {
    throw createCodedError(
      ERROR_CODES.PLUGIN_NOT_FOUND,
      `Plugin "${pluginId}" is not claimed in the directory.`,
    );
  }
  if (existingClaim.ownerGithubId !== ownerGithubId) {
    throw createCodedError(ERROR_CODES.NOT_PLUGIN_OWNER, `You do not own plugin "${pluginId}".`);
  }
  return existingClaim;
}

async function commitRepositoryFileContent({
  repoFullName,
  filePath,
  baseBranch,
  sha,
  message,
  contentBase64,
  installationToken,
  fetchImpl,
}) {
  const contentEndpoint = `${GITHUB_API_ORIGIN}/repos/${repoFullName}/contents/${encodePathSegments(filePath)}`;
  const commitResp = await fetchGitHubJson(contentEndpoint, {
    fetchImpl,
    token: installationToken,
    method: "PUT",
    body: {
      message,
      content: contentBase64,
      branch: baseBranch,
      sha,
    },
  });
  return {
    commitSha: typeof commitResp?.commit?.sha === "string" ? commitResp.commit.sha : null,
    commitUrl: typeof commitResp?.commit?.html_url === "string" ? commitResp.commit.html_url : null,
  };
}

/**
 * Toggles a third-party plugin's marketplace visibility flag in catalog/v2/ownership.json
 * after verifying the caller owns the plugin claim.
 * @param {{ pluginId: string, hidden: boolean, ownerGithubId: number, installationToken: string, directoryRepo?: string, baseBranch?: string, fetchImpl?: typeof fetch }} params
 */
export async function updatePluginVisibility({
  pluginId,
  hidden,
  ownerGithubId,
  installationToken,
  directoryRepo = DEFAULT_DIRECTORY_REPO,
  baseBranch = DEFAULT_DIRECTORY_BASE_BRANCH,
  fetchImpl = fetch,
}) {
  const parsedRepo = validateOwnerMutationParams({
    pluginId,
    ownerGithubId,
    directoryRepo,
    validateExtra() {
      if (typeof hidden !== "boolean") {
        throw new Error("hidden must be a boolean.");
      }
    },
  });

  const { registry, sha } = await fetchRemoteOwnershipRegistry({
    installationToken,
    directoryRepo: parsedRepo.fullName,
    baseBranch,
    fetchImpl,
  });
  const existingClaim = assertOwnedRegistryClaim(registry, pluginId, ownerGithubId);

  if (Boolean(existingClaim.hidden) === hidden) {
    return {
      ok: true,
      changed: false,
      pluginId,
      hidden,
      commitSha: null,
      commitUrl: null,
    };
  }

  const nextRegistry = structuredClone(registry);
  if (hidden) {
    nextRegistry.claims[pluginId].hidden = true;
  } else {
    delete nextRegistry.claims[pluginId].hidden;
  }
  const serialized = serializeOwnershipRegistry(nextRegistry);
  const actionVerb = hidden ? "hide" : "show";
  const commitInfo = await commitRepositoryFileContent({
    repoFullName: parsedRepo.fullName,
    filePath: OWNERSHIP_FILE_PATH,
    baseBranch,
    sha,
    message: `chore(visibility): ${actionVerb} ${pluginId} in directory`,
    contentBase64: Buffer.from(serialized, "utf8").toString("base64"),
    installationToken,
    fetchImpl,
  });

  return {
    ok: true,
    changed: true,
    pluginId,
    hidden,
    ...commitInfo,
  };
}

/**
 * Reads and validates catalog/v2/catalog.json directly from the directory repository branch.
 * @param {{ installationToken: string, directoryRepo?: string, baseBranch?: string, fetchImpl?: typeof fetch }} params
 */
export async function fetchRemoteSourceCatalog({
  installationToken,
  directoryRepo = DEFAULT_DIRECTORY_REPO,
  baseBranch = DEFAULT_DIRECTORY_BASE_BRANCH,
  fetchImpl = fetch,
}) {
  if (!installationToken) {
    throw createCodedError(
      ERROR_CODES.GITHUB_APP_CONFIG_MISSING,
      "GitHub App installation token is required.",
    );
  }
  const parsedRepo = parseRepoSlug(directoryRepo);
  if (!parsedRepo) {
    throw new Error(`Invalid directoryRepo "${directoryRepo}".`);
  }
  const url = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/contents/${encodePathSegments(SOURCE_CATALOG_FILE_PATH)}?ref=${encodeURIComponent(baseBranch)}`;
  const meta = await fetchGitHubJson(url, { fetchImpl, token: installationToken });
  if (!meta || typeof meta.content !== "string" || typeof meta.sha !== "string") {
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      "Remote source catalog payload is missing content or sha.",
    );
  }
  const decoded = Buffer.from(meta.content.replace(/\s+/g, ""), "base64");
  const validated = validateCatalogBytes(decoded);
  if (!validated.ok) {
    const detail = validated.errors.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
    throw createCodedError(
      ERROR_CODES.GITHUB_API_ERROR,
      `Remote source catalog is invalid: ${detail}`,
    );
  }
  return {
    catalog: validated.catalog,
    sha: meta.sha,
  };
}

/**
 * Updates editable basic metadata for an owned plugin in catalog/v2/catalog.json
 * after verifying the caller owns the plugin claim.
 * @param {{ pluginId: string, metadata: object, ownerGithubId: number, installationToken: string, directoryRepo?: string, baseBranch?: string, fetchImpl?: typeof fetch }} params
 */
export async function updatePluginMetadata({
  pluginId,
  metadata,
  ownerGithubId,
  installationToken,
  directoryRepo = DEFAULT_DIRECTORY_REPO,
  baseBranch = DEFAULT_DIRECTORY_BASE_BRANCH,
  fetchImpl = fetch,
}) {
  const parsedRepo = validateOwnerMutationParams({ pluginId, ownerGithubId, directoryRepo });
  const remoteOptions = {
    installationToken,
    directoryRepo: parsedRepo.fullName,
    baseBranch,
    fetchImpl,
  };
  const [ownershipOutcome, catalogOutcome] = await Promise.allSettled([
    fetchRemoteOwnershipRegistry(remoteOptions),
    fetchRemoteSourceCatalog(remoteOptions),
  ]);

  if (ownershipOutcome.status === "rejected") {
    throw ownershipOutcome.reason;
  }
  assertOwnedRegistryClaim(ownershipOutcome.value.registry, pluginId, ownerGithubId);

  if (catalogOutcome.status === "rejected") {
    throw catalogOutcome.reason;
  }

  const { catalog, sha } = catalogOutcome.value;
  const applied = applyPluginMetadataToCatalog(catalog, pluginId, metadata, { validate: false });
  if (!applied.ok) {
    throw createCodedError(
      applied.code === ERROR_CODES.PLUGIN_NOT_FOUND
        ? ERROR_CODES.PLUGIN_NOT_FOUND
        : ERROR_CODES.INVALID_METADATA_REQUEST,
      applied.message,
    );
  }

  const editable = extractEditablePluginMetadata(applied.plugin);
  if (!applied.changed) {
    return {
      ok: true,
      changed: false,
      pluginId,
      metadata: editable,
      commitSha: null,
      commitUrl: null,
    };
  }

  applied.catalog.catalogVersion = catalog.catalogVersion + 1;
  const serialized = stringifyCanonical(applied.catalog, "catalog");
  const serializedBytes = Buffer.from(serialized, "utf8");
  const validated = validateCatalogBytes(serializedBytes);
  if (!validated.ok) {
    const detail = validated.errors.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
    throw createCodedError(
      ERROR_CODES.INVALID_METADATA_REQUEST,
      `Updated catalog failed schema validation: ${detail}`,
    );
  }

  const commitInfo = await commitRepositoryFileContent({
    repoFullName: parsedRepo.fullName,
    filePath: SOURCE_CATALOG_FILE_PATH,
    baseBranch,
    sha,
    message: `chore(metadata): update ${pluginId} basic info`,
    contentBase64: serializedBytes.toString("base64"),
    installationToken,
    fetchImpl,
  });

  return {
    ok: true,
    changed: true,
    pluginId,
    metadata: editable,
    ...commitInfo,
  };
}

/**
 * Aggregates locally cataloged plugins owned by githubId with remote submission Pull Requests.
 * Degrades gracefully when installationToken is absent. When resolvedOwnershipClaims is provided
 * and resolves to a non-null claims map, skips fetching remote ownership.json from GitHub.
 * @param {{ githubId: number, installationToken?: string, directoryRepo?: string, baseBranch?: string, catalog: { plugins: Array<object> } | Promise<{ plugins: Array<object> }>, ownership: { claims: Record<string, object> }, resolvedOwnershipClaims?: Record<string, object> | null | Promise<Record<string, object> | null>, skipRemoteOwnership?: boolean, fetchImpl?: typeof fetch }} params
 */
export async function listAuthorSubmissions({
  githubId,
  installationToken = "",
  directoryRepo = DEFAULT_DIRECTORY_REPO,
  baseBranch = DEFAULT_DIRECTORY_BASE_BRANCH,
  catalog,
  ownership,
  resolvedOwnershipClaims = undefined,
  skipRemoteOwnership = false,
  fetchImpl = fetch,
}) {
  if (!Number.isSafeInteger(githubId) || githubId <= 0) {
    throw new Error("githubId must be a positive integer.");
  }

  let ownershipPromise = Promise.resolve(ownership);
  let issuesPromise = null;
  if (installationToken) {
    const parsedRepo = parseRepoSlug(directoryRepo);
    if (!parsedRepo) {
      throw new Error(`Invalid directoryRepo "${directoryRepo}".`);
    }
    const authorLabel = `${LABEL_AUTHOR_ID_PREFIX}${githubId}`;
    const issuesUrl = `${GITHUB_API_ORIGIN}/repos/${parsedRepo.fullName}/issues?state=all&labels=${encodeURIComponent(authorLabel)}&per_page=${ISSUES_PER_PAGE}`;

    issuesPromise = fetchGitHubJson(issuesUrl, { fetchImpl, token: installationToken });
  }

  if (resolvedOwnershipClaims !== undefined) {
    ownershipPromise = Promise.resolve(resolvedOwnershipClaims).then((claims) => {
      if (claims !== null && claims !== undefined) {
        return { claims };
      }
      if (installationToken && !skipRemoteOwnership) {
        return fetchRemoteOwnershipRegistry({
          installationToken,
          directoryRepo,
          baseBranch,
          fetchImpl,
        })
          .then((remote) => remote.registry)
          .catch(() => ownership);
      }
      return ownership;
    });
  } else if (installationToken && !skipRemoteOwnership) {
    ownershipPromise = fetchRemoteOwnershipRegistry({
      installationToken,
      directoryRepo,
      baseBranch,
      fetchImpl,
    })
      .then((remote) => remote.registry)
      .catch(() => ownership);
  }

  const [effectiveOwnership, resolvedCatalog, issues] = await Promise.all([
    ownershipPromise,
    catalog,
    issuesPromise,
  ]);

  const catalogPluginsById = new Map();
  for (const plugin of resolvedCatalog?.plugins ?? []) {
    if (plugin && typeof plugin.id === "string") {
      catalogPluginsById.set(plugin.id, plugin);
    }
  }

  const catalogedPlugins = [];
  for (const [pluginId, claim] of Object.entries(effectiveOwnership?.claims ?? {})) {
    if (!claim || claim.ownerGithubId !== githubId) continue;
    const entry = catalogPluginsById.get(pluginId);
    const releases = Array.isArray(entry?.releases) ? entry.releases : [];
    const latestRelease = releases.length > 0 ? releases[releases.length - 1] : null;
    const editable = extractEditablePluginMetadata(entry);
    catalogedPlugins.push({
      pluginId,
      slug: claim.slug,
      name: entry?.name ?? claim.slug,
      author: entry?.author ?? claim.ownerLogin,
      summary: editable.summary,
      support: editable.support,
      category: editable.category,
      tags: editable.tags,
      localizations: editable.localizations,
      trust: entry?.trust ?? "reviewed-third-party",
      repository: entry?.repository ?? claim.repository,
      releaseHostRepository: claim.repository,
      isDirectHosted: claim.repoId === DIRECTORY_HOSTED_REPO_ID,
      claimedAt: claim.claimedAt,
      latestVersion: latestRelease?.version ?? null,
      releasesCount: releases.length,
      hidden: Boolean(claim.hidden),
    });
  }

  if (!installationToken) {
    return {
      catalogedPlugins,
      submissions: [],
      prIntegrationConfigured: false,
    };
  }

  const submissions = Array.isArray(issues)
    ? issues
        .filter((item) => item && item.pull_request)
        .map((item) => {
          const labels = Array.isArray(item.labels)
            ? item.labels
                .map((label) => (typeof label === "string" ? label : label?.name))
                .filter(Boolean)
            : [];
          const slugLabel = labels.find((label) => label.startsWith(LABEL_SLUG_PREFIX));
          const mergedAt = item.pull_request?.merged_at ?? null;
          return {
            number: item.number,
            title: item.title,
            htmlUrl: item.html_url,
            state: mergedAt ? "merged" : item.state,
            mergedAt,
            createdAt: item.created_at,
            updatedAt: item.updated_at,
            slug: slugLabel ? slugLabel.slice(LABEL_SLUG_PREFIX.length) : null,
            labels,
          };
        })
    : [];

  return {
    catalogedPlugins,
    submissions,
    prIntegrationConfigured: true,
  };
}
