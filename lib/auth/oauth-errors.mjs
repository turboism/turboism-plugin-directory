// Strict whitelist for OAuth callback redirect query parameters shared between
// server-side callback route handlers and the client-side recovery banner.

export const OAUTH_ERROR_QUERY_PARAM = "authError";
export const OAUTH_PROVIDER_QUERY_PARAM = "authProvider";

export const OAUTH_PROVIDERS = Object.freeze(["github", "discord", "google"]);

export const OAUTH_CALLBACK_ERROR_CODES = Object.freeze([
  "oauth_access_denied",
  "oauth_flow_invalid",
  "oauth_state_mismatch",
  "oauth_not_configured",
  "oauth_exchange_failed",
]);

const ALLOWED_PROVIDER_SET = new Set(OAUTH_PROVIDERS);
const ALLOWED_ERROR_CODE_SET = new Set(OAUTH_CALLBACK_ERROR_CODES);

/**
 * Validates an OAuth provider identifier against the strict whitelist.
 * @param {unknown} value
 * @returns {"github" | "discord" | "google" | null}
 */
export function normalizeOAuthProvider(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return ALLOWED_PROVIDER_SET.has(normalized) ? normalized : null;
}

/**
 * Validates an OAuth callback error code for client-side query parameter parsing.
 * Returns null for unrecognized or malformed values.
 * @param {unknown} value
 * @returns {"oauth_access_denied" | "oauth_flow_invalid" | "oauth_state_mismatch" | "oauth_not_configured" | "oauth_exchange_failed" | null}
 */
export function parseOAuthCallbackErrorParam(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return ALLOWED_ERROR_CODE_SET.has(normalized) ? normalized : null;
}

/**
 * Normalizes a server-side OAuth callback error code to a whitelisted redirect value,
 * falling back to "oauth_exchange_failed" so raw upstream errors never enter URLs.
 * @param {unknown} value
 * @returns {"oauth_access_denied" | "oauth_flow_invalid" | "oauth_state_mismatch" | "oauth_not_configured" | "oauth_exchange_failed"}
 */
export function normalizeOAuthErrorCode(value) {
  return parseOAuthCallbackErrorParam(value) ?? "oauth_exchange_failed";
}
