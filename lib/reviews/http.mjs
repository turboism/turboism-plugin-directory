// Web-API handlers for plugin 1-5 star ratings, versioned text reviews,
// and verified maintainer replies backed by Neon Postgres (or memory fallback).
import {
  SESSION_COOKIE_NAME,
  parseCookieHeader,
  verifySameOriginMutation,
  verifySession,
} from "../auth/session.mjs";
import { loadCurrentGeneration } from "../catalog-v2/storage.mjs";
import { defaultProductionDir } from "../catalog-v2/catalog.mjs";
import {
  deletePluginReview,
  deletePluginReviewReply,
  loadNeonSignedCatalog,
  loadPluginOwnerGithubId,
  loadPluginReviewsPage,
  upsertPluginReview,
  upsertPluginReviewReply,
} from "../storage/neon-store.mjs";
import {
  NO_STORE_CACHE,
  createJsonResponder,
  invalidPluginIdResponse,
  readBoundedJsonBody,
  requirePluginId,
  validatePluginId,
} from "../http/v2-json.mjs";
import { resolveSubmissionRuntimeConfig } from "../submissions/github-client.mjs";

const HTTP_STATUS_OK = 200;
const HTTP_STATUS_NO_CONTENT = 204;
const HTTP_STATUS_BAD_REQUEST = 400;
const HTTP_STATUS_UNAUTHORIZED = 401;
const HTTP_STATUS_FORBIDDEN = 403;
const HTTP_STATUS_NOT_FOUND = 404;
const HTTP_STATUS_PAYLOAD_TOO_LARGE = 413;
const HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE = 415;
const HTTP_STATUS_TOO_MANY_REQUESTS = 429;
const HTTP_STATUS_SERVICE_UNAVAILABLE = 503;

const PUBLIC_REVIEWS_CACHE = "public, s-maxage=30, stale-while-revalidate=60";
const REVIEWS_VARY = "Cookie";

const MAX_JSON_BODY_BYTES = 16 * 1024;
export const MAX_REVIEW_BODY_LENGTH = 2000;
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 50;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_WRITES = 15;
const MAX_RATE_LIMIT_BUCKETS = 2048;

const RE_PLUGIN_VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const RE_CUBISM_VERSION = /^[0-9]+(?:\.[0-9]+){1,2}$/;
const RE_REVIEW_ID = /^[A-Za-z0-9_-]{4,64}$/;
const RE_DISALLOWED_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const REVIEWS_JSON_BODY_OPTIONS = Object.freeze({
  maxBytes: MAX_JSON_BODY_BYTES,
  tooLargeStatus: HTTP_STATUS_PAYLOAD_TOO_LARGE,
  tooLargeErrorMessage: `Request body must not exceed ${MAX_JSON_BODY_BYTES} bytes.`,
  emptyErrorMessage: "Request body must be a non-empty JSON object.",
  requireJsonContentType: true,
});

const READ_CORS_HEADERS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "X-Content-Type-Options": "nosniff",
});

const WRITE_SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
});

const { jsonResponse: readJsonResponse, errorResponse: readErrorResponse } = createJsonResponder({
  corsHeaders: READ_CORS_HEADERS,
});
const { jsonResponse: writeJsonResponse, errorResponse: writeErrorResponse } = createJsonResponder({
  corsHeaders: WRITE_SECURITY_HEADERS,
});

const writeRateLimitBuckets = new Map();

/** Clears in-memory review write rate-limit buckets for isolated unit tests. */
export function resetReviewRateLimitForTest() {
  writeRateLimitBuckets.clear();
}

function checkWriteRateLimit(actorKey, options = {}) {
  const windowMs = options.rateLimitWindowMs ?? RATE_LIMIT_WINDOW_MS;
  const maxWrites = options.rateLimitMaxWrites ?? RATE_LIMIT_MAX_WRITES;
  const nowMs = options.nowMs ?? Date.now();
  const cutoff = nowMs - windowMs;

  let timestamps = writeRateLimitBuckets.get(actorKey);
  if (timestamps) {
    timestamps = timestamps.filter((ts) => ts > cutoff);
    writeRateLimitBuckets.delete(actorKey);
  } else {
    timestamps = [];
  }

  if (timestamps.length >= maxWrites) {
    const oldest = timestamps[0] ?? nowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    writeRateLimitBuckets.set(actorKey, timestamps);
    return { allowed: false, retryAfterSeconds };
  }

  timestamps.push(nowMs);
  if (writeRateLimitBuckets.size >= MAX_RATE_LIMIT_BUCKETS) {
    const oldestKey = writeRateLimitBuckets.keys().next().value;
    if (oldestKey !== undefined) writeRateLimitBuckets.delete(oldestKey);
  }
  writeRateLimitBuckets.set(actorKey, timestamps);
  return { allowed: true, retryAfterSeconds: 0 };
}

function validatePluginVersion(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  return RE_PLUGIN_VERSION.test(trimmed) ? trimmed : "";
}

function validateCubismVersion(raw) {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string") {
    return { ok: false, error: "cubismVersion must be a version string such as 5.3 or 5.3.04." };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: true, value: null };
  if (!RE_CUBISM_VERSION.test(trimmed)) {
    return {
      ok: false,
      error: "cubismVersion must match a valid Cubism version (e.g. 5.3 or 5.3.04).",
    };
  }
  return { ok: true, value: trimmed };
}

function validatePlainTextBody(raw, { required = false } = {}) {
  if (raw === null || raw === undefined) {
    if (required) {
      return { ok: false, error: "Reply body is required." };
    }
    return { ok: true, value: undefined };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: "Body must be a plain-text string." };
  }
  const normalized = raw.replace(/\r\n?/g, "\n").trim();
  if (RE_DISALLOWED_CONTROL_CHARS.test(normalized)) {
    return { ok: false, error: "Body contains unsupported control characters." };
  }
  if (normalized.length > MAX_REVIEW_BODY_LENGTH) {
    return {
      ok: false,
      error: `Body must not exceed ${MAX_REVIEW_BODY_LENGTH} characters.`,
    };
  }
  if (required && normalized.length === 0) {
    return { ok: false, error: "Reply body must not be empty." };
  }
  return { ok: true, value: normalized };
}

function validateReviewId(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  return RE_REVIEW_ID.test(trimmed) ? trimmed : "";
}

function buildAuthorKey(session) {
  const provider =
    session.provider === "discord" || session.provider === "google" ? session.provider : "github";
  return `u:${provider}:${session.githubId}`;
}

function hasSessionCookie(request) {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  return Boolean(cookies[SESSION_COOKIE_NAME]);
}

function resolveAuthenticatedSession(request, env) {
  const config = resolveSubmissionRuntimeConfig(env);
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const token = cookies[SESSION_COOKIE_NAME];
  if (!config.authSessionSecret || !token) {
    return null;
  }
  const verified = verifySession(token, config.authSessionSecret);
  if (!verified.ok || !verified.session?.githubId) {
    return null;
  }
  return verified.session;
}

function parseCsvList(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function isOfficialTeamMaintainer(session, env) {
  const idList = parseCsvList(env?.OFFICIAL_PLUGIN_MAINTAINER_GITHUB_IDS);
  if (idList.some((entry) => Number(entry) === session.githubId)) {
    return true;
  }
  const loginList = parseCsvList(env?.OFFICIAL_PLUGIN_MAINTAINER_LOGINS).map((item) =>
    item.toLowerCase(),
  );
  if (loginList.includes(session.login.toLowerCase())) {
    return true;
  }
  return false;
}

async function resolveActivePluginEntry(pluginId, options = {}) {
  if (typeof options.lookupPlugin === "function") {
    return options.lookupPlugin(pluginId);
  }
  const env = options.env ?? process.env;
  const sqlImpl = options.sqlImpl;
  let catalog = null;
  try {
    const neonSnapshot = await loadNeonSignedCatalog({
      env,
      sqlImpl,
      dir: options.dir,
      trustedKeysFile: options.trustedKeysFile,
      ownershipFile: options.ownershipFile,
    });
    if (neonSnapshot?.catalog) {
      catalog = neonSnapshot.catalog;
    }
  } catch {
    // Fall back to bundled production catalog when Neon snapshot is unavailable.
  }
  if (!catalog) {
    const loaded = loadCurrentGeneration(options.dir ?? defaultProductionDir());
    if (loaded.ok) {
      try {
        catalog = JSON.parse(loaded.catalogBytes.toString("utf8"));
      } catch {
        catalog = null;
      }
    }
  }
  if (!catalog || !Array.isArray(catalog.plugins)) return null;
  const found = catalog.plugins.find((entry) => entry?.id === pluginId);
  if (!found) return null;
  const hasActiveRelease =
    Array.isArray(found.releases) && found.releases.some((release) => release?.status === "active");
  if (!hasActiveRelease) return null;
  return {
    id: String(found.id),
    trust: found.trust === "official" ? "official" : "reviewed-third-party",
  };
}

async function isAuthorizedMaintainer(session, pluginId, pluginTrust, options = {}) {
  if (!session) return false;
  // Maintainer ownership is bound to verified GitHub identities.
  if (session.provider === "discord" || session.provider === "google") {
    return false;
  }
  const env = options.env ?? process.env;
  const ownerGithubId = await loadPluginOwnerGithubId(pluginId, {
    env,
    sqlImpl: options.sqlImpl,
    ownershipFile: options.ownershipFile,
  });
  if (ownerGithubId !== null && ownerGithubId === session.githubId) {
    return true;
  }
  if (pluginTrust === "official" && isOfficialTeamMaintainer(session, env)) {
    return true;
  }
  return false;
}

function hasGithubReplyIdentity(session) {
  if (!session) return false;
  if (session.provider === "discord" || session.provider === "google") {
    return false;
  }
  return Number.isSafeInteger(session.githubId) && session.githubId > 0;
}

async function resolveViewerCanReply(session, pluginId, options = {}) {
  if (!hasGithubReplyIdentity(session)) {
    return false;
  }
  const env = options.env ?? process.env;
  const isOfficialMaintainer = isOfficialTeamMaintainer(session, env);
  const [ownerGithubId, pluginEntry] = await Promise.all([
    loadPluginOwnerGithubId(pluginId, {
      env,
      sqlImpl: options.sqlImpl,
      ownershipFile: options.ownershipFile,
    }),
    isOfficialMaintainer ? resolveActivePluginEntry(pluginId, options) : Promise.resolve(null),
  ]);
  if (ownerGithubId !== null && ownerGithubId === session.githubId) {
    return true;
  }
  return pluginEntry?.trust === "official" && isOfficialMaintainer;
}

function parsePositiveIntParam(raw, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

/** Handles CORS preflight requests for read-only review endpoints. */
export function handleReviewsOptions() {
  return new Response(null, { status: HTTP_STATUS_NO_CONTENT, headers: READ_CORS_HEADERS });
}

/** Handles GET /api/v2/reviews?pluginId=... returning summary, filtered reviews, and viewer state. */
export async function handleGetPluginReviews(request, options = {}) {
  const env = options.env ?? process.env;
  const sqlImpl = options.sqlImpl;
  const url = new URL(request.url, "https://turboism.dev");
  const pluginCheck = requirePluginId(
    url.searchParams.get("pluginId"),
    readErrorResponse,
    "A valid reverse-domain pluginId query parameter is required.",
  );
  if (!pluginCheck.ok) {
    return pluginCheck.response;
  }
  const { pluginId } = pluginCheck;

  const page = parsePositiveIntParam(url.searchParams.get("page"), 1);
  const pageSize = parsePositiveIntParam(
    url.searchParams.get("pageSize"),
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
  );
  const rawSort = (url.searchParams.get("sort") ?? "newest").trim();
  const sort = rawSort === "rating-desc" || rawSort === "rating-asc" ? rawSort : "newest";
  const rawRating = url.searchParams.get("rating");
  let ratingFilter = null;
  if (rawRating !== null && rawRating.trim() !== "") {
    const parsedRating = Number.parseInt(rawRating.trim(), 10);
    if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
      return readErrorResponse(
        HTTP_STATUS_BAD_REQUEST,
        "invalid_rating_filter",
        "Rating filter must be an integer between 1 and 5.",
      );
    }
    ratingFilter = parsedRating;
  }
  const rawPluginVersion = (url.searchParams.get("pluginVersion") ?? "").trim();
  const pluginVersionFilter = rawPluginVersion ? validatePluginVersion(rawPluginVersion) : null;
  if (rawPluginVersion && !pluginVersionFilter) {
    return readErrorResponse(
      HTTP_STATUS_BAD_REQUEST,
      "invalid_plugin_version",
      "pluginVersion filter is invalid.",
    );
  }
  const rawCubismVersion = (url.searchParams.get("cubismVersion") ?? "").trim();
  const cubismCheck = validateCubismVersion(rawCubismVersion || null);
  if (!cubismCheck.ok) {
    return readErrorResponse(HTTP_STATUS_BAD_REQUEST, "invalid_cubism_version", cubismCheck.error);
  }
  const rawUnreplied = url.searchParams.get("unreplied");
  let unrepliedFilter = false;
  if (rawUnreplied !== null && rawUnreplied.trim() !== "") {
    const normalizedUnreplied = rawUnreplied.trim().toLowerCase();
    if (normalizedUnreplied === "true") {
      unrepliedFilter = true;
    } else if (normalizedUnreplied === "false") {
      unrepliedFilter = false;
    } else {
      return readErrorResponse(
        HTTP_STATUS_BAD_REQUEST,
        "invalid_unreplied_filter",
        "unreplied filter must be 'true' or 'false'.",
      );
    }
  }

  try {
    const session = resolveAuthenticatedSession(request, env);
    const isAnonymous = !session && !hasSessionCookie(request);
    const viewerAuthorKey = session ? buildAuthorKey(session) : null;
    const [pageData, canReply] = await Promise.all([
      loadPluginReviewsPage({
        pluginId,
        page,
        pageSize,
        sort,
        rating: ratingFilter,
        pluginVersion: pluginVersionFilter,
        cubismVersion: cubismCheck.value,
        unreplied: unrepliedFilter,
        viewerAuthorKey,
        env,
        sqlImpl,
      }),
      hasGithubReplyIdentity(session)
        ? resolveViewerCanReply(session, pluginId, options)
        : Promise.resolve(false),
    ]);

    const cacheHeaders = isAnonymous
      ? { "Cache-Control": PUBLIC_REVIEWS_CACHE, Vary: REVIEWS_VARY }
      : { "Cache-Control": NO_STORE_CACHE };

    return readJsonResponse(
      {
        pluginId,
        summary: pageData.summary,
        reviews: pageData.reviews,
        pagination: pageData.pagination,
        filters: {
          sort,
          rating: ratingFilter,
          pluginVersion: pluginVersionFilter,
          cubismVersion: cubismCheck.value,
          unreplied: unrepliedFilter,
        },
        viewer: {
          authenticated: Boolean(session),
          canReply,
          ownReview: pageData.ownReview,
        },
      },
      HTTP_STATUS_OK,
      cacheHeaders,
    );
  } catch (error) {
    return readErrorResponse(
      HTTP_STATUS_SERVICE_UNAVAILABLE,
      "reviews_unavailable",
      error instanceof Error ? error.message : "Reviews service is unavailable.",
    );
  }
}

/** Handles POST/PUT /api/v2/reviews, requiring a same-origin OAuth session to create or update the user's review. */
export async function handleUpsertPluginReview(request, options = {}) {
  const env = options.env ?? process.env;
  const originCheck = verifySameOriginMutation(request, env);
  if (!originCheck.ok) {
    return writeErrorResponse(HTTP_STATUS_FORBIDDEN, "cross_origin_rejected", originCheck.error);
  }
  const sqlImpl = options.sqlImpl;
  const session = resolveAuthenticatedSession(request, env);
  if (!session) {
    return writeErrorResponse(
      HTTP_STATUS_UNAUTHORIZED,
      "auth_required",
      "Sign in with GitHub, Discord, or Google to submit a rating or review.",
    );
  }

  const authorKey = buildAuthorKey(session);
  const rateCheck = checkWriteRateLimit(authorKey, options);
  if (!rateCheck.allowed) {
    return writeErrorResponse(
      HTTP_STATUS_TOO_MANY_REQUESTS,
      "rate_limited",
      "Too many review updates. Please try again shortly.",
      { "Retry-After": String(rateCheck.retryAfterSeconds) },
    );
  }

  const parsed = await readBoundedJsonBody(request, REVIEWS_JSON_BODY_OPTIONS);
  if (!parsed.ok) {
    return writeErrorResponse(parsed.status, parsed.code ?? "invalid_review_request", parsed.error);
  }

  const pluginCheck = requirePluginId(parsed.body.pluginId, writeErrorResponse);
  if (!pluginCheck.ok) {
    return pluginCheck.response;
  }
  const { pluginId } = pluginCheck;

  const rawRating = parsed.body.rating;
  if (
    typeof rawRating !== "number" ||
    !Number.isInteger(rawRating) ||
    rawRating < 1 ||
    rawRating > 5
  ) {
    return writeErrorResponse(
      HTTP_STATUS_BAD_REQUEST,
      "invalid_rating",
      "Rating must be an integer between 1 and 5.",
    );
  }

  const pluginVersion = validatePluginVersion(parsed.body.pluginVersion);
  if (!pluginVersion) {
    return writeErrorResponse(
      HTTP_STATUS_BAD_REQUEST,
      "invalid_plugin_version",
      "A valid pluginVersion string is required.",
    );
  }

  const cubismCheck = validateCubismVersion(parsed.body.cubismVersion);
  if (!cubismCheck.ok) {
    return writeErrorResponse(HTTP_STATUS_BAD_REQUEST, "invalid_cubism_version", cubismCheck.error);
  }

  const bodyCheck = validatePlainTextBody(parsed.body.body, { required: false });
  if (!bodyCheck.ok) {
    return writeErrorResponse(HTTP_STATUS_BAD_REQUEST, "invalid_review_body", bodyCheck.error);
  }

  try {
    const activePlugin = await resolveActivePluginEntry(pluginId, options);
    if (!activePlugin) {
      return writeErrorResponse(
        HTTP_STATUS_NOT_FOUND,
        "plugin_not_found",
        `Active plugin "${pluginId}" was not found in the directory.`,
      );
    }

    const result = await upsertPluginReview({
      pluginId,
      authorKey,
      authorGithubId: session.githubId,
      authorProvider: session.provider ?? "github",
      authorLogin: session.login,
      authorName: session.name ?? "",
      authorAvatarUrl: session.avatarUrl ?? "",
      rating: rawRating,
      body: bodyCheck.value,
      pluginVersion,
      cubismVersion: cubismCheck.value,
      env,
      sqlImpl,
    });

    return writeJsonResponse({ ok: true, ...result });
  } catch (error) {
    return writeErrorResponse(
      HTTP_STATUS_SERVICE_UNAVAILABLE,
      "reviews_unavailable",
      error instanceof Error ? error.message : "Failed to save plugin review.",
    );
  }
}

/** Handles DELETE /api/v2/reviews?pluginId=... to delete the authenticated user's own review. */
export async function handleDeletePluginReview(request, options = {}) {
  const env = options.env ?? process.env;
  const originCheck = verifySameOriginMutation(request, env);
  if (!originCheck.ok) {
    return writeErrorResponse(HTTP_STATUS_FORBIDDEN, "cross_origin_rejected", originCheck.error);
  }
  const sqlImpl = options.sqlImpl;
  const session = resolveAuthenticatedSession(request, env);
  if (!session) {
    return writeErrorResponse(
      HTTP_STATUS_UNAUTHORIZED,
      "auth_required",
      "Sign in to delete your review.",
    );
  }

  const authorKey = buildAuthorKey(session);
  const rateCheck = checkWriteRateLimit(authorKey, options);
  if (!rateCheck.allowed) {
    return writeErrorResponse(
      HTTP_STATUS_TOO_MANY_REQUESTS,
      "rate_limited",
      "Too many review updates. Please try again shortly.",
      { "Retry-After": String(rateCheck.retryAfterSeconds) },
    );
  }

  const url = new URL(request.url, "https://turboism.dev");
  let pluginId = validatePluginId(url.searchParams.get("pluginId"));
  if (!pluginId) {
    const parsed = await readBoundedJsonBody(request, REVIEWS_JSON_BODY_OPTIONS);
    if (!parsed.ok) {
      if (parsed.status === HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE) {
        return writeErrorResponse(
          parsed.status,
          parsed.code ?? "unsupported_media_type",
          parsed.error,
        );
      }
    } else {
      pluginId = validatePluginId(parsed.body.pluginId);
    }
  }
  if (!pluginId) {
    return invalidPluginIdResponse(writeErrorResponse);
  }

  try {
    const result = await deletePluginReview({ pluginId, authorKey, env, sqlImpl });
    return writeJsonResponse({ ok: true, ...result });
  } catch (error) {
    return writeErrorResponse(
      HTTP_STATUS_SERVICE_UNAVAILABLE,
      "reviews_unavailable",
      error instanceof Error ? error.message : "Failed to delete plugin review.",
    );
  }
}

/** Handles POST/PUT /api/v2/reviews/reply for verified plugin maintainers. */
export async function handleUpsertPluginReviewReply(request, options = {}) {
  const env = options.env ?? process.env;
  const originCheck = verifySameOriginMutation(request, env);
  if (!originCheck.ok) {
    return writeErrorResponse(HTTP_STATUS_FORBIDDEN, "cross_origin_rejected", originCheck.error);
  }
  const sqlImpl = options.sqlImpl;
  const session = resolveAuthenticatedSession(request, env);
  if (!session) {
    return writeErrorResponse(
      HTTP_STATUS_UNAUTHORIZED,
      "auth_required",
      "Sign in with GitHub to reply as the plugin maintainer.",
    );
  }

  const rateCheck = checkWriteRateLimit(`reply:${session.githubId}`, options);
  if (!rateCheck.allowed) {
    return writeErrorResponse(
      HTTP_STATUS_TOO_MANY_REQUESTS,
      "rate_limited",
      "Too many reply updates. Please try again shortly.",
      { "Retry-After": String(rateCheck.retryAfterSeconds) },
    );
  }

  const parsed = await readBoundedJsonBody(request, REVIEWS_JSON_BODY_OPTIONS);
  if (!parsed.ok) {
    return writeErrorResponse(parsed.status, parsed.code ?? "invalid_reply_request", parsed.error);
  }

  const pluginCheck = requirePluginId(parsed.body.pluginId, writeErrorResponse);
  if (!pluginCheck.ok) {
    return pluginCheck.response;
  }
  const { pluginId } = pluginCheck;
  const reviewId = validateReviewId(parsed.body.reviewId);
  if (!reviewId) {
    return writeErrorResponse(
      HTTP_STATUS_BAD_REQUEST,
      "invalid_review_id",
      "A valid reviewId is required.",
    );
  }
  const bodyCheck = validatePlainTextBody(parsed.body.body, { required: true });
  if (!bodyCheck.ok) {
    return writeErrorResponse(HTTP_STATUS_BAD_REQUEST, "invalid_reply_body", bodyCheck.error);
  }

  try {
    const activePlugin = await resolveActivePluginEntry(pluginId, options);
    if (!activePlugin) {
      return writeErrorResponse(
        HTTP_STATUS_NOT_FOUND,
        "plugin_not_found",
        `Active plugin "${pluginId}" was not found in the directory.`,
      );
    }
    const authorized = await isAuthorizedMaintainer(session, pluginId, activePlugin.trust, options);
    if (!authorized) {
      return writeErrorResponse(
        HTTP_STATUS_FORBIDDEN,
        "not_plugin_maintainer",
        "Only the verified maintainer of this plugin can post an official reply.",
      );
    }

    const reply = await upsertPluginReviewReply({
      pluginId,
      reviewId,
      authorGithubId: session.githubId,
      authorLogin: session.login,
      authorName: session.name ?? "",
      authorAvatarUrl: session.avatarUrl ?? "",
      body: bodyCheck.value,
      env,
      sqlImpl,
    });

    return writeJsonResponse({ ok: true, reply });
  } catch (error) {
    if (error && typeof error === "object" && error.code === "review_not_found") {
      return writeErrorResponse(HTTP_STATUS_NOT_FOUND, "review_not_found", error.message);
    }
    return writeErrorResponse(
      HTTP_STATUS_SERVICE_UNAVAILABLE,
      "reviews_unavailable",
      error instanceof Error ? error.message : "Failed to save maintainer reply.",
    );
  }
}

/** Handles DELETE /api/v2/reviews/reply?pluginId=...&reviewId=... for verified plugin maintainers. */
export async function handleDeletePluginReviewReply(request, options = {}) {
  const env = options.env ?? process.env;
  const originCheck = verifySameOriginMutation(request, env);
  if (!originCheck.ok) {
    return writeErrorResponse(HTTP_STATUS_FORBIDDEN, "cross_origin_rejected", originCheck.error);
  }
  const sqlImpl = options.sqlImpl;
  const session = resolveAuthenticatedSession(request, env);
  if (!session) {
    return writeErrorResponse(
      HTTP_STATUS_UNAUTHORIZED,
      "auth_required",
      "Sign in with GitHub to manage maintainer replies.",
    );
  }

  const rateCheck = checkWriteRateLimit(`reply:${session.githubId}`, options);
  if (!rateCheck.allowed) {
    return writeErrorResponse(
      HTTP_STATUS_TOO_MANY_REQUESTS,
      "rate_limited",
      "Too many reply updates. Please try again shortly.",
      { "Retry-After": String(rateCheck.retryAfterSeconds) },
    );
  }

  const url = new URL(request.url, "https://turboism.dev");
  let pluginId = validatePluginId(url.searchParams.get("pluginId"));
  let reviewId = validateReviewId(url.searchParams.get("reviewId"));
  if (!pluginId || !reviewId) {
    const parsed = await readBoundedJsonBody(request, REVIEWS_JSON_BODY_OPTIONS);
    if (!parsed.ok) {
      if (parsed.status === HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE) {
        return writeErrorResponse(
          parsed.status,
          parsed.code ?? "unsupported_media_type",
          parsed.error,
        );
      }
    } else {
      pluginId = pluginId || validatePluginId(parsed.body.pluginId);
      reviewId = reviewId || validateReviewId(parsed.body.reviewId);
    }
  }
  if (!pluginId) {
    return invalidPluginIdResponse(writeErrorResponse);
  }
  if (!reviewId) {
    return writeErrorResponse(
      HTTP_STATUS_BAD_REQUEST,
      "invalid_review_id",
      "A valid reviewId is required.",
    );
  }

  try {
    const activePlugin = await resolveActivePluginEntry(pluginId, options);
    if (!activePlugin) {
      return writeErrorResponse(
        HTTP_STATUS_NOT_FOUND,
        "plugin_not_found",
        `Active plugin "${pluginId}" was not found in the directory.`,
      );
    }
    const authorized = await isAuthorizedMaintainer(session, pluginId, activePlugin.trust, options);
    if (!authorized) {
      return writeErrorResponse(
        HTTP_STATUS_FORBIDDEN,
        "not_plugin_maintainer",
        "Only the verified maintainer of this plugin can delete an official reply.",
      );
    }

    const result = await deletePluginReviewReply({ pluginId, reviewId, env, sqlImpl });
    return writeJsonResponse({ ok: true, ...result });
  } catch (error) {
    return writeErrorResponse(
      HTTP_STATUS_SERVICE_UNAVAILABLE,
      "reviews_unavailable",
      error instanceof Error ? error.message : "Failed to delete maintainer reply.",
    );
  }
}
