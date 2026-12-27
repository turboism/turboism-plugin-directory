import {
  buildVersionedDocCacheKey,
  docLocaleOf,
  loadVersionedDoc,
} from "./versioned-doc-loader.mjs";

/** README file per documentation locale; mirrors the published generation layout. */
export const README_LOCALE_FILES = {
  en: "README.md",
  zh: "README_zh.md",
  ja: "README_ja.md",
  ko: "README_ko.md",
};

/** Maps a catalog locale onto the documentation locale used by README files. */
export function readmeLocaleOf(catalogLocale) {
  return docLocaleOf(catalogLocale);
}

/** Builds a stable cache key scoped by plugin README base path, version, and locale. */
export function buildReadmeCacheKey(readmeBasePath, version, locale) {
  return buildVersionedDocCacheKey(readmeBasePath, version, locale);
}

/**
 * Fetches localized README markdown for a non-recommended plugin version with
 * AbortSignal cancellation and optional English fallback cache reuse.
 */
export async function loadVersionedReadme({
  readmeBasePath,
  version,
  locale,
  signal,
  cachedEnglish,
  fetchImpl = fetch,
}) {
  const result = await loadVersionedDoc({
    basePath: readmeBasePath,
    version,
    locale,
    localeFiles: README_LOCALE_FILES,
    signal,
    cachedEnglish,
    fetchImpl,
  });

  if (result.ok) {
    return {
      ok: true,
      aborted: false,
      readmes: result.docs,
      resolvedLocale: result.resolvedLocale,
      englishContent: result.englishContent,
    };
  }

  return { ok: false, aborted: result.aborted };
}
