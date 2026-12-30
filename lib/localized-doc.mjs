/**
 * Selects the appropriate localized document (README/CHANGELOG HTML or text)
 * for a given locale, falling back to English and then to any available locale.
 *
 * Intentionally dependency-free so client components can import it without
 * pulling in server-only Markdown or HTML sanitization libraries.
 *
 * @param {Record<string, string> | null | undefined} readmes
 * @param {string} locale
 * @returns {{ content: string; locale: string }}
 */
export function selectLocalizedReadme(readmes, locale) {
  if (!readmes) return { content: "", locale: "en" };

  const norm = String(locale ?? "")
    .trim()
    .toLowerCase();
  if (norm.startsWith("zh")) {
    if (readmes.zh) return { content: readmes.zh, locale: "zh" };
  } else if (norm.startsWith("ja")) {
    if (readmes.ja) return { content: readmes.ja, locale: "ja" };
  } else if (norm.startsWith("ko")) {
    if (readmes.ko) return { content: readmes.ko, locale: "ko" };
  }

  // Fallback to English
  if (readmes.en) return { content: readmes.en, locale: "en" };

  // If en is absent, return any available or empty
  const firstKey = Object.keys(readmes)[0];
  if (firstKey) return { content: readmes[firstKey], locale: firstKey };
  return { content: "", locale: "en" };
}
