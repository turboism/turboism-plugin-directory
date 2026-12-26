/** Locale-aware URL helpers for shared Turboism brand navigation. */
export const BRAND_LOCALES = ["en", "zh", "ja", "ko"];
export const DEFAULT_BRAND_DOCS_HREF = "https://turboism.dev/docs";

export function normalizeBrandLocale(locale) {
  return BRAND_LOCALES.includes(locale) ? locale : "en";
}

export function resolveBrandDocsHref(locale = "en", baseHref = DEFAULT_BRAND_DOCS_HREF) {
  const safeLocale = normalizeBrandLocale(locale);
  const cleanBase = String(baseHref || DEFAULT_BRAND_DOCS_HREF).replace(/\/+$/, "");
  return `${cleanBase}/${safeLocale}`;
}

export function resolveBrandNavHref(key, href, locale = "en") {
  return key === "docs" ? resolveBrandDocsHref(locale, href) : href;
}
