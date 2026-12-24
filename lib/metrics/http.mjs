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
  loadPluginMetricsMap,
  recordPluginDownload,
  togglePluginLike,
} from "../storage/neon-store.mjs";
import { resolveSubmissionRuntimeConfig } from "../submissions/github-client.mjs";

const HTTP_STATUS_OK = 200;
const HTTP_STATUS_NO_CONTENT = 204;
const HTTP_STATUS_BAD_REQUEST = 400;
const HTTP_STATUS_SERVICE_UNAVAILABLE = 503;

const JSON_CONTENT_TYPE = "application/json";
const NO_STORE_CACHE = "private, no-store";
const PUBLIC_METRICS_CACHE = "public, s-maxage=30, stale-while-revalidate=60";
const METRICS_VARY = "Cookie, X-Turboism-Client-Id";
const VISITOR_COOKIE_NAME = "tb_visitor_id";
const VISITOR_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;
const CLIENT_ID_HEADER = "x-turboism-client-id";
const MAX_JSON_BODY_BYTES = 8 * 1024;
const MAX_PLUGIN_ID_LENGTH = 128;
const MAX_CLIENT_ID_LENGTH = 128;
const RE_PLUGIN_ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
const RE_CLIENT_ID = /^[A-Za-z0-9._:-]{4,128}$/;

const CORS_HEADERS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Turboism-Client-Id",
  "X-Content-Type-Options": "nosniff",
});

function sha256Short(input) {
  return createHash("sha256").update(input, "utf8").digest("hex").slice(0, 32);
}

function jsonResponse(payload, status = HTTP_STATUS_OK, extraHeaders = {}, setCookies = []) {
  const headers = new Headers({
    "Content-Type": JSON_CONTENT_TYPE,
    "Cache-Control": NO_STORE_CACHE,
    ...CORS_HEADERS,
    ...extraHeaders,
  });
  for (const cookie of setCookies) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function errorResponse(status, code, message) {
  return jsonResponse({ error: { code, message } }, status);
}

function validatePluginId(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_PLUGIN_ID_LENGTH) return "";
  return RE_PLUGIN_ID.test(trimmed) ? trimmed : "";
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

async function readBoundedJsonBody(request) {
  let text;
  try {
    text = await request.text();
  } catch {
    return { ok: false, error: "Request body could not be read." };
  }
  if (Buffer.byteLength(text, "utf8") > MAX_JSON_BODY_BYTES || text.trim().length === 0) {
    return { ok: false, error: "Request body must be a bounded non-empty JSON object." };
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Request body must be a JSON object." };
    }
    return { ok: true, body: parsed };
  } catch {
    return { ok: false, error: "Request body is not valid JSON." };
  }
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
  try {
    const { actorKey } = resolveActorKey(request, env, "", false);
    const isAnonymous = !actorKey && !hasIdentityCredentials(request);
    const [metrics, likedIds] = await Promise.all([
      loadPluginMetricsMap({ env, sqlImpl }),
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
  const parsed = await readBoundedJsonBody(request);
  if (!parsed.ok) {
    return errorResponse(HTTP_STATUS_BAD_REQUEST, "invalid_metrics_request", parsed.error);
  }
  const pluginId = validatePluginId(parsed.body.pluginId);
  if (!pluginId) {
    return errorResponse(
      HTTP_STATUS_BAD_REQUEST,
      "invalid_plugin_id",
      "A valid reverse-domain pluginId is required.",
    );
  }
  try {
    const result = await recordPluginDownload({ pluginId, env, sqlImpl });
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
  const parsed = await readBoundedJsonBody(request);
  if (!parsed.ok) {
    return errorResponse(HTTP_STATUS_BAD_REQUEST, "invalid_metrics_request", parsed.error);
  }
  const pluginId = validatePluginId(parsed.body.pluginId);
  if (!pluginId) {
    return errorResponse(
      HTTP_STATUS_BAD_REQUEST,
      "invalid_plugin_id",
      "A valid reverse-domain pluginId is required.",
    );
  }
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
