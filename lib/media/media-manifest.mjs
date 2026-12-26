// Browser-safe shared media manifest types, constants, URL builders, and validators.
import { deploymentBasePath } from "../base-path.mjs";

export const MAX_SCREENSHOTS = 6;
export const MAX_TOTAL_MEDIA = 7; // 1 cover + 6 screenshots
export const MAX_ALT_TEXT_CODE_POINTS = 200;
export const MAX_MEDIA_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MiB
export const RE_MEDIA_ID = /^med_[a-f0-9]{24}$/;

const RE_CONTROL_OR_BIDI = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u;
const RE_WHITESPACE_RUN = /\s+/g;

/** Builds the canonical same-origin public URL for a hosted plugin media asset. */
export function buildMediaPublicUrl(mediaId) {
  const base = deploymentBasePath() || "/plugins";
  return `${base}/api/media/${encodeURIComponent(mediaId)}`;
}

/** Normalizes a media alt-text string using NFC normalization and whitespace collapsing. */
export function normalizeAltText(raw) {
  if (typeof raw !== "string") return "";
  return raw.normalize("NFC").replace(RE_WHITESPACE_RUN, " ").trim();
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateMediaItemInput(rawItem, path) {
  if (!isPlainObject(rawItem)) {
    return {
      ok: false,
      issue: {
        path,
        code: "invalid_media_item",
        message: `${path} must be an object with mediaId and optional altText.`,
      },
    };
  }
  const mediaId = typeof rawItem.mediaId === "string" ? rawItem.mediaId.trim() : "";
  if (!RE_MEDIA_ID.test(mediaId)) {
    return {
      ok: false,
      issue: {
        path: `${path}.mediaId`,
        code: "invalid_media_id",
        message: `${path}.mediaId must be a valid uploaded media identifier.`,
      },
    };
  }

  let altText = "";
  if (rawItem.altText !== undefined && rawItem.altText !== null) {
    if (typeof rawItem.altText !== "string") {
      return {
        ok: false,
        issue: {
          path: `${path}.altText`,
          code: "invalid_media_alt_text",
          message: `${path}.altText must be a string.`,
        },
      };
    }
    if (RE_CONTROL_OR_BIDI.test(rawItem.altText)) {
      return {
        ok: false,
        issue: {
          path: `${path}.altText`,
          code: "invalid_media_alt_text",
          message: `${path}.altText contains disallowed control characters.`,
        },
      };
    }
    altText = normalizeAltText(rawItem.altText);
    if ([...altText].length > MAX_ALT_TEXT_CODE_POINTS) {
      return {
        ok: false,
        issue: {
          path: `${path}.altText`,
          code: "media_alt_text_too_long",
          params: { max: MAX_ALT_TEXT_CODE_POINTS },
          message: `${path}.altText must be at most ${MAX_ALT_TEXT_CODE_POINTS} characters.`,
        },
      };
    }
  }

  return { ok: true, value: { mediaId, altText } };
}

/**
 * Validates and normalizes an incoming plugin media manifest payload:
 * `{ cover?: { mediaId, altText? } | null, screenshots?: Array<{ mediaId, altText? }> }`.
 */
export function normalizeMediaManifestInput(rawMedia) {
  if (!isPlainObject(rawMedia)) {
    return {
      ok: false,
      errors: [
        {
          path: "media",
          code: "invalid_media_manifest",
          message: "media must be an object containing cover and/or screenshots.",
        },
      ],
    };
  }

  const issues = [];
  let cover = null;
  const screenshots = [];

  if (rawMedia.cover !== undefined && rawMedia.cover !== null) {
    const check = validateMediaItemInput(rawMedia.cover, "media.cover");
    if (!check.ok) {
      issues.push(check.issue);
    } else {
      cover = check.value;
    }
  }

  if (rawMedia.screenshots !== undefined && rawMedia.screenshots !== null) {
    if (!Array.isArray(rawMedia.screenshots)) {
      issues.push({
        path: "media.screenshots",
        code: "invalid_media_screenshots",
        message: "media.screenshots must be an array.",
      });
    } else if (rawMedia.screenshots.length > MAX_SCREENSHOTS) {
      issues.push({
        path: "media.screenshots",
        code: "too_many_screenshots",
        params: { max: MAX_SCREENSHOTS },
        message: `At most ${MAX_SCREENSHOTS} screenshots are allowed per plugin.`,
      });
    } else {
      const seenScreenshotIds = new Set();
      for (let i = 0; i < rawMedia.screenshots.length; i += 1) {
        const check = validateMediaItemInput(rawMedia.screenshots[i], `media.screenshots[${i}]`);
        if (!check.ok) {
          issues.push(check.issue);
          continue;
        }
        if (seenScreenshotIds.has(check.value.mediaId)) {
          issues.push({
            path: `media.screenshots[${i}].mediaId`,
            code: "duplicate_media_id",
            message: `Duplicate screenshot mediaId "${check.value.mediaId}".`,
          });
          continue;
        }
        seenScreenshotIds.add(check.value.mediaId);
        screenshots.push(check.value);
      }
    }
  }

  if (cover && screenshots.some((item) => item.mediaId === cover.mediaId)) {
    issues.push({
      path: "media.cover.mediaId",
      code: "duplicate_media_id",
      message: "Cover image and screenshots must use distinct media uploads.",
    });
  }

  const totalCount = (cover ? 1 : 0) + screenshots.length;
  if (totalCount > MAX_TOTAL_MEDIA) {
    issues.push({
      path: "media",
      code: "too_many_media_items",
      params: { max: MAX_TOTAL_MEDIA },
      message: `Total media items must not exceed ${MAX_TOTAL_MEDIA}.`,
    });
  }

  if (issues.length > 0) {
    return { ok: false, errors: issues };
  }

  return { ok: true, value: { cover, screenshots } };
}

/** Compares two media manifests (cover + ordered screenshots & altText) for form dirty detection. */
export function isMediaManifestEqual(a, b) {
  const coverA = a?.cover ?? null;
  const coverB = b?.cover ?? null;
  if ((coverA === null) !== (coverB === null)) return false;
  if (
    coverA &&
    coverB &&
    (coverA.mediaId !== coverB.mediaId ||
      normalizeAltText(coverA.altText) !== normalizeAltText(coverB.altText))
  ) {
    return false;
  }
  const shotsA = Array.isArray(a?.screenshots) ? a.screenshots : [];
  const shotsB = Array.isArray(b?.screenshots) ? b.screenshots : [];
  if (shotsA.length !== shotsB.length) return false;
  for (let i = 0; i < shotsA.length; i += 1) {
    if (
      shotsA[i].mediaId !== shotsB[i].mediaId ||
      normalizeAltText(shotsA[i].altText) !== normalizeAltText(shotsB[i].altText)
    ) {
      return false;
    }
  }
  return true;
}

/** Creates an empty PluginMediaManifest object. */
export function createEmptyMediaManifest() {
  return { cover: null, screenshots: [] };
}
