// Browser-safe shared normalization, dirty-state detection, and validation helpers
// for plugin metadata editing across Publisher Console and POST /api/submissions/metadata.
import { OFFICIAL_CATEGORIES } from "../catalog-v2/categories.mjs";

export const METADATA_SUMMARY_LOCALES = Object.freeze(["en", "zh", "ja", "ko"]);
export const MAX_AUTHOR_DISPLAY_CODE_POINTS = 120;
export const MAX_SUMMARY_CODE_POINTS = 500;
export const MAX_HTTPS_URL_LENGTH = 2048;
export const MAX_TAGS = 12;
export const MIN_TOKEN_LENGTH = 2;
export const MAX_TOKEN_LENGTH = 32;

export const RE_KEBAB_TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const RE_TAG_SPLIT = /[,，\s]+/;
export const RE_WHITESPACE_RUN = /\s+/g;

const RE_CONTROL_OR_BIDI = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/u;

// Anti-impersonation tokens prohibited in reviewed-third-party author display nicknames.
const FORBIDDEN_AUTHOR_IMPERSONATION_PATTERNS = Object.freeze([
  /\bturboism\b/i,
  /turboism/i,
  /\blive2d\b/i,
  /live2d/i,
  /\bcubism\s*(?:inc|official|team|staff)\b/i,
  /\bofficial\b/i,
  /\bverified\b/i,
  /\badministrator\b/i,
  /官方/u,
  /公式/u,
  /공식/u,
]);

/**
 * Normalizes a localized summary string using the same NFC + whitespace rules as the server.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeSummaryText(raw) {
  return raw.normalize("NFC").replace(RE_WHITESPACE_RUN, " ").trim();
}

/**
 * Splits a raw tag string into trimmed lowercase non-empty tokens (preserving duplicates for count/format checks).
 * @param {string} rawTags
 * @returns {string[]}
 */
export function splitRawTagInput(rawTags) {
  if (typeof rawTags !== "string") return [];
  return rawTags
    .split(RE_TAG_SPLIT)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Splits and deduplicates tags in order, matching `normalizeMetadataEditInput`.
 * @param {string | string[]} rawTags
 * @returns {string[]}
 */
export function parseNormalizedTags(rawTags) {
  const tokens = Array.isArray(rawTags)
    ? rawTags
        .map((item) => (typeof item === "string" ? item.trim().toLowerCase() : ""))
        .filter(Boolean)
    : splitRawTagInput(rawTags);
  const seen = new Set();
  const result = [];
  for (const token of tokens) {
    if (!seen.has(token)) {
      seen.add(token);
      result.push(token);
    }
  }
  return result;
}

/**
 * Normalizes and validates a general public HTTPS URL (`1..2048` code points, non-empty host,
 * no embedded userinfo credentials, and no localhost/loopback/private-IP targets), matching
 * Desktop Client `PluginCatalogVerifier.requireHttpsUrl`.
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
export function normalizeCustomHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || [...trimmed].length > MAX_HTTPS_URL_LENGTH) {
    return null;
  }
  if (RE_CONTROL_OR_BIDI.test(trimmed)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || !parsed.hostname) {
    return null;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }
  const hostLower = parsed.hostname.toLowerCase();
  if (
    hostLower === "localhost" ||
    hostLower.endsWith(".localhost") ||
    hostLower === "127.0.0.1" ||
    hostLower === "0.0.0.0" ||
    hostLower === "[::1]" ||
    !hostLower.includes(".")
  ) {
    return null;
  }
  return parsed.toString();
}

/**
 * Validates a third-party author display nickname (`1..120` code points, NFKC-checked against
 * official impersonation terms like "Turboism", "Official", "Live2D", "官方", "公式", "공식").
 * @param {unknown} rawName
 * @returns {{ ok: true, name: string } | { ok: false, error: string, code: string, params?: Record<string, string | number> }}
 */
export function validateThirdPartyAuthorDisplayName(rawName) {
  if (typeof rawName !== "string") {
    return {
      ok: false,
      code: "author_required",
      error: "Author display name must be a string.",
    };
  }
  const normalizedWhitespace = rawName.normalize("NFC").replace(RE_WHITESPACE_RUN, " ").trim();
  const cpLen = [...normalizedWhitespace].length;
  if (cpLen < 1) {
    return {
      ok: false,
      code: "author_required",
      error: `Author display name must be between 1 and ${MAX_AUTHOR_DISPLAY_CODE_POINTS} characters.`,
    };
  }
  if (cpLen > MAX_AUTHOR_DISPLAY_CODE_POINTS) {
    return {
      ok: false,
      code: "author_too_long",
      params: { max: MAX_AUTHOR_DISPLAY_CODE_POINTS },
      error: `Author display name must be between 1 and ${MAX_AUTHOR_DISPLAY_CODE_POINTS} characters.`,
    };
  }
  if (RE_CONTROL_OR_BIDI.test(normalizedWhitespace)) {
    return {
      ok: false,
      code: "author_invalid_chars",
      error: "Author display name must not contain control or bidirectional override characters.",
    };
  }
  const nfkcCheck = normalizedWhitespace.normalize("NFKC");
  for (const pattern of FORBIDDEN_AUTHOR_IMPERSONATION_PATTERNS) {
    if (pattern.test(nfkcCheck)) {
      return {
        ok: false,
        code: "author_reserved_brand",
        error: `Author display name "${normalizedWhitespace}" contains reserved official or brand terminology.`,
      };
    }
  }
  return { ok: true, name: normalizedWhitespace };
}

/**
 * Builds the initial raw form state from an `AuthorCatalogedPlugin` snapshot.
 * @param {{ author?: string, category?: string, tags?: string[], repository?: string, support?: string, summary?: string, localizations?: Record<string, { name?: string, summary?: string }> } | null | undefined} plugin
 */
export function buildInitialMetadataFormValues(plugin) {
  return {
    author: plugin?.author ?? "",
    category: plugin?.category ?? "",
    tagsInput: Array.isArray(plugin?.tags) ? plugin.tags.join(", ") : "",
    homepageUrl: plugin?.repository ?? "",
    supportUrl: plugin?.support ?? "",
    summaries: {
      en: plugin?.summary ?? "",
      zh: plugin?.localizations?.["zh-Hans"]?.summary ?? "",
      ja: plugin?.localizations?.ja?.summary ?? "",
      ko: plugin?.localizations?.ko?.summary ?? "",
    },
  };
}

/**
 * Normalizes form values into a canonical comparable snapshot using the same rules
 * as `lib/submissions/metadata-edit.mjs`.
 * @param {{ author: string, category: string, tagsInput: string, homepageUrl: string, supportUrl: string, summaries: Record<"en" | "zh" | "ja" | "ko", string> }} values
 */
export function normalizeMetadataFormSnapshot(values) {
  return {
    author: normalizeSummaryText(values.author),
    category: values.category.trim(),
    tags: parseNormalizedTags(values.tagsInput),
    homepageUrl: normalizeCustomHttpsUrl(values.homepageUrl) ?? values.homepageUrl.trim(),
    supportUrl: normalizeCustomHttpsUrl(values.supportUrl) ?? values.supportUrl.trim(),
    summaries: {
      en: normalizeSummaryText(values.summaries.en),
      zh: normalizeSummaryText(values.summaries.zh),
      ja: normalizeSummaryText(values.summaries.ja),
      ko: normalizeSummaryText(values.summaries.ko),
    },
  };
}

/**
 * Returns true if current form values differ from the initial plugin snapshot after normalization.
 * @param {{ author: string, category: string, tagsInput: string, homepageUrl: string, supportUrl: string, summaries: Record<"en" | "zh" | "ja" | "ko", string> }} initialValues
 * @param {{ author: string, category: string, tagsInput: string, homepageUrl: string, supportUrl: string, summaries: Record<"en" | "zh" | "ja" | "ko", string> }} currentValues
 * @returns {boolean}
 */
export function isMetadataFormDirty(initialValues, currentValues) {
  const initial = normalizeMetadataFormSnapshot(initialValues);
  const current = normalizeMetadataFormSnapshot(currentValues);

  if (initial.author !== current.author) return true;
  if (initial.category !== current.category) return true;
  if (initial.homepageUrl !== current.homepageUrl) return true;
  if (initial.supportUrl !== current.supportUrl) return true;
  if (initial.tags.length !== current.tags.length) return true;
  for (let i = 0; i < initial.tags.length; i += 1) {
    if (initial.tags[i] !== current.tags[i]) return true;
  }
  for (const locale of METADATA_SUMMARY_LOCALES) {
    if (initial.summaries[locale] !== current.summaries[locale]) return true;
  }
  return false;
}

/**
 * Validates metadata editor form values client-side before sending a network request.
 * Emits structured issues matching `normalizeMetadataEditInput`.
 * @param {{ author: string, category: string, tagsInput: string, homepageUrl: string, supportUrl: string, summaries: Record<"en" | "zh" | "ja" | "ko", string> }} values
 * @returns {Array<{ path: string, code: string, params?: Record<string, string | number>, message: string }>}
 */
export function validateMetadataEditorForm(values) {
  const issues = [];

  const authorCheck = validateThirdPartyAuthorDisplayName(values.author);
  if (!authorCheck.ok) {
    issues.push({
      path: "author",
      code: authorCheck.code,
      ...(authorCheck.params ? { params: authorCheck.params } : {}),
      message: authorCheck.error,
    });
  }

  const cleanCategory = values.category.trim();
  if (!OFFICIAL_CATEGORIES.includes(cleanCategory)) {
    issues.push({
      path: "category",
      code: "invalid_category",
      message: `category must be one of the official categories: ${OFFICIAL_CATEGORIES.join(", ")}.`,
    });
  }

  const rawTokens = splitRawTagInput(values.tagsInput);
  if (rawTokens.length > MAX_TAGS) {
    issues.push({
      path: "tags",
      code: "tags_too_many",
      params: { max: MAX_TAGS },
      message: `tags must contain at most ${MAX_TAGS} items.`,
    });
  } else {
    for (let i = 0; i < rawTokens.length; i += 1) {
      const token = rawTokens[i];
      if (
        token.length < MIN_TOKEN_LENGTH ||
        token.length > MAX_TOKEN_LENGTH ||
        !RE_KEBAB_TOKEN.test(token)
      ) {
        issues.push({
          path: `tags[${i}]`,
          code: "invalid_tag_format",
          params: { tag: token, min: MIN_TOKEN_LENGTH, max: MAX_TOKEN_LENGTH },
          message: `tag "${token}" must be ${MIN_TOKEN_LENGTH}..${MAX_TOKEN_LENGTH} chars lowercase kebab-case.`,
        });
      }
    }
  }

  const trimmedHomepage = values.homepageUrl.trim();
  if (trimmedHomepage.length === 0) {
    issues.push({
      path: "homepageUrl",
      code: "url_required",
      message: "homepageUrl is required.",
    });
  } else if (normalizeCustomHttpsUrl(trimmedHomepage) === null) {
    issues.push({
      path: "homepageUrl",
      code: "invalid_https_url",
      message:
        "homepageUrl must be a valid public HTTPS URL without credentials or localhost hostnames.",
    });
  }

  const trimmedSupport = values.supportUrl.trim();
  if (trimmedSupport.length === 0) {
    issues.push({
      path: "supportUrl",
      code: "url_required",
      message: "supportUrl is required.",
    });
  } else if (normalizeCustomHttpsUrl(trimmedSupport) === null) {
    issues.push({
      path: "supportUrl",
      code: "invalid_https_url",
      message:
        "supportUrl must be a valid public HTTPS URL without credentials or localhost hostnames.",
    });
  }

  for (const locale of METADATA_SUMMARY_LOCALES) {
    const trimmedSummary = normalizeSummaryText(values.summaries[locale] ?? "");
    if ([...trimmedSummary].length > MAX_SUMMARY_CODE_POINTS) {
      issues.push({
        path: `summaryOverrides.${locale}`,
        code: "summary_too_long",
        params: { locale, max: MAX_SUMMARY_CODE_POINTS },
        message: `Summary must be at most ${MAX_SUMMARY_CODE_POINTS} characters.`,
      });
    } else if (locale === "en" && trimmedSummary.length === 0) {
      issues.push({
        path: "summaryOverrides.en",
        code: "summary_en_required",
        params: { locale: "en" },
        message: "English summary cannot be empty.",
      });
    }
  }

  return issues;
}
