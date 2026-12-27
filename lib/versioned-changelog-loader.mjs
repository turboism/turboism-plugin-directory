import {
  buildVersionedDocCacheKey,
  docLocaleOf,
  loadVersionedDoc,
} from "./versioned-doc-loader.mjs";

/** Changelog file per documentation locale; mirrors the published generation layout. */
export const CHANGELOG_LOCALE_FILES = {
  en: "CHANGELOG.md",
  zh: "CHANGELOG_zh.md",
  ja: "CHANGELOG_ja.md",
  ko: "CHANGELOG_ko.md",
};

/** Maps a catalog locale onto the documentation locale used by CHANGELOG files. */
export function changelogLocaleOf(catalogLocale) {
  return docLocaleOf(catalogLocale);
}

/** Builds a stable cache key scoped by plugin changelog base path, version, and locale. */
export function buildChangelogCacheKey(changelogBasePath, version, locale) {
  return buildVersionedDocCacheKey(changelogBasePath, version, locale);
}

/**
 * Fetches localized CHANGELOG markdown for a plugin version with
 * AbortSignal cancellation, English fallback cache reuse, and 404 distinction.
 */
export async function loadVersionedChangelog({
  changelogBasePath,
  version,
  locale,
  signal,
  cachedEnglish,
  fetchImpl = fetch,
}) {
  const result = await loadVersionedDoc({
    basePath: changelogBasePath,
    version,
    locale,
    localeFiles: CHANGELOG_LOCALE_FILES,
    signal,
    cachedEnglish,
    fetchImpl,
  });

  if (result.ok) {
    return {
      ok: true,
      aborted: false,
      changelogs: result.docs,
      resolvedLocale: result.resolvedLocale,
      englishContent: result.englishContent,
    };
  }

  return { ok: false, aborted: result.aborted, notFound: result.notFound };
}
