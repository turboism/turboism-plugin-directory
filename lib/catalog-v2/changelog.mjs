// Generation-bound CHANGELOG extraction, hashing, and loading for plugin JARs, Python ZIPs, and submissions.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { MAX_ARTIFACT_SIZE, MAX_JAR_ENTRIES, defaultProductionDir } from "./catalog.mjs";
import { loadCurrentGenerationId, resolveGenerationDir } from "./storage.mjs";
import { resolveParsedArchiveContext } from "../zip/archive-reader.mjs";

export const MAX_CHANGELOG_BYTES = 64 * 1024; // 64 KiB cap per markdown file

const CHANGELOG_ENTRIES = {
  "META-INF/turboism/changelog/CHANGELOG.md": "en",
  "META-INF/turboism/changelog/CHANGELOG_zh.md": "zh",
  "META-INF/turboism/changelog/CHANGELOG.zh.md": "zh",
  "META-INF/turboism/changelog/CHANGELOG-zh.md": "zh",
  "META-INF/turboism/changelog/CHANGELOG_ja.md": "ja",
  "META-INF/turboism/changelog/CHANGELOG.ja.md": "ja",
  "META-INF/turboism/changelog/CHANGELOG-ja.md": "ja",
  "META-INF/turboism/changelog/CHANGELOG_ko.md": "ko",
  "META-INF/turboism/changelog/CHANGELOG.ko.md": "ko",
  "META-INF/turboism/changelog/CHANGELOG-ko.md": "ko",
};

const ROOT_CHANGELOG_FILES = {
  "CHANGELOG.md": "en",
  "CHANGELOG_zh.md": "zh",
  "CHANGELOG.zh.md": "zh",
  "CHANGELOG-zh.md": "zh",
  "CHANGELOG_ja.md": "ja",
  "CHANGELOG.ja.md": "ja",
  "CHANGELOG-ja.md": "ja",
  "CHANGELOG_ko.md": "ko",
  "CHANGELOG.ko.md": "ko",
  "CHANGELOG-ko.md": "ko",
};

/** Changelog file name per documentation locale, shared with the static changelog route. */
export const CHANGELOG_LOCALE_FILES = {
  en: "CHANGELOG.md",
  zh: "CHANGELOG_zh.md",
  ja: "CHANGELOG_ja.md",
  ko: "CHANGELOG_ko.md",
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
 * Safely extracts per-version CHANGELOG files (en, zh, ja, ko) from verified JAR or Python ZIP bytes.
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
 * Loads per-version changelogs attached to merged submission manifests under `submissionsDir`.
 * Returns a map keyed by `${pluginId}@${version}` -> `{ en?, zh?, ja?, ko? }`.
 * @param {string} submissionsDir
 * @returns {Record<string, Record<string, string>>}
 */
export function loadSubmissionChangelogs(submissionsDir) {
  const result = {};
  if (!submissionsDir || !existsSync(submissionsDir)) {
    return result;
  }
  const rootStat = lstatSync(submissionsDir);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return result;
  }

  const walk = (currentDir) => {
    const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      try {
        const raw = JSON.parse(readFileSync(fullPath, "utf8"));
        const pluginId = raw?.plugin?.id;
        const version = raw?.release?.version;
        const changelogs = raw?.changelogs;
        if (
          typeof pluginId !== "string" ||
          !pluginId ||
          typeof version !== "string" ||
          !version ||
          !changelogs ||
          typeof changelogs !== "object" ||
          Array.isArray(changelogs)
        ) {
          continue;
        }
        const bounded = {};
        for (const [locale, content] of Object.entries(changelogs)) {
          if (!(locale in CHANGELOG_LOCALE_FILES)) continue;
          if (typeof content !== "string" || content.trim().length === 0) continue;
          if (Buffer.byteLength(content, "utf8") > MAX_CHANGELOG_BYTES) continue;
          bounded[locale] = content;
        }
        if (Object.keys(bounded).length > 0) {
          result[`${pluginId}@${version}`] = bounded;
        }
      } catch {
        // Ignore unreadable or malformed submission files during best-effort sidecar scan.
      }
    }
  };

  walk(submissionsDir);
  return result;
}

/**
 * Extracts and stages per-version changelogs into a generation directory, and creates changelogs.json.
 * @param {string} genDir generation directory (e.g. public/api/v2/generations/00000002)
 * @param {Record<string, string>} manifest JAR/ZIP manifest mapping `${pluginId}@${version}` -> archivePath
 * @param {{ submissionChangelogs?: Record<string, Record<string, string>> }} [options]
 */
export function writeGenerationChangelogs(genDir, manifest, { submissionChangelogs = {} } = {}) {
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
    ...Object.keys(submissionChangelogs ?? {}),
  ]);

  for (const key of allKeys) {
    const [pluginId, version] = key.split("@");
    if (!pluginId || !version) continue;

    const jarPath = manifest?.[key];
    const extracted = jarPath ? extractJarChangelogs(jarPath) : {};

    const merged = { ...extracted };
    const submitted = submissionChangelogs?.[key];
    if (submitted && typeof submitted === "object" && !Array.isArray(submitted)) {
      for (const [locale, content] of Object.entries(submitted)) {
        const fileName = CHANGELOG_LOCALE_FILES[locale];
        if (!fileName || typeof content !== "string" || content.trim().length === 0) continue;
        const bytes = Buffer.from(content, "utf8");
        if (bytes.byteLength > MAX_CHANGELOG_BYTES) {
          throw new Error(
            `Submission changelog for ${key} (${locale}) exceeds ${MAX_CHANGELOG_BYTES} bytes`,
          );
        }
        merged[locale] = {
          locale,
          fileName,
          entryName: `submission:${fileName}`,
          content,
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

/**
 * Loads the raw CHANGELOG markdown files for a plugin version from the current generation.
 * @param {string} pluginId
 * @param {string} version
 * @param {{ dir?: string, generationId?: string }} options
 * @returns {Record<string, string>} map of locale to markdown string
 */
export function loadPluginChangelogs(
  pluginId,
  version,
  { dir = defaultProductionDir(), generationId = null } = {},
) {
  if (
    typeof pluginId !== "string" ||
    !pluginId ||
    pluginId.includes("/") ||
    pluginId.includes("\\") ||
    pluginId.includes("..") ||
    typeof version !== "string" ||
    !version ||
    version.includes("/") ||
    version.includes("\\") ||
    version.includes("..")
  ) {
    return {};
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

  const changelogsRoot = path.resolve(resolved.genDir, "changelogs");
  const pluginDir = path.resolve(changelogsRoot, pluginId, version);
  if (!pluginDir.startsWith(changelogsRoot + path.sep)) {
    return {};
  }
  const result = {};

  for (const [locale, fileName] of Object.entries(CHANGELOG_LOCALE_FILES)) {
    const filePath = path.join(pluginDir, fileName);
    try {
      result[locale] = readFileSync(filePath, "utf8");
    } catch {
      // Locale file absent, continue
    }
  }

  return result;
}
