/** Changelog file per documentation locale; mirrors the published generation layout. */
export const CHANGELOG_LOCALE_FILES = {
  en: "CHANGELOG.md",
  zh: "CHANGELOG_zh.md",
  ja: "CHANGELOG_ja.md",
  ko: "CHANGELOG_ko.md",
};

/** README file per documentation locale; mirrors the published generation layout. */
export const README_LOCALE_FILES = {
  en: "README.md",
  zh: "README_zh.md",
  ja: "README_ja.md",
  ko: "README_ko.md",
};

/** Maps a catalog locale onto the documentation locale used by versioned markdown files. */
export function docLocaleOf(catalogLocale) {
  const normalized = String(catalogLocale ?? "")
    .trim()
    .toLowerCase();
  if (normalized.startsWith("zh")) return "zh";
  if (normalized.startsWith("ja")) return "ja";
  if (normalized.startsWith("ko")) return "ko";
  return "en";
}

/** Builds a stable cache key scoped by document base path, version, and locale. */
export function buildVersionedDocCacheKey(basePath, version, locale) {
  return `${basePath}::${version}::${locale}`;
}

/** Builds the controlled server-rendered sanitized HTML endpoint URL. */
export function buildRenderedDocUrl({
  endpoint,
  kind,
  generationId,
  pluginId,
  version,
  locale,
  idPrefix,
}) {
  const params = new URLSearchParams({
    kind,
    generationId,
    pluginId,
    version,
    locale,
  });
  if (idPrefix) {
    params.set("idPrefix", idPrefix);
  }
  return `${endpoint}?${params.toString()}`;
}

export function isAbortError(error, signal) {
  if (signal?.aborted) return true;
  return Boolean(error && typeof error === "object" && error.name === "AbortError");
}

/**
 * Fetches localized documents (either static markdown files or server-rendered
 * sanitized HTML JSON) for a plugin version with AbortSignal cancellation,
 * English fallback cache reuse, and optional 404 tracking.
 */
export async function loadVersionedDoc({
  basePath,
  version,
  locale,
  localeFiles,
  buildUrl,
  responseFormat = "text",
  signal,
  cachedEnglish,
  fetchImpl = fetch,
}) {
  if (signal?.aborted) {
    return { ok: false, aborted: true, notFound: false };
  }

  const targetLocale = docLocaleOf(locale);
  const candidates = targetLocale === "en" ? ["en"] : [targetLocale, "en"];
  let allNotFound = true;

  for (const candidate of candidates) {
    if (signal?.aborted) {
      return { ok: false, aborted: true, notFound: false };
    }

    if (candidate === "en" && targetLocale !== "en" && typeof cachedEnglish === "string") {
      return {
        ok: true,
        aborted: false,
        docs: { en: cachedEnglish },
        resolvedLocale: "en",
        englishContent: cachedEnglish,
      };
    }

    let requestUrl = "";
    if (typeof buildUrl === "function") {
      requestUrl = buildUrl(candidate);
    } else {
      const fileName = localeFiles?.[candidate];
      if (!fileName) continue;
      requestUrl = `${basePath}/${version}/${fileName}`;
    }
    if (!requestUrl) continue;

    try {
      const response = await fetchImpl(requestUrl, { signal });
      if (signal?.aborted) {
        return { ok: false, aborted: true, notFound: false };
      }
      if (!response.ok) {
        if (response.status !== 404) {
          allNotFound = false;
        }
        continue;
      }

      let content = "";
      if (responseFormat === "rendered-json") {
        const payload = await response.json();
        if (signal?.aborted) {
          return { ok: false, aborted: true, notFound: false };
        }
        if (!payload || typeof payload.html !== "string") {
          allNotFound = false;
          continue;
        }
        content = payload.html;
      } else {
        content = await response.text();
        if (signal?.aborted) {
          return { ok: false, aborted: true, notFound: false };
        }
      }

      return {
        ok: true,
        aborted: false,
        docs: { [candidate]: content },
        resolvedLocale: candidate,
        englishContent: candidate === "en" ? content : null,
      };
    } catch (error) {
      if (isAbortError(error, signal)) {
        return { ok: false, aborted: true, notFound: false };
      }
      allNotFound = false;
      // Try the next documentation locale.
    }
  }

  if (signal?.aborted) {
    return { ok: false, aborted: true, notFound: false };
  }

  return { ok: false, aborted: false, notFound: allNotFound };
}

/**
 * Formats a localized polite live-region status message for versioned changelog
 * loading, completion, empty/not-found, and error states (WCAG 2.2 SC 4.1.3).
 */
export function formatChangelogLiveStatus(
  { status = "idle", hasContent = false, version = "" } = {},
  copy,
) {
  if (!copy) {
    return "";
  }
  switch (status) {
    case "loading":
      return copy.changelogLoading;
    case "error":
      return copy.changelogLoadFailed;
    case "not_found":
      return copy.changelogUnavailable;
    case "ready": {
      if (!hasContent) {
        return copy.changelogUnavailable;
      }
      const normalizedVersion = typeof version === "string" ? version.trim() : "";
      if (normalizedVersion && typeof copy.changelogLoaded === "string") {
        return copy.changelogLoaded.replace("{version}", normalizedVersion);
      }
      return copy.changelogTitle ?? "";
    }
    case "idle":
    default:
      return "";
  }
}
