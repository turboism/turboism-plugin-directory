// Web-API handlers for plugin download and like metrics shared across the
// public web directory and the Turboism desktop client.
import { createHash, randomUUID } from "node:crypto";
import {
  SESSION_COOKIE_NAME,
  parseCookieHeader,
  resolvePublicOrigin,
  serializeAuthCookie,
  verifySession,
} from "../auth/session.mjs";
import {
  loadActorLikedPluginIds,
  loadPluginMetrics,
  loadPluginMetricsMap,
  recordPluginDownload,
  togglePluginLike,
} from "../storage/neon-store.mjs";
import {
  NO_STORE_CACHE,
  createJsonResponder,
  readBoundedJsonBody,
  requirePluginId,
} from "../http/v2-json.mjs";
import { resolveSubmissionRuntimeConfig } from "../submissions/github-client.mjs";

const HTTP_STATUS_OK = 200;
const HTTP_STATUS_NO_CONTENT = 204;
const HTTP_STATUS_BAD_REQUEST = 400;
const HTTP_STATUS_SERVICE_UNAVAILABLE = 503;

const PUBLIC_METRICS_CACHE = "public, s-maxage=30, stale-while-revalidate=60";
const METRICS_VARY = "Cookie, X-Turboism-Client-Id";
const VISITOR_COOKIE_NAME = "tb_visitor_id";
const VISITOR_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;
const CLIENT_ID_HEADER = "x-turboism-client-id";
const MAX_JSON_BODY_BYTES = 8 * 1024;
const MAX_CLIENT_ID_LENGTH = 128;
const MAX_VERSION_LENGTH = 128;
const RE_CLIENT_ID = /^[A-Za-z0-9._:-]{4,128}$/;
const FORWARDED_FOR_HEADER = "x-forwarded-for";
const REAL_IP_HEADER = "x-real-ip";
const USER_AGENT_HEADER = "user-agent";

const METRICS_JSON_BODY_OPTIONS = Object.freeze({
  maxBytes: MAX_JSON_BODY_BYTES,
  tooLargeStatus: HTTP_STATUS_BAD_REQUEST,
  tooLargeErrorMessage: "Request body must be a bounded non-empty JSON object.",
  emptyErrorMessage: "Request body must be a bounded non-empty JSON object.",
});

const CORS_HEADERS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Turboism-Client-Id",
  "X-Content-Type-Options": "nosniff",
});

const { jsonResponse, errorResponse } = createJsonResponder({ corsHeaders: CORS_HEADERS });

function sha256Short(input) {
  return createHash("sha256").update(input, "utf8").digest("hex").slice(0, 32);
}

function resolveActorKey(request, env, bodyClientId = "", issueVisitorCookie = false) {
  const config = resolveSubmissionRuntimeConfig(env);
  const cookies = parseCookieHeader(request.headers.get("cookie"));

  if (config.authSessionSecret && cookies[SESSION_COOKIE_NAME]) {
    const verified = verifySession(cookies[SESSION_COOKIE_NAME], config.authSessionSecret);
    if (verified.ok && verified.session?.githubId) {
      return { actorKey: `u:${verified.session.githubId}`, setCookies: [] };
    }
  }

  const rawClientId =
    (typeof bodyClientId === "string" && bodyClientId.trim()) ||
    (request.headers.get(CLIENT_ID_HEADER) ?? "").trim();
  if (
    rawClientId.length > 0 &&
    rawClientId.length <= MAX_CLIENT_ID_LENGTH &&
    RE_CLIENT_ID.test(rawClientId)
  ) {
    return { actorKey: `c:${sha256Short(rawClientId)}`, setCookies: [] };
  }

  const existingVisitor = cookies[VISITOR_COOKIE_NAME];
  if (typeof existingVisitor === "string" && RE_CLIENT_ID.test(existingVisitor)) {
    return { actorKey: `v:${sha256Short(existingVisitor)}`, setCookies: [] };
  }

  if (!issueVisitorCookie) {
    return { actorKey: "", setCookies: [] };
  }

  const freshVisitorId = randomUUID();
  const origin = resolvePublicOrigin(request, env);
  const visitorCookie = serializeAuthCookie(VISITOR_COOKIE_NAME, freshVisitorId, {
    origin,
    maxAgeSeconds: VISITOR_COOKIE_MAX_AGE_SECONDS,
  });
  return {
    actorKey: `v:${sha256Short(freshVisitorId)}`,
    setCookies: [visitorCookie],
  };
}

/** Resolves the read-only like actor key from session cookie, client ID header, or visitor cookie. */
export function resolveReadOnlyActorKey(request, env = process.env) {
  return resolveActorKey(request, env, "", false).actorKey;
}

function resolveDownloadActorKey(request, env, bodyClientId, source) {
  const { actorKey } = resolveActorKey(request, env, bodyClientId, false);
  if (actorKey) return actorKey;
  const realIp = (request.headers.get(REAL_IP_HEADER) ?? "").trim();
  const forwardedFor =
    (request.headers.get(FORWARDED_FOR_HEADER) ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)[0] ?? "";
  const address = realIp || forwardedFor;
  const userAgent = (request.headers.get(USER_AGENT_HEADER) ?? "").trim();
  const identity = `${source}|${address}|${userAgent}`;
  return `n:${sha256Short(identity)}`;
}

/** Handles CORS preflight requests for metrics endpoints. */
export function handleMetricsOptions() {
  return new Response(null, { status: HTTP_STATUS_NO_CONTENT, headers: CORS_HEADERS });
}

function hasIdentityCredentials(request) {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  if (cookies[SESSION_COOKIE_NAME] || cookies[VISITOR_COOKIE_NAME]) {
    return true;
  }
  const rawClientId = (request.headers.get(CLIENT_ID_HEADER) ?? "").trim();
  return rawClientId.length > 0;
}

/** Handles GET /api/v2/metrics, returning aggregate counts and caller-liked plugin IDs. */
export async function handleGetPluginMetrics(request, options = {}) {
  const env = options.env ?? process.env;
  const sqlImpl = options.sqlImpl;
  let filteredPluginId = "";
  const searchParams = new URL(request.url).searchParams;
  if (searchParams.has("pluginId")) {
    const pluginCheck = requirePluginId(searchParams.get("pluginId"), errorResponse);
    if (!pluginCheck.ok) {
      return pluginCheck.response;
    }
    filteredPluginId = pluginCheck.pluginId;
  }
  try {
    const { actorKey } = resolveActorKey(request, env, "", false);
    const isAnonymous = !actorKey && !hasIdentityCredentials(request);
    const [metrics, likedIds] = filteredPluginId
      ? await Promise.all([
          loadPluginMetrics(filteredPluginId, { env, sqlImpl }).then((counts) => ({
            [filteredPluginId]: counts,
          })),
          actorKey
            ? loadActorLikedPluginIds(actorKey, { env, sqlImpl, pluginId: filteredPluginId })
            : Promise.resolve([]),
        ])
      : await Promise.all([
          loadPluginMetricsMap({ env, sqlImpl, readonly: true }),
          actorKey ? loadActorLikedPluginIds(actorKey, { env, sqlImpl }) : Promise.resolve([]),
        ]);
    const cacheHeaders = isAnonymous
      ? { "Cache-Control": PUBLIC_METRICS_CACHE, Vary: METRICS_VARY }
      : { "Cache-Control": NO_STORE_CACHE };
    return jsonResponse(
      { metrics, likedIds: isAnonymous ? [] : likedIds },
      HTTP_STATUS_OK,
      cacheHeaders,
    );
  } catch (error) {
    return errorResponse(
      HTTP_STATUS_SERVICE_UNAVAILABLE,
      "metrics_unavailable",
      error instanceof Error ? error.message : "Metrics service is unavailable.",
    );
  }
}

/** Handles POST /api/v2/metrics/download for both web downloads and desktop client installs. */
export async function handleRecordPluginDownload(request, options = {}) {
  const env = options.env ?? process.env;
  const sqlImpl = options.sqlImpl;
  const parsed = await readBoundedJsonBody(request, METRICS_JSON_BODY_OPTIONS);
  if (!parsed.ok) {
    return errorResponse(parsed.status, "invalid_metrics_request", parsed.error);
  }
  const pluginCheck = requirePluginId(parsed.body.pluginId, errorResponse);
  if (!pluginCheck.ok) {
    return pluginCheck.response;
  }
  const { pluginId } = pluginCheck;
  const bodyClientId = typeof parsed.body.clientId === "string" ? parsed.body.clientId : "";
  const source =
    typeof parsed.body.source === "string" ? parsed.body.source.trim().toLowerCase() : "";
  const rawVersion = typeof parsed.body.version === "string" ? parsed.body.version.trim() : "";
  const versionKey =
    rawVersion.length > 0 && rawVersion.length <= MAX_VERSION_LENGTH ? rawVersion : "";
  const actorKey = resolveDownloadActorKey(request, env, bodyClientId, source);
  try {
    const result = await recordPluginDownload({ pluginId, actorKey, versionKey, env, sqlImpl });
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    return errorResponse(
      HTTP_STATUS_SERVICE_UNAVAILABLE,
      "metrics_unavailable",
      error instanceof Error ? error.message : "Failed to record plugin download.",
    );
  }
}

/** Handles POST /api/v2/metrics/like, toggling like state for web visitors and desktop clients. */
export async function handleTogglePluginLike(request, options = {}) {
  const env = options.env ?? process.env;
  const sqlImpl = options.sqlImpl;
  const parsed = await readBoundedJsonBody(request, METRICS_JSON_BODY_OPTIONS);
  if (!parsed.ok) {
    return errorResponse(parsed.status, "invalid_metrics_request", parsed.error);
  }
  const pluginCheck = requirePluginId(parsed.body.pluginId, errorResponse);
  if (!pluginCheck.ok) {
    return pluginCheck.response;
  }
  const { pluginId } = pluginCheck;
  const bodyClientId = typeof parsed.body.clientId === "string" ? parsed.body.clientId : "";
  const { actorKey, setCookies } = resolveActorKey(request, env, bodyClientId, true);
  if (!actorKey) {
    return errorResponse(
      HTTP_STATUS_BAD_REQUEST,
      "invalid_actor",
      "Unable to identify like actor.",
    );
  }
  try {
    const result = await togglePluginLike({ pluginId, actorKey, env, sqlImpl });
    return jsonResponse({ ok: true, ...result }, HTTP_STATUS_OK, {}, setCookies);
  } catch (error) {
    return errorResponse(
      HTTP_STATUS_SERVICE_UNAVAILABLE,
      "metrics_unavailable",
      error instanceof Error ? error.message : "Failed to toggle plugin like.",
    );
  }
}
