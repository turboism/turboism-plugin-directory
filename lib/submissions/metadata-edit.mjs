// Validation and pure catalog patch helpers for author-initiated plugin metadata edits.
import {
  MAX_TAGS,
  MAX_TOKEN_LENGTH,
  MIN_TOKEN_LENGTH,
  OFFICIAL_CATEGORIES,
  stringifyCanonical,
  validateCatalogBytes,
} from "../catalog-v2/catalog.mjs";
import {
  MAX_SUMMARY_CODE_POINTS,
  RE_KEBAB_TOKEN,
  RE_TAG_SPLIT,
  normalizeCustomHttpsUrl,
  normalizeSummaryText,
  validateThirdPartyAuthorDisplayName,
} from "./metadata-form.mjs";
import { normalizeMediaManifestInput } from "../media/media-manifest.mjs";

const ALLOWED_REQUEST_KEYS = Object.freeze([
  "pluginId",
  "author",
  "authorOverride",
  "homepageUrl",
  "supportUrl",
  "category",
  "tags",
  "summaryOverrides",
  "media",
]);

const ALLOWED_SUMMARY_LOCALES = Object.freeze(["en", "zh", "zh-Hans", "zh-Hant", "ja", "ko"]);
const CANONICAL_LOCALIZATION_KEYS = Object.freeze(["zh-Hans", "zh-Hant", "ja", "ko"]);

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates and normalizes an author's plugin metadata edit request payload.
 * @param {unknown} rawBody
 * @returns {{ ok: true, pluginId: string, metadata: { author?: string, homepageUrl?: string, supportUrl?: string, category?: string, tags?: string[], summaryOverrides?: Record<string, string> } } | { ok: false, errors: Array<{ path: string, message: string, code?: string, params?: Record<string, string | number> }> }}
 */
export function normalizeMetadataEditInput(rawBody) {
  if (!isPlainObject(rawBody)) {
    return {
      ok: false,
      errors: [
        {
          path: "body",
          code: "invalid_body",
          message: "Request body must be a JSON object.",
        },
      ],
    };
  }

  const issues = [];
  for (const key of Object.keys(rawBody)) {
    if (!ALLOWED_REQUEST_KEYS.includes(key)) {
      issues.push({
        path: key,
        code: "unknown_field",
        params: { field: key },
        message: `Unknown metadata field "${key}".`,
      });
    }
  }

  const pluginId = typeof rawBody.pluginId === "string" ? rawBody.pluginId.trim() : "";
  if (!pluginId) {
    issues.push({
      path: "pluginId",
      code: "plugin_id_required",
      message: "Field pluginId must be a non-empty string.",
    });
  }

  const metadata = {};

  const rawAuthor = rawBody.author !== undefined ? rawBody.author : rawBody.authorOverride;
  if (rawAuthor !== undefined) {
    const authorCheck = validateThirdPartyAuthorDisplayName(rawAuthor);
    if (!authorCheck.ok) {
      issues.push({
        path: "author",
        code: authorCheck.code,
        ...(authorCheck.params ? { params: authorCheck.params } : {}),
        message: authorCheck.error,
      });
    } else {
      metadata.author = authorCheck.name;
    }
  }

  if (rawBody.homepageUrl !== undefined) {
    const cleanHomepage = normalizeCustomHttpsUrl(rawBody.homepageUrl);
    if (cleanHomepage === null) {
      const isBlank =
        typeof rawBody.homepageUrl !== "string" || rawBody.homepageUrl.trim().length === 0;
      issues.push({
        path: "homepageUrl",
        code: isBlank ? "url_required" : "invalid_https_url",
        message:
          "homepageUrl must be a valid public HTTPS URL without credentials or localhost hostnames.",
      });
    } else {
      metadata.homepageUrl = cleanHomepage;
    }
  }

  if (rawBody.supportUrl !== undefined) {
    const cleanSupport = normalizeCustomHttpsUrl(rawBody.supportUrl);
    if (cleanSupport === null) {
      const isBlank =
        typeof rawBody.supportUrl !== "string" || rawBody.supportUrl.trim().length === 0;
      issues.push({
        path: "supportUrl",
        code: isBlank ? "url_required" : "invalid_https_url",
        message:
          "supportUrl must be a valid public HTTPS URL without credentials or localhost hostnames.",
      });
    } else {
      metadata.supportUrl = cleanSupport;
    }
  }

  if (rawBody.category !== undefined) {
    const cleanCategory = typeof rawBody.category === "string" ? rawBody.category.trim() : "";
    if (!OFFICIAL_CATEGORIES.includes(cleanCategory)) {
      issues.push({
        path: "category",
        code: "invalid_category",
        message: `category must be one of the official categories: ${OFFICIAL_CATEGORIES.join(", ")}.`,
      });
    } else {
      metadata.category = cleanCategory;
    }
  }

  if (rawBody.tags !== undefined) {
    let rawTagList = null;
    if (Array.isArray(rawBody.tags)) {
      rawTagList = rawBody.tags;
    } else if (typeof rawBody.tags === "string") {
      rawTagList = rawBody.tags
        .split(RE_TAG_SPLIT)
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean);
    } else {
      issues.push({
        path: "tags",
        code: "invalid_tags_type",
        message: "tags must be an array or comma-separated string of lowercase kebab-case tokens.",
      });
    }

    if (rawTagList !== null) {
      if (rawTagList.length > MAX_TAGS) {
        issues.push({
          path: "tags",
          code: "tags_too_many",
          params: { max: MAX_TAGS },
          message: `tags must contain at most ${MAX_TAGS} items.`,
        });
      } else {
        const seenTags = new Set();
        const validTags = [];
        for (let i = 0; i < rawTagList.length; i += 1) {
          const token = typeof rawTagList[i] === "string" ? rawTagList[i].trim().toLowerCase() : "";
          if (
            token.length < MIN_TOKEN_LENGTH ||
            token.length > MAX_TOKEN_LENGTH ||
            !RE_KEBAB_TOKEN.test(token)
          ) {
            issues.push({
              path: `tags[${i}]`,
              code: "invalid_tag_format",
              params: {
                tag: String(rawTagList[i] ?? ""),
                min: MIN_TOKEN_LENGTH,
                max: MAX_TOKEN_LENGTH,
              },
              message: `tag "${rawTagList[i]}" must be ${MIN_TOKEN_LENGTH}..${MAX_TOKEN_LENGTH} chars lowercase kebab-case.`,
            });
            continue;
          }
          if (!seenTags.has(token)) {
            seenTags.add(token);
            validTags.push(token);
          }
        }
        metadata.tags = validTags;
      }
    }
  }

  if (rawBody.summaryOverrides !== undefined) {
    if (!isPlainObject(rawBody.summaryOverrides)) {
      issues.push({
        path: "summaryOverrides",
        code: "invalid_summary_overrides",
        message: "summaryOverrides must be an object keyed by locale.",
      });
    } else {
      const summaryMap = {};
      for (const [rawLocale, rawSummary] of Object.entries(rawBody.summaryOverrides)) {
        if (!ALLOWED_SUMMARY_LOCALES.includes(rawLocale)) {
          issues.push({
            path: `summaryOverrides.${rawLocale}`,
            code: "unsupported_summary_locale",
            params: { locale: rawLocale },
            message: `Unsupported summary locale "${rawLocale}".`,
          });
          continue;
        }
        if (typeof rawSummary !== "string") {
          issues.push({
            path: `summaryOverrides.${rawLocale}`,
            code: "invalid_summary_type",
            params: { locale: rawLocale },
            message: "Summary value must be a string.",
          });
          continue;
        }
        const trimmed = normalizeSummaryText(rawSummary);
        if ([...trimmed].length > MAX_SUMMARY_CODE_POINTS) {
          issues.push({
            path: `summaryOverrides.${rawLocale}`,
            code: "summary_too_long",
            params: { locale: rawLocale, max: MAX_SUMMARY_CODE_POINTS },
            message: `Summary must be at most ${MAX_SUMMARY_CODE_POINTS} characters.`,
          });
          continue;
        }
        if (rawLocale === "en" && trimmed.length === 0) {
          issues.push({
            path: "summaryOverrides.en",
            code: "summary_en_required",
            params: { locale: "en" },
            message: "English summary cannot be empty.",
          });
          continue;
        }
        const targetLocale = rawLocale === "zh" ? "zh-Hans" : rawLocale;
        summaryMap[targetLocale] = trimmed;
      }
      if (Object.keys(summaryMap).length > 0) {
        metadata.summaryOverrides = summaryMap;
      }
    }
  }

  if (rawBody.media !== undefined) {
    const mediaCheck = normalizeMediaManifestInput(rawBody.media);
    if (!mediaCheck.ok) {
      issues.push(...mediaCheck.errors);
    } else {
      metadata.media = mediaCheck.value;
    }
  }

  if (Object.keys(metadata).length === 0 && issues.length === 0) {
    issues.push({
      path: "body",
      code: "no_editable_fields",
      message: "At least one editable metadata field must be provided.",
    });
  }

  return issues.length > 0 ? { ok: false, errors: issues } : { ok: true, pluginId, metadata };
}

/**
 * Extracts editable basic metadata fields from a Catalog v2 plugin entry.
 * @param {object} plugin
 * @returns {{ author: string, repository: string, support: string, summary: string, category: string, tags: string[], localizations: Record<string, { name: string, summary: string }> }}
 */
export function extractEditablePluginMetadata(plugin) {
  const releases = Array.isArray(plugin?.releases) ? plugin.releases : [];
  const latestRelease = releases.length > 0 ? releases[releases.length - 1] : null;
  const localizations = {};
  for (const locale of CANONICAL_LOCALIZATION_KEYS) {
    const loc = plugin?.localizations?.[locale];
    if (loc && typeof loc.name === "string" && typeof loc.summary === "string") {
      localizations[locale] = { name: loc.name, summary: loc.summary };
    }
  }
  return {
    author: typeof plugin?.author === "string" ? plugin.author : "",
    repository: typeof plugin?.repository === "string" ? plugin.repository : "",
    support: typeof plugin?.support === "string" ? plugin.support : "",
    summary: typeof plugin?.summary === "string" ? plugin.summary : "",
    category: typeof latestRelease?.category === "string" ? latestRelease.category : "",
    tags: Array.isArray(latestRelease?.tags) ? [...latestRelease.tags] : [],
    localizations,
  };
}

/**
 * Applies validated author metadata edits to a cloned Catalog v2 object without side effects.
 * @param {object} catalog
 * @param {string} pluginId
 * @param {{ author?: string, homepageUrl?: string, supportUrl?: string, category?: string, tags?: string[], summaryOverrides?: Record<string, string> }} metadata
 * @param {{ validate?: boolean }} [options]
 * @returns {{ ok: true, changed: boolean, catalog: object, plugin: object } | { ok: false, code: string, message: string }}
 */
export function applyPluginMetadataToCatalog(catalog, pluginId, metadata, options = {}) {
  const shouldValidate = options?.validate !== false;
  const nextCatalog = structuredClone(catalog);
  const plugin = (nextCatalog?.plugins ?? []).find((item) => item && item.id === pluginId);
  if (!plugin) {
    return {
      ok: false,
      code: "plugin_not_found",
      message: `Plugin "${pluginId}" was not found in the catalog.`,
    };
  }

  const beforeSnapshot = JSON.stringify(plugin);

  if (metadata.author !== undefined) {
    plugin.author = metadata.author;
  }
  if (metadata.homepageUrl !== undefined) {
    plugin.repository = metadata.homepageUrl;
  }
  if (metadata.supportUrl !== undefined) {
    plugin.support = metadata.supportUrl;
  }

  if (metadata.summaryOverrides !== undefined) {
    if (
      typeof metadata.summaryOverrides.en === "string" &&
      metadata.summaryOverrides.en.length > 0
    ) {
      plugin.summary = metadata.summaryOverrides.en;
    }

    const existingLocs = isPlainObject(plugin.localizations) ? { ...plugin.localizations } : {};
    for (const locale of CANONICAL_LOCALIZATION_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(metadata.summaryOverrides, locale)) {
        continue;
      }
      const nextSummary = metadata.summaryOverrides[locale];
      const existing = isPlainObject(existingLocs[locale]) ? existingLocs[locale] : null;
      if (nextSummary === "") {
        if (existing && typeof existing.name === "string" && existing.name !== plugin.name) {
          existingLocs[locale] = { name: existing.name, summary: plugin.summary };
        } else {
          delete existingLocs[locale];
        }
      } else {
        existingLocs[locale] = {
          name:
            existing && typeof existing.name === "string" && existing.name
              ? existing.name
              : plugin.name,
          summary: nextSummary,
        };
      }
    }

    const orderedLocalizations = {};
    for (const locale of CANONICAL_LOCALIZATION_KEYS) {
      if (existingLocs[locale] !== undefined) {
        orderedLocalizations[locale] = existingLocs[locale];
      }
    }
    plugin.localizations = orderedLocalizations;
  }

  if (metadata.category !== undefined || metadata.tags !== undefined) {
    for (const release of plugin.releases ?? []) {
      if (metadata.category !== undefined) {
        release.category = metadata.category;
      }
      if (metadata.tags !== undefined) {
        release.tags = [...metadata.tags];
      }
    }
  }

  const afterSnapshot = JSON.stringify(plugin);
  const changed = beforeSnapshot !== afterSnapshot;

  if (changed && shouldValidate) {
    const canonicalBytes = Buffer.from(stringifyCanonical(nextCatalog, "catalog"), "utf8");
    const validated = validateCatalogBytes(canonicalBytes);
    if (!validated.ok) {
      const detail = validated.errors.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
      return {
        ok: false,
        code: "invalid_metadata_request",
        message: `Updated catalog failed schema validation: ${detail}`,
      };
    }
  }

  return {
    ok: true,
    changed,
    catalog: nextCatalog,
    plugin,
  };
}
