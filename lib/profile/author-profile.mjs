// Validation and Web-API handlers for user-editable author profiles (nickname, website, email).
import {
  SESSION_COOKIE_NAME,
  parseCookieHeader,
  verifySameOriginMutation,
  verifySession,
} from "../auth/session.mjs";
import { createJsonResponder, readBoundedJsonBody } from "../http/v2-json.mjs";
import { loadAuthorProfile, upsertAuthorProfile } from "../storage/neon-store.mjs";
import { resolveSubmissionRuntimeConfig } from "../submissions/github-client.mjs";

import { MAX_EMAIL_LENGTH, MAX_NICKNAME_LENGTH, MAX_WEBSITE_LENGTH } from "./constants.mjs";

export { MAX_EMAIL_LENGTH, MAX_NICKNAME_LENGTH, MAX_WEBSITE_LENGTH };

const MAX_PROFILE_BODY_BYTES = 4096;
const HTTP_STATUS_BAD_REQUEST = 400;
const HTTP_STATUS_UNAUTHORIZED = 401;
const HTTP_STATUS_FORBIDDEN = 403;
const HTTP_STATUS_PAYLOAD_TOO_LARGE = 413;
const HTTP_STATUS_SERVICE_UNAVAILABLE = 503;

const RE_CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const RE_SIMPLE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PROFILE_JSON_BODY_OPTIONS = Object.freeze({
  maxBytes: MAX_PROFILE_BODY_BYTES,
  tooLargeStatus: HTTP_STATUS_PAYLOAD_TOO_LARGE,
  tooLargeErrorMessage: `Request body must not exceed ${MAX_PROFILE_BODY_BYTES} bytes.`,
  emptyErrorMessage: "Request body must be a non-empty JSON object.",
  requireJsonContentType: true,
});

const PROFILE_HEADERS = Object.freeze({
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
});

const { jsonResponse, errorResponse } = createJsonResponder({ corsHeaders: PROFILE_HEADERS });

/** Builds the canonical actor key matching review and profile persistence records. */
export function buildProfileActorKey(session) {
  const provider =
    session?.provider === "discord" || session?.provider === "google" ? session.provider : "github";
  return `u:${provider}:${session?.githubId}`;
}

/** Resolves the public display name for an author, preferring custom nickname over default login ID. */
export function resolveAuthorDisplayName({ nickname, ownerLogin, fallbackAuthor = "" } = {}) {
  const trimmedNickname = typeof nickname === "string" ? nickname.trim() : "";
  if (trimmedNickname.length > 0) return trimmedNickname;
  const trimmedLogin = typeof ownerLogin === "string" ? ownerLogin.trim() : "";
  if (trimmedLogin.length > 0) return trimmedLogin;
  return typeof fallbackAuthor === "string" ? fallbackAuthor.trim() : "";
}

/** Validates and normalizes editable author profile fields. */
export function validateAuthorProfileInput(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "invalid_request",
      message: "Profile payload must be a JSON object.",
    };
  }

  const rawNickname = raw.nickname ?? "";
  const rawWebsite = raw.website ?? "";
  const rawEmail = raw.email ?? "";

  if (typeof rawNickname !== "string") {
    return { ok: false, code: "invalid_nickname", message: "Nickname must be a string." };
  }
  if (typeof rawWebsite !== "string") {
    return { ok: false, code: "invalid_website", message: "Website must be a string." };
  }
  if (typeof rawEmail !== "string") {
    return { ok: false, code: "invalid_email", message: "Email must be a string." };
  }

  const nickname = rawNickname.trim();
  const website = rawWebsite.trim();
  const email = rawEmail.trim();

  if (RE_CONTROL_CHARS.test(nickname) || nickname.length > MAX_NICKNAME_LENGTH) {
    return {
      ok: false,
      code: "invalid_nickname",
      message: `Nickname must be ${MAX_NICKNAME_LENGTH} characters or fewer without control characters.`,
    };
  }

  if (website.length > 0) {
    if (RE_CONTROL_CHARS.test(website) || website.length > MAX_WEBSITE_LENGTH) {
      return {
        ok: false,
        code: "invalid_website",
        message: `Website must be ${MAX_WEBSITE_LENGTH} characters or fewer.`,
      };
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(website);
    } catch {
      return {
        ok: false,
        code: "invalid_website",
        message: "Website must be a valid http:// or https:// URL.",
      };
    }
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      return {
        ok: false,
        code: "invalid_website",
        message: "Website must use http:// or https://.",
      };
    }
  }

  if (email.length > 0) {
    if (
      RE_CONTROL_CHARS.test(email) ||
      email.length > MAX_EMAIL_LENGTH ||
      !RE_SIMPLE_EMAIL.test(email)
    ) {
      return {
        ok: false,
        code: "invalid_email",
        message: "Please enter a valid email address.",
      };
    }
  }

  return {
    ok: true,
    value: { nickname, website, email },
  };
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

function toPublicProfilePayload(session, record) {
  const provider =
    session.provider === "discord" || session.provider === "google" ? session.provider : "github";
  return {
    login: session.login,
    provider,
    nickname: record?.nickname ?? "",
    website: record?.website ?? "",
    email: record?.email ?? "",
    updatedAt: record?.updatedAt ?? null,
  };
}

/** Handles GET /api/profile for the currently authenticated user. */
export async function handleGetAuthorProfile(request, options = {}) {
  const env = options.env ?? process.env;
  const session = resolveAuthenticatedSession(request, env);
  if (!session) {
    return errorResponse(HTTP_STATUS_UNAUTHORIZED, "auth_required", "Sign in required.");
  }

  try {
    const record = await loadAuthorProfile({
      actorKey: buildProfileActorKey(session),
      env,
      sqlImpl: options.sqlImpl,
    });
    return jsonResponse({
      ok: true,
      profile: toPublicProfilePayload(session, record),
    });
  } catch {
    return errorResponse(
      HTTP_STATUS_SERVICE_UNAVAILABLE,
      "profile_unavailable",
      "Unable to load author profile right now.",
    );
  }
}

/** Handles PUT/POST /api/profile to save the authenticated user's nickname, website, and email. */
export async function handleUpsertAuthorProfile(request, options = {}) {
  const env = options.env ?? process.env;
  const originCheck = verifySameOriginMutation(request, env);
  if (!originCheck.ok) {
    return errorResponse(HTTP_STATUS_FORBIDDEN, "cross_origin_rejected", originCheck.error);
  }
  const session = resolveAuthenticatedSession(request, env);
  if (!session) {
    return errorResponse(HTTP_STATUS_UNAUTHORIZED, "auth_required", "Sign in required.");
  }

  const parsedBody = await readBoundedJsonBody(request, PROFILE_JSON_BODY_OPTIONS);
  if (!parsedBody.ok) {
    return errorResponse(
      parsedBody.status,
      parsedBody.code ?? "invalid_request",
      parsedBody.error ?? "Invalid request body.",
    );
  }

  const validated = validateAuthorProfileInput(parsedBody.body);
  if (!validated.ok) {
    return errorResponse(HTTP_STATUS_BAD_REQUEST, validated.code, validated.message);
  }

  try {
    const provider =
      session.provider === "discord" || session.provider === "google" ? session.provider : "github";
    const saved = await upsertAuthorProfile({
      actorKey: buildProfileActorKey(session),
      provider,
      providerUserId: session.githubId,
      login: session.login,
      nickname: validated.value.nickname,
      website: validated.value.website,
      email: validated.value.email,
      env,
      sqlImpl: options.sqlImpl,
    });
    return jsonResponse({
      ok: true,
      profile: toPublicProfilePayload(session, saved),
    });
  } catch {
    return errorResponse(
      HTTP_STATUS_SERVICE_UNAVAILABLE,
      "profile_unavailable",
      "Unable to save author profile right now.",
    );
  }
}
