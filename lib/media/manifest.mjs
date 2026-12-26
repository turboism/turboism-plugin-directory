// Shared validation and URL helpers for the plugin media sidecar.
import { deploymentBasePath } from "../base-path.mjs";

export const MAX_SCREENSHOTS = 6;
export const MAX_TOTAL_MEDIA = 7; // 1 cover + 6 screenshots
export const MAX_MEDIA_ALT_TEXT_CODE_POINTS = 200;
export const RE_MEDIA_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function isValidMediaId(value) {
  return typeof value === "string" && RE_MEDIA_ID.test(value.trim());
}

export function buildPluginMediaUrl(mediaId) {
  return `${deploymentBasePath()}/api/media/${encodeURIComponent(String(mediaId))}`;
}

export function normalizeMediaAltText(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim();
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateMediaRef(rawItem, path, seenIds, issues) {
  if (!isPlainObject(rawItem)) {
    issues.push({
      path,
      code: "invalid_media_item",
      message: `${path} must be an object with mediaId.`,
    });
    return null;
  }

  const mediaId = typeof rawItem.mediaId === "string" ? rawItem.mediaId.trim() : "";
  if (!isValidMediaId(mediaId)) {
    issues.push({
      path: `${path}.mediaId`,
      code: "invalid_media_id",
      message: `${path}.mediaId must be a valid media identifier.`,
    });
    return null;
  }

  if (seenIds.has(mediaId)) {
    issues.push({
      path: `${path}.mediaId`,
      code: "duplicate_media_id",
      message: `Duplicate mediaId "${mediaId}" is not allowed.`,
    });
    return null;
  }
  seenIds.add(mediaId);

  let altText = "";
  if (rawItem.altText !== undefined && rawItem.altText !== null) {
    if (typeof rawItem.altText !== "string") {
      issues.push({
        path: `${path}.altText`,
        code: "invalid_media_alt",
        message: `${path}.altText must be a string.`,
      });
      return null;
    }
    altText = normalizeMediaAltText(rawItem.altText);
    if ([...altText].length > MAX_MEDIA_ALT_TEXT_CODE_POINTS) {
      issues.push({
        path: `${path}.altText`,
        code: "media_alt_too_long",
        params: { max: MAX_MEDIA_ALT_TEXT_CODE_POINTS },
        message: `${path}.altText must be at most ${MAX_MEDIA_ALT_TEXT_CODE_POINTS} characters.`,
      });
      return null;
    }
  }

  return { mediaId, altText };
}

/**
 * Validates and normalizes a plugin media manifest payload (`{ cover, screenshots }`).
 */
export function normalizePluginMediaInput(rawMedia, basePath = "media") {
  if (!isPlainObject(rawMedia)) {
    return {
      ok: false,
      errors: [
        {
          path: basePath,
          code: "invalid_media_manifest",
          message: "media must be an object containing cover and/or screenshots.",
        },
      ],
    };
  }

  const issues = [];
  for (const key of Object.keys(rawMedia)) {
    if (key !== "cover" && key !== "screenshots") {
      issues.push({
        path: `${basePath}.${key}`,
        code: "unknown_field",
        params: { field: `${basePath}.${key}` },
        message: `Unknown media field "${key}".`,
      });
    }
  }

  const seenIds = new Set();
  let cover = null;
  if (rawMedia.cover !== undefined && rawMedia.cover !== null) {
    cover = validateMediaRef(rawMedia.cover, `${basePath}.cover`, seenIds, issues);
  }

  const screenshots = [];
  if (rawMedia.screenshots !== undefined) {
    if (!Array.isArray(rawMedia.screenshots)) {
      issues.push({
        path: `${basePath}.screenshots`,
        code: "invalid_media_screenshots",
        message: "media.screenshots must be an array.",
      });
    } else if (rawMedia.screenshots.length > MAX_SCREENSHOTS) {
      issues.push({
        path: `${basePath}.screenshots`,
        code: "too_many_screenshots",
        params: { max: MAX_SCREENSHOTS },
        message: `At most ${MAX_SCREENSHOTS} screenshots are allowed per plugin.`,
      });
    } else {
      for (let i = 0; i < rawMedia.screenshots.length; i += 1) {
        const normalized = validateMediaRef(
          rawMedia.screenshots[i],
          `${basePath}.screenshots[${i}]`,
          seenIds,
          issues,
        );
        if (normalized) {
          screenshots.push(normalized);
        }
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, errors: issues };
  }

  return {
    ok: true,
    media: {
      cover,
      screenshots,
    },
  };
}
