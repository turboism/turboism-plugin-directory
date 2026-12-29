// Pure UI state, error localization, and keyboard navigation helpers for PluginReviewsSection.
// Native ESM so both Next.js client components and Node unit tests can import it directly.

const MIN_STAR_RATING = 1;
const MAX_STAR_RATING = 5;
const DEFAULT_PREVIEW_MAX_LENGTH = 160;

/**
 * Extracts a structured error descriptor ({ code, status }) from an unknown thrown value.
 * Never returns raw server error messages for direct UI display.
 */
export function extractReviewErrorDescriptor(error) {
  if (!error || typeof error !== "object") {
    return {};
  }
  const code =
    typeof error.code === "string" && error.code.trim().length > 0 ? error.code.trim() : undefined;
  const status =
    typeof error.status === "number" && Number.isInteger(error.status) ? error.status : undefined;
  return { code, status };
}

/**
 * Maps a structured review API error descriptor to a localized copy string.
 * Always falls back to an action-specific localized message and never exposes raw English errors.
 */
export function resolveReviewErrorMessage(error, action, copy) {
  const { code, status } = extractReviewErrorDescriptor(error);

  switch (code) {
    case "auth_required":
      return copy.authRequiredError;
    case "rate_limited":
      return copy.rateLimitedError;
    case "not_plugin_maintainer":
      return copy.notMaintainerError;
    case "plugin_not_found":
      return copy.pluginNotFoundError;
    case "review_not_found":
      return copy.reviewNotFoundError;
    case "reviews_unavailable":
      return copy.reviewsUnavailableError;
    case "invalid_rating":
      return copy.ratingRequiredError;
    case "invalid_plugin_version":
      return copy.invalidPluginVersionError;
    case "invalid_cubism_version":
      return copy.invalidCubismVersionError;
    case "invalid_review_body":
      return copy.invalidReviewBodyError;
    case "invalid_reply_body":
      return copy.invalidReplyBodyError;
    case "invalid_review_request":
    case "invalid_reply_request":
    case "invalid_plugin_id":
    case "invalid_review_id":
    case "invalid_rating_filter":
    case "invalid_unreplied_filter":
      return copy.invalidRequestError;
    default:
      break;
  }

  if (status === 401) {
    return copy.authRequiredError;
  }
  if (status === 403 && (action === "replySave" || action === "replyDelete")) {
    return copy.notMaintainerError;
  }
  if (status === 429) {
    return copy.rateLimitedError;
  }
  if (status === 503) {
    return copy.reviewsUnavailableError;
  }

  switch (action) {
    case "load":
      return copy.loadFailedError;
    case "submit":
      return copy.submitFailedError;
    case "delete":
      return copy.deleteFailedError;
    case "replyDelete":
      return copy.deleteReplyFailedError;
    case "replySave":
    default:
      return copy.replyFailedError;
  }
}

/**
 * Resolves the next 1-5 star value for radiogroup keyboard navigation.
 * Returns null for keys that are not navigation keys.
 */
export function resolveNextStarFromKey(currentStar, key) {
  const base =
    typeof currentStar === "number" &&
    Number.isInteger(currentStar) &&
    currentStar >= MIN_STAR_RATING &&
    currentStar <= MAX_STAR_RATING
      ? currentStar
      : MIN_STAR_RATING;

  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return Math.min(MAX_STAR_RATING, base + 1);
    case "ArrowLeft":
    case "ArrowDown":
      return Math.max(MIN_STAR_RATING, base - 1);
    case "Home":
      return MIN_STAR_RATING;
    case "End":
      return MAX_STAR_RATING;
    default:
      return null;
  }
}

/**
 * Computes a stable viewer identity key from the auth session, or null when unauthenticated.
 */
export function getViewerIdentityKey(session) {
  if (!session?.authenticated || !session.user) {
    return null;
  }
  const provider = session.user.provider ?? "github";
  return `${provider}:${session.user.githubId}:${session.user.login}`;
}

/**
 * Normalizes whitespace and truncates plain-text review/reply bodies for confirmation dialogs.
 */
export function truncatePreviewText(text, maxLength = DEFAULT_PREVIEW_MAX_LENGTH) {
  if (typeof text !== "string") return "";
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}
