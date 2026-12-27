// Generation-bound CHANGELOG extraction, hashing, and loading for plugin JARs, Python ZIPs,
// and submission PR changelog overrides.
import fs, { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { MAX_ARTIFACT_SIZE, MAX_JAR_ENTRIES, defaultProductionDir } from "./catalog.mjs";
import { loadCurrentGenerationId, resolveGenerationDir } from "./storage.mjs";
import { resolveParsedArchiveContext } from "../zip/archive-reader.mjs";

export const MAX_CHANGELOG_BYTES = 64 * 1024; // 64 KiB cap per markdown file

/** Changelog file name per documentation locale, shared with static generation output. */
export const CHANGELOG_LOCALE_FILES = Object.freeze({
  en: "CHANGELOG.md",
  zh: "CHANGELOG_zh.md",
  ja: "CHANGELOG_ja.md",
  ko: "CHANGELOG_ko.md",
});

const CHANGELOG_ENTRIES = Object.freeze({
  "META-INF/turboism/changelog/CHANGELOG.md": "en",
  "META-INF/turboism/changelog/CHANGELOG_zh.md": "zh",
  "META-INF/turboism/changelog/CHANGELOG_ja.md": "ja",
  "META-INF/turboism/changelog/CHANGELOG_ko.md": "ko",
});

const ROOT_CHANGELOG_FILES = Object.freeze({
  "CHANGELOG.md": "en",
  "CHANGELOG_zh.md": "zh",
  "CHANGELOG_ja.md": "ja",
  "CHANGELOG_ko.md": "ko",
});

function resolvePythonZipPrefix(entries) {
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

function sha256Hex(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/**
 * Safely extracts localized CHANGELOG files (en, zh, ja, ko) from verified JAR or Python ZIP bytes.
 * Supports JAR META-INF/turboism/changelog/ paths as well as Python ZIP root or single top-level folder paths.
 * Bounded read (64 KiB cap), traversal-safe, symlink-rejecting, supports stored (0) and deflate (8) compression.
 * @param {string|Buffer|Uint8Array|import("../zip/archive-reader.mjs").ParsedArchiveContext} jarPathOrBytes
 * @returns {Record<string, { locale: string, fileName: string, entryName: string, content: string, sha256: string, size: number }>}
 */
export function extractJarChangelogs(jarPathOrBytes) {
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

    let locale = CHANGELOG_ENTRIES[entry.name];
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
        locale = ROOT_CHANGELOG_FILES[relativeName];
      }
    }

    if (locale === undefined) continue;
    if (!isMetaInf && fromJarMetaInf.has(locale)) continue;

    const entryBytes = archive.readEntryBytes(entry, { maxBytes: MAX_CHANGELOG_BYTES });
    const content = entryBytes.toString("utf8");
    const sha256 = sha256Hex(entryBytes);
    const fileName = CHANGELOG_LOCALE_FILES[locale];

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
 * Extracts and stages versioned changelogs into a generation directory, and creates changelogs.json.
 * Optional submission-provided changelogs in `extraChangelogsByKey` (keyed by `${pluginId}@${version}`)
 * override or supplement archive-extracted entries for the matching locale, subject to MAX_CHANGELOG_BYTES.
 * @param {string} genDir generation directory (e.g. public/api/v2/generations/00000002)
 * @param {Record<string, string>} manifest JAR/ZIP manifest mapping `${pluginId}@${version}` -> archivePath
 * @param {Record<string, Record<string, string>>} [extraChangelogsByKey]
 */
export function writeGenerationChangelogs(genDir, manifest, extraChangelogsByKey = {}) {
  const changelogsBase = path.join(genDir, "changelogs");
  mkdirSync(changelogsBase, { recursive: true });

  const manifestDoc = {
    format: "turboism.plugin.changelogs",
    schemaVersion: 1,
    generationId: path.basename(genDir),
    plugins: {},
  };

  const allKeys = new Set([
    ...Object.keys(manifest ?? {}),
    ...Object.keys(extraChangelogsByKey ?? {}),
  ]);

  for (const key of allKeys) {
    const atIndex = key.lastIndexOf("@");
    if (atIndex <= 0 || atIndex === key.length - 1) continue;
    const pluginId = key.slice(0, atIndex);
    const version = key.slice(atIndex + 1);
    if (!pluginId || !version) continue;

    const archivePath = manifest?.[key];
    const extracted = archivePath ? extractJarChangelogs(archivePath) : {};
    const merged = { ...extracted };

    const extra = extraChangelogsByKey?.[key];
    if (extra && typeof extra === "object" && !Array.isArray(extra)) {
      for (const [locale, rawMarkdown] of Object.entries(extra)) {
        const fileName = CHANGELOG_LOCALE_FILES[locale];
        if (!fileName || typeof rawMarkdown !== "string") continue;
        if (rawMarkdown.trim().length === 0) continue;
        const bytes = Buffer.from(rawMarkdown, "utf8");
        if (bytes.byteLength > MAX_CHANGELOG_BYTES) {
          throw new Error(
            `Changelog for ${key} (${locale}) exceeds ${MAX_CHANGELOG_BYTES} bytes (${bytes.byteLength} bytes).`,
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

    const pluginDir = path.join(changelogsBase, pluginId, version);
    mkdirSync(pluginDir, { recursive: true });

    const pluginRecord = {};
    for (const [locale, item] of Object.entries(merged)) {
      const filePath = path.join(pluginDir, item.fileName);
      writeFileSync(filePath, item.content, "utf8");
      pluginRecord[locale] = {
        file: item.fileName,
        path: path.posix.join("changelogs", pluginId, version, item.fileName),
        sha256: item.sha256,
        size: item.size,
      };
    }
    manifestDoc.plugins[key] = pluginRecord;
  }

  const changelogsJsonPath = path.join(genDir, "changelogs.json");
  writeFileSync(changelogsJsonPath, JSON.stringify(manifestDoc, null, 2) + "\n", "utf8");
  return manifestDoc;
}

export const MAX_CHANGELOG_CACHE_ENTRIES = 256;

const pluginChangelogCache = new Map();

/** Clears the in-memory plugin changelog cache for isolated unit tests. */
export function resetPluginChangelogCacheForTest() {
  pluginChangelogCache.clear();
}

function makeChangelogCacheKey(normalizedDir, generationId, pluginId, version) {
  return `${normalizedDir}\0${generationId}\0${pluginId}\0${version}`;
}

function getCachedPluginChangelogs(cacheKey) {
  const cached = pluginChangelogCache.get(cacheKey);
  if (cached === undefined) return undefined;
  pluginChangelogCache.delete(cacheKey);
  pluginChangelogCache.set(cacheKey, cached);
  return { ...cached };
}

function setCachedPluginChangelogs(cacheKey, value) {
  if (pluginChangelogCache.has(cacheKey)) {
    pluginChangelogCache.delete(cacheKey);
  } else if (pluginChangelogCache.size >= MAX_CHANGELOG_CACHE_ENTRIES) {
    const oldestKey = pluginChangelogCache.keys().next().value;
    if (oldestKey !== undefined) {
      pluginChangelogCache.delete(oldestKey);
    }
  }
  pluginChangelogCache.set(cacheKey, { ...value });
}

/**
 * Loads the raw CHANGELOG markdown files for a plugin version from the requested
 * immutable generation directory, falling back to the local `current` pointer
 * when `generationId` is omitted or not present on local disk (for example,
 * when Neon Postgres is ahead of the bundled static build).
 * @param {string} pluginId
 * @param {string} version
 * @param {{ dir?: string, generationId?: string | null }} [options]
 * @returns {Record<string, string>} map of locale to markdown string
 */
export function loadPluginChangelogs(
  pluginId,
  version,
  { dir = defaultProductionDir(), generationId = null } = {},
) {
  if (typeof pluginId !== "string" || !pluginId || typeof version !== "string" || !version) {
    return {};
  }

  const normalizedDir = path.resolve(dir);

  if (typeof generationId === "string" && generationId.length > 0) {
    const directKey = makeChangelogCacheKey(normalizedDir, generationId, pluginId, version);
    const cached = getCachedPluginChangelogs(directKey);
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

  const cacheKey = makeChangelogCacheKey(normalizedDir, resolved.generationId, pluginId, version);
  const cached = getCachedPluginChangelogs(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const changelogsRoot = path.resolve(resolved.genDir, "changelogs");
  const pluginDir = path.resolve(changelogsRoot, pluginId, version);
  if (!pluginDir.startsWith(changelogsRoot + path.sep)) {
    return {};
  }

  const result = {};

  for (const [locale, fileName] of Object.entries(CHANGELOG_LOCALE_FILES)) {
    const filePath = path.join(pluginDir, fileName);
    try {
      result[locale] = fs.readFileSync(filePath, "utf8");
    } catch {
      // Locale file absent, continue
    }
  }

  setCachedPluginChangelogs(cacheKey, result);
  return { ...result };
}
