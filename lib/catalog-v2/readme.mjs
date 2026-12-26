// Generation-bound README extraction, hashing, and loading for official plugin JARs.
import fs, { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { MAX_ARTIFACT_SIZE, MAX_JAR_ENTRIES, defaultProductionDir } from "./catalog.mjs";
import { loadCurrentGenerationId, resolveGenerationDir } from "./storage.mjs";
import { resolveParsedArchiveContext } from "../zip/archive-reader.mjs";

const MAX_README_BYTES = 1024 * 1024; // 1 MiB cap per markdown file

const README_ENTRIES = {
  "META-INF/turboism/readme/README.md": "en",
  "META-INF/turboism/readme/README_zh.md": "zh",
  "META-INF/turboism/readme/README_ja.md": "ja",
  "META-INF/turboism/readme/README_ko.md": "ko",
};

const ROOT_README_FILES = {
  "README.md": "en",
  "README_zh.md": "zh",
  "README_ja.md": "ja",
  "README_ko.md": "ko",
};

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
 * Safely extracts official README files (en, zh, ja, ko) from verified JAR or Python ZIP bytes.
 * Supports JAR META-INF/turboism/readme/ paths as well as Python ZIP root or single top-level folder paths.
 * Bounded read, traversal-safe, symlink-rejecting, supports stored (0) and deflate (8) compression.
 * @param {string|Buffer|Uint8Array|import("../zip/archive-reader.mjs").ParsedArchiveContext} jarPathOrBytes
 * @returns {Record<string, { locale: string, fileName: string, entryName: string, content: string, sha256: string, size: number }>}
 */
export function extractJarReadmes(jarPathOrBytes) {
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

    let locale = README_ENTRIES[entry.name];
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
        locale = ROOT_README_FILES[relativeName];
      }
    }

    if (locale === undefined) continue;
    if (!isMetaInf && fromJarMetaInf.has(locale)) continue;

    const entryBytes = archive.readEntryBytes(entry, { maxBytes: MAX_README_BYTES });
    const content = entryBytes.toString("utf8");
    const sha256 = sha256Hex(entryBytes);
    const fileName = path.posix.basename(entry.name);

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
 * Extracts and stages READMEs into a generation directory, and creates readmes.json.
 * @param {string} genDir generation directory (e.g. public/api/v2/generations/00000002)
 * @param {Record<string, string>} manifest JAR manifest mapping `${pluginId}@${version}` -> jarPath
 */
export function writeGenerationReadmes(genDir, manifest) {
  const readmesBase = path.join(genDir, "readmes");
  mkdirSync(readmesBase, { recursive: true });

  const manifestDoc = {
    format: "turboism.plugin.readmes",
    schemaVersion: 1,
    generationId: path.basename(genDir),
    plugins: {},
  };

  for (const [key, jarPath] of Object.entries(manifest)) {
    const [pluginId, version] = key.split("@");
    if (!pluginId || !version) continue;

    const extracted = extractJarReadmes(jarPath);
    if (Object.keys(extracted).length === 0) continue;

    const pluginDir = path.join(readmesBase, pluginId, version);
    mkdirSync(pluginDir, { recursive: true });

    const pluginRecord = {};
    for (const [locale, item] of Object.entries(extracted)) {
      const filePath = path.join(pluginDir, item.fileName);
      writeFileSync(filePath, item.content, "utf8");
      pluginRecord[locale] = {
        file: item.fileName,
        path: path.posix.join("readmes", pluginId, version, item.fileName),
        sha256: item.sha256,
        size: item.size,
      };
    }
    manifestDoc.plugins[key] = pluginRecord;
  }

  const readmesJsonPath = path.join(genDir, "readmes.json");
  writeFileSync(readmesJsonPath, JSON.stringify(manifestDoc, null, 2) + "\n", "utf8");
  return manifestDoc;
}

/** README file name per documentation locale, shared with the static README route. */
export const README_LOCALE_FILES = {
  en: "README.md",
  zh: "README_zh.md",
  ja: "README_ja.md",
  ko: "README_ko.md",
};

export const MAX_README_CACHE_ENTRIES = 256;

const pluginReadmeCache = new Map();

/** Clears the in-memory plugin README cache for isolated unit tests. */
export function resetPluginReadmeCacheForTest() {
  pluginReadmeCache.clear();
}

function makeReadmeCacheKey(normalizedDir, generationId, pluginId, version) {
  return `${normalizedDir}\0${generationId}\0${pluginId}\0${version}`;
}

function getCachedPluginReadmes(cacheKey) {
  const cached = pluginReadmeCache.get(cacheKey);
  if (cached === undefined) return undefined;
  pluginReadmeCache.delete(cacheKey);
  pluginReadmeCache.set(cacheKey, cached);
  return { ...cached };
}

function setCachedPluginReadmes(cacheKey, value) {
  if (pluginReadmeCache.has(cacheKey)) {
    pluginReadmeCache.delete(cacheKey);
  } else if (pluginReadmeCache.size >= MAX_README_CACHE_ENTRIES) {
    const oldestKey = pluginReadmeCache.keys().next().value;
    if (oldestKey !== undefined) {
      pluginReadmeCache.delete(oldestKey);
    }
  }
  pluginReadmeCache.set(cacheKey, { ...value });
}

/**
 * Loads the raw README markdown files for a plugin version from the requested
 * immutable generation directory, falling back to the local `current` pointer
 * when `generationId` is omitted or not present on local disk (for example,
 * when Neon Postgres is ahead of the bundled static build).
 * @param {string} pluginId
 * @param {string} version
 * @param {{ dir?: string, generationId?: string | null }} [options]
 * @returns {Record<string, string>} map of locale to markdown string
 */
export function loadPluginReadmes(
  pluginId,
  version,
  { dir = defaultProductionDir(), generationId = null } = {},
) {
  if (typeof pluginId !== "string" || !pluginId || typeof version !== "string" || !version) {
    return {};
  }

  const normalizedDir = path.resolve(dir);

  if (typeof generationId === "string" && generationId.length > 0) {
    const directKey = makeReadmeCacheKey(normalizedDir, generationId, pluginId, version);
    const cached = getCachedPluginReadmes(directKey);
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

  const cacheKey = makeReadmeCacheKey(normalizedDir, resolved.generationId, pluginId, version);
  const cached = getCachedPluginReadmes(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const readmesRoot = path.resolve(resolved.genDir, "readmes");
  const pluginDir = path.resolve(readmesRoot, pluginId, version);
  if (!pluginDir.startsWith(readmesRoot + path.sep)) {
    return {};
  }

  const result = {};

  for (const [locale, fileName] of Object.entries(README_LOCALE_FILES)) {
    const filePath = path.join(pluginDir, fileName);
    try {
      result[locale] = fs.readFileSync(filePath, "utf8");
    } catch {
      // Locale file absent, continue
    }
  }

  setCachedPluginReadmes(cacheKey, result);
  return { ...result };
}
