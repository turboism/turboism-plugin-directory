// Web-API Route Handler implementations for GitHub OAuth authentication and
// third-party plugin submission preflight (GitHub Release import + Direct Package Upload),
// PR automation, and author dashboard.
import { createHash, randomInt } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { extractBearerToken, verifyGitHubOidcToken } from "../auth/github-oidc.mjs";
import {
  OAUTH_ERROR_QUERY_PARAM,
  OAUTH_PROVIDER_QUERY_PARAM,
  normalizeOAuthErrorCode,
  normalizeOAuthProvider,
} from "../auth/oauth-errors.mjs";
import {
  OAUTH_FLOW_COOKIE_NAME,
  OAUTH_FLOW_COOKIE_PATH,
  OAUTH_FLOW_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  clearAuthCookie,
  createOAuthPkcePair,
  parseCookieHeader,
  resolvePublicOrigin,
  sanitizeReturnTo,
  sealOAuthFlow,
  sealSession,
  serializeAuthCookie,
  verifyOAuthFlow,
  verifySameOriginMutation,
  verifySession,
} from "../auth/session.mjs";
import {
  MAX_ARTIFACT_SIZE,
  MAX_CATALOG_BYTES,
  sha256Hex,
  validateCatalogBytes,
} from "../catalog-v2/catalog.mjs";
import { MAX_OWNERSHIP_BYTES, defaultOwnershipFile } from "../catalog-v2/storage-files.mjs";
import { renderSafeReadmeMarkdown } from "../readme-renderer.ts";
import {
  ARCHIVE_ERROR_CODES,
  normalizeUploadedArchive,
  normalizeUploadedDirectoryEntries,
} from "./archive-normalizer.mjs";
import { evaluateAutoMergeEligibility } from "./auto-merge-policy.mjs";
import {
  MAX_CHUNK_BYTE_SIZE,
  MAX_CHUNK_COUNT,
  reassembleChunkedUpload,
  sealChunkReceipt,
  stageUploadChunkBlob,
} from "./chunk-staging.mjs";
import {
  buildDevMockJarBytes,
  buildDevMockSimulatedPr,
  getDevMockReleases,
  getDevMockRepositories,
  getDevMockRepositoryByFullName,
  getDevMockUser,
  isDevMockRepository,
} from "./dev-mock-fixtures.mjs";
import {
  ERROR_CODES,
  buildGitHubAuthorizeUrl,
  buildHostedSubmissionReleaseTag,
  buildSubmissionPrPayload,
  createOrUpdateSubmissionPr,
  downloadGitHubReleaseJarBytes,
  exchangeGitHubOAuthCode,
  fetchAuthenticatedGitHubUser,
  getEligibleRepositoryReleaseByTag,
  listAuthorSubmissions,
  listEligibleRepositoryReleases,
  listPublicUserRepositories,
  resolveSubmissionRuntimeConfig,
  stageDirectUploadReleaseAsset,
  updatePluginMetadata,
  updatePluginVisibility,
  verifyRemoteRepositoryPublisher,
  withInstallationAccessToken,
} from "./github-client.mjs";
import {
  applyPluginMetadataToCatalog,
  extractEditablePluginMetadata,
  normalizeMetadataEditInput,
} from "./metadata-edit.mjs";
import {
  DIRECTORY_HOSTED_REPO_ID,
  buildNamespacedThirdPartySlug,
  parseOwnershipRegistry,
} from "./ownership.mjs";
import {
  isNeonStoreConfigured,
  loadAuthorDashboardData,
  loadAuthorProfile,
  loadNeonSignedCatalog,
  loadPluginMedia,
  loadPluginMediaBlob,
  loadPluginMediaMap,
  loadPluginMetricsMap,
  loadPluginReviewStatsMap,
  savePluginMediaManifest,
  stagePluginMediaUpload,
  updateNeonPluginMetadata,
  updateNeonPluginVisibility,
} from "../storage/neon-store.mjs";
import { buildProfileActorKey, toPublicProfilePayload } from "../profile/author-profile.mjs";
import { MAX_MEDIA_IMAGE_BYTES, processUploadedImage } from "../media/image-processor.mjs";
import { normalizeMediaManifestInput } from "../media/media-manifest.mjs";
import {
  finalizeDirectUploadManifest,
  normalizeSubmissionOverrides,
  runSubmissionPreflightAsync,
} from "./preflight.mjs";

const HTTP_STATUS = Object.freeze({
  OK: 200,
  CREATED: 201,
  FOUND: 302,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  UNPROCESSABLE_ENTITY: 422,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_SERVER_ERROR: 500,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
});

const PRIVATE_NO_STORE_CACHE = "private, no-store";
const JSON_CONTENT_TYPE = "application/json";
const NOSNIFF_VALUE = "nosniff";
const OAUTH_CALLBACK_PATH = "/plugins/api/auth/github/callback";
const LEGACY_SESSION_COOKIE_PATH = "/plugins";
const MAX_JSON_BODY_BYTES = 64 * 1024;
const MAX_SUBMISSION_JSON_BODY_BYTES = 256 * 1024;
const MAX_MULTIPART_BODY_BYTES = MAX_ARTIFACT_SIZE + 1024 * 1024; // 33 MiB envelope cap
const GITHUB_WEB_BASE = "https://github.com";

const RE_REPO_OWNER_NAME = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

const SHORT_SLUG_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const SHORT_SLUG_LENGTH = 8;

function allocateUniqueShortSlug(catalog, ownership) {
  const taken = new Set();
  if (Array.isArray(catalog?.plugins)) {
    for (const plugin of catalog.plugins) {
      if (plugin && typeof plugin.slug === "string" && plugin.slug.length > 0) {
        taken.add(plugin.slug.toLowerCase());
      }
    }
  }
  if (ownership?.claims && typeof ownership.claims === "object") {
    for (const claim of Object.values(ownership.claims)) {
      if (claim && typeof claim.slug === "string" && claim.slug.length > 0) {
        taken.add(claim.slug.toLowerCase());
      }
    }
  }
  const generate = (len) => {
    let out = "";
    for (let i = 0; i < len; i += 1) {
      out += SHORT_SLUG_ALPHABET[randomInt(0, SHORT_SLUG_ALPHABET.length)];
    }
    return out;
  };
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const candidate = generate(attempt < 16 ? SHORT_SLUG_LENGTH : 12);
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
  return `${generate(8)}-${Date.now().toString(36)}`;
}

const RE_GITHUB_URL_PREFIX = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?$/i;

function defaultCatalogFilePath() {
  return path.join(process.cwd(), "catalog", "v2", "catalog.json");
}

function basePrivateHeaders(extra = {}) {
  return {
    "Cache-Control": PRIVATE_NO_STORE_CACHE,
    "X-Content-Type-Options": NOSNIFF_VALUE,
    ...extra,
  };
}

function jsonResponse(payload, status = HTTP_STATUS.OK, setCookies = []) {
  const headers = new Headers(basePrivateHeaders({ "Content-Type": JSON_CONTENT_TYPE }));
  for (const cookie of setCookies) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function errorJsonResponse(status, code, message, details = undefined, setCookies = []) {
  const error = { code, message };
  if (details !== undefined) {
    error.details = details;
  }
  return jsonResponse({ error }, status, setCookies);
}

function redirectResponse(locationUrl, setCookies = []) {
  const headers = new Headers(basePrivateHeaders({ Location: locationUrl }));
  for (const cookie of setCookies) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(null, { status: HTTP_STATUS.FOUND, headers });
}

function isBrowserNavigationRequest(request) {
  const secFetchMode = (request.headers.get("sec-fetch-mode") ?? "").trim().toLowerCase();
  if (secFetchMode === "navigate") {
    return true;
  }
  const accept = (request.headers.get("accept") ?? "").toLowerCase();
  return accept.includes("text/html");
}

/**
 * Returns either a 302 redirect back to the sanitized returnTo page (for browser navigations)
 * or a structured JSON error response (for non-browser/API callers), always applying Set-Cookie
 * headers via a named options object to prevent positional parameter mistakes.
 */
function oauthCallbackErrorResponse({
  request,
  publicOrigin,
  provider,
  returnTo,
  status,
  code,
  authError,
  message,
  details = undefined,
  setCookies = [],
}) {
  if (isBrowserNavigationRequest(request)) {
    const safeReturnTo = sanitizeReturnTo(returnTo);
    const redirectUrl = new URL(safeReturnTo, publicOrigin);
    redirectUrl.searchParams.set(OAUTH_ERROR_QUERY_PARAM, normalizeOAuthErrorCode(authError));
    const safeProvider = normalizeOAuthProvider(provider);
    if (safeProvider) {
      redirectUrl.searchParams.set(OAUTH_PROVIDER_QUERY_PARAM, safeProvider);
    }
    return redirectResponse(redirectUrl.toString(), setCookies);
  }
  return errorJsonResponse(status, code, message, details, setCookies);
}

const MAX_SUBMISSION_SOURCE_CACHE_ENTRIES = 8;
const sourceCatalogCache = new Map();
const ownershipRegistryCache = new Map();

/** Clears the in-memory source catalog and ownership registry caches for isolated unit tests. */
export function resetSubmissionSourceCacheForTest() {
  sourceCatalogCache.clear();
  ownershipRegistryCache.clear();
}

function statBoundedJsonFile(filePath, maxBytes, label) {
  let stats;
  try {
    stats = lstatSync(filePath);
  } catch {
    throw new Error(`${label} is not readable.`);
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(`${label} must be a regular non-symlink file.`);
  }
  if (stats.size > maxBytes) {
    throw new Error(`${label} exceeds ${maxBytes} bytes.`);
  }
  return `${stats.mtimeMs}:${stats.size}`;
}

function loadCachedBoundedJsonFile({
  cache,
  filePath,
  maxBytes,
  label,
  parseAndValidate,
  validationErrorMessage,
}) {
  const cacheKey = path.resolve(filePath);
  let fingerprint;
  try {
    fingerprint = statBoundedJsonFile(filePath, maxBytes, label);
  } catch (error) {
    cache.delete(cacheKey);
    throw error;
  }

  const cached = cache.get(cacheKey);
  if (cached !== undefined && cached.fingerprint === fingerprint) {
    return cached.value;
  }

  let bytes;
  try {
    bytes = readFileSync(filePath);
  } catch {
    cache.delete(cacheKey);
    throw new Error(`${label} is not readable.`);
  }
  if (bytes.byteLength > maxBytes) {
    cache.delete(cacheKey);
    throw new Error(`${label} exceeds ${maxBytes} bytes.`);
  }

  const parsed = parseAndValidate(bytes);
  if (!parsed.ok) {
    cache.delete(cacheKey);
    throw new Error(validationErrorMessage);
  }

  if (cache.size >= MAX_SUBMISSION_SOURCE_CACHE_ENTRIES && !cache.has(cacheKey)) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(cacheKey, { fingerprint, value: parsed.value });
  return parsed.value;
}

export function loadSourceCatalog(options = {}) {
  if (options.catalog) {
    return options.catalog;
  }
  const catalogPath = options.catalogPath ?? defaultCatalogFilePath();
  return loadCachedBoundedJsonFile({
    cache: sourceCatalogCache,
    filePath: catalogPath,
    maxBytes: MAX_CATALOG_BYTES,
    label: "source catalog",
    parseAndValidate: (bytes) => {
      const validated = validateCatalogBytes(bytes);
      return validated.ok ? { ok: true, value: validated.catalog } : { ok: false };
    },
    validationErrorMessage: "Source catalog failed schema validation.",
  });
}

export function loadOwnershipRegistry(options = {}) {
  if (options.ownership) {
    return options.ownership;
  }
  const ownershipPath = options.ownershipPath ?? defaultOwnershipFile();
  return loadCachedBoundedJsonFile({
    cache: ownershipRegistryCache,
    filePath: ownershipPath,
    maxBytes: MAX_OWNERSHIP_BYTES,
    label: "ownership registry",
    parseAndValidate: (bytes) => {
      const parsed = parseOwnershipRegistry(bytes);
      return parsed.ok ? { ok: true, value: parsed.registry } : { ok: false };
    },
    validationErrorMessage: "Ownership registry failed validation.",
  });
}

export function loadSourceCatalogAndOwnership(options = {}) {
  return {
    catalog: loadSourceCatalog(options),
    ownership: loadOwnershipRegistry(options),
  };
}

function readRequestCookies(request) {
  return parseCookieHeader(request.headers.get("cookie"));
}

/**
 * Clears the pre-migration session cookie that was scoped to /plugins only.
 * Without this, a stale narrow cookie keeps shadowing the host-wide session.
 * @param {string} publicOrigin
 * @returns {string[]}
 */
function legacySessionCookieClears(publicOrigin) {
  return [
    clearAuthCookie(SESSION_COOKIE_NAME, {
      origin: publicOrigin,
      path: LEGACY_SESSION_COOKIE_PATH,
    }),
  ];
}

function resolveSessionFromRequest(request, config) {
  if (!config.authSessionSecret) {
    return null;
  }
  const cookies = readRequestCookies(request);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;
  const verified = verifySession(rawToken, config.authSessionSecret);
  return verified.ok ? verified.session : null;
}

function isGitHubSession(session) {
  return Boolean(session) && (session.provider === undefined || session.provider === "github");
}

function normalizeRepositoryInput(rawRepo) {
  if (typeof rawRepo !== "string") return null;
  const trimmed = rawRepo.trim();
  const direct = RE_REPO_OWNER_NAME.exec(trimmed);
  if (direct) {
    const owner = direct[1];
    const repo = direct[2];
    if (owner === "." || owner === ".." || repo === "." || repo === "..") return null;
    return { owner, repo, fullName: `${owner}/${repo}` };
  }
  const urlMatch = RE_GITHUB_URL_PREFIX.exec(trimmed);
  if (urlMatch) {
    const owner = urlMatch[1];
    const repo = urlMatch[2];
    if (owner === "." || owner === ".." || repo === "." || repo === "..") return null;
    return { owner, repo, fullName: `${owner}/${repo}` };
  }
  return null;
}

function findCatalogedPluginForRepo(repoFullName, catalog, ownership) {
  const repoUrl = `${GITHUB_WEB_BASE}/${repoFullName}`.toLowerCase();
  for (const [pluginId, claim] of Object.entries(ownership?.claims ?? {})) {
    if (!claim || typeof claim.repository !== "string") continue;
    if (claim.repoId === DIRECTORY_HOSTED_REPO_ID) continue;
    if (claim.repository.toLowerCase() !== repoUrl) continue;
    const entry = (catalog?.plugins ?? []).find((item) => item.id === pluginId);
    const existingVersions = Array.isArray(entry?.releases)
      ? entry.releases.map((rel) => rel.version)
      : [];
    return {
      pluginId,
      slug: claim.slug,
      existingVersions,
    };
  }
  for (const entry of catalog?.plugins ?? []) {
    if (typeof entry?.repository === "string" && entry.repository.toLowerCase() === repoUrl) {
      return {
        pluginId: entry.id,
        slug: entry.slug,
        existingVersions: Array.isArray(entry.releases)
          ? entry.releases.map((rel) => rel.version)
          : [],
      };
    }
  }
  return null;
}

function extractOverridesFromRequestBody(body) {
  const raw = {};
  if (typeof body.authorOverride === "string" && body.authorOverride.trim().length > 0) {
    raw.author = body.authorOverride;
  } else if (typeof body.author === "string" && body.author.trim().length > 0) {
    raw.author = body.author;
  }
  if (typeof body.homepageUrl === "string" && body.homepageUrl.trim().length > 0) {
    raw.homepageUrl = body.homepageUrl;
  }
  if (typeof body.supportUrl === "string" && body.supportUrl.trim().length > 0) {
    raw.supportUrl = body.supportUrl;
  }
  if (typeof body.category === "string" && body.category.trim().length > 0) {
    raw.category = body.category.trim();
  }
  if (body.tags !== undefined && body.tags !== null) {
    if (typeof body.tags === "string" && body.tags.trim().length === 0) {
      // omit empty string tags so plugin.json tags remain intact unless explicitly set
    } else {
      raw.tags = body.tags;
    }
  }
  if (body.summaryOverrides !== undefined && body.summaryOverrides !== null) {
    raw.summaryOverrides = body.summaryOverrides;
  }
  if (body.changelogs !== undefined && body.changelogs !== null) {
    raw.changelogs = body.changelogs;
  } else if (typeof body.changelog === "string" && body.changelog.trim().length > 0) {
    raw.changelogs = { en: body.changelog };
  }
  return normalizeSubmissionOverrides(raw);
}

/**
 * Parses either a JSON submission payload (64 KiB cap) or a `multipart/form-data` direct-upload
 * submission payload (33 MiB cap: 32 MiB artifact + 1 MiB envelope, supporting single `.jar`/`.zip`
 * `packageFile` or multi-file `directoryFiles` + `directoryPaths[]`). Larger raw archives (up to
 * 128 MiB) must use the chunked upload endpoint (`POST /api/submissions/upload-chunk`).
 * @param {Request} request
 */
async function readSubmissionRequestInput(request) {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("multipart/form-data")) {
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader !== null) {
      const len = Number(contentLengthHeader);
      if (Number.isFinite(len) && len > MAX_MULTIPART_BODY_BYTES) {
        return {
          ok: false,
          code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
          error: `Multipart upload exceeds the 33 MiB (${MAX_MULTIPART_BODY_BYTES} bytes) single-request limit (32 MiB artifact + 1 MiB envelope). Use the chunked upload endpoint (POST /api/submissions/upload-chunk) for larger raw archives up to 128 MiB.`,
        };
      }
    }
    let formData;
    try {
      formData = await request.formData();
    } catch {
      return {
        ok: false,
        code: "invalid_request_body",
        error: "Multipart form upload could not be parsed.",
      };
    }

    let body = {};
    const payloadText = formData.get("payload");
    if (typeof payloadText === "string" && payloadText.trim().length > 0) {
      if (Buffer.byteLength(payloadText, "utf8") > MAX_SUBMISSION_JSON_BODY_BYTES) {
        return {
          ok: false,
          code: "invalid_request_body",
          error: `Metadata payload exceeds ${MAX_SUBMISSION_JSON_BODY_BYTES} bytes.`,
        };
      }
      try {
        const parsed = JSON.parse(payloadText);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          return {
            ok: false,
            code: "invalid_request_body",
            error: "Field payload must be a JSON object.",
          };
        }
        body = parsed;
      } catch {
        return {
          ok: false,
          code: "invalid_request_body",
          error: "Field payload is not valid JSON.",
        };
      }
    }

    const packageFile = formData.get("packageFile");
    if (
      packageFile &&
      typeof packageFile === "object" &&
      typeof packageFile.arrayBuffer === "function"
    ) {
      if (typeof packageFile.size === "number" && packageFile.size > MAX_ARTIFACT_SIZE) {
        return {
          ok: false,
          code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
          error: `Uploaded file exceeds the 32 MiB (${MAX_ARTIFACT_SIZE} bytes) normalized artifact limit. For larger raw archives up to 128 MiB that normalize to <= 32 MiB, use the chunked upload endpoint (POST /api/submissions/upload-chunk).`,
        };
      }
      const bytes = Buffer.from(await packageFile.arrayBuffer());
      return {
        ok: true,
        mode: "direct_upload",
        body,
        upload: {
          kind: "archive",
          fileName:
            typeof packageFile.name === "string" && packageFile.name
              ? packageFile.name
              : "plugin.jar",
          bytes,
        },
      };
    }

    const dirFiles = formData.getAll("directoryFiles");
    const dirPaths = formData.getAll("directoryPaths");
    if (dirFiles.length > 0) {
      const entries = [];
      let totalSize = 0;
      for (let i = 0; i < dirFiles.length; i += 1) {
        const fileItem = dirFiles[i];
        if (
          !fileItem ||
          typeof fileItem !== "object" ||
          typeof fileItem.arrayBuffer !== "function"
        ) {
          continue;
        }
        totalSize += typeof fileItem.size === "number" ? fileItem.size : 0;
        if (totalSize > MAX_ARTIFACT_SIZE * 4) {
          return {
            ok: false,
            code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
            error: "Dropped folder exceeds allowed upload size.",
          };
        }
        const relPath =
          typeof dirPaths[i] === "string" && dirPaths[i]
            ? dirPaths[i]
            : typeof fileItem.name === "string"
              ? fileItem.name
              : `file-${i}`;
        entries.push({
          path: relPath,
          bytes: Buffer.from(await fileItem.arrayBuffer()),
        });
      }
      const folderName =
        typeof body.folderName === "string" && body.folderName.trim()
          ? body.folderName.trim()
          : "plugin";
      return {
        ok: true,
        mode: "direct_upload",
        body,
        upload: {
          kind: "directory",
          folderName,
          entries,
        },
      };
    }

    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.EMPTY_PACKAGE,
      error: "Direct upload requires a .jar/.zip packageFile or dropped directoryFiles.",
    };
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return { ok: false, code: "invalid_request_body", error: "Request body could not be read." };
  }
  if (Buffer.byteLength(rawText, "utf8") > MAX_SUBMISSION_JSON_BODY_BYTES) {
    return {
      ok: false,
      code: "invalid_request_body",
      error: `Request body exceeds ${MAX_SUBMISSION_JSON_BODY_BYTES} bytes.`,
    };
  }
  if (rawText.trim().length === 0) {
    return {
      ok: false,
      code: "invalid_request_body",
      error: "Request body must be a non-empty JSON object.",
    };
  }
  try {
    const parsed = JSON.parse(rawText);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {
        ok: false,
        code: "invalid_request_body",
        error: "Request body must be a JSON object.",
      };
    }
    if (
      parsed.chunkedUpload &&
      typeof parsed.chunkedUpload === "object" &&
      !Array.isArray(parsed.chunkedUpload)
    ) {
      return {
        ok: true,
        mode: "direct_upload",
        body: parsed,
        upload: {
          kind: "chunked",
          chunkedUpload: parsed.chunkedUpload,
        },
      };
    }
    return { ok: true, mode: "github_release", body: parsed, upload: null };
  } catch {
    return { ok: false, code: "invalid_request_body", error: "Request body is not valid JSON." };
  }
}

function buildPreviewPayload(manifest, extra = {}) {
  const readmesHtml = {};
  const changelogsHtml = {};
  const readmeBaseUrl =
    typeof manifest.plugin?.repository === "string" &&
    manifest.plugin.repository.startsWith("https://github.com/")
      ? manifest.plugin.repository
      : manifest.repository.url;
  const gitRef =
    (typeof manifest.repository?.releaseTag === "string" &&
      manifest.repository.releaseTag.trim()) ||
    (typeof manifest.repository?.defaultBranch === "string" &&
      manifest.repository.defaultBranch.trim()) ||
    "main";
  for (const [locale, markdown] of Object.entries(manifest.readmes ?? {})) {
    if (typeof markdown === "string" && markdown.trim().length > 0) {
      readmesHtml[locale] = renderSafeReadmeMarkdown(markdown, readmeBaseUrl, { gitRef });
    }
  }
  for (const [locale, markdown] of Object.entries(manifest.changelogs ?? {})) {
    if (typeof markdown === "string" && markdown.trim().length > 0) {
      changelogsHtml[locale] = renderSafeReadmeMarkdown(markdown, readmeBaseUrl, {
        gitRef,
        idPrefix: "preview-changelog-",
      });
    }
  }
  const card = {
    id: manifest.plugin.id,
    slug: manifest.plugin.slug,
    name: manifest.plugin.name,
    summary: manifest.plugin.summary,
    trust: manifest.plugin.trust,
    author: manifest.plugin.author,
    submitterLogin: manifest.submitter.login,
    license: manifest.plugin.license,
    repository: manifest.plugin.repository,
    support: manifest.plugin.support,
    latestVersion: manifest.release.version,
    channel: manifest.release.channel,
    category: manifest.release.category,
    tags: manifest.release.tags,
  };
  return {
    card,
    localizations: manifest.plugin.localizations,
    permissions: manifest.release.permissions,
    bytecodeAudit: manifest.bytecodeAudit,
    readmesHtml,
    changelogsHtml,
    ...(extra.packageNormalization ? { packageNormalization: extra.packageNormalization } : {}),
  };
}

export { verifySameOriginMutation };

function redirectWithOAuthPkceFlow({
  publicOrigin,
  returnTo,
  authSessionSecret,
  buildAuthorizeUrl,
}) {
  const pkce = createOAuthPkcePair();
  const flowToken = sealOAuthFlow(
    {
      state: pkce.state,
      codeVerifier: pkce.codeVerifier,
      returnTo,
    },
    authSessionSecret,
  );
  const flowCookie = serializeAuthCookie(OAUTH_FLOW_COOKIE_NAME, flowToken, {
    origin: publicOrigin,
    path: OAUTH_FLOW_COOKIE_PATH,
    maxAgeSeconds: OAUTH_FLOW_TTL_SECONDS,
  });
  return redirectResponse(buildAuthorizeUrl(pkce), [flowCookie]);
}

function redirectWithSealedSession({
  user,
  authSessionSecret,
  publicOrigin,
  returnTo,
  leadingCookies = [],
  trailingCookies = [],
}) {
  const sessionToken = sealSession(user, authSessionSecret);
  const sessionCookie = serializeAuthCookie(SESSION_COOKIE_NAME, sessionToken, {
    origin: publicOrigin,
    maxAgeSeconds: SESSION_TTL_SECONDS,
  });
  const destination = new URL(returnTo, publicOrigin).toString();
  return redirectResponse(destination, [
    ...leadingCookies,
    ...legacySessionCookieClears(publicOrigin),
    sessionCookie,
    ...trailingCookies,
  ]);
}

/**
 * Handles GET /api/auth/github/login with PKCE S256 redirect or controlled dev-mock login.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined> }} [options]
 * @returns {Promise<Response>}
 */
export async function handleAuthGitHubLogin(request, options = {}) {
  const env = options.env ?? process.env;
  const config = resolveSubmissionRuntimeConfig(env);
  const publicOrigin = resolvePublicOrigin(request, env);
  const requestUrl = new URL(request.url);
  const returnTo = sanitizeReturnTo(requestUrl.searchParams.get("returnTo"));
  const forceMock = requestUrl.searchParams.get("mock") === "1";

  if (config.devMockEnabled && (!config.oauthConfigured || forceMock)) {
    return redirectWithSealedSession({
      user: getDevMockUser(),
      authSessionSecret: config.authSessionSecret,
      publicOrigin,
      returnTo,
    });
  }

  if (!config.oauthConfigured) {
    return errorJsonResponse(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.GITHUB_OAUTH_CONFIG_MISSING,
      "GitHub OAuth credentials are not configured.",
    );
  }

  const redirectUri = `${publicOrigin}${OAUTH_CALLBACK_PATH}`;
  return redirectWithOAuthPkceFlow({
    publicOrigin,
    returnTo,
    authSessionSecret: config.authSessionSecret,
    buildAuthorizeUrl: (pkce) =>
      buildGitHubAuthorizeUrl({
        clientId: config.githubOAuthClientId,
        redirectUri,
        state: pkce.state,
        codeChallenge: pkce.codeChallenge,
      }),
  });
}

/**
 * Handles GET /api/auth/github/callback by validating state, exchanging the code, and sealing the session cookie.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<Response>}
 */
export async function handleAuthGitHubCallback(request, options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = resolveSubmissionRuntimeConfig(env);
  const publicOrigin = resolvePublicOrigin(request, env);
  const clearedFlowCookie = clearAuthCookie(OAUTH_FLOW_COOKIE_NAME, {
    origin: publicOrigin,
    path: OAUTH_FLOW_COOKIE_PATH,
  });
  const cookies = readRequestCookies(request);
  const flowToken = cookies[OAUTH_FLOW_COOKIE_NAME];
  const verifiedFlow =
    flowToken && config.authSessionSecret
      ? verifyOAuthFlow(flowToken, config.authSessionSecret)
      : null;
  const returnTo = verifiedFlow?.ok ? verifiedFlow.flow.returnTo : undefined;

  if (!config.oauthConfigured) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: "github",
      returnTo,
      status: HTTP_STATUS.SERVICE_UNAVAILABLE,
      code: ERROR_CODES.GITHUB_OAUTH_CONFIG_MISSING,
      authError: "oauth_not_configured",
      message: "GitHub OAuth credentials are not configured.",
      setCookies: [clearedFlowCookie],
    });
  }

  const requestUrl = new URL(request.url);
  const oauthError = requestUrl.searchParams.get("error");
  if (oauthError) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: "github",
      returnTo,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "oauth_access_denied",
      authError: "oauth_access_denied",
      message: "GitHub OAuth authorization was denied or failed.",
      details: { reason: oauthError },
      setCookies: [clearedFlowCookie],
    });
  }

  const code = requestUrl.searchParams.get("code") ?? "";
  const state = requestUrl.searchParams.get("state") ?? "";

  const resolvedFlow = verifiedFlow ?? verifyOAuthFlow(flowToken, config.authSessionSecret);
  if (!resolvedFlow.ok) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: "github",
      returnTo: undefined,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "oauth_flow_invalid",
      authError: "oauth_flow_invalid",
      message: resolvedFlow.error,
      setCookies: [clearedFlowCookie],
    });
  }
  if (!state || state !== resolvedFlow.flow.state) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: "github",
      returnTo: resolvedFlow.flow.returnTo,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "oauth_state_mismatch",
      authError: "oauth_state_mismatch",
      message: "OAuth state parameter does not match the active flow cookie.",
      setCookies: [clearedFlowCookie],
    });
  }
  if (!code) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: "github",
      returnTo: resolvedFlow.flow.returnTo,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "oauth_code_missing",
      authError: "oauth_flow_invalid",
      message: "Authorization code query parameter is required.",
      setCookies: [clearedFlowCookie],
    });
  }

  try {
    const redirectUri = `${publicOrigin}${OAUTH_CALLBACK_PATH}`;
    const tokenResult = await exchangeGitHubOAuthCode({
      clientId: config.githubOAuthClientId,
      clientSecret: config.githubOAuthClientSecret,
      code,
      redirectUri,
      codeVerifier: resolvedFlow.flow.codeVerifier,
      fetchImpl,
    });
    const user = await fetchAuthenticatedGitHubUser({
      accessToken: tokenResult.accessToken,
      fetchImpl,
    });
    return redirectWithSealedSession({
      user,
      authSessionSecret: config.authSessionSecret,
      publicOrigin,
      returnTo: resolvedFlow.flow.returnTo,
      trailingCookies: [clearedFlowCookie],
    });
  } catch (error) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: "github",
      returnTo: resolvedFlow.flow.returnTo,
      status: HTTP_STATUS.BAD_REQUEST,
      code: error?.code ?? ERROR_CODES.GITHUB_OAUTH_EXCHANGE_FAILED,
      authError: "oauth_exchange_failed",
      message: error instanceof Error ? error.message : "OAuth login failed.",
      setCookies: [clearedFlowCookie],
    });
  }
}

/**
 * Handles GET /api/auth/session, returning authenticated user state, inline author profile, and platform capabilities.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, sqlImpl?: { query: (sql: string, params?: unknown[]) => Promise<unknown[]> } }} [options]
 * @returns {Promise<Response>}
 */
export async function handleAuthSession(request, options = {}) {
  const env = options.env ?? process.env;
  const config = resolveSubmissionRuntimeConfig(env);
  const session = resolveSessionFromRequest(request, config);

  let profile = null;
  if (session) {
    try {
      const record = await loadAuthorProfile({
        actorKey: buildProfileActorKey(session),
        env,
        sqlImpl: options.sqlImpl,
      });
      profile = toPublicProfilePayload(session, record);
    } catch {
      profile = null;
    }
  }

  return jsonResponse({
    authenticated: session !== null,
    user: session
      ? {
          githubId: session.githubId,
          login: session.login,
          name: session.name,
          avatarUrl: session.avatarUrl,
          provider:
            session.provider === "discord" || session.provider === "google"
              ? session.provider
              : "github",
        }
      : null,
    profile,
    capabilities: {
      oauthConfigured: config.oauthConfigured,
      discordOauthConfigured: config.discordOauthConfigured,
      googleOauthConfigured: config.googleOauthConfigured,
      devMockEnabled: config.devMockEnabled,
      submissionBotConfigured: config.submissionBotConfigured,
    },
  });
}

/**
 * Handles POST /api/auth/logout with same-origin CSRF enforcement and cookie clearing.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined> }} [options]
 * @returns {Promise<Response>}
 */
export async function handleAuthLogout(request, options = {}) {
  const env = options.env ?? process.env;
  const originCheck = verifySameOriginMutation(request, env);
  if (!originCheck.ok) {
    return errorJsonResponse(HTTP_STATUS.FORBIDDEN, "csrf_origin_mismatch", originCheck.error);
  }
  const publicOrigin = originCheck.origin;
  return jsonResponse({ ok: true }, HTTP_STATUS.OK, [
    ...legacySessionCookieClears(publicOrigin),
    clearAuthCookie(SESSION_COOKIE_NAME, { origin: publicOrigin }),
    clearAuthCookie(OAUTH_FLOW_COOKIE_NAME, { origin: publicOrigin, path: OAUTH_FLOW_COOKIE_PATH }),
  ]);
}

/**
 * Handles GET /api/submissions/repos, listing public active repositories for the logged-in developer.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<Response>}
 */
export async function handleSubmissionsRepos(request, options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = resolveSubmissionRuntimeConfig(env);
  const session = resolveSessionFromRequest(request, config);
  if (!session) {
    return errorJsonResponse(HTTP_STATUS.UNAUTHORIZED, "unauthorized", "Authentication required.");
  }
  if (!isGitHubSession(session)) {
    return errorJsonResponse(
      HTTP_STATUS.FORBIDDEN,
      "github_auth_required",
      "GitHub authentication is required to access GitHub repositories.",
    );
  }

  const mockUser = getDevMockUser();
  if (config.devMockEnabled && session.githubId === mockUser.githubId) {
    return jsonResponse({ repositories: getDevMockRepositories() });
  }

  try {
    const repositories = await listPublicUserRepositories({ login: session.login, fetchImpl });
    if (config.devMockEnabled) {
      return jsonResponse({ repositories: [...getDevMockRepositories(), ...repositories] });
    }
    return jsonResponse({ repositories });
  } catch (error) {
    return errorJsonResponse(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      error?.code ?? ERROR_CODES.GITHUB_API_ERROR,
      error instanceof Error ? error.message : "Failed to load public repositories.",
    );
  }
}

/**
 * Handles GET /api/submissions/releases?repo=<owner>/<repo>, verifying ownership and listing eligible JAR releases.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, catalog?: object, ownership?: object, catalogPath?: string, ownershipPath?: string }} [options]
 * @returns {Promise<Response>}
 */
export async function handleSubmissionsReleases(request, options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = resolveSubmissionRuntimeConfig(env);
  const session = resolveSessionFromRequest(request, config);
  if (!session) {
    return errorJsonResponse(HTTP_STATUS.UNAUTHORIZED, "unauthorized", "Authentication required.");
  }
  if (!isGitHubSession(session)) {
    return errorJsonResponse(
      HTTP_STATUS.FORBIDDEN,
      "github_auth_required",
      "GitHub authentication is required to verify GitHub repository releases.",
    );
  }

  const requestUrl = new URL(request.url);
  const parsedRepo = normalizeRepositoryInput(requestUrl.searchParams.get("repo"));
  if (!parsedRepo) {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_repository",
      "Query parameter repo must be formatted as <owner>/<repo>.",
    );
  }

  let catalog;
  let ownership;
  try {
    ({ catalog, ownership } = loadSourceCatalogAndOwnership(options));
  } catch (error) {
    return errorJsonResponse(
      HTTP_STATUS.INTERNAL_SERVER_ERROR,
      "catalog_load_failed",
      error instanceof Error ? error.message : "Failed to load catalog state.",
    );
  }

  const catalogedPlugin = findCatalogedPluginForRepo(parsedRepo.fullName, catalog, ownership);

  if (config.devMockEnabled && isDevMockRepository(parsedRepo.fullName)) {
    const mockRepo = getDevMockRepositoryByFullName(parsedRepo.fullName);
    return jsonResponse({
      repository: {
        id: mockRepo.id,
        fullName: mockRepo.fullName,
        url: mockRepo.htmlUrl,
        defaultBranch: mockRepo.defaultBranch,
        owner: mockRepo.owner,
        isMock: true,
      },
      verificationReason: "repo_owner",
      releases: getDevMockReleases(parsedRepo.fullName),
      catalogedPlugin,
    });
  }

  try {
    const [verificationResult, releasesResult] = await Promise.allSettled([
      verifyRemoteRepositoryPublisher({
        owner: parsedRepo.owner,
        repo: parsedRepo.repo,
        submitter: session,
        fetchImpl,
      }),
      listEligibleRepositoryReleases({
        owner: parsedRepo.owner,
        repo: parsedRepo.repo,
        fetchImpl,
      }),
    ]);

    if (verificationResult.status === "rejected") {
      throw verificationResult.reason;
    }
    const verification = verificationResult.value;
    if (!verification.ok) {
      return errorJsonResponse(
        HTTP_STATUS.FORBIDDEN,
        "publisher_verification_failed",
        verification.error ?? "Submitter is not authorized to publish from this repository.",
      );
    }

    if (releasesResult.status === "rejected") {
      throw releasesResult.reason;
    }
    const releases = releasesResult.value;

    return jsonResponse({
      repository: verification.repo,
      verificationReason: verification.reason,
      releases,
      catalogedPlugin,
    });
  } catch (error) {
    return errorJsonResponse(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      error?.code ?? ERROR_CODES.GITHUB_API_ERROR,
      error instanceof Error ? error.message : "Failed to load repository releases.",
    );
  }
}

/**
 * Handles POST /api/submissions/upload-chunk (`application/octet-stream`, <= 3.5 MiB per request).
 * Stages the binary slice as a content-addressed loose Git Blob across serverless instances and
 * returns an HMAC-sealed receipt token bound to `session.githubId`.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<Response>}
 */
export async function handleSubmissionsUploadChunk(request, options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = resolveSubmissionRuntimeConfig(env);
  const session = resolveSessionFromRequest(request, config);
  if (!session) {
    return errorJsonResponse(HTTP_STATUS.UNAUTHORIZED, "unauthorized", "Authentication required.");
  }
  const originCheck = verifySameOriginMutation(request, env);
  if (!originCheck.ok) {
    return errorJsonResponse(HTTP_STATUS.FORBIDDEN, "csrf_origin_mismatch", originCheck.error);
  }

  const url = new URL(request.url);
  const uploadId = (
    url.searchParams.get("uploadId") ??
    request.headers.get("x-upload-id") ??
    ""
  ).trim();
  const chunkIndexRaw =
    url.searchParams.get("chunkIndex") ?? request.headers.get("x-chunk-index") ?? "";
  const totalChunksRaw =
    url.searchParams.get("totalChunks") ?? request.headers.get("x-total-chunks") ?? "";
  const expectedSha256 = (
    url.searchParams.get("sha256") ??
    request.headers.get("x-chunk-sha256") ??
    ""
  )
    .trim()
    .toLowerCase();

  if (!/^[A-Za-z0-9_-]{8,64}$/.test(uploadId)) {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_chunk_upload",
      "Valid uploadId (8..64 chars) is required.",
    );
  }
  const chunkIndex = Number(chunkIndexRaw);
  const totalChunks = Number(totalChunksRaw);
  if (
    !Number.isSafeInteger(totalChunks) ||
    totalChunks < 1 ||
    totalChunks > MAX_CHUNK_COUNT ||
    !Number.isSafeInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex >= totalChunks
  ) {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_chunk_upload",
      `chunkIndex/totalChunks out of bounds (max ${MAX_CHUNK_COUNT} chunks).`,
    );
  }
  if (expectedSha256 && !/^[0-9a-f]{64}$/.test(expectedSha256)) {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_chunk_upload",
      "Invalid chunk sha256 header/param.",
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_CHUNK_BYTE_SIZE) {
      return errorJsonResponse(
        HTTP_STATUS.BAD_REQUEST,
        ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        `Chunk exceeds ${MAX_CHUNK_BYTE_SIZE} bytes.`,
      );
    }
  }

  let chunkBytes;
  try {
    chunkBytes = Buffer.from(await request.arrayBuffer());
  } catch {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_request_body",
      "Failed to read binary chunk body.",
    );
  }

  if (chunkBytes.byteLength < 1 || chunkBytes.byteLength > MAX_CHUNK_BYTE_SIZE) {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_chunk_upload",
      `Chunk byte size must be between 1 and ${MAX_CHUNK_BYTE_SIZE} bytes.`,
    );
  }

  const actualSha256 = sha256Hex(chunkBytes);
  if (expectedSha256 && actualSha256 !== expectedSha256) {
    return errorJsonResponse(
      HTTP_STATUS.UNPROCESSABLE_ENTITY,
      "chunk_integrity_failed",
      `Chunk ${chunkIndex} SHA-256 mismatch (${actualSha256} vs ${expectedSha256}).`,
    );
  }

  try {
    const stageOptions = {
      chunkBytes,
      directoryRepo: config.directoryRepo,
      devMockEnabled: config.devMockEnabled,
      fetchImpl,
    };
    const staged = config.submissionBotConfigured
      ? await withInstallationAccessToken({
          appId: config.githubSubmissionAppId,
          installationId: config.githubSubmissionInstallationId,
          privateKeyPem: config.githubSubmissionPrivateKeyPem,
          fetchImpl,
          run: (installationToken) => stageUploadChunkBlob({ ...stageOptions, installationToken }),
        })
      : await stageUploadChunkBlob({ ...stageOptions, installationToken: "" });

    const receipt = sealChunkReceipt(
      {
        githubId: session.githubId,
        uploadId,
        chunkIndex,
        totalChunks,
        chunkSize: staged.chunkSize,
        chunkSha256: staged.chunkSha256,
        blobSha: staged.blobSha,
      },
      config.authSessionSecret,
    );

    return jsonResponse({
      ok: true,
      chunkIndex,
      totalChunks,
      chunkSize: staged.chunkSize,
      chunkSha256: staged.chunkSha256,
      receipt,
    });
  } catch (error) {
    return errorJsonResponse(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      error?.code ?? ERROR_CODES.GITHUB_API_ERROR,
      error instanceof Error ? error.message : "Failed to stage upload chunk.",
    );
  }
}

async function executeDirectUploadPreflight({
  body,
  upload,
  session,
  config,
  catalog,
  ownership,
  fetchImpl = fetch,
  installationToken = "",
}) {
  const overrideCheck = extractOverridesFromRequestBody(body);
  if (!overrideCheck.ok) {
    return {
      ok: false,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "invalid_preview_overrides",
      message: overrideCheck.errors.map((e) => `${e.path}: ${e.message}`).join("; "),
      details: { issues: overrideCheck.errors },
    };
  }

  let resolvedUpload = upload;
  if (upload.kind === "chunked") {
    const reassemble = (installationToken) =>
      reassembleChunkedUpload({
        chunkedUpload: upload.chunkedUpload,
        githubId: session.githubId,
        secret: config.authSessionSecret,
        directoryRepo: config.directoryRepo,
        installationToken,
        devMockEnabled: config.devMockEnabled,
        fetchImpl,
      });
    let reassembled;
    if (installationToken) {
      reassembled = await reassemble(installationToken);
    } else if (config.submissionBotConfigured) {
      reassembled = await withInstallationAccessToken({
        appId: config.githubSubmissionAppId,
        installationId: config.githubSubmissionInstallationId,
        privateKeyPem: config.githubSubmissionPrivateKeyPem,
        fetchImpl,
        run: reassemble,
      });
    } else {
      reassembled = await reassemble("");
    }
    if (!reassembled.ok) {
      return {
        ok: false,
        status: HTTP_STATUS.UNPROCESSABLE_ENTITY,
        code: reassembled.code,
        message: reassembled.error,
        details: { issues: [{ path: "chunkedUpload", message: reassembled.error }] },
      };
    }
    resolvedUpload = {
      kind: "archive",
      fileName: reassembled.fileName,
      bytes: reassembled.bytes,
    };
  }

  const descriptorOverrides =
    overrideCheck.overrides.category !== undefined || overrideCheck.overrides.tags !== undefined
      ? {
          category: overrideCheck.overrides.category,
          tags: overrideCheck.overrides.tags,
        }
      : undefined;

  const normalized =
    resolvedUpload.kind === "directory"
      ? await normalizeUploadedDirectoryEntries({
          entries: resolvedUpload.entries,
          folderName: resolvedUpload.folderName,
          descriptorOverrides,
        })
      : await normalizeUploadedArchive({
          bytes: resolvedUpload.bytes,
          fileName: resolvedUpload.fileName,
          descriptorOverrides,
        });

  if (!normalized.ok) {
    return {
      ok: false,
      status: HTTP_STATUS.UNPROCESSABLE_ENTITY,
      code: normalized.code,
      message: normalized.message,
      details: {
        issues: [{ path: "package", message: normalized.message }],
      },
    };
  }

  const existingClaimForDescriptor =
    typeof normalized.descriptor?.id === "string" && ownership?.claims?.[normalized.descriptor.id]
      ? ownership.claims[normalized.descriptor.id]
      : null;
  const explicitSlug =
    typeof body.slug === "string" && body.slug.trim().length > 0 ? body.slug.trim() : null;
  const requestedSlug =
    existingClaimForDescriptor && existingClaimForDescriptor.ownerGithubId === session.githubId
      ? existingClaimForDescriptor.slug
      : explicitSlug
        ? buildNamespacedThirdPartySlug(session.login, explicitSlug)
        : allocateUniqueShortSlug(catalog, ownership);

  const channel = body.channel === "preview" ? "preview" : "stable";
  const descriptorVersion =
    typeof normalized.descriptor?.version === "string" && normalized.descriptor.version.trim()
      ? normalized.descriptor.version.trim()
      : "0.0.0";
  const assetFileName = normalized.suggestedFileName;
  const releaseTag = buildHostedSubmissionReleaseTag(requestedSlug, descriptorVersion);
  const directoryRepoFullName = config.directoryRepo;
  const directoryRepoUrl = `${GITHUB_WEB_BASE}/${directoryRepoFullName}`;
  const canonicalReleaseUrl = `${directoryRepoUrl}/releases/tag/${releaseTag}`;
  const canonicalArtifactUrl = `${directoryRepoUrl}/releases/download/${releaseTag}/${assetFileName}`;
  const nowUtc = `${new Date().toISOString().slice(0, 19)}Z`;
  // Deterministic 40-char SHA derived from JAR SHA-256 during preflight; replaced with real tag commit SHA upon staging.
  const syntheticSourceRevision = sha256Hex(normalized.jarBytes).slice(0, 40);

  const preflight = await runSubmissionPreflightAsync({
    jarPathOrBytes: normalized.jarBytes,
    archiveContext: normalized.archiveContext,
    slug: requestedSlug,
    assetFileName,
    artifactUrl: canonicalArtifactUrl,
    releaseUrl: canonicalReleaseUrl,
    channel,
    publishedAt: nowUtc,
    sourceRevision: syntheticSourceRevision,
    submitter: {
      githubId: session.githubId,
      login: session.login,
      name: session.name,
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: DIRECTORY_HOSTED_REPO_ID,
      fullName: directoryRepoFullName,
      url: directoryRepoUrl,
      defaultBranch: config.directoryBaseBranch,
      releaseTag,
    },
    catalog,
    ownership,
    repoReadmes: normalized.extractedReadmes,
    repoChangelogs: normalized.extractedChangelogs ?? {},
    submittedAt: nowUtc,
    overrides: overrideCheck.overrides,
  });

  if (!preflight.ok) {
    return {
      ok: false,
      status: HTTP_STATUS.UNPROCESSABLE_ENTITY,
      code: "preflight_failed",
      message: "Uploaded plugin package failed submission preflight checks.",
      details: { issues: preflight.errors },
    };
  }

  return {
    ok: true,
    isDirectUpload: true,
    jarBytes: normalized.jarBytes,
    extractedReadmes: normalized.extractedReadmes,
    overrides: overrideCheck.overrides,
    packageNormalization: {
      mode: normalized.normalizationMode,
      assetFileName,
      size: normalized.jarBytes.byteLength,
    },
    manifest: preflight.manifest,
    isFirstClaim: preflight.isFirstClaim,
  };
}

async function executeAuthoritativePreflight({
  body,
  session,
  config,
  catalog,
  ownership,
  fetchImpl,
  ciWorkflow = null,
  expectedRepoId = null,
}) {
  if (!isGitHubSession(session)) {
    return {
      ok: false,
      status: HTTP_STATUS.FORBIDDEN,
      code: "github_auth_required",
      message: "GitHub authentication is required to submit from a GitHub repository.",
    };
  }
  const parsedRepo = normalizeRepositoryInput(body.repository);
  if (!parsedRepo) {
    return {
      ok: false,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "invalid_repository",
      message: "Field repository must be formatted as <owner>/<repo>.",
    };
  }
  const tag = typeof body.tag === "string" ? body.tag.trim() : "";
  if (!tag) {
    return {
      ok: false,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "invalid_release_tag",
      message: "Field tag is required.",
    };
  }
  const overrideCheck = extractOverridesFromRequestBody(body);
  if (!overrideCheck.ok) {
    return {
      ok: false,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "invalid_preview_overrides",
      message: overrideCheck.errors.map((e) => `${e.path}: ${e.message}`).join("; "),
      details: { issues: overrideCheck.errors },
    };
  }

  const isMockTarget =
    ciWorkflow === null && config.devMockEnabled && isDevMockRepository(parsedRepo.fullName);
  let verifiedRepo;
  let verificationReason;
  let release = null;

  if (isMockTarget) {
    const mockRepo = getDevMockRepositoryByFullName(parsedRepo.fullName);
    verifiedRepo = {
      id: mockRepo.id,
      fullName: mockRepo.fullName,
      url: mockRepo.htmlUrl,
      defaultBranch: mockRepo.defaultBranch,
    };
    verificationReason = "repo_owner";
    const releases = getDevMockReleases(parsedRepo.fullName);
    release = releases.find((item) => item.tagName === tag) ?? null;
  } else {
    const [verificationResult, releaseResult] = await Promise.allSettled([
      verifyRemoteRepositoryPublisher({
        owner: parsedRepo.owner,
        repo: parsedRepo.repo,
        submitter: session,
        ciWorkflow,
        fetchImpl,
      }),
      getEligibleRepositoryReleaseByTag({
        owner: parsedRepo.owner,
        repo: parsedRepo.repo,
        tagName: tag,
        fetchImpl,
      }),
    ]);
    if (verificationResult.status === "rejected") {
      throw verificationResult.reason;
    }
    const verification = verificationResult.value;
    if (!verification.ok) {
      return {
        ok: false,
        status: HTTP_STATUS.FORBIDDEN,
        code: "publisher_verification_failed",
        message: verification.error ?? "Publisher verification failed.",
      };
    }
    if (expectedRepoId !== null && verification.repo?.id !== expectedRepoId) {
      return {
        ok: false,
        status: HTTP_STATUS.FORBIDDEN,
        code: "oidc_repository_id_mismatch",
        message: `Repository ID ${String(verification.repo?.id ?? "unknown")} does not match OIDC repository_id ${expectedRepoId}.`,
      };
    }
    if (releaseResult.status === "rejected") {
      throw releaseResult.reason;
    }
    verifiedRepo = verification.repo;
    verificationReason = verification.reason;
    release = releaseResult.value;
  }

  if (!release) {
    return {
      ok: false,
      status: HTTP_STATUS.NOT_FOUND,
      code: "release_not_found",
      message: `Eligible non-draft release for tag "${tag}" was not found.`,
    };
  }

  const requestedAssetName =
    typeof body.assetFileName === "string" ? body.assetFileName.trim() : "";
  let selectedAsset = null;
  if (requestedAssetName) {
    selectedAsset = release.assets.find((item) => item.name === requestedAssetName) ?? null;
    if (!selectedAsset) {
      return {
        ok: false,
        status: HTTP_STATUS.NOT_FOUND,
        code: "asset_not_found",
        message: `JAR asset "${requestedAssetName}" was not found on release "${tag}".`,
      };
    }
  } else if (release.assets.length === 1) {
    selectedAsset = release.assets[0];
  } else {
    return {
      ok: false,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "ambiguous_asset",
      message: "Multiple JAR assets exist on this release; specify assetFileName explicitly.",
    };
  }

  const existingRepoPlugin = findCatalogedPluginForRepo(parsedRepo.fullName, catalog, ownership);
  const explicitRepoSlug =
    typeof body.slug === "string" && body.slug.trim().length > 0 ? body.slug.trim() : null;
  const requestedSlug = existingRepoPlugin?.slug
    ? existingRepoPlugin.slug
    : explicitRepoSlug
      ? buildNamespacedThirdPartySlug(session.login, explicitRepoSlug)
      : allocateUniqueShortSlug(catalog, ownership);

  const canonicalReleaseUrl = `${GITHUB_WEB_BASE}/${parsedRepo.fullName}/releases/tag/${release.tagName}`;
  const canonicalArtifactUrl = `${GITHUB_WEB_BASE}/${parsedRepo.fullName}/releases/download/${release.tagName}/${selectedAsset.name}`;

  let jarInput;
  if (isMockTarget) {
    jarInput = buildDevMockJarBytes();
  } else {
    const downloaded = await downloadGitHubReleaseJarBytes({
      url: selectedAsset.browserDownloadUrl,
      expectedSize: selectedAsset.size,
      fetchImpl,
    });
    jarInput = downloaded.bytes;
  }

  const preflight = await runSubmissionPreflightAsync({
    jarPathOrBytes: jarInput,
    slug: requestedSlug,
    assetFileName: selectedAsset.name,
    artifactUrl: canonicalArtifactUrl,
    releaseUrl: canonicalReleaseUrl,
    channel: release.channel,
    publishedAt: release.publishedAt,
    sourceRevision: release.sourceRevision,
    submitter: {
      githubId: session.githubId,
      login: session.login,
      name: session.name,
      verificationReason,
    },
    repository: {
      id: verifiedRepo.id,
      fullName: verifiedRepo.fullName,
      url: verifiedRepo.url,
      defaultBranch: verifiedRepo.defaultBranch,
      releaseTag: release.tagName,
    },
    catalog,
    ownership,
    repoChangelogs:
      typeof release.body === "string" && release.body.trim().length > 0
        ? { en: release.body.trim() }
        : {},
    overrides: overrideCheck.overrides,
  });

  if (!preflight.ok) {
    return {
      ok: false,
      status: HTTP_STATUS.UNPROCESSABLE_ENTITY,
      code: "preflight_failed",
      message: "Plugin JAR failed submission preflight checks.",
      details: { issues: preflight.errors },
    };
  }

  return {
    ok: true,
    isDirectUpload: false,
    manifest: preflight.manifest,
    isFirstClaim: preflight.isFirstClaim,
  };
}

async function prepareSubmissionRequestContext(request, options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = resolveSubmissionRuntimeConfig(env);
  const session = resolveSessionFromRequest(request, config);
  if (!session) {
    return {
      ok: false,
      response: errorJsonResponse(
        HTTP_STATUS.UNAUTHORIZED,
        "unauthorized",
        "Authentication required.",
      ),
    };
  }
  const originCheck = verifySameOriginMutation(request, env);
  if (!originCheck.ok) {
    return {
      ok: false,
      response: errorJsonResponse(HTTP_STATUS.FORBIDDEN, "csrf_origin_mismatch", originCheck.error),
    };
  }
  const parsedInput = await readSubmissionRequestInput(request);
  if (!parsedInput.ok) {
    return {
      ok: false,
      response: errorJsonResponse(
        HTTP_STATUS.BAD_REQUEST,
        parsedInput.code ?? "invalid_request_body",
        parsedInput.error,
      ),
    };
  }

  let catalog;
  let ownership;
  try {
    ({ catalog, ownership } = loadSourceCatalogAndOwnership(options));
  } catch (error) {
    return {
      ok: false,
      response: errorJsonResponse(
        HTTP_STATUS.INTERNAL_SERVER_ERROR,
        "catalog_load_failed",
        error instanceof Error ? error.message : "Failed to load catalog state.",
      ),
    };
  }

  return {
    ok: true,
    fetchImpl,
    config,
    session,
    parsedInput,
    catalog,
    ownership,
  };
}

async function dispatchSubmissionPreflight({
  parsedInput,
  session,
  config,
  catalog,
  ownership,
  fetchImpl,
  installationToken,
}) {
  if (parsedInput.mode === "direct_upload") {
    return executeDirectUploadPreflight({
      body: parsedInput.body,
      upload: parsedInput.upload,
      session,
      config,
      catalog,
      ownership,
      fetchImpl,
      ...(installationToken !== undefined ? { installationToken } : {}),
    });
  }
  return executeAuthoritativePreflight({
    body: parsedInput.body,
    session,
    config,
    catalog,
    ownership,
    fetchImpl,
  });
}

/**
 * Handles POST /api/submissions/preflight with CSRF protection, bounded JAR download or
 * direct `.jar`/`.zip`/folder archive normalization, and preview rendering.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, catalog?: object, ownership?: object, catalogPath?: string, ownershipPath?: string }} [options]
 * @returns {Promise<Response>}
 */
export async function handleSubmissionsPreflight(request, options = {}) {
  const ctx = await prepareSubmissionRequestContext(request, options);
  if (!ctx.ok) {
    return ctx.response;
  }
  const { fetchImpl, config, session, parsedInput, catalog, ownership } = ctx;

  try {
    const result = await dispatchSubmissionPreflight({
      parsedInput,
      session,
      config,
      catalog,
      ownership,
      fetchImpl,
    });
    if (!result.ok) {
      return errorJsonResponse(result.status, result.code, result.message, result.details);
    }
    return jsonResponse({
      ok: true,
      isFirstClaim: result.isFirstClaim,
      manifest: result.manifest,
      preview: buildPreviewPayload(result.manifest, {
        packageNormalization: result.packageNormalization,
      }),
    });
  } catch (error) {
    return errorJsonResponse(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      error?.code ?? ERROR_CODES.GITHUB_API_ERROR,
      error instanceof Error ? error.message : "Preflight execution failed.",
    );
  }
}

/**
 * Handles POST /api/submissions/submit by re-running authoritative preflight, staging direct-upload
 * JAR assets onto an immutable directory-hosted GitHub Release when applicable, and opening a submission PR.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, catalog?: object, ownership?: object, catalogPath?: string, ownershipPath?: string, scheduleAfter?: ((task: () => Promise<void>) => void) | null }} [options]
 * @returns {Promise<Response>}
 */
export async function handleSubmissionsSubmit(request, options = {}) {
  const ctx = await prepareSubmissionRequestContext(request, options);
  if (!ctx.ok) {
    return ctx.response;
  }
  const { fetchImpl, config, session, parsedInput, catalog, ownership } = ctx;
  const env = options.env ?? process.env;

  let validatedMedia = null;
  if (parsedInput.body?.media !== undefined) {
    const mediaCheck = normalizeMediaManifestInput(parsedInput.body.media);
    if (!mediaCheck.ok) {
      return errorJsonResponse(
        HTTP_STATUS.BAD_REQUEST,
        ERROR_CODES.INVALID_METADATA_REQUEST,
        mediaCheck.errors[0]?.message ?? "Invalid plugin media manifest.",
        { issues: mediaCheck.errors },
      );
    }
    validatedMedia = mediaCheck.value;
  }

  try {
    const runPreflight = (installationToken) =>
      dispatchSubmissionPreflight({
        parsedInput,
        session,
        config,
        catalog,
        ownership,
        fetchImpl,
        installationToken,
      });
    const result =
      config.submissionBotConfigured &&
      parsedInput.mode === "direct_upload" &&
      parsedInput.upload?.kind === "chunked"
        ? await withInstallationAccessToken({
            appId: config.githubSubmissionAppId,
            installationId: config.githubSubmissionInstallationId,
            privateKeyPem: config.githubSubmissionPrivateKeyPem,
            fetchImpl,
            run: runPreflight,
          })
        : await runPreflight("");
    if (!result.ok) {
      return errorJsonResponse(result.status, result.code, result.message, result.details);
    }

    if (config.submissionBotConfigured) {
      const tokenCredentials = {
        appId: config.githubSubmissionAppId,
        installationId: config.githubSubmissionInstallationId,
        privateKeyPem: config.githubSubmissionPrivateKeyPem,
        fetchImpl,
      };

      let finalManifest = result.manifest;
      let precheckContext = null;

      if (result.isDirectUpload) {
        const staged = await withInstallationAccessToken({
          ...tokenCredentials,
          run: (installationToken) =>
            stageDirectUploadReleaseAsset({
              slug: finalManifest.plugin.slug,
              pluginId: finalManifest.plugin.id,
              pluginName: finalManifest.plugin.name,
              version: finalManifest.release.version,
              channel: finalManifest.release.channel,
              assetFileName: finalManifest.release.artifact.fileName,
              jarBytes: result.jarBytes,
              artifactSha256: finalManifest.release.artifact.sha256,
              submitter: {
                githubId: session.githubId,
                login: session.login,
              },
              installationToken,
              directoryRepo: config.directoryRepo,
              baseBranch: config.directoryBaseBranch,
              catalog,
              fetchImpl,
            }),
        });
        if (!staged.ok) {
          return errorJsonResponse(
            HTTP_STATUS.TOO_MANY_REQUESTS,
            staged.code,
            staged.message,
            staged.details,
          );
        }

        precheckContext = staged.precheckContext ?? null;

        // Finalize the already-validated manifest with authoritative hosted GitHub Release metadata
        const finalized = finalizeDirectUploadManifest({
          manifest: finalManifest,
          artifactUrl: staged.artifactUrl,
          releaseUrl: staged.releaseUrl,
          publishedAt: staged.publishedAt,
          sourceRevision: staged.sourceRevision,
          submittedAt: staged.publishedAt,
          repository: {
            id: staged.repoId,
            fullName: staged.repoFullName,
            url: staged.repoUrl,
            defaultBranch: staged.defaultBranch,
            releaseTag: staged.releaseTag,
          },
        });
        if (!finalized.ok) {
          return errorJsonResponse(
            HTTP_STATUS.UNPROCESSABLE_ENTITY,
            "preflight_failed",
            "Finalized direct-upload manifest failed preflight verification.",
            { issues: finalized.errors },
          );
        }
        finalManifest = finalized.manifest;
      }

      const prResult = await withInstallationAccessToken({
        ...tokenCredentials,
        run: (installationToken) =>
          createOrUpdateSubmissionPr({
            manifest: finalManifest,
            installationToken,
            directoryRepo: config.directoryRepo,
            baseBranch: config.directoryBaseBranch,
            fetchImpl,
            precheckContext,
            scheduleAfter: options.scheduleAfter ?? null,
          }),
      });
      if (!prResult.ok) {
        return errorJsonResponse(
          HTTP_STATUS.TOO_MANY_REQUESTS,
          prResult.code,
          prResult.message,
          prResult.details,
        );
      }
      let savedMedia = null;
      if (validatedMedia !== null) {
        const mediaSave = await savePluginMediaManifest({
          pluginId: finalManifest.plugin.id,
          ownerGithubId: session.githubId,
          media: validatedMedia,
          requireOwnership: false,
          env,
          sqlImpl: options.sqlImpl,
        });
        savedMedia = mediaSave.media;
      }
      return jsonResponse(
        {
          ok: true,
          simulated: false,
          pr: prResult,
          manifest: finalManifest,
          ...(savedMedia ? { media: savedMedia } : {}),
        },
        prResult.action === "created" || prResult.action === "merged"
          ? HTTP_STATUS.CREATED
          : HTTP_STATUS.OK,
      );
    }

    if (config.devMockEnabled) {
      let savedMedia = null;
      if (validatedMedia !== null) {
        const mediaSave = await savePluginMediaManifest({
          pluginId: result.manifest.plugin.id,
          ownerGithubId: session.githubId,
          media: validatedMedia,
          requireOwnership: false,
          env,
          sqlImpl: options.sqlImpl,
        });
        savedMedia = mediaSave.media;
      }
      const prPayload = buildSubmissionPrPayload(result.manifest);
      const mockSimulatedPr = buildDevMockSimulatedPr({
        manifest: result.manifest,
        directoryRepo: config.directoryRepo,
        baseBranch: config.directoryBaseBranch,
        title: prPayload.title,
        body: prPayload.body,
        labels: prPayload.labels,
        branchName: prPayload.branchName,
        filePath: prPayload.filePath,
      });
      return jsonResponse({
        ok: true,
        simulated: true,
        mockSimulatedPr,
        manifest: result.manifest,
        ...(savedMedia ? { media: savedMedia } : {}),
      });
    }

    return errorJsonResponse(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.GITHUB_APP_CONFIG_MISSING,
      "GitHub submission bot is not configured.",
    );
  } catch (error) {
    const status =
      error?.code === ERROR_CODES.ARTIFACT_HASH_CONFLICT ||
      error?.code === ERROR_CODES.SLUG_COLLISION
        ? HTTP_STATUS.UNPROCESSABLE_ENTITY
        : HTTP_STATUS.SERVICE_UNAVAILABLE;
    return errorJsonResponse(
      status,
      error?.code ?? ERROR_CODES.GITHUB_API_ERROR,
      error instanceof Error ? error.message : "Submission failed.",
    );
  }
}

/**
 * Handles POST /api/submissions/ci-release for headless GitHub Actions OIDC releases
 * of already-claimed third-party repositories. Bypasses browser cookie and same-origin
 * checks in favor of RS256 OIDC JWT verification, ownership repoId binding, default-branch
 * `.github/turboism-publishers.json` trustedWorkflows verification, authoritative preflight,
 * and fail-closed auto-merge policy evaluation.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, catalog?: object, ownership?: object, catalogPath?: string, ownershipPath?: string, scheduleAfter?: ((task: () => Promise<void>) => void) | null, nowMs?: number, jwksUrl?: string }} [options]
 * @returns {Promise<Response>}
 */
export async function handleSubmissionsCiRelease(request, options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = resolveSubmissionRuntimeConfig(env);

  const bearerToken = extractBearerToken(request);
  if (!bearerToken) {
    return errorJsonResponse(
      HTTP_STATUS.UNAUTHORIZED,
      "unauthorized",
      "Authorization: Bearer <github-oidc-jwt> header is required.",
    );
  }

  const oidcResult = await verifyGitHubOidcToken(bearerToken, {
    expectedAudience: config.publicAppOrigin,
    fetchImpl,
    nowMs: options.nowMs,
    jwksUrl: options.jwksUrl,
  });
  if (!oidcResult.ok) {
    return errorJsonResponse(oidcResult.status, oidcResult.code, oidcResult.message);
  }
  const oidcClaims = oidcResult.claims;

  const parsedBody = await parseBoundedJsonRequestBody(request, {
    invalidCode: "invalid_ci_release_request",
    emptyOrOversizedMessage: `Request body must be a non-empty JSON object within ${MAX_JSON_BODY_BYTES} bytes.`,
    requirePlainObject: true,
  });
  if (!parsedBody.ok) {
    return parsedBody.response;
  }
  const body = parsedBody.body;

  if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_ci_release_request",
      "Field dryRun must be a boolean when provided.",
    );
  }
  const dryRun = body.dryRun === true;

  const rawRepository = body.repository !== undefined ? body.repository : oidcClaims.repository;
  const parsedRepo = normalizeRepositoryInput(rawRepository);
  if (!parsedRepo) {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_repository",
      "Field repository must be formatted as <owner>/<repo>.",
    );
  }
  if (parsedRepo.fullName.toLowerCase() !== oidcClaims.repository.toLowerCase()) {
    return errorJsonResponse(
      HTTP_STATUS.FORBIDDEN,
      "oidc_repository_mismatch",
      `Request repository "${parsedRepo.fullName}" does not match OIDC repository "${oidcClaims.repository}".`,
    );
  }

  let tag = "";
  if (body.tag !== undefined) {
    if (typeof body.tag !== "string" || body.tag.trim().length === 0) {
      return errorJsonResponse(
        HTTP_STATUS.BAD_REQUEST,
        "invalid_release_tag",
        "Field tag must be a non-empty string.",
      );
    }
    tag = body.tag.trim();
  } else if (oidcClaims.ref.startsWith("refs/tags/")) {
    tag = oidcClaims.ref.slice("refs/tags/".length).trim();
  }
  if (!tag) {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_release_tag",
      "Field tag is required when the workflow ref is not a Git tag.",
    );
  }

  let assetFileName = "";
  if (body.assetFileName !== undefined) {
    if (typeof body.assetFileName !== "string" || body.assetFileName.trim().length === 0) {
      return errorJsonResponse(
        HTTP_STATUS.BAD_REQUEST,
        "invalid_ci_release_request",
        "Field assetFileName must be a non-empty string when provided.",
      );
    }
    assetFileName = body.assetFileName.trim();
  }

  let catalog;
  let ownership;
  try {
    ({ catalog, ownership } = loadSourceCatalogAndOwnership(options));
  } catch (error) {
    return errorJsonResponse(
      HTTP_STATUS.INTERNAL_SERVER_ERROR,
      "catalog_load_failed",
      error instanceof Error ? error.message : "Failed to load catalog state.",
    );
  }

  const catalogedPlugin = findCatalogedPluginForRepo(parsedRepo.fullName, catalog, ownership);
  const existingClaim =
    catalogedPlugin && ownership?.claims && typeof ownership.claims === "object"
      ? (ownership.claims[catalogedPlugin.pluginId] ?? null)
      : null;

  if (!existingClaim || existingClaim.repoId === DIRECTORY_HOSTED_REPO_ID) {
    return errorJsonResponse(
      HTTP_STATUS.FORBIDDEN,
      "repository_not_claimed",
      `Repository "${parsedRepo.fullName}" has not been claimed yet. Complete the initial claim and ownership binding via ${config.publicAppOrigin}/plugins/submit before using CI OIDC releases.`,
    );
  }

  if (existingClaim.repoId !== oidcClaims.repositoryId) {
    return errorJsonResponse(
      HTTP_STATUS.FORBIDDEN,
      "oidc_repository_id_mismatch",
      `OIDC repository_id (${oidcClaims.repositoryId}) does not match claimed repository id (${existingClaim.repoId}) for "${parsedRepo.fullName}".`,
    );
  }

  const ciSession = {
    githubId: existingClaim.ownerGithubId,
    login: existingClaim.ownerLogin,
    name: `GitHub Actions (${oidcClaims.actor} via ${oidcClaims.workflowPath})`,
    provider: "github",
  };
  const ciWorkflow = {
    workflowPath: oidcClaims.workflowPath,
    environment: oidcClaims.environment,
  };
  const oidcSummary = {
    repository: oidcClaims.repository,
    repositoryId: oidcClaims.repositoryId,
    workflowPath: oidcClaims.workflowPath,
    environment: oidcClaims.environment,
    actor: oidcClaims.actor,
    actorId: oidcClaims.actorId,
    ref: oidcClaims.ref,
    sha: oidcClaims.sha,
  };

  try {
    const result = await executeAuthoritativePreflight({
      body: {
        repository: parsedRepo.fullName,
        tag,
        ...(assetFileName ? { assetFileName } : {}),
      },
      session: ciSession,
      config,
      catalog,
      ownership,
      fetchImpl,
      ciWorkflow,
      expectedRepoId: oidcClaims.repositoryId,
    });
    if (!result.ok) {
      return errorJsonResponse(result.status, result.code, result.message, result.details);
    }

    const autoMerge = evaluateAutoMergeEligibility(result.manifest);

    if (dryRun) {
      const headers = new Headers(
        basePrivateHeaders({
          "Content-Type": JSON_CONTENT_TYPE,
          "X-Turboism-Dry-Run": "true",
        }),
      );
      return new Response(
        JSON.stringify({
          ok: true,
          dryRun: true,
          autoMerge,
          manifest: result.manifest,
          oidc: oidcSummary,
        }),
        { status: HTTP_STATUS.OK, headers },
      );
    }

    if (config.submissionBotConfigured) {
      const tokenCredentials = {
        appId: config.githubSubmissionAppId,
        installationId: config.githubSubmissionInstallationId,
        privateKeyPem: config.githubSubmissionPrivateKeyPem,
        fetchImpl,
      };
      const prResult = await withInstallationAccessToken({
        ...tokenCredentials,
        run: (installationToken) =>
          createOrUpdateSubmissionPr({
            manifest: result.manifest,
            installationToken,
            directoryRepo: config.directoryRepo,
            baseBranch: config.directoryBaseBranch,
            fetchImpl,
            scheduleAfter: options.scheduleAfter ?? null,
          }),
      });
      if (!prResult.ok) {
        return errorJsonResponse(
          HTTP_STATUS.TOO_MANY_REQUESTS,
          prResult.code,
          prResult.message,
          prResult.details,
        );
      }
      return jsonResponse(
        {
          ok: true,
          dryRun: false,
          simulated: false,
          pr: prResult,
          autoMerge,
          manifest: result.manifest,
          oidc: oidcSummary,
        },
        prResult.action === "created" || prResult.action === "merged"
          ? HTTP_STATUS.CREATED
          : HTTP_STATUS.OK,
      );
    }

    if (config.devMockEnabled) {
      const prPayload = buildSubmissionPrPayload(result.manifest);
      const mockSimulatedPr = buildDevMockSimulatedPr({
        manifest: result.manifest,
        directoryRepo: config.directoryRepo,
        baseBranch: config.directoryBaseBranch,
        title: prPayload.title,
        body: prPayload.body,
        labels: prPayload.labels,
        branchName: prPayload.branchName,
        filePath: prPayload.filePath,
      });
      return jsonResponse({
        ok: true,
        dryRun: false,
        simulated: true,
        mockSimulatedPr,
        autoMerge,
        manifest: result.manifest,
        oidc: oidcSummary,
      });
    }

    return errorJsonResponse(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.GITHUB_APP_CONFIG_MISSING,
      "GitHub submission bot is not configured.",
    );
  } catch (error) {
    const status =
      error?.code === ERROR_CODES.ARTIFACT_HASH_CONFLICT ||
      error?.code === ERROR_CODES.SLUG_COLLISION
        ? HTTP_STATUS.UNPROCESSABLE_ENTITY
        : HTTP_STATUS.SERVICE_UNAVAILABLE;
    return errorJsonResponse(
      status,
      error?.code ?? ERROR_CODES.GITHUB_API_ERROR,
      error instanceof Error ? error.message : "CI release submission failed.",
    );
  }
}

/**
 * Handles GET /api/submissions/mine, aggregating locally cataloged owned plugins and remote submission PRs.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, catalog?: object, ownership?: object, catalogPath?: string, ownershipPath?: string }} [options]
 * @returns {Promise<Response>}
 */
export async function handleSubmissionsMine(request, options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = resolveSubmissionRuntimeConfig(env);
  const session = resolveSessionFromRequest(request, config);
  if (!session) {
    return errorJsonResponse(HTTP_STATUS.UNAUTHORIZED, "unauthorized", "Authentication required.");
  }

  let catalog;
  let ownership;
  try {
    ({ catalog, ownership } = loadSourceCatalogAndOwnership(options));
  } catch (error) {
    return errorJsonResponse(
      HTTP_STATUS.INTERNAL_SERVER_ERROR,
      "catalog_load_failed",
      error instanceof Error ? error.message : "Failed to load catalog state.",
    );
  }

  try {
    const useNeon = isNeonStoreConfigured(env) || Boolean(options.sqlImpl);
    const effectiveCatalogPromise =
      !options.catalog && useNeon
        ? loadNeonSignedCatalog({
            env,
            sqlImpl: options.sqlImpl,
            ownershipFile: options.ownershipPath,
          })
            .then((neonSnapshot) => neonSnapshot?.catalog ?? catalog)
            .catch(() => catalog)
        : Promise.resolve(catalog);

    let overview;
    let neonClaims = null;
    let mediaMap = {};
    let metricsMap = null;
    let reviewStatsMap = null;

    if (useNeon) {
      const dashboardPromise = loadAuthorDashboardData(session.githubId, {
        env,
        sqlImpl: options.sqlImpl,
        ownershipFile: options.ownershipPath,
      }).catch(() => null);

      const listSubmissions = (installationToken) =>
        listAuthorSubmissions({
          githubId: session.githubId,
          installationToken,
          directoryRepo: config.directoryRepo,
          baseBranch: config.directoryBaseBranch,
          catalog: effectiveCatalogPromise,
          ownership,
          resolvedOwnershipClaims: dashboardPromise.then((dashboard) => dashboard?.claims ?? null),
          fetchImpl,
        });

      const [resolvedOverview, dashboard] = await Promise.all([
        config.submissionBotConfigured
          ? withInstallationAccessToken({
              appId: config.githubSubmissionAppId,
              installationId: config.githubSubmissionInstallationId,
              privateKeyPem: config.githubSubmissionPrivateKeyPem,
              fetchImpl,
              run: listSubmissions,
            })
          : listSubmissions(""),
        dashboardPromise,
      ]);

      overview = resolvedOverview;
      if (dashboard !== null) {
        neonClaims = dashboard.claims;
        mediaMap = dashboard.mediaMap;
        metricsMap = dashboard.metricsMap;
        reviewStatsMap = dashboard.reviewStatsMap;
      }
    } else {
      const listSubmissions = (installationToken) =>
        listAuthorSubmissions({
          githubId: session.githubId,
          installationToken,
          directoryRepo: config.directoryRepo,
          baseBranch: config.directoryBaseBranch,
          catalog: effectiveCatalogPromise,
          ownership,
          fetchImpl,
        });

      const mediaMapPromise = loadPluginMediaMap({
        env,
      }).catch(() => ({}));

      const metricsMapPromise = loadPluginMetricsMap({
        env,
      }).catch(() => null);

      const [resolvedOverview, resolvedMediaMap, resolvedMetricsMap] = await Promise.all([
        config.submissionBotConfigured
          ? withInstallationAccessToken({
              appId: config.githubSubmissionAppId,
              installationId: config.githubSubmissionInstallationId,
              privateKeyPem: config.githubSubmissionPrivateKeyPem,
              fetchImpl,
              run: listSubmissions,
            })
          : listSubmissions(""),
        mediaMapPromise,
        metricsMapPromise,
      ]);

      overview = resolvedOverview;
      mediaMap = resolvedMediaMap;
      metricsMap = resolvedMetricsMap;

      const ownedPluginIds = overview.catalogedPlugins.map((plugin) => plugin.pluginId);
      reviewStatsMap =
        ownedPluginIds.length > 0
          ? await loadPluginReviewStatsMap(ownedPluginIds, {
              env,
            }).catch(() => null)
          : {};
    }

    let totalDownloads = 0;
    let totalLikes = 0;
    let totalRatingCount = 0;
    let totalRatingSum = 0;
    let totalUnrepliedReviewCount = 0;
    let hiddenUnrepliedReviewCount = 0;

    for (const plugin of overview.catalogedPlugins) {
      if (
        neonClaims !== null &&
        Object.prototype.hasOwnProperty.call(neonClaims, plugin.pluginId)
      ) {
        plugin.hidden = Boolean(neonClaims[plugin.pluginId]?.hidden);
      }
      plugin.media = mediaMap[plugin.pluginId] ?? { cover: null, screenshots: [] };

      const metric =
        metricsMap !== null && Object.prototype.hasOwnProperty.call(metricsMap, plugin.pluginId)
          ? metricsMap[plugin.pluginId]
          : null;
      const reviewStats =
        reviewStatsMap !== null &&
        Object.prototype.hasOwnProperty.call(reviewStatsMap, plugin.pluginId)
          ? reviewStatsMap[plugin.pluginId]
          : null;

      const downloads = metric?.downloads ?? 0;
      const likes = metric?.likes ?? 0;
      const ratingCount = metric?.ratingCount ?? 0;
      const ratingSum = metric?.ratingSum ?? 0;
      const ratingAverage = metric?.ratingAverage ?? null;
      const unrepliedReviewCount = reviewStats?.unrepliedReviewCount ?? 0;
      const latestReviewAt = reviewStats?.latestReviewAt ?? null;

      plugin.downloads = downloads;
      plugin.likes = likes;
      plugin.ratingCount = ratingCount;
      plugin.ratingAverage = ratingAverage;
      plugin.unrepliedReviewCount = unrepliedReviewCount;
      plugin.latestReviewAt = latestReviewAt;

      totalDownloads += downloads;
      totalLikes += likes;
      totalRatingCount += ratingCount;
      totalRatingSum += ratingSum;
      if (plugin.hidden) {
        hiddenUnrepliedReviewCount += unrepliedReviewCount;
      } else {
        totalUnrepliedReviewCount += unrepliedReviewCount;
      }
    }

    const weightedRatingAverage =
      totalRatingCount > 0 ? Math.round((totalRatingSum / totalRatingCount) * 100) / 100 : null;

    return jsonResponse({
      ...overview,
      summary: {
        totalDownloads,
        totalLikes,
        totalRatingCount,
        weightedRatingAverage,
        totalUnrepliedReviewCount,
        hiddenUnrepliedReviewCount,
        metricsAvailable: metricsMap !== null,
        reviewStatsAvailable: reviewStatsMap !== null,
      },
      user: {
        githubId: session.githubId,
        login: session.login,
        name: session.name,
        avatarUrl: session.avatarUrl,
      },
    });
  } catch (error) {
    return errorJsonResponse(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      error?.code ?? ERROR_CODES.GITHUB_API_ERROR,
      error instanceof Error ? error.message : "Failed to load author submissions.",
    );
  }
}

async function parseBoundedJsonRequestBody(
  request,
  { invalidCode, emptyOrOversizedMessage, requirePlainObject = false },
) {
  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      response: errorJsonResponse(
        HTTP_STATUS.BAD_REQUEST,
        invalidCode,
        "Request body could not be read.",
      ),
    };
  }
  if (Buffer.byteLength(rawText, "utf8") > MAX_JSON_BODY_BYTES || rawText.trim().length === 0) {
    return {
      ok: false,
      response: errorJsonResponse(HTTP_STATUS.BAD_REQUEST, invalidCode, emptyOrOversizedMessage),
    };
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: errorJsonResponse(
        HTTP_STATUS.BAD_REQUEST,
        invalidCode,
        "Request body is not valid JSON.",
      ),
    };
  }
  if (requirePlainObject && (!body || typeof body !== "object" || Array.isArray(body))) {
    return {
      ok: false,
      response: errorJsonResponse(
        HTTP_STATUS.BAD_REQUEST,
        invalidCode,
        "Request body must be a JSON object.",
      ),
    };
  }
  return { ok: true, body };
}

function mapOwnerMutationErrorResponse(
  error,
  { fallbackCode, fallbackMessage, mapInvalidMetadata = false, mapSigningNotConfigured = false },
) {
  if (error?.code === ERROR_CODES.PLUGIN_NOT_FOUND) {
    return errorJsonResponse(HTTP_STATUS.NOT_FOUND, ERROR_CODES.PLUGIN_NOT_FOUND, error.message);
  }
  if (error?.code === ERROR_CODES.NOT_PLUGIN_OWNER) {
    return errorJsonResponse(HTTP_STATUS.FORBIDDEN, ERROR_CODES.NOT_PLUGIN_OWNER, error.message);
  }
  if (mapInvalidMetadata && error?.code === ERROR_CODES.INVALID_METADATA_REQUEST) {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      ERROR_CODES.INVALID_METADATA_REQUEST,
      error.message,
    );
  }
  if (mapSigningNotConfigured && error?.code === ERROR_CODES.CATALOG_SIGNING_NOT_CONFIGURED) {
    return errorJsonResponse(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.CATALOG_SIGNING_NOT_CONFIGURED,
      error.message,
    );
  }
  return errorJsonResponse(
    HTTP_STATUS.SERVICE_UNAVAILABLE,
    error?.code ?? fallbackCode,
    error instanceof Error ? error.message : fallbackMessage,
  );
}

async function handleOwnerPluginMutation(request, options, spec) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = resolveSubmissionRuntimeConfig(env);

  const originCheck = verifySameOriginMutation(request, env);
  if (!originCheck.ok) {
    return errorJsonResponse(HTTP_STATUS.FORBIDDEN, "csrf_origin_mismatch", originCheck.error);
  }

  const session = resolveSessionFromRequest(request, config);
  if (!session) {
    return errorJsonResponse(HTTP_STATUS.UNAUTHORIZED, "unauthorized", "Authentication required.");
  }

  const parsedBody = await parseBoundedJsonRequestBody(request, spec.bodyOptions);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }

  const parsedPayload = spec.parsePayload(parsedBody.body);
  if (!parsedPayload.ok) {
    return parsedPayload.response;
  }

  const payload = parsedPayload.value;
  const { pluginId } = payload;

  if (isNeonStoreConfigured(env) || options.sqlImpl) {
    try {
      const result = await spec.runNeon({ payload, session, env, options });
      return jsonResponse({
        ok: true,
        simulated: false,
        ...result,
      });
    } catch (error) {
      return mapOwnerMutationErrorResponse(error, spec.neonErrorOptions);
    }
  }

  if (config.submissionBotConfigured) {
    try {
      const result = await withInstallationAccessToken({
        appId: config.githubSubmissionAppId,
        installationId: config.githubSubmissionInstallationId,
        privateKeyPem: config.githubSubmissionPrivateKeyPem,
        fetchImpl,
        run: (installationToken) =>
          spec.runGitHub({ payload, session, config, installationToken, fetchImpl }),
      });
      return jsonResponse({
        ok: true,
        simulated: false,
        ...result,
      });
    } catch (error) {
      return mapOwnerMutationErrorResponse(error, spec.githubErrorOptions);
    }
  }

  if (config.devMockEnabled) {
    let state;
    try {
      state = spec.loadDevMockState(options);
    } catch (error) {
      return errorJsonResponse(
        HTTP_STATUS.INTERNAL_SERVER_ERROR,
        "catalog_load_failed",
        error instanceof Error ? error.message : "Failed to load catalog state.",
      );
    }
    const localClaim = Object.prototype.hasOwnProperty.call(state.ownership.claims, pluginId)
      ? state.ownership.claims[pluginId]
      : null;
    if (!localClaim) {
      return errorJsonResponse(
        HTTP_STATUS.NOT_FOUND,
        ERROR_CODES.PLUGIN_NOT_FOUND,
        `Plugin "${pluginId}" is not claimed in the directory.`,
      );
    }
    if (localClaim.ownerGithubId !== session.githubId) {
      return errorJsonResponse(
        HTTP_STATUS.FORBIDDEN,
        ERROR_CODES.NOT_PLUGIN_OWNER,
        `You do not own plugin "${pluginId}".`,
      );
    }
    return spec.finishDevMock({ payload, localClaim, state, session });
  }

  return errorJsonResponse(
    HTTP_STATUS.SERVICE_UNAVAILABLE,
    ERROR_CODES.GITHUB_APP_CONFIG_MISSING,
    "GitHub submission bot is not configured.",
  );
}

/**
 * Handles POST /api/submissions/visibility, allowing an authenticated plugin owner
 * to show or hide their claimed third-party plugin in the public directory.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, catalog?: object, ownership?: object, catalogPath?: string, ownershipPath?: string }} [options]
 * @returns {Promise<Response>}
 */
export async function handleSubmissionsVisibility(request, options = {}) {
  return handleOwnerPluginMutation(request, options, {
    bodyOptions: {
      invalidCode: "invalid_visibility_request",
      emptyOrOversizedMessage: "Visibility request body must be a bounded non-empty JSON object.",
      requirePlainObject: true,
    },
    parsePayload(body) {
      const pluginId = typeof body.pluginId === "string" ? body.pluginId.trim() : "";
      const hidden = body.hidden;
      if (!pluginId || typeof hidden !== "boolean") {
        return {
          ok: false,
          response: errorJsonResponse(
            HTTP_STATUS.BAD_REQUEST,
            "invalid_visibility_request",
            "Fields pluginId (non-empty string) and hidden (boolean) are required.",
          ),
        };
      }
      return { ok: true, value: { pluginId, hidden } };
    },
    runNeon: ({ payload, session, env, options: routeOptions }) =>
      updateNeonPluginVisibility({
        pluginId: payload.pluginId,
        hidden: payload.hidden,
        ownerGithubId: session.githubId,
        env,
        sqlImpl: routeOptions.sqlImpl,
        ownershipFile: routeOptions.ownershipPath,
      }),
    neonErrorOptions: {
      fallbackCode: "database_error",
      fallbackMessage: "Failed to update plugin visibility in database.",
    },
    runGitHub: ({ payload, session, config, installationToken, fetchImpl }) =>
      updatePluginVisibility({
        pluginId: payload.pluginId,
        hidden: payload.hidden,
        ownerGithubId: session.githubId,
        installationToken,
        directoryRepo: config.directoryRepo,
        baseBranch: config.directoryBaseBranch,
        fetchImpl,
      }),
    githubErrorOptions: {
      fallbackCode: ERROR_CODES.GITHUB_API_ERROR,
      fallbackMessage: "Failed to update plugin visibility.",
    },
    loadDevMockState: (routeOptions) => ({
      ownership: loadOwnershipRegistry(routeOptions),
    }),
    finishDevMock: ({ payload, localClaim }) =>
      jsonResponse({
        ok: true,
        simulated: true,
        changed: Boolean(localClaim.hidden) !== payload.hidden,
        pluginId: payload.pluginId,
        hidden: payload.hidden,
        commitSha: null,
        commitUrl: null,
      }),
  });
}

/**
 * Handles POST /api/submissions/metadata, allowing an authenticated plugin owner
 * to update basic editable metadata for their claimed third-party plugin.
 * @param {Request} request
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, sqlImpl?: object, catalog?: object, ownership?: object, catalogPath?: string, ownershipPath?: string, dir?: string, trustedKeysFile?: string }} [options]
 * @returns {Promise<Response>}
 */
export async function handleSubmissionsMetadata(request, options = {}) {
  return handleOwnerPluginMutation(request, options, {
    bodyOptions: {
      invalidCode: ERROR_CODES.INVALID_METADATA_REQUEST,
      emptyOrOversizedMessage: "Metadata request body must be a bounded non-empty JSON object.",
      requirePlainObject: false,
    },
    parsePayload(body) {
      const normalized = normalizeMetadataEditInput(body);
      if (!normalized.ok) {
        return {
          ok: false,
          response: errorJsonResponse(
            HTTP_STATUS.BAD_REQUEST,
            ERROR_CODES.INVALID_METADATA_REQUEST,
            normalized.errors[0]?.message ?? "Invalid plugin metadata update payload.",
            { issues: normalized.errors },
          ),
        };
      }
      return { ok: true, value: { pluginId: normalized.pluginId, metadata: normalized.metadata } };
    },
    runNeon: async ({ payload, session, env, options: routeOptions }) => {
      const { media: mediaInput, ...catalogMetadata } = payload.metadata;
      const hasCatalogFields = Object.keys(catalogMetadata).length > 0;
      if (!hasCatalogFields && mediaInput !== undefined) {
        // Media-only update: savePluginMediaManifest does not modify catalog_snapshots,
        // so overlap the read-only snapshot load with the media preflight queries.
        const [mediaResult, neonSnap] = await Promise.all([
          savePluginMediaManifest({
            pluginId: payload.pluginId,
            ownerGithubId: session.githubId,
            media: mediaInput,
            requireOwnership: true,
            env,
            sqlImpl: routeOptions.sqlImpl,
          }),
          loadNeonSignedCatalog({
            env,
            sqlImpl: routeOptions.sqlImpl,
            dir: routeOptions.dir,
            trustedKeysFile: routeOptions.trustedKeysFile,
            ownershipFile: routeOptions.ownershipPath,
          }).catch(() => null),
        ]);
        const currentPlugin = (neonSnap?.catalog?.plugins ?? []).find(
          (item) => item && item.id === payload.pluginId,
        );
        return {
          ok: true,
          changed: mediaResult.changed,
          pluginId: payload.pluginId,
          metadata: extractEditablePluginMetadata(currentPlugin),
          media: mediaResult.media,
          signed: false,
          catalogVersion: neonSnap?.catalogVersion ?? null,
          commitSha: null,
          commitUrl: null,
        };
      }

      let catalogResult = null;
      if (hasCatalogFields) {
        catalogResult = await updateNeonPluginMetadata({
          pluginId: payload.pluginId,
          metadata: catalogMetadata,
          ownerGithubId: session.githubId,
          env,
          sqlImpl: routeOptions.sqlImpl,
          dir: routeOptions.dir,
          trustedKeysFile: routeOptions.trustedKeysFile,
          ownershipFile: routeOptions.ownershipPath,
        });
      }

      let mediaResult = null;
      if (mediaInput !== undefined) {
        mediaResult = await savePluginMediaManifest({
          pluginId: payload.pluginId,
          ownerGithubId: session.githubId,
          media: mediaInput,
          requireOwnership: !hasCatalogFields,
          env,
          sqlImpl: routeOptions.sqlImpl,
        });
      } else {
        const currentMedia = await loadPluginMedia(payload.pluginId, {
          env,
          sqlImpl: routeOptions.sqlImpl,
        });
        mediaResult = { changed: false, media: currentMedia };
      }

      if (catalogResult) {
        return {
          ...catalogResult,
          changed: catalogResult.changed || mediaResult.changed,
          media: mediaResult.media,
        };
      }

      // Media-only fallback: load current editable metadata without re-signing Catalog v2.
      const neonSnap = await loadNeonSignedCatalog({
        env,
        sqlImpl: routeOptions.sqlImpl,
        dir: routeOptions.dir,
        trustedKeysFile: routeOptions.trustedKeysFile,
        ownershipFile: routeOptions.ownershipPath,
      }).catch(() => null);
      const currentPlugin = (neonSnap?.catalog?.plugins ?? []).find(
        (item) => item && item.id === payload.pluginId,
      );
      return {
        ok: true,
        changed: mediaResult.changed,
        pluginId: payload.pluginId,
        metadata: extractEditablePluginMetadata(currentPlugin),
        media: mediaResult.media,
        signed: false,
        catalogVersion: neonSnap?.catalogVersion ?? null,
        commitSha: null,
        commitUrl: null,
      };
    },
    neonErrorOptions: {
      mapInvalidMetadata: true,
      mapSigningNotConfigured: true,
      fallbackCode: "database_error",
      fallbackMessage: "Failed to update plugin metadata in database.",
    },
    runGitHub: async ({ payload, session, config, installationToken, fetchImpl }) => {
      const { media: mediaInput, ...catalogMetadata } = payload.metadata;
      const hasCatalogFields = Object.keys(catalogMetadata).length > 0;
      const ghResult = hasCatalogFields
        ? await updatePluginMetadata({
            pluginId: payload.pluginId,
            metadata: catalogMetadata,
            ownerGithubId: session.githubId,
            installationToken,
            directoryRepo: config.directoryRepo,
            baseBranch: config.directoryBaseBranch,
            fetchImpl,
          })
        : {
            ok: true,
            changed: false,
            pluginId: payload.pluginId,
            metadata: extractEditablePluginMetadata(null),
            commitSha: null,
            commitUrl: null,
          };
      if (mediaInput !== undefined) {
        const mediaResult = await savePluginMediaManifest({
          pluginId: payload.pluginId,
          ownerGithubId: session.githubId,
          media: mediaInput,
          requireOwnership: false,
          env: options.env ?? process.env,
          sqlImpl: options.sqlImpl,
        });
        return {
          ...ghResult,
          changed: ghResult.changed || mediaResult.changed,
          media: mediaResult.media,
        };
      }
      return ghResult;
    },
    githubErrorOptions: {
      mapInvalidMetadata: true,
      fallbackCode: ERROR_CODES.GITHUB_API_ERROR,
      fallbackMessage: "Failed to update plugin metadata.",
    },
    loadDevMockState: (routeOptions) => loadSourceCatalogAndOwnership(routeOptions),
    async finishDevMock({ payload, state, session }) {
      const { media: mediaInput, ...catalogMetadata } = payload.metadata;
      const hasCatalogFields = Object.keys(catalogMetadata).length > 0;
      let applied = null;
      if (hasCatalogFields) {
        applied = applyPluginMetadataToCatalog(state.catalog, payload.pluginId, catalogMetadata);
        if (!applied.ok) {
          return errorJsonResponse(
            applied.code === ERROR_CODES.PLUGIN_NOT_FOUND
              ? HTTP_STATUS.NOT_FOUND
              : HTTP_STATUS.BAD_REQUEST,
            applied.code,
            applied.message,
          );
        }
      }
      const fallbackPlugin = (state.catalog?.plugins ?? []).find(
        (item) => item && item.id === payload.pluginId,
      );
      let mediaResult = {
        changed: false,
        media: await loadPluginMedia(payload.pluginId, {
          env: options.env ?? process.env,
          sqlImpl: options.sqlImpl,
        }),
      };
      if (mediaInput !== undefined) {
        try {
          mediaResult = await savePluginMediaManifest({
            pluginId: payload.pluginId,
            ownerGithubId: session.githubId,
            media: mediaInput,
            requireOwnership: false,
            env: options.env ?? process.env,
            sqlImpl: options.sqlImpl,
          });
        } catch (error) {
          return mapOwnerMutationErrorResponse(error, {
            mapInvalidMetadata: true,
            fallbackCode: ERROR_CODES.INVALID_METADATA_REQUEST,
            fallbackMessage: "Failed to update plugin media.",
          });
        }
      }
      return jsonResponse({
        ok: true,
        simulated: true,
        changed: Boolean(applied?.changed) || mediaResult.changed,
        pluginId: payload.pluginId,
        metadata: extractEditablePluginMetadata(applied?.plugin ?? fallbackPlugin),
        media: mediaResult.media,
        commitSha: null,
        commitUrl: null,
      });
    },
  });
}

const DISCORD_AUTHORIZE_URL = "https://discord.com/oauth2/authorize";
const DISCORD_TOKEN_URL = "https://discord.com/api/oauth2/token";
const DISCORD_USER_URL = "https://discord.com/api/users/@me";
const DISCORD_NUMERIC_ID_BASE = 281474976710656; // 2^48 (far above sequential GitHub IDs)
const DISCORD_NUMERIC_ID_SPAN = 4222124650659840; // keeps result < Number.MAX_SAFE_INTEGER (2^53 - 1)

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_NUMERIC_ID_BASE = 562949953421312; // 2^49 (disjoint from GitHub sequential & Discord hashes)
const GOOGLE_NUMERIC_ID_SPAN = 3940649673949184; // keeps result < Number.MAX_SAFE_INTEGER (2^53 - 1)

function deriveOAuthSyntheticId(prefix, subjectId, base, span) {
  const digest = createHash("sha256").update(`${prefix}:${subjectId}`, "utf8").digest();
  const value = Number(digest.readBigUInt64BE(0) % BigInt(span));
  return base + value;
}

function sanitizeOAuthLogin(prefix, rawName, fallbackSuffix) {
  const cleaned = String(rawName ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return cleaned ? `${prefix}-${cleaned}` : `${prefix}-${fallbackSuffix}`;
}

async function handleExternalOAuthLogin(request, options, provider) {
  const env = options.env ?? process.env;
  const config = resolveSubmissionRuntimeConfig(env);
  const publicOrigin = resolvePublicOrigin(request, env);
  const requestUrl = new URL(request.url);
  const returnTo = sanitizeReturnTo(requestUrl.searchParams.get("returnTo"));

  if (!provider.isConfigured(config)) {
    return errorJsonResponse(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      provider.notConfiguredCode,
      `${provider.displayName} OAuth login is not configured on this server.`,
    );
  }

  const redirectUri = `${publicOrigin}${provider.callbackPath}`;
  return redirectWithOAuthPkceFlow({
    publicOrigin,
    returnTo,
    authSessionSecret: config.authSessionSecret,
    buildAuthorizeUrl: (pkce) => {
      const authorizeUrl = new URL(provider.authorizeUrl);
      authorizeUrl.searchParams.set("client_id", provider.getClientId(config));
      authorizeUrl.searchParams.set("redirect_uri", redirectUri);
      authorizeUrl.searchParams.set("response_type", "code");
      authorizeUrl.searchParams.set("scope", provider.scope);
      authorizeUrl.searchParams.set("state", pkce.state);
      authorizeUrl.searchParams.set("code_challenge", pkce.codeChallenge);
      authorizeUrl.searchParams.set("code_challenge_method", pkce.codeChallengeMethod);
      return authorizeUrl.toString();
    },
  });
}

async function handleExternalOAuthCallback(request, options, provider) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const config = resolveSubmissionRuntimeConfig(env);
  const publicOrigin = resolvePublicOrigin(request, env);
  const clearedFlowCookie = clearAuthCookie(OAUTH_FLOW_COOKIE_NAME, {
    origin: publicOrigin,
    path: OAUTH_FLOW_COOKIE_PATH,
  });
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const flowToken = cookies[OAUTH_FLOW_COOKIE_NAME] ?? "";
  const preVerifiedFlow =
    flowToken && config.authSessionSecret
      ? verifyOAuthFlow(flowToken, config.authSessionSecret)
      : null;
  const returnTo = preVerifiedFlow?.ok ? preVerifiedFlow.flow.returnTo : undefined;

  if (!provider.isConfigured(config)) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: provider.id,
      returnTo,
      status: HTTP_STATUS.SERVICE_UNAVAILABLE,
      code: provider.notConfiguredCode,
      authError: "oauth_not_configured",
      message: `${provider.displayName} OAuth login is not configured on this server.`,
      setCookies: [clearedFlowCookie],
    });
  }

  const requestUrl = new URL(request.url);
  const oauthError = requestUrl.searchParams.get("error");
  if (oauthError) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: provider.id,
      returnTo,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "oauth_access_denied",
      authError: "oauth_access_denied",
      message: `${provider.displayName} OAuth authorization was denied or failed.`,
      details: { reason: oauthError },
      setCookies: [clearedFlowCookie],
    });
  }

  const code = requestUrl.searchParams.get("code") ?? "";
  const state = requestUrl.searchParams.get("state") ?? "";

  if (!code || !state || !flowToken) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: provider.id,
      returnTo,
      status: HTTP_STATUS.BAD_REQUEST,
      code: "oauth_callback_invalid",
      authError: "oauth_flow_invalid",
      message: `Missing ${provider.displayName} OAuth callback parameters.`,
      setCookies: [clearedFlowCookie],
    });
  }
  const verifiedFlow = preVerifiedFlow ?? verifyOAuthFlow(flowToken, config.authSessionSecret);
  if (!verifiedFlow.ok || verifiedFlow.flow.state !== state) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: provider.id,
      returnTo: verifiedFlow.ok ? verifiedFlow.flow.returnTo : undefined,
      status: HTTP_STATUS.UNAUTHORIZED,
      code: "oauth_state_mismatch",
      authError: verifiedFlow.ok ? "oauth_state_mismatch" : "oauth_flow_invalid",
      message: `${provider.displayName} OAuth state verification failed.`,
      setCookies: [clearedFlowCookie],
    });
  }

  try {
    const redirectUri = `${publicOrigin}${provider.callbackPath}`;
    const form = new URLSearchParams({
      client_id: provider.getClientId(config),
      client_secret: provider.getClientSecret(config),
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      code_verifier: verifiedFlow.flow.codeVerifier,
    });
    const tokenResp = await fetchImpl(provider.tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: form.toString(),
    });
    if (!tokenResp.ok) {
      return oauthCallbackErrorResponse({
        request,
        publicOrigin,
        provider: provider.id,
        returnTo: verifiedFlow.flow.returnTo,
        status: HTTP_STATUS.BAD_GATEWAY,
        code: provider.tokenExchangeFailedCode,
        authError: "oauth_exchange_failed",
        message: `Failed to exchange ${provider.displayName} OAuth code.`,
        setCookies: [clearedFlowCookie],
      });
    }
    const tokenJson = await tokenResp.json();
    const accessToken = typeof tokenJson?.access_token === "string" ? tokenJson.access_token : "";
    if (!accessToken) {
      return oauthCallbackErrorResponse({
        request,
        publicOrigin,
        provider: provider.id,
        returnTo: verifiedFlow.flow.returnTo,
        status: HTTP_STATUS.BAD_GATEWAY,
        code: provider.tokenMissingCode,
        authError: "oauth_exchange_failed",
        message: `${provider.displayName} OAuth response did not include an access token.`,
        setCookies: [clearedFlowCookie],
      });
    }

    const userResp = await fetchImpl(provider.userUrl, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
    if (!userResp.ok) {
      return oauthCallbackErrorResponse({
        request,
        publicOrigin,
        provider: provider.id,
        returnTo: verifiedFlow.flow.returnTo,
        status: HTTP_STATUS.BAD_GATEWAY,
        code: provider.userFetchFailedCode,
        authError: "oauth_exchange_failed",
        message: `Failed to fetch ${provider.displayName} user profile.`,
        setCookies: [clearedFlowCookie],
      });
    }
    const profile = await userResp.json();
    const mappedProfile = provider.mapProfile(profile);
    if (!mappedProfile.ok) {
      return oauthCallbackErrorResponse({
        request,
        publicOrigin,
        provider: provider.id,
        returnTo: verifiedFlow.flow.returnTo,
        status: HTTP_STATUS.BAD_GATEWAY,
        code: mappedProfile.code,
        authError: "oauth_exchange_failed",
        message: mappedProfile.message,
        setCookies: [clearedFlowCookie],
      });
    }

    return redirectWithSealedSession({
      user: mappedProfile.user,
      authSessionSecret: config.authSessionSecret,
      publicOrigin,
      returnTo: verifiedFlow.flow.returnTo,
      leadingCookies: [clearedFlowCookie],
    });
  } catch (error) {
    return oauthCallbackErrorResponse({
      request,
      publicOrigin,
      provider: provider.id,
      returnTo: verifiedFlow.flow.returnTo,
      status: HTTP_STATUS.BAD_GATEWAY,
      code: provider.tokenExchangeFailedCode,
      authError: "oauth_exchange_failed",
      message:
        error instanceof Error
          ? error.message
          : `Failed to complete ${provider.displayName} OAuth login.`,
      setCookies: [clearedFlowCookie],
    });
  }
}

const DISCORD_OAUTH_PROVIDER = {
  id: "discord",
  displayName: "Discord",
  isConfigured: (config) => config.discordOauthConfigured,
  notConfiguredCode: "discord_oauth_not_configured",
  callbackPath: "/plugins/api/auth/discord/callback",
  authorizeUrl: DISCORD_AUTHORIZE_URL,
  tokenUrl: DISCORD_TOKEN_URL,
  userUrl: DISCORD_USER_URL,
  scope: "identify",
  getClientId: (config) => config.discordClientId,
  getClientSecret: (config) => config.discordClientSecret,
  tokenExchangeFailedCode: "discord_token_exchange_failed",
  tokenMissingCode: "discord_token_missing",
  userFetchFailedCode: "discord_user_fetch_failed",
  mapProfile: (profile) => {
    const discordId =
      typeof profile?.id === "string" && /^\d{5,32}$/.test(profile.id) ? profile.id : "";
    if (!discordId) {
      return {
        ok: false,
        code: "discord_user_invalid",
        message: "Discord user profile is missing a valid id.",
      };
    }
    const avatarUrl =
      typeof profile.avatar === "string" && /^[A-Za-z0-9_]+$/.test(profile.avatar)
        ? `https://cdn.discordapp.com/avatars/${discordId}/${profile.avatar}.png`
        : "";
    return {
      ok: true,
      user: {
        githubId: deriveOAuthSyntheticId(
          "discord",
          discordId,
          DISCORD_NUMERIC_ID_BASE,
          DISCORD_NUMERIC_ID_SPAN,
        ),
        login: sanitizeOAuthLogin("dc", profile.username, String(discordId).slice(-4)),
        name:
          typeof profile.global_name === "string" && profile.global_name.trim()
            ? profile.global_name.trim()
            : String(profile.username ?? discordId),
        avatarUrl,
        provider: "discord",
        discordId,
      },
    };
  },
};

const GOOGLE_OAUTH_PROVIDER = {
  id: "google",
  displayName: "Google",
  isConfigured: (config) => config.googleOauthConfigured,
  notConfiguredCode: "google_oauth_not_configured",
  callbackPath: "/plugins/api/auth/google/callback",
  authorizeUrl: GOOGLE_AUTHORIZE_URL,
  tokenUrl: GOOGLE_TOKEN_URL,
  userUrl: GOOGLE_USERINFO_URL,
  scope: "openid profile",
  getClientId: (config) => config.googleClientId,
  getClientSecret: (config) => config.googleClientSecret,
  tokenExchangeFailedCode: "google_token_exchange_failed",
  tokenMissingCode: "google_token_missing",
  userFetchFailedCode: "google_user_fetch_failed",
  mapProfile: (profile) => {
    const googleSub =
      typeof profile?.sub === "string" && profile.sub.trim().length > 0 ? profile.sub.trim() : "";
    if (!googleSub) {
      return {
        ok: false,
        code: "google_user_invalid",
        message: "Google user profile is missing sub.",
      };
    }
    const avatarUrl =
      typeof profile.picture === "string" && profile.picture.startsWith("https://")
        ? profile.picture
        : "";
    const displayName =
      typeof profile.name === "string" && profile.name.trim()
        ? profile.name.trim()
        : "Google Publisher";
    const fallbackSuffix =
      String(googleSub)
        .slice(-6)
        .replace(/[^a-z0-9]/gi, "") || "user";
    return {
      ok: true,
      user: {
        githubId: deriveOAuthSyntheticId(
          "google",
          googleSub,
          GOOGLE_NUMERIC_ID_BASE,
          GOOGLE_NUMERIC_ID_SPAN,
        ),
        login: sanitizeOAuthLogin("g", profile.given_name || profile.name, fallbackSuffix),
        name: displayName,
        avatarUrl,
        provider: "google",
        googleId: googleSub,
      },
    };
  },
};

export async function handleAuthDiscordLogin(request, options = {}) {
  return handleExternalOAuthLogin(request, options, DISCORD_OAUTH_PROVIDER);
}

export async function handleAuthDiscordCallback(request, options = {}) {
  return handleExternalOAuthCallback(request, options, DISCORD_OAUTH_PROVIDER);
}

export async function handleAuthGoogleLogin(request, options = {}) {
  return handleExternalOAuthLogin(request, options, GOOGLE_OAUTH_PROVIDER);
}

export async function handleAuthGoogleCallback(request, options = {}) {
  return handleExternalOAuthCallback(request, options, GOOGLE_OAUTH_PROVIDER);
}

const MAX_MEDIA_MULTIPART_ENVELOPE_BYTES = MAX_MEDIA_IMAGE_BYTES + 64 * 1024;
const MEDIA_IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

/**
 * Handles POST /api/media/upload — authenticated author image upload with magic-byte
 * validation, format whitelist (PNG/WebP/JPEG), size/resolution caps, and EXIF stripping.
 */
export async function handleMediaUpload(request, options = {}) {
  const env = options.env ?? process.env;
  const config = resolveSubmissionRuntimeConfig(env);

  const originCheck = verifySameOriginMutation(request, env);
  if (!originCheck.ok) {
    return errorJsonResponse(HTTP_STATUS.FORBIDDEN, "csrf_origin_mismatch", originCheck.error);
  }

  const session = resolveSessionFromRequest(request, config);
  if (!session) {
    return errorJsonResponse(HTTP_STATUS.UNAUTHORIZED, "unauthorized", "Authentication required.");
  }

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.includes("multipart/form-data")) {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_media_upload",
      "Media upload must be sent as multipart/form-data.",
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > MAX_MEDIA_MULTIPART_ENVELOPE_BYTES) {
      return errorJsonResponse(
        HTTP_STATUS.BAD_REQUEST,
        "image_too_large",
        `Image upload exceeds the ${Math.floor(MAX_MEDIA_IMAGE_BYTES / (1024 * 1024))} MiB maximum size limit.`,
      );
    }
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "invalid_media_upload",
      "Could not parse multipart media upload.",
    );
  }

  const file = formData.get("file");
  if (!file || typeof file !== "object" || typeof file.arrayBuffer !== "function") {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "missing_media_file",
      "Multipart form field 'file' is required.",
    );
  }

  if (typeof file.size === "number" && file.size > MAX_MEDIA_IMAGE_BYTES) {
    return errorJsonResponse(
      HTTP_STATUS.BAD_REQUEST,
      "image_too_large",
      `Image exceeds the ${Math.floor(MAX_MEDIA_IMAGE_BYTES / (1024 * 1024))} MiB maximum size limit.`,
    );
  }

  const rawPluginId = formData.get("pluginId");
  const pluginId =
    typeof rawPluginId === "string" && rawPluginId.trim().length > 0 ? rawPluginId.trim() : null;

  // When Neon is not configured, check bundled/provided ownership claims if pluginId is specified.
  if (pluginId && !isNeonStoreConfigured(env) && !options.sqlImpl) {
    try {
      const { ownership } = loadSourceCatalogAndOwnership(options);
      const claim = ownership?.claims?.[pluginId];
      if (claim && claim.ownerGithubId !== session.githubId) {
        return errorJsonResponse(
          HTTP_STATUS.FORBIDDEN,
          ERROR_CODES.NOT_PLUGIN_OWNER,
          `You do not own plugin "${pluginId}".`,
        );
      }
    } catch {
      // Ignore if ownership file is unavailable in isolated test contexts.
    }
  }

  const rawBytes = Buffer.from(await file.arrayBuffer());
  const processed = processUploadedImage(rawBytes);
  if (!processed.ok) {
    return errorJsonResponse(HTTP_STATUS.BAD_REQUEST, processed.code, processed.message);
  }

  try {
    const staged = await stagePluginMediaUpload({
      ownerGithubId: session.githubId,
      pluginId,
      contentType: processed.contentType,
      width: processed.width,
      height: processed.height,
      byteSize: processed.byteSize,
      sha256: processed.sha256,
      storageKey: processed.storageKey,
      bytes: processed.bytes,
      env,
      sqlImpl: options.sqlImpl,
    });
    return jsonResponse({ ok: true, media: staged }, HTTP_STATUS.CREATED);
  } catch (error) {
    return mapOwnerMutationErrorResponse(error, {
      mapInvalidMetadata: true,
      fallbackCode: "media_upload_failed",
      fallbackMessage: "Failed to store uploaded media.",
    });
  }
}

const RE_QUOTED_MEDIA_ETAG = /^(?:W\/)?"([a-f0-9]{64})"$/;

function parseIfNoneMatchMediaHeader(header) {
  if (typeof header !== "string" || header.trim().length === 0) {
    return { wildcard: false, candidates: [] };
  }
  let wildcard = false;
  const candidates = [];
  for (const rawPart of header.split(",")) {
    const part = rawPart.trim();
    if (!part) continue;
    if (part === "*") {
      wildcard = true;
      continue;
    }
    const match = RE_QUOTED_MEDIA_ETAG.exec(part);
    if (match) {
      candidates.push(match[1]);
    }
  }
  return { wildcard, candidates };
}

/**
 * Handles GET /api/media/[mediaId] — serves hosted plugin images from the same origin
 * with strict nosniff, sandbox CSP, ETag, and immutable long-term caching.
 */
export async function handleMediaServe(request, mediaId, options = {}) {
  const env = options.env ?? process.env;
  const parsedIfNoneMatch = parseIfNoneMatchMediaHeader(request.headers.get("if-none-match"));
  const blob = await loadPluginMediaBlob(mediaId, {
    env,
    sqlImpl: options.sqlImpl,
    ifNoneMatchSha256: parsedIfNoneMatch.candidates[0] ?? null,
  });
  if (!blob) {
    return errorJsonResponse(HTTP_STATUS.NOT_FOUND, "media_not_found", "Media asset not found.");
  }

  const etag = `"${blob.sha256}"`;
  const contentLength = blob.bytes ? blob.bytes.length : blob.byteSize;
  const headers = {
    "Content-Type": blob.contentType,
    "Content-Length": String(contentLength),
    "Cache-Control": MEDIA_IMMUTABLE_CACHE_CONTROL,
    "X-Content-Type-Options": NOSNIFF_VALUE,
    "Content-Security-Policy": "default-src 'none'; sandbox",
    ETag: etag,
  };

  if (
    blob.notModified ||
    parsedIfNoneMatch.wildcard ||
    parsedIfNoneMatch.candidates.includes(blob.sha256)
  ) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(blob.bytes, { status: HTTP_STATUS.OK, headers });
}
