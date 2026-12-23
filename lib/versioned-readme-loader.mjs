/** README file per documentation locale; mirrors the published generation layout. */
export const README_LOCALE_FILES = {
  en: "README.md",
  zh: "README_zh.md",
  ja: "README_ja.md",
  ko: "README_ko.md",
};

/** Maps a catalog locale onto the documentation locale used by README files. */
export function readmeLocaleOf(catalogLocale) {
  const normalized = String(catalogLocale ?? "")
    .trim()
    .toLowerCase();
  if (normalized.startsWith("zh")) return "zh";
  if (normalized.startsWith("ja")) return "ja";
  if (normalized.startsWith("ko")) return "ko";
  return "en";
}

/** Builds a stable cache key scoped by plugin README base path, version, and locale. */
export function buildReadmeCacheKey(readmeBasePath, version, locale) {
  return `${readmeBasePath}::${version}::${locale}`;
}

function isAbortError(error, signal) {
  if (signal?.aborted) return true;
  return Boolean(error && typeof error === "object" && error.name === "AbortError");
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
  if (signal?.aborted) {
    return { ok: false, aborted: true };
  }

  const targetLocale = readmeLocaleOf(locale);
  const candidates = targetLocale === "en" ? ["en"] : [targetLocale, "en"];

  for (const candidate of candidates) {
    if (signal?.aborted) {
      return { ok: false, aborted: true };
    }

    if (candidate === "en" && targetLocale !== "en" && typeof cachedEnglish === "string") {
      return {
        ok: true,
        aborted: false,
        readmes: { en: cachedEnglish },
        resolvedLocale: "en",
        englishContent: cachedEnglish,
      };
    }

    const fileName = README_LOCALE_FILES[candidate];
    if (!fileName) continue;

    try {
      const response = await fetchImpl(`${readmeBasePath}/${version}/${fileName}`, { signal });
      if (signal?.aborted) {
        return { ok: false, aborted: true };
      }
      if (!response.ok) continue;

      const text = await response.text();
      if (signal?.aborted) {
        return { ok: false, aborted: true };
      }

      return {
        ok: true,
        aborted: false,
        readmes: { [candidate]: text },
        resolvedLocale: candidate,
        englishContent: candidate === "en" ? text : null,
      };
    } catch (error) {
      if (isAbortError(error, signal)) {
        return { ok: false, aborted: true };
      }
      // Try the next documentation locale.
    }
  }

  if (signal?.aborted) {
    return { ok: false, aborted: true };
  }

  return { ok: false, aborted: false };
}
