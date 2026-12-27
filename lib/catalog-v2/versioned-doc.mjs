// Shared zero-dependency server-side helpers for generation-bound versioned
// plugin documents (README and CHANGELOG): archive extraction, generation
// staging, path-safe loading, and isolated bounded LRU caching.
import fs, { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { MAX_ARTIFACT_SIZE, MAX_JAR_ENTRIES, defaultProductionDir } from "./catalog.mjs";
import { loadCurrentGenerationId, resolveGenerationDir } from "./storage.mjs";
import { resolveParsedArchiveContext } from "../zip/archive-reader.mjs";

export const DEFAULT_MAX_DOC_CACHE_ENTRIES = 256;

export function resolvePythonZipPrefix(entries) {
  let wrappedManifestPrefix = null;
  const topLevelDirs = new Set();
  let hasRootFile = false;

  for (const entry of entries) {
    const { name } = entry;
    if (name === "plugin.json") {
      return "";
    }
    if (/^[^/]+\/plugin\.json$/.test(name) && !name.startsWith("__MACOSX/")) {
      const prefix = name.slice(0, name.indexOf("/") + 1);
      if (wrappedManifestPrefix === null) {
        wrappedManifestPrefix = prefix;
      }
    }
    if (name.startsWith("__MACOSX/") || name === "__MACOSX") {
      continue;
    }
    const slashIndex = name.indexOf("/");
    if (slashIndex === -1) {
      hasRootFile = true;
    } else {
      topLevelDirs.add(name.slice(0, slashIndex + 1));
    }
  }

  if (wrappedManifestPrefix !== null) {
    return wrappedManifestPrefix;
  }
  if (!hasRootFile && topLevelDirs.size === 1) {
    return [...topLevelDirs][0];
  }
  return "";
}

export function sha256Hex(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/**
 * Safely extracts localized markdown documents (en, zh, ja, ko) from a verified
 * JAR or Python ZIP archive. Prefers JAR `META-INF/turboism/...` entries over
 * root or single-top-level-folder entries.
 * @param {string|Buffer|Uint8Array|import("../zip/archive-reader.mjs").ParsedArchiveContext} jarPathOrBytes
 * @param {{
 *   metaInfEntries: Record<string, string>,
 *   rootFiles: Record<string, string>,
 *   localeFiles: Record<string, string>,
 *   maxBytes: number,
 * }} config
 * @returns {Record<string, { locale: string, fileName: string, entryName: string, content: string, sha256: string, size: number }>}
 */
export function extractArchiveDocs(
  jarPathOrBytes,
  { metaInfEntries, rootFiles, localeFiles, maxBytes },
) {
  const archive = resolveParsedArchiveContext(jarPathOrBytes, {
    maxBytes: MAX_ARTIFACT_SIZE,
    maxEntries: MAX_JAR_ENTRIES,
  });
  archive.ensureSafePathsAndNoSymlinks();
  const { entries } = archive;

  const rootPrefix = resolvePythonZipPrefix(entries);
  const result = {};
  const fromJarMetaInf = new Set();

  for (const entry of entries) {
    if (entry.name.endsWith("/")) continue;

    let locale = metaInfEntries[entry.name];
    let isMetaInf = locale !== undefined;

    if (!isMetaInf) {
      let relativeName = null;
      if (rootPrefix === "") {
        if (!entry.name.includes("/")) {
          relativeName = entry.name;
        }
      } else if (entry.name.startsWith(rootPrefix)) {
        const rest = entry.name.slice(rootPrefix.length);
        if (!rest.includes("/")) {
          relativeName = rest;
        }
      }
      if (relativeName !== null) {
        locale = rootFiles[relativeName];
      }
    }

    if (locale === undefined) continue;
    if (!isMetaInf && fromJarMetaInf.has(locale)) continue;

    const entryBytes = archive.readEntryBytes(entry, { maxBytes });
    const content = entryBytes.toString("utf8");
    const sha256 = sha256Hex(entryBytes);
    const fileName = localeFiles[locale] ?? path.posix.basename(entry.name);

    result[locale] = {
      locale,
      fileName,
      entryName: entry.name,
      content,
      sha256,
      size: entryBytes.byteLength,
    };
    if (isMetaInf) {
      fromJarMetaInf.add(locale);
    }
  }

  return result;
}

/**
 * Extracts and stages versioned localized documents into a generation directory
 * and writes its manifest JSON. Supports optional per-key markdown overrides
 * (such as submission-provided changelogs).
 * @param {string} genDir
 * @param {Record<string, string>} manifest
 * @param {{
 *   subdir: string,
 *   manifestFile: string,
 *   format: string,
 *   extract: (jarPathOrBytes: string|Buffer|Uint8Array) => Record<string, { locale: string, fileName: string, entryName: string, content: string, sha256: string, size: number }>,
 *   localeFiles: Record<string, string>,
 *   maxBytes: number,
 *   extraByKey?: Record<string, Record<string, string>>,
 *   docLabel?: string,
 * }} config
 */
export function writeGenerationDocs(
  genDir,
  manifest,
  {
    subdir,
    manifestFile,
    format,
    extract,
    localeFiles,
    maxBytes,
    extraByKey = {},
    docLabel = "Document",
  },
) {
  const docsBase = path.join(genDir, subdir);
  mkdirSync(docsBase, { recursive: true });

  const manifestDoc = {
    format,
    schemaVersion: 1,
    generationId: path.basename(genDir),
    plugins: {},
  };

  const allKeys = new Set([...Object.keys(manifest ?? {}), ...Object.keys(extraByKey ?? {})]);

  for (const key of allKeys) {
    const atIndex = key.lastIndexOf("@");
    if (atIndex <= 0 || atIndex === key.length - 1) continue;
    const pluginId = key.slice(0, atIndex);
    const version = key.slice(atIndex + 1);
    if (!pluginId || !version) continue;

    const archivePath = manifest?.[key];
    const extracted = archivePath ? extract(archivePath) : {};
    const merged = { ...extracted };

    const extra = extraByKey?.[key];
    if (extra && typeof extra === "object" && !Array.isArray(extra)) {
      for (const [locale, rawMarkdown] of Object.entries(extra)) {
        const fileName = localeFiles[locale];
        if (!fileName || typeof rawMarkdown !== "string") continue;
        if (rawMarkdown.trim().length === 0) continue;
        const bytes = Buffer.from(rawMarkdown, "utf8");
        if (bytes.byteLength > maxBytes) {
          throw new Error(
            `${docLabel} for ${key} (${locale}) exceeds ${maxBytes} bytes (${bytes.byteLength} bytes).`,
          );
        }
        merged[locale] = {
          locale,
          fileName,
          entryName: `submission:${fileName}`,
          content: rawMarkdown,
          sha256: sha256Hex(bytes),
          size: bytes.byteLength,
        };
      }
    }

    if (Object.keys(merged).length === 0) continue;

    const pluginDir = path.join(docsBase, pluginId, version);
    mkdirSync(pluginDir, { recursive: true });

    const pluginRecord = {};
    for (const [locale, item] of Object.entries(merged)) {
      const filePath = path.join(pluginDir, item.fileName);
      writeFileSync(filePath, item.content, "utf8");
      pluginRecord[locale] = {
        file: item.fileName,
        path: path.posix.join(subdir, pluginId, version, item.fileName),
        sha256: item.sha256,
        size: item.size,
      };
    }
    manifestDoc.plugins[key] = pluginRecord;
  }

  const manifestJsonPath = path.join(genDir, manifestFile);
  writeFileSync(manifestJsonPath, JSON.stringify(manifestDoc, null, 2) + "\n", "utf8");
  return manifestDoc;
}

/**
 * Creates a generation-aware, path-traversal-guarded, bounded-LRU plugin
 * document loader with its own isolated in-memory Map cache.
 * @param {{
 *   subdir: string,
 *   localeFiles: Record<string, string>,
 *   maxCacheEntries?: number,
 * }} config
 */
export function createPluginDocLoader({
  subdir,
  localeFiles,
  maxCacheEntries = DEFAULT_MAX_DOC_CACHE_ENTRIES,
}) {
  const cache = new Map();

  function makeCacheKey(normalizedDir, generationId, pluginId, version) {
    return `${normalizedDir}\0${generationId}\0${pluginId}\0${version}`;
  }

  function getCached(cacheKey) {
    const cached = cache.get(cacheKey);
    if (cached === undefined) return undefined;
    cache.delete(cacheKey);
    cache.set(cacheKey, cached);
    return { ...cached };
  }

  function setCached(cacheKey, value) {
    if (cache.has(cacheKey)) {
      cache.delete(cacheKey);
    } else if (cache.size >= maxCacheEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }
    cache.set(cacheKey, { ...value });
  }

  function resetCacheForTest() {
    cache.clear();
  }

  function load(pluginId, version, { dir = defaultProductionDir(), generationId = null } = {}) {
    if (typeof pluginId !== "string" || !pluginId || typeof version !== "string" || !version) {
      return {};
    }

    const normalizedDir = path.resolve(dir);

    if (typeof generationId === "string" && generationId.length > 0) {
      const directKey = makeCacheKey(normalizedDir, generationId, pluginId, version);
      const cached = getCached(directKey);
      if (cached !== undefined) {
        return cached;
      }
    }

    let resolved = null;
    if (typeof generationId === "string" && generationId.length > 0) {
      const candidate = resolveGenerationDir(dir, generationId);
      if (candidate.ok) {
        resolved = candidate;
      }
    }

    if (!resolved) {
      const current = loadCurrentGenerationId(dir);
      if (!current.ok) return {};
      resolved = current;
    }

    const cacheKey = makeCacheKey(normalizedDir, resolved.generationId, pluginId, version);
    const cached = getCached(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    const docsRoot = path.resolve(resolved.genDir, subdir);
    const pluginDir = path.resolve(docsRoot, pluginId, version);
    if (!pluginDir.startsWith(docsRoot + path.sep)) {
      return {};
    }

    const result = {};

    for (const [locale, fileName] of Object.entries(localeFiles)) {
      const filePath = path.join(pluginDir, fileName);
      try {
        result[locale] = fs.readFileSync(filePath, "utf8");
      } catch {
        // Locale file absent, continue
      }
    }

    setCached(cacheKey, result);
    return { ...result };
  }

  return {
    load,
    resetCacheForTest,
    maxCacheEntries,
  };
}
