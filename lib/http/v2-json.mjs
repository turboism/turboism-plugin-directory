// Shared native ESM helpers for /api/v2/* JSON responses, pluginId validation,
// and bounded JSON request body parsing with explicit per-endpoint contracts.

const HTTP_STATUS_OK = 200;
const HTTP_STATUS_BAD_REQUEST = 400;
const HTTP_STATUS_PAYLOAD_TOO_LARGE = 413;
const HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE = 415;

export const JSON_CONTENT_TYPE = "application/json";
export const NO_STORE_CACHE = "private, no-store";
export const MAX_PLUGIN_ID_LENGTH = 128;
export const RE_PLUGIN_ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;

const DEFAULT_INVALID_PLUGIN_ID_MESSAGE = "A valid reverse-domain pluginId is required.";
const DEFAULT_EMPTY_BODY_MESSAGE = "Request body must be a non-empty JSON object.";

/**
 * Creates JSON and error response builders bound to an endpoint's CORS headers.
 * Preserves support for per-response header overrides and multiple Set-Cookie headers.
 */
export function createJsonResponder({ corsHeaders = {} } = {}) {
  function jsonResponse(payload, status = HTTP_STATUS_OK, extraHeaders = {}, setCookies = []) {
    const headers = new Headers({
      "Content-Type": JSON_CONTENT_TYPE,
      "Cache-Control": NO_STORE_CACHE,
      ...corsHeaders,
      ...extraHeaders,
    });
    for (const cookie of setCookies) {
      headers.append("Set-Cookie", cookie);
    }
    return new Response(JSON.stringify(payload), { status, headers });
  }

  function errorResponse(status, code, message, extraHeaders = {}) {
    return jsonResponse({ error: { code, message } }, status, extraHeaders);
  }

  return { jsonResponse, errorResponse };
}

/** Validates and normalizes a reverse-domain pluginId, returning "" when invalid. */
export function validatePluginId(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_PLUGIN_ID_LENGTH) return "";
  return RE_PLUGIN_ID.test(trimmed) ? trimmed : "";
}

/** Builds the standard HTTP 400 invalid_plugin_id error response. */
export function invalidPluginIdResponse(
  errorResponse,
  message = DEFAULT_INVALID_PLUGIN_ID_MESSAGE,
) {
  return errorResponse(HTTP_STATUS_BAD_REQUEST, "invalid_plugin_id", message);
}

/** Validates a pluginId and returns either the normalized value or a 400 error Response. */
export function requirePluginId(raw, errorResponse, message = DEFAULT_INVALID_PLUGIN_ID_MESSAGE) {
  const pluginId = validatePluginId(raw);
  if (!pluginId) {
    return { ok: false, response: invalidPluginIdResponse(errorResponse, message) };
  }
  return { ok: true, pluginId };
}

/**
 * Reads and parses a bounded UTF-8 JSON object request body.
 * Checks UTF-8 byte length before emptiness so oversized whitespace cannot bypass size limits.
 */
export async function readBoundedJsonBody(
  request,
  {
    maxBytes,
    tooLargeStatus = HTTP_STATUS_PAYLOAD_TOO_LARGE,
    tooLargeErrorMessage = `Request body must not exceed ${maxBytes} bytes.`,
    emptyErrorMessage = DEFAULT_EMPTY_BODY_MESSAGE,
    requireJsonContentType = false,
  },
) {
  if (requireJsonContentType) {
    const rawContentType = request.headers?.get?.("content-type") ?? "";
    const mediaType = rawContentType.split(";")[0].trim().toLowerCase();
    if (mediaType !== JSON_CONTENT_TYPE) {
      return {
        ok: false,
        status: HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE,
        code: "unsupported_media_type",
        error: "Content-Type must be application/json.",
      };
    }
  }
  let text;
  try {
    text = await request.text();
  } catch {
    return { ok: false, status: HTTP_STATUS_BAD_REQUEST, error: "Request body could not be read." };
  }
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    return {
      ok: false,
      status: tooLargeStatus,
      error: tooLargeErrorMessage,
    };
  }
  if (text.trim().length === 0) {
    return {
      ok: false,
      status: HTTP_STATUS_BAD_REQUEST,
      error: emptyErrorMessage,
    };
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        status: HTTP_STATUS_BAD_REQUEST,
        error: "Request body must be a JSON object.",
      };
    }
    return { ok: true, body: parsed };
  } catch {
    return {
      ok: false,
      status: HTTP_STATUS_BAD_REQUEST,
      error: "Request body is not valid JSON.",
    };
  }
}
