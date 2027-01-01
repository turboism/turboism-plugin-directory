// Shared server-only LRU cache for sanitized plugin README and CHANGELOG HTML.
//
// Used by both SSR/ISR detail pages (app/[...slug]/page.tsx) and the on-demand
// HTTP endpoint (lib/versioned-doc-http.mjs) so immutable generation snapshots
// are parsed and sanitized at most once per (dir, generation, kind, pluginId,
// version, locale, idPrefix, repository, gitRef) tuple.
import path from "node:path";
import { defaultProductionDir } from "./catalog-v2/catalog.mjs";
import { resolveGenerationDir } from "./catalog-v2/storage.mjs";
import { renderSafeReadmeMarkdown } from "./readme-renderer.ts";

export const MAX_RENDERED_HTML_CACHE_ENTRIES = 256;

/** @type {Map<string, string>} */
const renderedHtmlCache = new Map();

/** Clears the shared rendered HTML LRU cache for isolated unit tests. */
export function resetRenderedDocCacheForTest() {
  renderedHtmlCache.clear();
}

/** Returns the current number of cached rendered HTML entries (for tests). */
export function getRenderedDocCacheSizeForTest() {
  return renderedHtmlCache.size;
}

/**
 * Resolves the canonical cache key for a single rendered plugin document.
 * @param {{
 *   dir?: string,
 *   generationId?: string | null,
 *   fallbackGenerationId?: string | null,
 *   kind: "readme" | "changelog",
 *   pluginId: string,
 *   version: string,
 *   locale: string,
 *   idPrefix?: string,
 *   repository?: string | null,
 *   gitRef?: string,
 * }} params
 * @returns {string}
 */
export function buildRenderedDocCacheKey({
  dir,
  generationId,
  fallbackGenerationId,
  kind,
  pluginId,
  version,
  locale,
  idPrefix,
  repository,
  gitRef,
}) {
  const resolvedDir = dir ?? defaultProductionDir();
  const normalizedDir = path.resolve(resolvedDir);
  const diskGeneration =
    typeof generationId === "string" && generationId.length > 0
      ? resolveGenerationDir(resolvedDir, generationId)
      : { ok: false };
  const resolvedGenKey = diskGeneration.ok
    ? diskGeneration.generationId
    : `fallback:${fallbackGenerationId ?? generationId ?? "current"}`;
  const normalizedPrefix = idPrefix || (kind === "readme" ? "readme-" : "changelog-");
  const normalizedRepo = repository ?? "";
  const normalizedGitRef = gitRef ?? "main";
  return `${normalizedDir}\0${resolvedGenKey}\0${kind}\0${pluginId}\0${version}\0${locale}\0${normalizedPrefix}\0${normalizedRepo}\0${normalizedGitRef}`;
}

function getCachedHtml(cacheKey) {
  const cached = renderedHtmlCache.get(cacheKey);
  if (cached === undefined) return undefined;
  renderedHtmlCache.delete(cacheKey);
  renderedHtmlCache.set(cacheKey, cached);
  return cached;
}

function setCachedHtml(cacheKey, html) {
  if (renderedHtmlCache.has(cacheKey)) {
    renderedHtmlCache.delete(cacheKey);
  } else if (renderedHtmlCache.size >= MAX_RENDERED_HTML_CACHE_ENTRIES) {
    const oldestKey = renderedHtmlCache.keys().next().value;
    if (oldestKey !== undefined) {
      renderedHtmlCache.delete(oldestKey);
    }
  }
  renderedHtmlCache.set(cacheKey, html);
}

/**
 * Renders a single localized Markdown document through the shared LRU cache.
 * @param {{
 *   markdown: string,
 *   dir?: string,
 *   generationId?: string | null,
 *   fallbackGenerationId?: string | null,
 *   kind: "readme" | "changelog",
 *   pluginId: string,
 *   version: string,
 *   locale: string,
 *   idPrefix?: string,
 *   repository?: string | null,
 *   gitRef?: string,
 *   renderMarkdown?: typeof renderSafeReadmeMarkdown,
 * }} params
 * @returns {string}
 */
export function renderCachedPluginDoc({
  markdown,
  dir,
  generationId,
  fallbackGenerationId,
  kind,
  pluginId,
  version,
  locale,
  idPrefix,
  repository,
  gitRef,
  renderMarkdown = renderSafeReadmeMarkdown,
}) {
  const normalizedPrefix = idPrefix || (kind === "readme" ? "readme-" : "changelog-");
  const cacheKey = buildRenderedDocCacheKey({
    dir,
    generationId,
    fallbackGenerationId,
    kind,
    pluginId,
    version,
    locale,
    idPrefix: normalizedPrefix,
    repository,
    gitRef,
  });

  const cached = getCachedHtml(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const html = renderMarkdown(markdown, repository ?? undefined, {
    gitRef,
    idPrefix: normalizedPrefix,
  });
  setCachedHtml(cacheKey, html);
  return html;
}

/**
 * Selects the default single locale entry from a localized raw Markdown map.
 * Prefers `"en"` (aligned with SSR LanguageProvider hydration default) and falls
 * back to the first non-empty locale when `"en"` is absent.
 * @param {Record<string, string> | null | undefined} docs
 * @returns {{ locale: string, markdown: string } | null}
 */
export function selectDefaultLocalizedDocEntry(docs) {
  if (!docs || typeof docs !== "object") return null;
  if (typeof docs.en === "string" && docs.en.trim().length > 0) {
    return { locale: "en", markdown: docs.en };
  }
  for (const [locale, markdown] of Object.entries(docs)) {
    if (typeof markdown === "string" && markdown.trim().length > 0) {
      return { locale, markdown };
    }
  }
  return null;
}

/**
 * Renders only the default single locale from a localized raw Markdown map
 * using the shared server-side rendered HTML LRU cache.
 * @param {{
 *   docs: Record<string, string> | null | undefined,
 *   dir?: string,
 *   generationId?: string | null,
 *   fallbackGenerationId?: string | null,
 *   kind: "readme" | "changelog",
 *   pluginId: string,
 *   version: string,
 *   idPrefix?: string,
 *   repository?: string | null,
 *   gitRef?: string,
 *   renderMarkdown?: typeof renderSafeReadmeMarkdown,
 * }} params
 * @returns {Record<string, string>}
 */
export function renderDefaultLocalizedDocCached({
  docs,
  dir,
  generationId,
  fallbackGenerationId,
  kind,
  pluginId,
  version,
  idPrefix,
  repository,
  gitRef,
  renderMarkdown = renderSafeReadmeMarkdown,
}) {
  const entry = selectDefaultLocalizedDocEntry(docs);
  if (!entry) return {};
  const html = renderCachedPluginDoc({
    markdown: entry.markdown,
    dir,
    generationId,
    fallbackGenerationId,
    kind,
    pluginId,
    version,
    locale: entry.locale,
    idPrefix,
    repository,
    gitRef,
    renderMarkdown,
  });
  return html ? { [entry.locale]: html } : {};
}
