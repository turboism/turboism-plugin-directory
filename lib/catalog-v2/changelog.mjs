// Generation-bound CHANGELOG extraction, hashing, and loading for plugin JARs, Python ZIPs,
// and submission PR changelog overrides.
import {
  DEFAULT_MAX_DOC_CACHE_ENTRIES,
  createPluginDocLoader,
  extractArchiveDocs,
  writeGenerationDocs,
} from "./versioned-doc.mjs";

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

export const MAX_CHANGELOG_CACHE_ENTRIES = DEFAULT_MAX_DOC_CACHE_ENTRIES;

const changelogLoader = createPluginDocLoader({
  subdir: "changelogs",
  localeFiles: CHANGELOG_LOCALE_FILES,
  maxCacheEntries: MAX_CHANGELOG_CACHE_ENTRIES,
});

/**
 * Safely extracts localized CHANGELOG files (en, zh, ja, ko) from verified JAR or Python ZIP bytes.
 * Supports JAR META-INF/turboism/changelog/ paths as well as Python ZIP root or single top-level folder paths.
 * Bounded read (64 KiB cap), traversal-safe, symlink-rejecting, supports stored (0) and deflate (8) compression.
 * @param {string|Buffer|Uint8Array|import("../zip/archive-reader.mjs").ParsedArchiveContext} jarPathOrBytes
 * @returns {Record<string, { locale: string, fileName: string, entryName: string, content: string, sha256: string, size: number }>}
 */
export function extractJarChangelogs(jarPathOrBytes) {
  return extractArchiveDocs(jarPathOrBytes, {
    metaInfEntries: CHANGELOG_ENTRIES,
    rootFiles: ROOT_CHANGELOG_FILES,
    localeFiles: CHANGELOG_LOCALE_FILES,
    maxBytes: MAX_CHANGELOG_BYTES,
  });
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
  return writeGenerationDocs(genDir, manifest, {
    subdir: "changelogs",
    manifestFile: "changelogs.json",
    format: "turboism.plugin.changelogs",
    extract: extractJarChangelogs,
    localeFiles: CHANGELOG_LOCALE_FILES,
    maxBytes: MAX_CHANGELOG_BYTES,
    extraByKey: extraChangelogsByKey,
    docLabel: "Changelog",
  });
}

/** Clears the in-memory plugin CHANGELOG cache for isolated unit tests. */
export function resetPluginChangelogCacheForTest() {
  changelogLoader.resetCacheForTest();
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
export function loadPluginChangelogs(pluginId, version, options) {
  return changelogLoader.load(pluginId, version, options);
}
