// Server-only HTTP handler for rendering sanitized HTML of versioned plugin
// README and CHANGELOG documents from immutable generation snapshots.
//
// Security invariants:
// - Strictly validates kind, generationId, pluginId, version, locale, and idPrefix.
// - Never accepts raw Markdown, repositoryUrl, or gitRef from the client.
// - Verifies plugin visibility and release membership against the verified catalog.
// - Always renders through lib/readme-renderer.ts (renderSafeReadmeMarkdown).
// - Returns application/json with X-Content-Type-Options: nosniff so responses
//   cannot be sniffed or rendered directly as active HTML documents.
import path from "node:path";
import { defaultProductionDir } from "./catalog-v2/catalog.mjs";
import { loadPluginChangelogs } from "./catalog-v2/changelog.mjs";
import { CATALOG_CACHE_CONTROL, loadVerifiedCurrentGeneration } from "./catalog-v2/http.mjs";
import { loadPluginReadmes } from "./catalog-v2/readme.mjs";
import { isValidGenerationId, resolveGenerationDir } from "./catalog-v2/storage.mjs";
import {
  defaultOwnershipFile,
  defaultTrustedKeysFile,
  loadBundledOwnershipClaims,
} from "./catalog-v2/storage-files.mjs";
import { projectCatalogToDirectory } from "./directory-view.mjs";
import { deriveGitRefFromReleaseUrl, renderSafeReadmeMarkdown } from "./readme-renderer.ts";

export const IMMUTABLE_RENDERED_DOC_CACHE_CONTROL = "public, max-age=31536000, immutable";
export const NOT_FOUND_RENDERED_DOC_CACHE_CONTROL =
  "public, max-age=60, stale-while-revalidate=300";

const ALLOWED_KINDS = new Set(["readme", "changelog"]);
const ALLOWED_LOCALES = new Set(["en", "zh", "ja", "ko"]);
const SAFE_PLUGIN_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const SAFE_VERSION_PATTERN = /^[A-Za-z0-9._+-]{1,64}$/;

const MAX_RENDERED_HTML_CACHE_ENTRIES = 256;
const renderedHtmlCache = new Map();

/** Clears the in-memory rendered HTML LRU cache for isolated unit tests. */
export function resetRenderedDocCacheForTest() {
  renderedHtmlCache.clear();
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
 * Returns the canonical history-row anchor prefix for a given release version.
 * Must stay aligned with VersionHistoryChangelogRow.
 * @param {string} version
 */
export function buildHistoryChangelogIdPrefix(version) {
  return `history-changelog-${String(version).replace(/[^A-Za-z0-9_-]/g, "-")}-`;
}

function isSafeToken(value, pattern) {
  if (typeof value !== "string" || !pattern.test(value)) return false;
  if (value === "." || value === ".." || value.includes("..")) return false;
  return true;
}

function resolveAllowedIdPrefix(kind, version, rawIdPrefix) {
  if (rawIdPrefix === null || rawIdPrefix === "") {
    return kind === "readme" ? "readme-" : "changelog-";
  }
  if (kind === "readme") {
    return rawIdPrefix === "readme-" ? rawIdPrefix : null;
  }
  const allowedChangelogPrefixes = new Set([
    "changelog-",
    "changelog-recommended-",
    buildHistoryChangelogIdPrefix(version),
  ]);
  return allowedChangelogPrefixes.has(rawIdPrefix) ? rawIdPrefix : null;
}

function jsonResponse(body, { status, cacheControl, headOnly }) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
  };
  if (headOnly) {
    return new Response(null, { status, headers });
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function resolveBundledVisiblePluginRelease(pluginId, version, storage) {
  const dir = storage?.dir ?? defaultProductionDir();
  const trustedKeysFile = storage?.trustedKeysFile ?? defaultTrustedKeysFile();
  const ownershipFile = storage?.ownershipFile ?? defaultOwnershipFile();

  const verified = loadVerifiedCurrentGeneration(dir, trustedKeysFile);
  if (!verified.ok) return null;

  const claims = loadBundledOwnershipClaims(ownershipFile);
  const snapshot = projectCatalogToDirectory(verified.catalog, verified.generationId);
  const plugin = snapshot.plugins.find((entry) => entry.id === pluginId);
  if (!plugin) return null;
  if (claims[plugin.id]?.hidden === true) return null;
  const release = plugin.releases.find((entry) => entry.version === version);
  if (!release) return null;

  return {
    plugin,
    release,
    generationId: snapshot.generationId,
  };
}

/**
 * Serves sanitized HTML for a verified versioned plugin README or CHANGELOG.
 * @param {Request} request
 * @param {{
 *   dir?: string,
 *   trustedKeysFile?: string,
 *   ownershipFile?: string,
 *   resolveRelease?: (pluginId: string, version: string, storage?: object) => Promise<{ plugin: any, release: any, generationId: string } | null> | { plugin: any, release: any, generationId: string } | null,
 * }} [storage]
 * @param {boolean} [headOnly]
 * @returns {Promise<Response>}
 */
export async function serveRenderedVersionedDoc(request, storage = {}, headOnly = false) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return jsonResponse(
      { error: { code: "invalid_request", message: "Malformed request URL." } },
      { status: 400, cacheControl: "no-store", headOnly },
    );
  }

  const kind = url.searchParams.get("kind") ?? "";
  const generationId = url.searchParams.get("generationId") ?? "";
  const pluginId = url.searchParams.get("pluginId") ?? "";
  const version = url.searchParams.get("version") ?? "";
  const locale = url.searchParams.get("locale") ?? "";
  const rawIdPrefix = url.searchParams.get("idPrefix");

  if (!ALLOWED_KINDS.has(kind)) {
    return jsonResponse(
      { error: { code: "invalid_kind", message: "Invalid document kind." } },
      { status: 400, cacheControl: "no-store", headOnly },
    );
  }
  if (!isValidGenerationId(generationId)) {
    return jsonResponse(
      { error: { code: "invalid_generation", message: "Invalid generationId." } },
      { status: 400, cacheControl: "no-store", headOnly },
    );
  }
  if (!isSafeToken(pluginId, SAFE_PLUGIN_ID_PATTERN)) {
    return jsonResponse(
      { error: { code: "invalid_plugin_id", message: "Invalid pluginId." } },
      { status: 400, cacheControl: "no-store", headOnly },
    );
  }
  if (!isSafeToken(version, SAFE_VERSION_PATTERN)) {
    return jsonResponse(
      { error: { code: "invalid_version", message: "Invalid version." } },
      { status: 400, cacheControl: "no-store", headOnly },
    );
  }
  if (!ALLOWED_LOCALES.has(locale)) {
    return jsonResponse(
      { error: { code: "invalid_locale", message: "Invalid locale." } },
      { status: 400, cacheControl: "no-store", headOnly },
    );
  }

  const idPrefix = resolveAllowedIdPrefix(kind, version, rawIdPrefix);
  if (!idPrefix) {
    return jsonResponse(
      { error: { code: "invalid_id_prefix", message: "Invalid idPrefix." } },
      { status: 400, cacheControl: "no-store", headOnly },
    );
  }

  const dir = storage?.dir ?? defaultProductionDir();
  const resolveRelease = storage?.resolveRelease ?? resolveBundledVisiblePluginRelease;
  const resolved = await resolveRelease(pluginId, version, storage);
  if (!resolved) {
    return jsonResponse(
      { error: { code: "not_found", message: "Plugin release not found." } },
      { status: 404, cacheControl: NOT_FOUND_RENDERED_DOC_CACHE_CONTROL, headOnly },
    );
  }

  const { plugin, release } = resolved;
  const diskGeneration = resolveGenerationDir(dir, generationId);
  const docs =
    kind === "readme"
      ? loadPluginReadmes(pluginId, version, { dir, generationId })
      : loadPluginChangelogs(pluginId, version, { dir, generationId });

  if (!Object.hasOwn(docs, locale) || typeof docs[locale] !== "string") {
    return jsonResponse(
      { error: { code: "not_found", message: "Localized document not found." } },
      { status: 404, cacheControl: NOT_FOUND_RENDERED_DOC_CACHE_CONTROL, headOnly },
    );
  }

  const gitRef = deriveGitRefFromReleaseUrl(
    plugin.repository,
    release.releaseUrl,
    release.sourceRevision,
  );
  const normalizedDir = path.resolve(dir);
  const resolvedGenKey = diskGeneration.ok
    ? diskGeneration.generationId
    : `fallback:${resolved.generationId}`;
  const cacheKey = `${normalizedDir}\0${resolvedGenKey}\0${kind}\0${pluginId}\0${version}\0${locale}\0${idPrefix}\0${plugin.repository ?? ""}\0${gitRef}`;

  let html = getCachedHtml(cacheKey);
  if (html === undefined) {
    html = renderSafeReadmeMarkdown(docs[locale], plugin.repository, { gitRef, idPrefix });
    setCachedHtml(cacheKey, html);
  }

  const cacheControl = diskGeneration.ok
    ? IMMUTABLE_RENDERED_DOC_CACHE_CONTROL
    : CATALOG_CACHE_CONTROL;

  return jsonResponse({ html, locale }, { status: 200, cacheControl, headOnly });
}
