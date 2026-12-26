/** Changelog file per documentation locale; mirrors the published generation layout. */
export const CHANGELOG_LOCALE_FILES = {
  en: "CHANGELOG.md",
  zh: "CHANGELOG_zh.md",
  ja: "CHANGELOG_ja.md",
  ko: "CHANGELOG_ko.md",
};

/** Maps a catalog locale onto the documentation locale used by changelog files. */
export function changelogLocaleOf(catalogLocale) {
  const normalized = String(catalogLocale ?? "")
    .trim()
    .toLowerCase();
  if (normalized.startsWith("zh")) return "zh";
  if (normalized.startsWith("ja")) return "ja";
  if (normalized.startsWith("ko")) return "ko";
  return "en";
}

/** Builds a stable cache key scoped by plugin changelog base path, version, and locale. */
export function buildChangelogCacheKey(changelogBasePath, version, locale) {
  return `${changelogBasePath}::${version}::${locale}`;
}

function isAbortError(error, signal) {
  if (signal?.aborted) return true;
  return Boolean(error && typeof error === "object" && error.name === "AbortError");
}

/**
 * Fetches localized CHANGELOG markdown for a plugin version with AbortSignal cancellation,
 * optional English fallback cache reuse, and 404 vs network/server error distinction.
 */
export async function loadVersionedChangelog({
  changelogBasePath,
  version,
  locale,
  signal,
  cachedEnglish,
  fetchImpl = fetch,
}) {
  if (signal?.aborted) {
    return { ok: false, aborted: true, notFound: false };
  }

  const targetLocale = changelogLocaleOf(locale);
  const candidates = targetLocale === "en" ? ["en"] : [targetLocale, "en"];
  let sawNonNotFoundError = false;

  for (const candidate of candidates) {
    if (signal?.aborted) {
      return { ok: false, aborted: true, notFound: false };
    }

    if (candidate === "en" && targetLocale !== "en" && typeof cachedEnglish === "string") {
      return {
        ok: true,
        aborted: false,
        notFound: false,
        changelogs: { en: cachedEnglish },
        resolvedLocale: "en",
        englishContent: cachedEnglish,
      };
    }

    const fileName = CHANGELOG_LOCALE_FILES[candidate];
    if (!fileName) continue;

    try {
      const response = await fetchImpl(`${changelogBasePath}/${version}/${fileName}`, { signal });
      if (signal?.aborted) {
        return { ok: false, aborted: true, notFound: false };
      }
      if (!response.ok) {
        if (response.status !== 404) {
          sawNonNotFoundError = true;
        }
        continue;
      }

      const text = await response.text();
      if (signal?.aborted) {
        return { ok: false, aborted: true, notFound: false };
      }

      return {
        ok: true,
        aborted: false,
        notFound: false,
        changelogs: { [candidate]: text },
        resolvedLocale: candidate,
        englishContent: candidate === "en" ? text : null,
      };
    } catch (error) {
      if (isAbortError(error, signal)) {
        return { ok: false, aborted: true, notFound: false };
      }
      sawNonNotFoundError = true;
      // Try the next documentation locale.
    }
  }

  if (signal?.aborted) {
    return { ok: false, aborted: true, notFound: false };
  }

  return { ok: false, aborted: false, notFound: !sawNonNotFoundError };
}
