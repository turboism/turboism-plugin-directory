// Generation-bound README extraction, hashing, and loading for official plugin JARs.
import {
  DEFAULT_MAX_DOC_CACHE_ENTRIES,
  createPluginDocLoader,
  extractArchiveDocs,
  writeGenerationDocs,
} from "./versioned-doc.mjs";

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

/** README file name per documentation locale, shared with the static README route. */
export const README_LOCALE_FILES = {
  en: "README.md",
  zh: "README_zh.md",
  ja: "README_ja.md",
  ko: "README_ko.md",
};

export const MAX_README_CACHE_ENTRIES = DEFAULT_MAX_DOC_CACHE_ENTRIES;

const readmeLoader = createPluginDocLoader({
  subdir: "readmes",
  localeFiles: README_LOCALE_FILES,
  maxCacheEntries: MAX_README_CACHE_ENTRIES,
});

/**
 * Safely extracts official README files (en, zh, ja, ko) from verified JAR or Python ZIP bytes.
 * Supports JAR META-INF/turboism/readme/ paths as well as Python ZIP root or single top-level folder paths.
 * Bounded read, traversal-safe, symlink-rejecting, supports stored (0) and deflate (8) compression.
 * @param {string|Buffer|Uint8Array|import("../zip/archive-reader.mjs").ParsedArchiveContext} jarPathOrBytes
 * @returns {Record<string, { locale: string, fileName: string, entryName: string, content: string, sha256: string, size: number }>}
 */
export function extractJarReadmes(jarPathOrBytes) {
  return extractArchiveDocs(jarPathOrBytes, {
    metaInfEntries: README_ENTRIES,
    rootFiles: ROOT_README_FILES,
    localeFiles: README_LOCALE_FILES,
    maxBytes: MAX_README_BYTES,
  });
}

/**
 * Extracts and stages READMEs into a generation directory, and creates readmes.json.
 * @param {string} genDir generation directory (e.g. public/api/v2/generations/00000002)
 * @param {Record<string, string>} manifest JAR manifest mapping `${pluginId}@${version}` -> jarPath
 */
export function writeGenerationReadmes(genDir, manifest) {
  return writeGenerationDocs(genDir, manifest, {
    subdir: "readmes",
    manifestFile: "readmes.json",
    format: "turboism.plugin.readmes",
    extract: extractJarReadmes,
    localeFiles: README_LOCALE_FILES,
    maxBytes: MAX_README_BYTES,
    docLabel: "README",
  });
}

/** Clears the in-memory plugin README cache for isolated unit tests. */
export function resetPluginReadmeCacheForTest() {
  readmeLoader.resetCacheForTest();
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
export function loadPluginReadmes(pluginId, version, options) {
  return readmeLoader.load(pluginId, version, options);
}
