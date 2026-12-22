// Generation-bound README extraction, hashing, and loading for official plugin JARs.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { MAX_ARTIFACT_SIZE, MAX_JAR_ENTRIES, defaultProductionDir } from "./catalog.mjs";
import { loadCurrentGeneration } from "./storage.mjs";
import {
  parseZipCentralDirectory,
  readBoundedArchiveBytes,
  readZipEntryBytes,
} from "../zip/archive-reader.mjs";

const MAX_README_BYTES = 1024 * 1024; // 1 MiB cap per markdown file

const README_ENTRIES = {
  "META-INF/turboism/readme/README.md": "en",
  "META-INF/turboism/readme/README_zh.md": "zh",
  "META-INF/turboism/readme/README_ja.md": "ja",
  "META-INF/turboism/readme/README_ko.md": "ko",
};

function sha256Hex(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

/**
 * Safely extracts official README files (en, zh, ja, ko) from verified JAR bytes.
 * Bounded read, traversal-safe, supports stored (0) and deflate (8) compression.
 * @param {string|Buffer|Uint8Array} jarPathOrBytes
 * @returns {Record<string, { locale: string, fileName: string, entryName: string, content: string, sha256: string, size: number }>}
 */
export function extractJarReadmes(jarPathOrBytes) {
  const bytes = readBoundedArchiveBytes(jarPathOrBytes, { maxBytes: MAX_ARTIFACT_SIZE });
  const { entries } = parseZipCentralDirectory(bytes, { maxEntries: MAX_JAR_ENTRIES });

  const result = {};

  for (const entry of entries) {
    const locale = README_ENTRIES[entry.name];
    if (locale === undefined) continue;

    const entryBytes = readZipEntryBytes(bytes, entry, { maxBytes: MAX_README_BYTES });
    const content = entryBytes.toString("utf8");
    const sha256 = sha256Hex(entryBytes);
    const fileName = path.basename(entry.name);

    result[locale] = {
      locale,
      fileName,
      entryName: entry.name,
      content,
      sha256,
      size: entryBytes.byteLength,
    };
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

/**
 * Loads the raw README markdown files for a plugin version from the current generation.
 * @param {string} pluginId
 * @param {string} version
 * @param {{ dir?: string, generationId?: string }} options
 * @returns {Record<string, string>} map of locale to markdown string
 */
export function loadPluginReadmes(pluginId, version, { dir = defaultProductionDir(), generationId = null } = {}) {
  let targetGen = generationId;
  if (!targetGen) {
    const loaded = loadCurrentGeneration(dir);
    if (!loaded.ok) return {};
    targetGen = loaded.generationId;
  }

  const pluginDir = path.join(dir, "generations", targetGen, "readmes", pluginId, version);
  const result = {};

  for (const [locale, fileName] of Object.entries(README_LOCALE_FILES)) {
    const filePath = path.join(pluginDir, fileName);
    try {
      result[locale] = readFileSync(filePath, "utf8");
    } catch {
      // Locale file absent, continue
    }
  }

  return result;
}
