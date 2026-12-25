// Strict third-party plugin JAR preflight, descriptor/sidecar alignment,
// localization/README extraction, custom nickname/URL override persistence,
// and normalized SubmissionManifest generation.
import {
  ZIP_EOCD_SIZE,
  ZIP_ERROR_CODES,
  ZipArchiveError,
  isParsedArchiveContext,
  isSymlinkEntry,
  readBoundedArchiveBytes,
  readZipEntryBytes,
  resolveParsedArchiveContext,
} from "../zip/archive-reader.mjs";
import {
  MAX_ARTIFACT_SIZE,
  MAX_DESCRIPTOR_BYTES,
  MAX_JAR_ENTRIES,
  OFFICIAL_CATEGORIES,
  compareVersions,
  decodeUtf8Fatal,
  parseStrictJsonBytes,
  parseStrictVersion,
  parseVersionRange,
  sha256Hex,
  validateParsedCatalog,
} from "../catalog-v2/catalog.mjs";
import { extractJarReadmes } from "../catalog-v2/readme.mjs";
import { scanJarBytecode } from "./bytecode-scan.mjs";
import { scanPythonZip } from "./python-ast-scan.mjs";
import {
  isReservedOrRetiredPluginId,
  normalizeCustomHttpsUrl,
  normalizeGitHubRepositoryUrl,
  validatePluginNamespaceAndOwnership,
  validateThirdPartyAuthorDisplayName,
} from "./ownership.mjs";
import publishContract from "./publish-contract.json" with { type: "json" };

export const SUBMISSION_FORMAT = "turboism.plugin.submission";
export const SUBMISSION_SCHEMA_VERSION = 1;
export const REVIEWED_THIRD_PARTY_TRUST = "reviewed-third-party";

const JAVA_ARTIFACT_CONTRACT = publishContract.artifacts.java;
const PYTHON_ARTIFACT_CONTRACT = publishContract.artifacts.python;

const DESCRIPTOR_ENTRY = JAVA_ARTIFACT_CONTRACT.descriptorPath;
const PYTHON_DESCRIPTOR_ENTRY = PYTHON_ARTIFACT_CONTRACT.descriptorPath;
const PYTHON_ADMITTED_SCHEMAS = new Set(PYTHON_ARTIFACT_CONTRACT.admittedSchemaVersions);
const PYTHON_ALLOWED_LANGUAGES = new Set(
  PYTHON_ARTIFACT_CONTRACT.allowedLanguages.map((lang) => lang.toLowerCase()),
);
const PYTHON_ALLOWED_FIELDS = new Set([
  "format",
  "schemaVersion",
  "id",
  "name",
  "version",
  "description",
  "language",
  "entry",
  "turboismApi",
  "authors",
  "license",
  "website",
  "permissions",
  "dependencies",
  "hotReload",
  "environment",
  "python",
  "category",
  "tags",
  "lifecycle",
  "i18n",
  "capabilities",
  "resources",
  "eventExports",
  "eventImports",
]);
const PYTHON_ALLOWED_CONFIG_FIELDS = new Set(["requiresPython", "vendorDir"]);
const MEDIA_TYPE_ZIP = PYTHON_ARTIFACT_CONTRACT.mediaType;
const DEFAULT_PYTHON_CATEGORY = "workflow";
const DEFAULT_PYTHON_API = "[0.70.0,1.0.0)";
const MAX_PYTHON_ZIP_BYTES = PYTHON_ARTIFACT_CONTRACT.maxCompressedBytes;
const MAX_PYTHON_UNCOMPRESSED_BYTES = PYTHON_ARTIFACT_CONTRACT.maxUncompressedBytes;
const MAX_PYTHON_ZIP_ENTRIES = PYTHON_ARTIFACT_CONTRACT.maxEntries;
const MAX_PYTHON_DESCRIPTOR_BYTES = PYTHON_ARTIFACT_CONTRACT.maxDescriptorBytes;
const MANIFEST_ENTRY_LOWER = "meta-inf/manifest.mf";
const CUBISM_SIDECAR_ENTRY = "META-INF/turboism/cubism-versions.json";
const CUBISM_SIDECAR_FORMAT = "turboism.plugin-cubism-versions/v1";
const DESCRIPTOR_FORMAT = "turboism.plugin.meta";
const ADMITTED_SUBMISSION_DESCRIPTOR_SCHEMAS = new Set(
  JAVA_ARTIFACT_CONTRACT.admittedSchemaVersions,
);

const MAX_PATH_BYTES = 1024;
const MAX_PATH_DEPTH = 32;
const MAX_CUBISM_SIDECAR_BYTES = 64 * 1024;
const MAX_CUBISM_VERSIONS = 100;
const MAX_PROPERTIES_BYTES = 256 * 1024;
const MAX_README_BYTES = 1024 * 1024;
const MAX_COMPRESSION_RATIO = 100;
const MAX_TOTAL_UNCOMPRESSED_BYTES = JAVA_ARTIFACT_CONTRACT.maxUncompressedBytes;
const MAX_TAGS = 12;
const MIN_TOKEN_LENGTH = 2;
const MAX_TOKEN_LENGTH = 32;

const DEFAULT_CHANNEL = "stable";
const DEFAULT_PLATFORM = "windows-x64";
const MEDIA_TYPE_JAR = JAVA_ARTIFACT_CONTRACT.mediaType;

const PEP440_MAX_INT32 = 2147483647;
const PEP440_CLAUSE_PATTERN = /^\s*(===|~=|==|!=|<=|>=|<|>)\s*([^\s,;]+)\s*$/;
const PEP440_VERSION_PATTERN =
  /^v?(?:(?<epoch>[0-9]+)!)?(?<release>[0-9]+(?:\.[0-9]+)*)(?:[._-]?(?<preL>alpha|beta|preview|pre|rc|a|b|c)[._-]?(?<preN>[0-9]+)?)?(?:(?:-(?<postN1>[0-9]+))|(?:[._-]?(?<postL>post|rev|r)[._-]?(?<postN2>[0-9]+)?))?(?:[._-]?(?<devL>dev)[._-]?(?<devN>[0-9]+)?)?(?:\+(?<local>[a-z0-9]+(?:[._-][a-z0-9]+)*))?$/i;
const PEP440_WILDCARD_VERSION_PATTERN =
  /^v?(?:(?<epoch>[0-9]+)!)?(?<release>[0-9]+(?:\.[0-9]+)*)\.\*$/i;

function isValidPep440NonNegativeInt(digits) {
  const num = Number(digits);
  return Number.isSafeInteger(num) && num >= 0 && num <= PEP440_MAX_INT32;
}

/**
 * Validates a PEP 440 version specifier set for `python.requiresPython`, matching
 * Turboism runtime `PythonVersionSpec.parse`.
 *
 * @param {string} specifier
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function validatePep440RequiresPython(specifier) {
  if (typeof specifier !== "string" || specifier.trim().length === 0) {
    return { ok: false, message: "python.requiresPython must not be empty" };
  }
  const trimmed = specifier.trim();
  const parts = trimmed.split(",");
  for (const part of parts) {
    const clauseText = part.trim();
    if (clauseText.length === 0) {
      return {
        ok: false,
        message: `Invalid PEP 440 requiresPython specifier: ${specifier}`,
      };
    }
    const clauseMatch = PEP440_CLAUSE_PATTERN.exec(clauseText);
    if (!clauseMatch) {
      return {
        ok: false,
        message: `Invalid PEP 440 requiresPython clause '${clauseText}' in '${specifier}'`,
      };
    }
    const opToken = clauseMatch[1];
    const versionToken = clauseMatch[2];
    if (opToken === "===") {
      continue;
    }
    if (versionToken.endsWith(".*")) {
      if (opToken !== "==" && opToken !== "!=") {
        return {
          ok: false,
          message: `Wildcard '.*' is only allowed with '==' or '!=' in requiresPython: ${specifier}`,
        };
      }
      const wcMatch = PEP440_WILDCARD_VERSION_PATTERN.exec(versionToken);
      if (!wcMatch || !wcMatch.groups) {
        return {
          ok: false,
          message: `Invalid wildcard version '${versionToken}' in requiresPython: ${specifier}`,
        };
      }
      if (wcMatch.groups.epoch && !isValidPep440NonNegativeInt(wcMatch.groups.epoch)) {
        return {
          ok: false,
          message: `Numeric version segment out of range in: ${specifier}`,
        };
      }
      for (const seg of wcMatch.groups.release.split(".")) {
        if (!isValidPep440NonNegativeInt(seg)) {
          return {
            ok: false,
            message: `Numeric version segment out of range in: ${specifier}`,
          };
        }
      }
      continue;
    }

    const verMatch = PEP440_VERSION_PATTERN.exec(versionToken);
    if (!verMatch || !verMatch.groups) {
      return {
        ok: false,
        message: `Invalid PEP 440 version: ${versionToken}`,
      };
    }
    const groups = verMatch.groups;
    const numericFields = [
      groups.epoch,
      ...groups.release.split("."),
      groups.preN,
      groups.postN1,
      groups.postN2,
      groups.devN,
    ];
    for (const digits of numericFields) {
      if (digits !== undefined && !isValidPep440NonNegativeInt(digits)) {
        return {
          ok: false,
          message: `Numeric version segment out of range in: ${versionToken}`,
        };
      }
    }
    const releaseSegments = groups.release.split(".");
    if (opToken === "~=") {
      if (releaseSegments.length < 2) {
        return {
          ok: false,
          message: `Compatible release operator '~=' requires at least two release segments in requiresPython: ${specifier}`,
        };
      }
      if (groups.local !== undefined) {
        return {
          ok: false,
          message: `Local version label is not allowed with '~=' in requiresPython: ${specifier}`,
        };
      }
    } else if (
      (opToken === "<" || opToken === "<=" || opToken === ">" || opToken === ">=") &&
      groups.local !== undefined
    ) {
      return {
        ok: false,
        message: `Local version label is not allowed with ordered comparison '${opToken}' in requiresPython: ${specifier}`,
      };
    }
  }
  return { ok: true };
}
const ALLOWED_CHANNELS = Object.freeze(["stable", "preview"]);
const ALLOWED_ENV_UI = Object.freeze(["none", "swing", "embedded"]);
const ALLOWED_DEPENDENCY_TYPES = Object.freeze(["required", "optional"]);
const ALLOWED_ORDERINGS = Object.freeze(["none", "before", "after"]);
const ALLOWED_PERMISSION_SCOPES = Object.freeze(["application", "user"]);
const REQUIRED_SUBMISSION_KEYS = Object.freeze([
  "format",
  "schemaVersion",
  "submittedAt",
  "submitter",
  "repository",
  "plugin",
  "release",
  "bytecodeAudit",
  "readmes",
]);
const ALLOWED_SUBMISSION_KEYS = Object.freeze([...REQUIRED_SUBMISSION_KEYS, "overrides"]);
const ALLOWED_OVERRIDE_KEYS = Object.freeze([
  "author",
  "homepageUrl",
  "supportUrl",
  "category",
  "tags",
  "summaryOverrides",
]);
const ALLOWED_SUMMARY_OVERRIDE_LOCALES = Object.freeze([
  "en",
  "zh",
  "zh-Hans",
  "zh-Hant",
  "ja",
  "ko",
]);
const CANONICAL_LOCALIZATION_KEY_ORDER = Object.freeze(["zh-Hans", "zh-Hant", "ja", "ko"]);

const FORBIDDEN_PACKAGE_PREFIXES = Object.freeze([
  "dev/turboism/core/",
  "dev/turboism/hook/",
  "dev/turboism/mapping/",
  "dev/turboism/adapter/",
  "dev/turboism/permissions/",
  "dev/turboism/diagnostics/",
  "dev/turboism/bootstrap/",
  "dev/turboism/ui/",
  "dev/turboism/internal/",
  "dev/turboism/sdk/",
  "dev/turboism/test/",
  "dev/turboism/testframework/",
  "testframework/",
  "com/live2d/",
  "jp/noids/",
]);

const FORBIDDEN_HOST_PREFIXES = Object.freeze([
  "native/",
  "natives/",
  "host/",
  "cubism/",
  "live2d/",
]);

const RE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jar|zip)$/;
const RE_PLUGIN_ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
const RE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RE_KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RE_HOST_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const RE_SOURCE_REVISION = /^[0-9a-f]{40}$/;
const RE_UTC_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;
const RE_FORBIDDEN_MANIFEST_AGENT = /^(?:premain-class|agent-class)\s*:/im;

const LOCALE_CANDIDATES = Object.freeze({
  "zh-Hans": Object.freeze(["zh-Hans", "zh_Hans", "zh-CN", "zh_CN", "zh"]),
  "zh-Hant": Object.freeze(["zh-Hant", "zh_Hant", "zh-TW", "zh_TW", "zh-HK", "zh_HK"]),
  ja: Object.freeze(["ja", "ja-JP", "ja_JP"]),
  ko: Object.freeze(["ko", "ko-KR", "ko_KR"]),
});

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveSafeInt(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isValidUtcDateTime(value) {
  if (typeof value !== "string" || !RE_UTC_DATE_TIME.test(value)) return false;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 19) + "Z" === value;
}

function isValidKebabToken(value) {
  if (typeof value !== "string") return false;
  const codePoints = [...value].length;
  return codePoints >= MIN_TOKEN_LENGTH && codePoints <= MAX_TOKEN_LENGTH && RE_KEBAB.test(value);
}

function hasUtf8Bom(bytes) {
  return bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

function sliceByCodePoints(text, maxCodePoints) {
  const cps = [...text];
  return cps.length <= maxCodePoints ? text : cps.slice(0, maxCodePoints).join("");
}

/**
 * Validates and normalizes optional user overrides for display nickname, project/homepage URL,
 * support URL, and localized short summaries.
 * @param {unknown} rawOverrides
 * @returns {{ ok: true, overrides: { author?: string, homepageUrl?: string, supportUrl?: string, summaryOverrides?: Record<string, string> } } | { ok: false, errors: Array<{ path: string, message: string }> }}
 */
export function normalizeSubmissionOverrides(rawOverrides) {
  if (rawOverrides === undefined || rawOverrides === null) {
    return { ok: true, overrides: {} };
  }
  if (!isPlainObject(rawOverrides)) {
    return {
      ok: false,
      errors: [{ path: "overrides", message: "overrides must be a JSON object" }],
    };
  }
  const issues = [];
  for (const key of Object.keys(rawOverrides)) {
    if (!ALLOWED_OVERRIDE_KEYS.includes(key)) {
      issues.push({ path: "overrides", message: `unknown override field "${key}"` });
    }
  }

  const normalized = {};

  if (
    rawOverrides.author !== undefined &&
    rawOverrides.author !== null &&
    rawOverrides.author !== ""
  ) {
    const authorCheck = validateThirdPartyAuthorDisplayName(rawOverrides.author);
    if (!authorCheck.ok) {
      issues.push({ path: "overrides.author", message: authorCheck.error });
    } else {
      normalized.author = authorCheck.name;
    }
  }

  if (
    rawOverrides.homepageUrl !== undefined &&
    rawOverrides.homepageUrl !== null &&
    rawOverrides.homepageUrl !== ""
  ) {
    const cleanHomepage = normalizeCustomHttpsUrl(rawOverrides.homepageUrl);
    if (cleanHomepage === null) {
      issues.push({
        path: "overrides.homepageUrl",
        message:
          "homepageUrl must be a valid public HTTPS URL without credentials or localhost hostnames",
      });
    } else {
      normalized.homepageUrl = cleanHomepage;
    }
  }

  if (
    rawOverrides.supportUrl !== undefined &&
    rawOverrides.supportUrl !== null &&
    rawOverrides.supportUrl !== ""
  ) {
    const cleanSupport = normalizeCustomHttpsUrl(rawOverrides.supportUrl);
    if (cleanSupport === null) {
      issues.push({
        path: "overrides.supportUrl",
        message:
          "supportUrl must be a valid public HTTPS URL without credentials or localhost hostnames",
      });
    } else {
      normalized.supportUrl = cleanSupport;
    }
  }

  if (rawOverrides.summaryOverrides !== undefined && rawOverrides.summaryOverrides !== null) {
    if (!isPlainObject(rawOverrides.summaryOverrides)) {
      issues.push({
        path: "overrides.summaryOverrides",
        message: "summaryOverrides must be an object keyed by locale",
      });
    } else {
      const summaryMap = {};
      for (const [rawLocale, rawSummary] of Object.entries(rawOverrides.summaryOverrides)) {
        if (!ALLOWED_SUMMARY_OVERRIDE_LOCALES.includes(rawLocale)) {
          issues.push({
            path: `overrides.summaryOverrides.${rawLocale}`,
            message: `unsupported summary override locale "${rawLocale}"`,
          });
          continue;
        }
        if (typeof rawSummary !== "string") {
          issues.push({
            path: `overrides.summaryOverrides.${rawLocale}`,
            message: "summary override must be a string",
          });
          continue;
        }
        const trimmed = rawSummary.normalize("NFC").replace(/\s+/g, " ").trim();
        if (trimmed.length === 0) continue;
        if ([...trimmed].length > 500) {
          issues.push({
            path: `overrides.summaryOverrides.${rawLocale}`,
            message: "summary override must be at most 500 characters",
          });
          continue;
        }
        const targetLocale = rawLocale === "zh" ? "zh-Hans" : rawLocale;
        summaryMap[targetLocale] = trimmed;
      }
      if (Object.keys(summaryMap).length > 0) {
        normalized.summaryOverrides = summaryMap;
      }
    }
  }

  if (
    rawOverrides.category !== undefined &&
    rawOverrides.category !== null &&
    rawOverrides.category !== ""
  ) {
    if (
      typeof rawOverrides.category !== "string" ||
      !OFFICIAL_CATEGORIES.includes(rawOverrides.category.trim())
    ) {
      issues.push({
        path: "overrides.category",
        message: `category must be one of the official categories: ${OFFICIAL_CATEGORIES.join(", ")}`,
      });
    } else {
      normalized.category = rawOverrides.category.trim();
    }
  }

  if (rawOverrides.tags !== undefined && rawOverrides.tags !== null) {
    let rawTagList = [];
    if (Array.isArray(rawOverrides.tags)) {
      rawTagList = rawOverrides.tags;
    } else if (typeof rawOverrides.tags === "string") {
      rawTagList = rawOverrides.tags
        .split(/[,，\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
    } else {
      issues.push({
        path: "overrides.tags",
        message: "tags must be an array of lowercase kebab-case tokens",
      });
    }
    if (rawTagList.length > MAX_TAGS) {
      issues.push({
        path: "overrides.tags",
        message: `tags must contain at most ${MAX_TAGS} items`,
      });
    } else {
      const seenTags = new Set();
      const validTags = [];
      for (let i = 0; i < rawTagList.length; i += 1) {
        const token = typeof rawTagList[i] === "string" ? rawTagList[i].trim().toLowerCase() : "";
        if (
          token.length < MIN_TOKEN_LENGTH ||
          token.length > MAX_TOKEN_LENGTH ||
          !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(token)
        ) {
          issues.push({
            path: `overrides.tags[${i}]`,
            message: `tag "${rawTagList[i]}" must be 2..32 chars lowercase kebab-case (a-z, 0-9, -)`,
          });
          continue;
        }
        if (!seenTags.has(token)) {
          seenTags.add(token);
          validTags.push(token);
        }
      }
      normalized.tags = validTags;
    }
  }

  return issues.length > 0 ? { ok: false, errors: issues } : { ok: true, overrides: normalized };
}

function readBoundedJarBytes(jarPathOrBytes) {
  try {
    const bytes = readBoundedArchiveBytes(jarPathOrBytes, {
      maxBytes: MAX_ARTIFACT_SIZE,
      minBytes: 1,
    });
    return { ok: true, bytes };
  } catch (error) {
    if (
      error instanceof ZipArchiveError &&
      (error.code === ZIP_ERROR_CODES.FILE_TOO_SMALL ||
        error.code === ZIP_ERROR_CODES.FILE_TOO_LARGE)
    ) {
      return {
        ok: false,
        errors: [
          {
            path: "jar.size",
            message: `JAR size must be between 1 and ${MAX_ARTIFACT_SIZE} bytes`,
          },
        ],
      };
    }
    return {
      ok: false,
      errors: [{ path: "jar", message: error instanceof Error ? error.message : String(error) }],
    };
  }
}

function validateSafeEntryPath(name, isDirectory) {
  if (typeof name !== "string" || name.length === 0) return false;
  const trimmed = isDirectory && name.endsWith("/") ? name.slice(0, -1) : name;
  if (trimmed.length === 0) return false;
  if (trimmed !== trimmed.normalize("NFC")) return false;
  if (Buffer.byteLength(trimmed, "utf8") > MAX_PATH_BYTES) return false;
  if (trimmed.startsWith("/") || trimmed.includes("\\")) return false;
  const segments = trimmed.split("/");
  if (segments.length > MAX_PATH_DEPTH) return false;
  return segments.every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

function detectContamination(entryName) {
  const lower = entryName.toLowerCase();
  if (lower === "meta-inf/turboism/hooks" || lower.startsWith("meta-inf/turboism/hooks/")) {
    return "META-INF/turboism/hooks entries are not allowed";
  }
  if (lower.startsWith("meta-inf/turboism/contracts/")) {
    return "META-INF/turboism/contracts/ entries are not allowed";
  }
  for (const prefix of FORBIDDEN_PACKAGE_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return `entry under reserved package prefix "${prefix}" is not allowed`;
    }
  }
  if (lower.startsWith("dev/turboism/") && lower.includes("/internal/")) {
    return "entries under dev/turboism/**/internal/ are not allowed";
  }
  for (const prefix of FORBIDDEN_HOST_PREFIXES) {
    if (lower.startsWith(prefix)) {
      return `entry under reserved host prefix "${prefix}" is not allowed`;
    }
  }
  return null;
}

function inflateZipEntry(archiveOrBytes, entry, maxBytes) {
  const options = {
    maxBytes,
    maxCompressionRatio: MAX_COMPRESSION_RATIO,
  };
  if (isParsedArchiveContext(archiveOrBytes)) {
    return archiveOrBytes.readEntryBytes(entry, options);
  }
  return readZipEntryBytes(archiveOrBytes, entry, options);
}

function inspectJarArchiveStructure(bytes, existingContext = undefined) {
  const issues = [];
  if (bytes.byteLength < ZIP_EOCD_SIZE + 4) {
    return { ok: false, errors: [{ path: "jar", message: "not a valid ZIP/JAR file" }] };
  }
  let archiveContext;
  try {
    archiveContext = resolveParsedArchiveContext(
      isParsedArchiveContext(existingContext) ? existingContext : bytes,
      { maxEntries: MAX_JAR_ENTRIES },
    );
  } catch (error) {
    return {
      ok: false,
      errors: [{ path: "jar", message: error instanceof Error ? error.message : String(error) }],
    };
  }

  const { entries } = archiveContext;
  const entriesByName = new Map();
  const collisionCheck = new Map();
  let totalUncompressed = 0;
  let hasSymlink = false;
  for (const entry of entries) {
    const { name, flags, method, compressedSize, uncompressedSize, localOffset } = entry;
    if (isSymlinkEntry(entry)) {
      hasSymlink = true;
    }
    const isDirectory = name.endsWith("/");
    if (!validateSafeEntryPath(name, isDirectory)) {
      issues.push({ path: `jar.entry.${name}`, message: `unsafe JAR entry path "${name}"` });
      continue;
    }
    const normalizedLower = (isDirectory ? name.slice(0, -1) : name).toLowerCase();
    const existingCollision = collisionCheck.get(normalizedLower);
    if (existingCollision !== undefined) {
      issues.push({
        path: `jar.entry.${name}`,
        message: `case-colliding or duplicate JAR entry "${name}" conflicts with "${existingCollision}"`,
      });
      continue;
    }
    collisionCheck.set(normalizedLower, name);
    if (isDirectory) continue;

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      issues.push({
        path: "jar",
        message: `JAR total uncompressed bytes exceed ${MAX_TOTAL_UNCOMPRESSED_BYTES}`,
      });
      break;
    }

    const contaminationReason = detectContamination(name);
    if (contaminationReason !== null) {
      issues.push({ path: `jar.entry.${name}`, message: contaminationReason });
      continue;
    }

    entriesByName.set(name, { name, flags, method, compressedSize, uncompressedSize, localOffset });
  }
  if (issues.length > 0) {
    return { ok: false, errors: issues };
  }
  if (!hasSymlink) {
    archiveContext.markSafePathsAndSymlinksValidated();
  }
  return {
    ok: true,
    archiveContext,
    entriesByName,
    archiveEntries: entries,
    totalEntryCount: entries.length,
    totalUncompressedBytes: totalUncompressed,
  };
}

function unescapeJavaPropertiesText(raw) {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const next = raw[i];
    switch (next) {
      case "t":
        out += "\t";
        break;
      case "n":
        out += "\n";
        break;
      case "r":
        out += "\r";
        break;
      case "f":
        out += "\f";
        break;
      case "u": {
        const hex = raw.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(Number.parseInt(hex, 16));
          i += 4;
        } else {
          out += "u";
        }
        break;
      }
      default:
        out += next;
        break;
    }
  }
  return out;
}

/**
 * Parses a Java .properties resource bundle into a key-value map.
 * @param {string} content
 * @returns {Record<string, string>}
 */
export function parseJavaProperties(content) {
  const result = {};
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  let index = 0;
  while (index < lines.length) {
    let line = lines[index].replace(/^[ \t\f]+/, "");
    index += 1;
    if (line.length === 0 || line.startsWith("#") || line.startsWith("!")) {
      continue;
    }
    while (index < lines.length) {
      let backslashes = 0;
      for (let pos = line.length - 1; pos >= 0 && line[pos] === "\\"; pos -= 1) {
        backslashes += 1;
      }
      if (backslashes % 2 === 0) break;
      line = line.slice(0, -1) + lines[index].replace(/^[ \t\f]+/, "");
      index += 1;
    }
    let sep = -1;
    for (let i = 0; i < line.length; i += 1) {
      if (line[i] === "\\") {
        i += 1;
        continue;
      }
      if (line[i] === "=" || line[i] === ":" || line[i] === " " || line[i] === "\t") {
        sep = i;
        break;
      }
    }
    const rawKey = sep === -1 ? line : line.slice(0, sep);
    let rawVal = sep === -1 ? "" : line.slice(sep);
    if (sep !== -1) {
      rawVal = rawVal.replace(/^[ \t\f]*[=:]?[ \t\f]*/, "");
    }
    const key = unescapeJavaPropertiesText(rawKey);
    if (key.length > 0) {
      result[key] = unescapeJavaPropertiesText(rawVal);
    }
  }
  return result;
}

function validateAndParseDescriptor(descriptorBytes, issues) {
  if (hasUtf8Bom(descriptorBytes)) {
    issues.push({ path: "descriptor", message: "plugin.json must not start with a UTF-8 BOM" });
    return null;
  }
  const parsed = parseStrictJsonBytes(descriptorBytes);
  if (!parsed.ok) {
    issues.push({
      path: "descriptor",
      message: `plugin.json must be strict UTF-8 JSON: ${parsed.message}`,
    });
    return null;
  }
  const d = parsed.value;
  if (!isPlainObject(d)) {
    issues.push({ path: "descriptor", message: "plugin.json must be a JSON object" });
    return null;
  }
  if (d.format !== DESCRIPTOR_FORMAT) {
    issues.push({ path: "descriptor.format", message: `format must be "${DESCRIPTOR_FORMAT}"` });
  }
  if (!ADMITTED_SUBMISSION_DESCRIPTOR_SCHEMAS.has(d.schemaVersion)) {
    issues.push({
      path: "descriptor.schemaVersion",
      message: "schemaVersion must be 3, 4, or 5 for third-party submissions",
    });
    return null;
  }

  if (typeof d.id !== "string" || !RE_PLUGIN_ID.test(d.id) || d.id.length > 128) {
    issues.push({
      path: "descriptor.id",
      message: "id must be a lowercase reverse-domain identifier",
    });
  } else if (isReservedOrRetiredPluginId(d.id)) {
    issues.push({
      path: "descriptor.id",
      message: `plugin id "${d.id}" belongs to a reserved or retired namespace`,
    });
  }
  if (typeof d.name !== "string" || d.name.trim().length === 0 || [...d.name].length > 120) {
    issues.push({ path: "descriptor.name", message: "name must be 1-120 code points" });
  }
  if (typeof d.version !== "string" || parseStrictVersion(d.version) === null) {
    issues.push({
      path: "descriptor.version",
      message: "version must be strict MAJOR.MINOR.PATCH",
    });
  }
  if (
    d.description !== undefined &&
    (typeof d.description !== "string" || [...d.description].length > 500)
  ) {
    issues.push({
      path: "descriptor.description",
      message: "description must be a string up to 500 code points",
    });
  }
  if (d.entrypoints !== undefined) {
    if (!Array.isArray(d.entrypoints)) {
      issues.push({
        path: "descriptor.entrypoints",
        message: "entrypoints must be an array when provided",
      });
    }
  }
  if (typeof d.turboismApi !== "string" || parseVersionRange(d.turboismApi) === null) {
    issues.push({
      path: "descriptor.turboismApi",
      message: "turboismApi must be a valid version or half-open range",
    });
  }
  if (!Array.isArray(d.authors) || d.authors.length === 0) {
    issues.push({ path: "descriptor.authors", message: "authors must be a non-empty array" });
  } else {
    d.authors.forEach((author, index) => {
      if (
        !isPlainObject(author) ||
        typeof author.name !== "string" ||
        author.name.trim().length === 0
      ) {
        issues.push({
          path: `descriptor.authors[${index}]`,
          message: "author must be an object with a non-empty name",
        });
      } else if ([...author.name].length > 120) {
        issues.push({
          path: `descriptor.authors[${index}].name`,
          message: "author name must be at most 120 code points",
        });
      }
      if (isPlainObject(author)) {
        for (const key of Object.keys(author)) {
          if (key !== "name" && key !== "email") {
            issues.push({
              path: `descriptor.authors[${index}]`,
              message: `unknown author field "${key}"`,
            });
          }
        }
        if (
          author.email !== undefined &&
          (typeof author.email !== "string" || author.email.trim().length === 0)
        ) {
          issues.push({
            path: `descriptor.authors[${index}].email`,
            message: "author email must be a non-empty string",
          });
        }
      }
    });
  }
  if (
    typeof d.license !== "string" ||
    d.license.trim().length === 0 ||
    [...d.license].length > 100
  ) {
    issues.push({
      path: "descriptor.license",
      message: "license must be a non-empty string up to 100 code points",
    });
  }
  if (d.website !== undefined) {
    if (typeof d.website !== "string") {
      issues.push({ path: "descriptor.website", message: "website must be an HTTP(S) URL string" });
    } else if (d.website.trim().length > 0) {
      try {
        const url = new URL(d.website);
        if ((url.protocol !== "https:" && url.protocol !== "http:") || url.hostname === "") {
          issues.push({
            path: "descriptor.website",
            message: "website must be an absolute HTTP(S) URL",
          });
        }
      } catch {
        issues.push({
          path: "descriptor.website",
          message: "website must be an absolute HTTP(S) URL",
        });
      }
    }
  }
  if (d.resources !== undefined && !Array.isArray(d.resources)) {
    issues.push({
      path: "descriptor.resources",
      message: "resources must be an array when provided",
    });
  }
  if (d.i18n !== undefined && !isPlainObject(d.i18n)) {
    issues.push({ path: "descriptor.i18n", message: "i18n must be an object when provided" });
  }
  if (typeof d.category !== "string" || !OFFICIAL_CATEGORIES.includes(d.category)) {
    issues.push({
      path: "descriptor.category",
      message: `category must be one of the official categories: ${OFFICIAL_CATEGORIES.join(", ")}`,
    });
  }
  if (d.tags !== undefined) {
    if (!Array.isArray(d.tags) || d.tags.length > MAX_TAGS) {
      issues.push({
        path: "descriptor.tags",
        message: `tags must be an array of at most ${MAX_TAGS} tokens`,
      });
    } else {
      const seenTags = new Set();
      d.tags.forEach((tag, index) => {
        if (!isValidKebabToken(tag)) {
          issues.push({
            path: `descriptor.tags[${index}]`,
            message: "tag must be a 2-32 character lowercase kebab-case token",
          });
        } else if (seenTags.has(tag)) {
          issues.push({ path: `descriptor.tags[${index}]`, message: `duplicate tag "${tag}"` });
        } else {
          seenTags.add(tag);
        }
      });
    }
  }
  if (d.environment !== undefined) {
    if (!isPlainObject(d.environment)) {
      issues.push({ path: "descriptor.environment", message: "environment must be an object" });
    } else {
      for (const key of Object.keys(d.environment)) {
        if (key !== "requiresCubism" && key !== "ui") {
          issues.push({
            path: "descriptor.environment",
            message: `unknown environment field "${key}"`,
          });
        }
      }
      if (
        d.environment.requiresCubism !== undefined &&
        typeof d.environment.requiresCubism !== "boolean"
      ) {
        issues.push({
          path: "descriptor.environment.requiresCubism",
          message: "requiresCubism must be a boolean",
        });
      }
      if (d.environment.ui !== undefined && !ALLOWED_ENV_UI.includes(d.environment.ui)) {
        issues.push({
          path: "descriptor.environment.ui",
          message: `ui must be one of ${ALLOWED_ENV_UI.join(", ")}`,
        });
      }
    }
  }
  if (d.lifecycle !== undefined) {
    if (!isPlainObject(d.lifecycle)) {
      issues.push({ path: "descriptor.lifecycle", message: "lifecycle must be an object" });
    } else {
      for (const key of Object.keys(d.lifecycle)) {
        if (key !== "hotReload") {
          issues.push({
            path: "descriptor.lifecycle",
            message: `unknown lifecycle field "${key}"`,
          });
        }
      }
      if (d.lifecycle.hotReload !== undefined && typeof d.lifecycle.hotReload !== "boolean") {
        issues.push({
          path: "descriptor.lifecycle.hotReload",
          message: "hotReload must be a boolean",
        });
      }
    }
  }
  if (d.dependencies !== undefined) {
    if (!Array.isArray(d.dependencies)) {
      issues.push({ path: "descriptor.dependencies", message: "dependencies must be an array" });
    } else {
      const seenDeps = new Set();
      d.dependencies.forEach((dep, index) => {
        const depPath = `descriptor.dependencies[${index}]`;
        if (!isPlainObject(dep)) {
          issues.push({ path: depPath, message: "dependency must be an object" });
          return;
        }
        for (const key of Object.keys(dep)) {
          if (!["id", "version", "type", "ordering", "reason"].includes(key)) {
            issues.push({ path: depPath, message: `unknown dependency field "${key}"` });
          }
        }
        if (typeof dep.id !== "string" || !RE_PLUGIN_ID.test(dep.id)) {
          issues.push({
            path: `${depPath}.id`,
            message: "dependency id must be a reverse-domain identifier",
          });
        } else if (seenDeps.has(dep.id)) {
          issues.push({ path: `${depPath}.id`, message: `duplicate dependency id "${dep.id}"` });
        } else {
          seenDeps.add(dep.id);
        }
        if (typeof dep.version !== "string" || parseVersionRange(dep.version) === null) {
          issues.push({
            path: `${depPath}.version`,
            message: "dependency version must be a valid version range",
          });
        }
        if (dep.type !== undefined && !ALLOWED_DEPENDENCY_TYPES.includes(dep.type)) {
          issues.push({
            path: `${depPath}.type`,
            message: `type must be one of ${ALLOWED_DEPENDENCY_TYPES.join(", ")}`,
          });
        }
        if (dep.ordering !== undefined && !ALLOWED_ORDERINGS.includes(dep.ordering)) {
          issues.push({
            path: `${depPath}.ordering`,
            message: `ordering must be one of ${ALLOWED_ORDERINGS.join(", ")}`,
          });
        }
        if (
          dep.reason !== undefined &&
          (typeof dep.reason !== "string" || dep.reason.trim().length === 0)
        ) {
          issues.push({ path: `${depPath}.reason`, message: "reason must be a non-empty string" });
        }
      });
    }
  }
  if (d.permissions !== undefined) {
    if (!Array.isArray(d.permissions)) {
      issues.push({ path: "descriptor.permissions", message: "permissions must be an array" });
    } else {
      const seenPerms = new Set();
      d.permissions.forEach((perm, index) => {
        const permPath = `descriptor.permissions[${index}]`;
        if (!isPlainObject(perm)) {
          issues.push({ path: permPath, message: "permission must be an object" });
          return;
        }
        for (const key of Object.keys(perm)) {
          if (!["id", "scope", "reason"].includes(key)) {
            issues.push({ path: permPath, message: `unknown permission field "${key}"` });
          }
        }
        if (typeof perm.id !== "string" || !RE_PLUGIN_ID.test(perm.id)) {
          issues.push({
            path: `${permPath}.id`,
            message: "permission id must be a dotted identifier",
          });
        } else if (seenPerms.has(perm.id)) {
          issues.push({ path: `${permPath}.id`, message: `duplicate permission id "${perm.id}"` });
        } else {
          seenPerms.add(perm.id);
        }
        if (perm.scope !== undefined && !ALLOWED_PERMISSION_SCOPES.includes(perm.scope)) {
          issues.push({
            path: `${permPath}.scope`,
            message: `scope must be one of ${ALLOWED_PERMISSION_SCOPES.join(", ")}`,
          });
        }
        if (
          typeof perm.reason !== "string" ||
          perm.reason.trim().length === 0 ||
          [...perm.reason].length > 2000
        ) {
          issues.push({
            path: `${permPath}.reason`,
            message: "permission reason must be a non-empty string",
          });
        }
      });
    }
  }
  return d;
}

function validateCubismSidecar(bytes, pluginId, issues) {
  if (bytes.byteLength > MAX_CUBISM_SIDECAR_BYTES) {
    issues.push({
      path: "cubismVersions",
      message: `${CUBISM_SIDECAR_ENTRY} exceeds ${MAX_CUBISM_SIDECAR_BYTES} bytes`,
    });
    return [];
  }
  const parsed = parseStrictJsonBytes(bytes);
  if (!parsed.ok || !isPlainObject(parsed.value)) {
    issues.push({
      path: "cubismVersions",
      message: `${CUBISM_SIDECAR_ENTRY} must be valid strict UTF-8 JSON object`,
    });
    return [];
  }
  const doc = parsed.value;
  if (doc.format !== CUBISM_SIDECAR_FORMAT) {
    issues.push({
      path: "cubismVersions.format",
      message: `format must be "${CUBISM_SIDECAR_FORMAT}"`,
    });
  }
  if (doc.plugin !== pluginId) {
    issues.push({
      path: "cubismVersions.plugin",
      message: `plugin must equal descriptor id "${pluginId}"`,
    });
  }
  if (
    !Array.isArray(doc.supportedVersions) ||
    doc.supportedVersions.length === 0 ||
    doc.supportedVersions.length > MAX_CUBISM_VERSIONS
  ) {
    issues.push({
      path: "cubismVersions.supportedVersions",
      message: `supportedVersions must contain 1-${MAX_CUBISM_VERSIONS} Editor versions`,
    });
    return [];
  }
  const seen = new Set();
  const versions = [];
  doc.supportedVersions.forEach((ver, index) => {
    if (typeof ver !== "string" || !RE_HOST_VERSION.test(ver)) {
      issues.push({
        path: `cubismVersions.supportedVersions[${index}]`,
        message: "must match host version like 5.3.02",
      });
    } else if (seen.has(ver)) {
      issues.push({
        path: `cubismVersions.supportedVersions[${index}]`,
        message: `duplicate version "${ver}"`,
      });
    } else {
      seen.add(ver);
      versions.push(ver);
    }
  });
  if (doc.fullFeatureVersions !== undefined) {
    if (!Array.isArray(doc.fullFeatureVersions) || doc.fullFeatureVersions.length === 0) {
      issues.push({
        path: "cubismVersions.fullFeatureVersions",
        message: "fullFeatureVersions must be a non-empty array when present",
      });
    } else {
      const seenFull = new Set();
      doc.fullFeatureVersions.forEach((ver, index) => {
        if (typeof ver !== "string" || !seen.has(ver)) {
          issues.push({
            path: `cubismVersions.fullFeatureVersions[${index}]`,
            message: "must be present in supportedVersions",
          });
        } else if (seenFull.has(ver)) {
          issues.push({
            path: `cubismVersions.fullFeatureVersions[${index}]`,
            message: `duplicate version "${ver}"`,
          });
        } else {
          seenFull.add(ver);
        }
      });
    }
  }
  return versions;
}

function i18nCatalogPath(baseName, locale) {
  return locale === "base"
    ? `${baseName}.properties`
    : `${baseName}_${locale.replace(/-/g, "_")}.properties`;
}

function extractPropertiesMap(archiveOrBytes, entriesByName, i18nConfig, issues) {
  const bundlesByFile = new Map();
  if (
    !isPlainObject(i18nConfig) ||
    typeof i18nConfig.baseName !== "string" ||
    !i18nConfig.baseName
  ) {
    return { expectedFiles: new Set(), bundlesByFile };
  }
  const expectedFiles = new Set();
  const basePath = `${i18nConfig.baseName}.properties`;
  expectedFiles.add(basePath);
  for (const locale of Array.isArray(i18nConfig.locales) ? i18nConfig.locales : []) {
    if (typeof locale === "string" && locale) {
      expectedFiles.add(i18nCatalogPath(i18nConfig.baseName, locale));
    }
  }

  for (const filePath of expectedFiles) {
    const entry = entriesByName.get(filePath);
    if (!entry) continue;
    try {
      const rawBytes = inflateZipEntry(archiveOrBytes, entry, MAX_PROPERTIES_BYTES);
      bundlesByFile.set(filePath, parseJavaProperties(decodeUtf8Fatal(rawBytes)));
    } catch (error) {
      issues.push({
        path: "jar.i18n",
        message: `invalid i18n bundle "${filePath}": ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  return { expectedFiles, bundlesByFile };
}

function buildLocalizedTexts(descriptor, i18nConfig, bundlesByFile, summaryOverrides = {}) {
  const baseName = typeof i18nConfig?.baseName === "string" ? i18nConfig.baseName : "";
  const baseProps = baseName ? (bundlesByFile.get(`${baseName}.properties`) ?? {}) : {};
  const enProps = baseName
    ? (bundlesByFile.get(i18nCatalogPath(baseName, "en")) ??
      bundlesByFile.get(i18nCatalogPath(baseName, "en_US")) ??
      {})
    : {};

  const englishName = sliceByCodePoints(
    (enProps["plugin.name"] ?? baseProps["plugin.name"] ?? descriptor.name).trim(),
    120,
  );
  const rawDesc = descriptor.description ?? "";
  const defaultEnglishSummary = (
    rawDesc.trim() ||
    enProps["plugin.description"] ||
    baseProps["plugin.description"] ||
    englishName
  ).trim();
  const englishSummary = sliceByCodePoints(summaryOverrides.en ?? defaultEnglishSummary, 500);

  const rawLocalizations = {};
  for (const [catalogLocale, candidates] of Object.entries(LOCALE_CANDIDATES)) {
    let foundName = "";
    let foundSummary = "";
    for (const candidate of candidates) {
      if (!baseName) break;
      const candidatePath = i18nCatalogPath(baseName, candidate);
      const props = bundlesByFile.get(candidatePath);
      if (!props) continue;
      const localizedName = props["plugin.name"]?.trim() ?? "";
      const localizedSummary = props["plugin.description"]?.trim() ?? "";
      if (localizedName || localizedSummary) {
        foundName = localizedName;
        foundSummary = localizedSummary;
        break;
      }
    }
    const overrideSummary = summaryOverrides[catalogLocale];
    if (foundName || foundSummary || overrideSummary) {
      rawLocalizations[catalogLocale] = {
        name: sliceByCodePoints(foundName || englishName, 120),
        summary: sliceByCodePoints(overrideSummary || foundSummary || englishSummary, 500),
      };
    }
  }

  // Emit localizations in strict canonical key order: ["zh-Hans", "zh-Hant", "ja", "ko"]
  const localizations = {};
  for (const localeKey of CANONICAL_LOCALIZATION_KEY_ORDER) {
    if (rawLocalizations[localeKey] !== undefined) {
      localizations[localeKey] = rawLocalizations[localeKey];
    }
  }

  return {
    name: englishName,
    summary: englishSummary,
    localizations,
  };
}

/**
 * Validates a SubmissionManifest object structure and catalog compatibility.
 * @param {unknown} manifest
 * @returns {{ ok: true, manifest: object } | { ok: false, errors: Array<{ path: string, message: string }> }}
 */
export function validateSubmissionManifest(manifest) {
  const issues = [];
  if (!isPlainObject(manifest)) {
    return { ok: false, errors: [{ path: "submission", message: "manifest must be an object" }] };
  }
  for (const key of Object.keys(manifest)) {
    if (!ALLOWED_SUBMISSION_KEYS.includes(key)) {
      issues.push({ path: "submission", message: `unknown field "${key}"` });
    }
  }
  for (const requiredKey of REQUIRED_SUBMISSION_KEYS) {
    if (!(requiredKey in manifest)) {
      issues.push({ path: "submission", message: `missing required field "${requiredKey}"` });
    }
  }
  if (manifest.format !== SUBMISSION_FORMAT) {
    issues.push({ path: "submission.format", message: `format must be "${SUBMISSION_FORMAT}"` });
  }
  if (manifest.schemaVersion !== SUBMISSION_SCHEMA_VERSION) {
    issues.push({
      path: "submission.schemaVersion",
      message: `schemaVersion must be ${SUBMISSION_SCHEMA_VERSION}`,
    });
  }
  if (!isValidUtcDateTime(manifest.submittedAt)) {
    issues.push({
      path: "submission.submittedAt",
      message: "submittedAt must be a UTC ISO-8601 second timestamp",
    });
  }
  if (
    !isPlainObject(manifest.submitter) ||
    !isPositiveSafeInt(manifest.submitter.githubId) ||
    typeof manifest.submitter.login !== "string" ||
    manifest.submitter.login.length === 0
  ) {
    issues.push({
      path: "submission.submitter",
      message: "submitter must contain positive githubId and login",
    });
  }
  if (manifest.overrides !== undefined) {
    const ovCheck = normalizeSubmissionOverrides(manifest.overrides);
    if (!ovCheck.ok) {
      issues.push(...ovCheck.errors);
    }
  }
  if (!isPlainObject(manifest.repository)) {
    issues.push({ path: "submission.repository", message: "repository must be an object" });
  } else {
    if (!isPositiveSafeInt(manifest.repository.id)) {
      issues.push({
        path: "submission.repository.id",
        message: "repository.id must be a positive safe integer",
      });
    }
    if (normalizeGitHubRepositoryUrl(manifest.repository.url) === null) {
      issues.push({
        path: "submission.repository.url",
        message: "repository.url must be a GitHub HTTPS URL",
      });
    }
    if (
      typeof manifest.repository.sourceRevision !== "string" ||
      !RE_SOURCE_REVISION.test(manifest.repository.sourceRevision)
    ) {
      issues.push({
        path: "submission.repository.sourceRevision",
        message: "sourceRevision must be a 40-char lowercase hex SHA",
      });
    }
    if (!isValidUtcDateTime(manifest.repository.publishedAt)) {
      issues.push({
        path: "submission.repository.publishedAt",
        message: "publishedAt must be a UTC ISO-8601 second timestamp",
      });
    }
  }
  if (isPlainObject(manifest.plugin)) {
    if (manifest.plugin.trust !== REVIEWED_THIRD_PARTY_TRUST) {
      issues.push({
        path: "submission.plugin.trust",
        message: `trust must be "${REVIEWED_THIRD_PARTY_TRUST}"`,
      });
    }
    const authorCheck = validateThirdPartyAuthorDisplayName(manifest.plugin.author);
    if (!authorCheck.ok) {
      issues.push({ path: "submission.plugin.author", message: authorCheck.error });
    }
    const syntheticCheck = validateParsedCatalog({
      format: "turboism.plugin.catalog",
      schemaVersion: 2,
      catalogVersion: 1,
      publishedAt: manifest.submittedAt ?? "2026-01-01T00:00:00Z",
      plugins: [manifest.plugin],
    });
    if (!syntheticCheck.ok) {
      issues.push(...syntheticCheck.errors);
    }
  } else {
    issues.push({ path: "submission.plugin", message: "plugin must be an object" });
  }
  if (!isPlainObject(manifest.bytecodeAudit) || !Array.isArray(manifest.bytecodeAudit.findings)) {
    issues.push({
      path: "submission.bytecodeAudit",
      message: "bytecodeAudit must be a structured audit report",
    });
  }
  if (!isPlainObject(manifest.readmes)) {
    issues.push({ path: "submission.readmes", message: "readmes must be an object" });
  }
  return issues.length > 0 ? { ok: false, errors: issues } : { ok: true, manifest };
}

/**
 * Finalizes an already-validated direct-upload SubmissionManifest with authoritative
 * hosted GitHub Release metadata without re-parsing, re-scanning, or re-hashing the archive.
 * @param {{ manifest: object, artifactUrl: string, releaseUrl: string, publishedAt: string, sourceRevision: string, repository: object, submittedAt?: string }} params
 * @returns {{ ok: true, manifest: object } | { ok: false, errors: Array<{ path: string, message: string }> }}
 */
export function finalizeDirectUploadManifest({
  manifest,
  artifactUrl,
  releaseUrl,
  publishedAt,
  sourceRevision,
  repository,
  submittedAt = publishedAt,
}) {
  const issues = [];
  if (!isPlainObject(manifest)) {
    return {
      ok: false,
      errors: [{ path: "submission", message: "manifest must be an object" }],
    };
  }
  if (!isPlainObject(manifest.release) || !isPlainObject(manifest.release.artifact)) {
    return {
      ok: false,
      errors: [
        { path: "submission.release", message: "manifest.release.artifact must be an object" },
      ],
    };
  }
  if (
    !isPlainObject(manifest.plugin) ||
    !Array.isArray(manifest.plugin.releases) ||
    manifest.plugin.releases.length === 0
  ) {
    return {
      ok: false,
      errors: [
        {
          path: "submission.plugin.releases",
          message: "manifest.plugin.releases must be non-empty",
        },
      ],
    };
  }

  const assetFileName = manifest.release.artifact.fileName;
  if (
    typeof assetFileName !== "string" ||
    !RE_FILE_NAME.test(assetFileName) ||
    assetFileName.length > 255
  ) {
    issues.push({
      path: "artifact.fileName",
      message: "fileName must match [A-Za-z0-9][A-Za-z0-9._-]*.(jar|zip)",
    });
  }
  if (!isValidUtcDateTime(publishedAt)) {
    issues.push({
      path: "release.publishedAt",
      message: "publishedAt must be a UTC ISO-8601 second timestamp",
    });
  }
  if (!isValidUtcDateTime(submittedAt)) {
    issues.push({
      path: "submittedAt",
      message: "submittedAt must be a UTC ISO-8601 second timestamp",
    });
  }
  if (typeof sourceRevision !== "string" || !RE_SOURCE_REVISION.test(sourceRevision)) {
    issues.push({
      path: "release.sourceRevision",
      message: "sourceRevision must be a 40-character lowercase hex commit SHA",
    });
  }

  const normalizedRepoUrl = normalizeGitHubRepositoryUrl(repository?.url);
  if (
    !isPlainObject(repository) ||
    !isPositiveSafeInt(repository.id) ||
    normalizedRepoUrl === null
  ) {
    issues.push({
      path: "repository",
      message: "repository must include positive numeric id and HTTPS GitHub URL",
    });
  } else {
    const repoSlugMatch = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(
      normalizedRepoUrl,
    );
    const repoOwner = repoSlugMatch[1];
    const repoName = repoSlugMatch[2];
    const releaseTag = repository.releaseTag;
    if (typeof releaseTag !== "string" || releaseTag.length === 0 || /[/?#\\]/.test(releaseTag)) {
      issues.push({
        path: "repository.releaseTag",
        message: "releaseTag must be a valid tag name",
      });
    } else if (typeof assetFileName === "string") {
      const expectedArtifactUrl = `https://github.com/${repoOwner}/${repoName}/releases/download/${releaseTag}/${assetFileName}`;
      if (artifactUrl !== expectedArtifactUrl) {
        issues.push({
          path: "artifact.url",
          message: `artifactUrl must equal "${expectedArtifactUrl}"`,
        });
      }
      const expectedReleaseUrl = `https://github.com/${repoOwner}/${repoName}/releases/tag/${releaseTag}`;
      if (releaseUrl !== expectedReleaseUrl) {
        issues.push({
          path: "release.releaseUrl",
          message: `releaseUrl must equal "${expectedReleaseUrl}"`,
        });
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, errors: issues };
  }

  const finalized = structuredClone(manifest);
  const previousRepoUrl = finalized.repository?.url;
  finalized.submittedAt = submittedAt;
  finalized.repository = {
    id: repository.id,
    fullName: repository.fullName ?? normalizedRepoUrl.replace("https://github.com/", ""),
    url: normalizedRepoUrl,
    defaultBranch: repository.defaultBranch ?? "main",
    releaseTag: repository.releaseTag,
    releaseUrl,
    sourceRevision,
    publishedAt,
  };
  finalized.release.publishedAt = publishedAt;
  finalized.release.releaseUrl = releaseUrl;
  finalized.release.sourceRevision = sourceRevision;
  finalized.release.artifact.url = artifactUrl;
  finalized.plugin.releases[0] = finalized.release;
  if (
    typeof previousRepoUrl === "string" &&
    previousRepoUrl !== normalizedRepoUrl &&
    finalized.plugin.support === `${previousRepoUrl}/issues` &&
    !finalized.overrides?.supportUrl
  ) {
    finalized.plugin.support = `${normalizedRepoUrl}/issues`;
  }

  return validateSubmissionManifest(finalized);
}

/**
 * Runs complete third-party plugin JAR preflight checks against Desktop Client policies,
 * Catalog v2 schema contracts, ownership locks, custom nickname/URL overrides, and JVM bytecode
 * scanning, returning a normalized SubmissionManifest on success.
 * @param {object} params
 * @returns {{ ok: true, manifest: object, isFirstClaim: boolean } | { ok: false, errors: Array<{ path: string, message: string }> }}
 */
export function runSubmissionPreflight({
  jarPathOrBytes,
  archiveContext = undefined,
  slug,
  assetFileName,
  artifactUrl,
  releaseUrl,
  channel = DEFAULT_CHANNEL,
  publishedAt,
  sourceRevision,
  submitter,
  repository,
  catalog,
  ownership,
  repoReadmes = {},
  submittedAt = publishedAt,
  overrides = undefined,
}) {
  const issues = [];

  const overridesCheck = normalizeSubmissionOverrides(overrides);
  if (!overridesCheck.ok) {
    issues.push(...overridesCheck.errors);
  }
  const cleanOverrides = overridesCheck.ok ? overridesCheck.overrides : {};

  if (typeof slug !== "string" || !RE_SLUG.test(slug) || slug.length > 100) {
    issues.push({ path: "slug", message: "slug must be lowercase kebab-case" });
  }
  if (
    typeof assetFileName !== "string" ||
    !RE_FILE_NAME.test(assetFileName) ||
    assetFileName.length > 255
  ) {
    issues.push({
      path: "artifact.fileName",
      message: "fileName must match [A-Za-z0-9][A-Za-z0-9._-]*.(jar|zip)",
    });
  }
  if (!ALLOWED_CHANNELS.includes(channel)) {
    issues.push({
      path: "release.channel",
      message: `channel must be one of ${ALLOWED_CHANNELS.join(", ")}`,
    });
  }
  if (!isValidUtcDateTime(publishedAt)) {
    issues.push({
      path: "release.publishedAt",
      message: "publishedAt must be a UTC ISO-8601 second timestamp",
    });
  }
  if (!isValidUtcDateTime(submittedAt)) {
    issues.push({
      path: "submittedAt",
      message: "submittedAt must be a UTC ISO-8601 second timestamp",
    });
  }
  if (typeof sourceRevision !== "string" || !RE_SOURCE_REVISION.test(sourceRevision)) {
    issues.push({
      path: "release.sourceRevision",
      message: "sourceRevision must be a 40-character lowercase hex commit SHA",
    });
  }

  const normalizedRepoUrl = normalizeGitHubRepositoryUrl(repository?.url);
  if (
    !isPlainObject(repository) ||
    !isPositiveSafeInt(repository.id) ||
    normalizedRepoUrl === null
  ) {
    issues.push({
      path: "repository",
      message: "repository must include positive numeric id and HTTPS GitHub URL",
    });
  } else {
    const repoSlugMatch = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(
      normalizedRepoUrl,
    );
    const repoOwner = repoSlugMatch[1];
    const repoName = repoSlugMatch[2];
    const releaseTag = repository.releaseTag;
    if (typeof releaseTag !== "string" || releaseTag.length === 0 || /[/?#\\]/.test(releaseTag)) {
      issues.push({
        path: "repository.releaseTag",
        message: "releaseTag must be a valid tag name",
      });
    } else {
      const expectedArtifactUrl = `https://github.com/${repoOwner}/${repoName}/releases/download/${releaseTag}/${assetFileName}`;
      if (artifactUrl !== expectedArtifactUrl) {
        issues.push({
          path: "artifact.url",
          message: `artifactUrl must equal "${expectedArtifactUrl}"`,
        });
      }
      const expectedReleaseUrl = `https://github.com/${repoOwner}/${repoName}/releases/tag/${releaseTag}`;
      if (releaseUrl !== expectedReleaseUrl) {
        issues.push({
          path: "release.releaseUrl",
          message: `releaseUrl must equal "${expectedReleaseUrl}"`,
        });
      }
    }
  }

  if (
    !isPlainObject(submitter) ||
    !isPositiveSafeInt(submitter.githubId) ||
    typeof submitter.login !== "string" ||
    submitter.login.length === 0
  ) {
    issues.push({
      path: "submitter",
      message: "submitter must include positive integer githubId and login",
    });
  }

  const providedContext = isParsedArchiveContext(archiveContext) ? archiveContext : undefined;
  let jarBytes;
  if (providedContext) {
    jarBytes = providedContext.bytes;
    if (jarBytes.byteLength < 1 || jarBytes.byteLength > MAX_ARTIFACT_SIZE) {
      return {
        ok: false,
        errors: [
          ...issues,
          {
            path: "jar.size",
            message: `JAR size must be between 1 and ${MAX_ARTIFACT_SIZE} bytes`,
          },
        ],
      };
    }
  } else {
    const jarRead = readBoundedJarBytes(jarPathOrBytes);
    if (!jarRead.ok) {
      return { ok: false, errors: [...issues, ...jarRead.errors] };
    }
    jarBytes = jarRead.bytes;
  }
  if (jarBytes.byteLength < 1 || jarBytes.byteLength > MAX_ARTIFACT_SIZE) {
    issues.push({
      path: "jar.size",
      message: `JAR size must be between 1 and ${MAX_ARTIFACT_SIZE} bytes`,
    });
  }

  const structure = inspectJarArchiveStructure(jarBytes, providedContext);
  if (!structure.ok) {
    return { ok: false, errors: [...issues, ...structure.errors] };
  }
  const entriesByName = structure.entriesByName;
  const parsedArchive = structure.archiveContext;

  const manifestEntry = [...entriesByName.values()].find(
    (entry) => entry.name.toLowerCase() === MANIFEST_ENTRY_LOWER,
  );
  if (manifestEntry) {
    try {
      const mfBytes = inflateZipEntry(parsedArchive, manifestEntry, MAX_DESCRIPTOR_BYTES);
      const mfText = decodeUtf8Fatal(mfBytes);
      if (RE_FORBIDDEN_MANIFEST_AGENT.test(mfText)) {
        issues.push({
          path: "jar.manifest",
          message: "META-INF/MANIFEST.MF must not declare Premain-Class or Agent-Class",
        });
      }
    } catch (error) {
      issues.push({
        path: "jar.manifest",
        message: `invalid META-INF/MANIFEST.MF: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  const descriptorEntry = entriesByName.get(DESCRIPTOR_ENTRY);
  if (!descriptorEntry) {
    const pythonEntry =
      entriesByName.get(PYTHON_DESCRIPTOR_ENTRY) ??
      [...entriesByName.values()].find((entry) => /^[^/]+\/plugin\.json$/.test(entry.name));
    if (pythonEntry) {
      return runPythonPluginPreflight({
        zipBytes: jarBytes,
        archiveContext: parsedArchive,
        entriesByName,
        archiveEntries: structure.archiveEntries,
        totalEntryCount: structure.totalEntryCount,
        totalUncompressedBytes: structure.totalUncompressedBytes,
        descriptorEntry: pythonEntry,
        assetFileName,
        artifactUrl,
        releaseUrl,
        sourceRevision,
        publishedAt,
        submittedAt,
        channel,
        slug,
        submitter,
        repository,
        normalizedRepoUrl,
        repoReadmes,
        cleanOverrides,
        catalog,
        ownership,
        issues,
      });
    }
    issues.push({
      path: "jar.descriptor",
      message: `missing ${DESCRIPTOR_ENTRY} or ${PYTHON_DESCRIPTOR_ENTRY}`,
    });
    return { ok: false, errors: issues };
  }

  let descriptorBytes;
  try {
    descriptorBytes = inflateZipEntry(parsedArchive, descriptorEntry, MAX_DESCRIPTOR_BYTES);
  } catch (error) {
    issues.push({
      path: "jar.descriptor",
      message: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, errors: issues };
  }

  const descriptor = validateAndParseDescriptor(descriptorBytes, issues);
  if (!descriptor || issues.length > 0) {
    return { ok: false, errors: issues };
  }

  const isDirectPackageUpload = submitter?.verificationReason === "direct_package_upload";
  if (!isDirectPackageUpload) {
    if (cleanOverrides.category !== undefined && cleanOverrides.category !== descriptor.category) {
      issues.push({
        path: "overrides.category",
        message: `GitHub Release JAR has immutable plugin.json category "${descriptor.category}" (use Direct Package Upload to override category without rebuilding)`,
      });
    }
    if (cleanOverrides.tags !== undefined) {
      const descTags = Array.isArray(descriptor.tags) ? descriptor.tags : [];
      const same =
        descTags.length === cleanOverrides.tags.length &&
        descTags.every((t, i) => t === cleanOverrides.tags[i]);
      if (!same) {
        issues.push({
          path: "overrides.tags",
          message: `GitHub Release JAR has immutable plugin.json tags [${descTags.join(", ")}] (use Direct Package Upload to override tags without rebuilding)`,
        });
      }
    }
  }

  const { effectiveAuthorCheck, ownershipResult } = validateAuthorOwnershipAndVersion({
    pluginId: descriptor.id,
    pluginVersion: descriptor.version,
    slug,
    effectiveAuthorCandidate: cleanOverrides.author ?? descriptor.authors[0].name.trim(),
    hasAuthorOverride: Boolean(cleanOverrides.author),
    submitter,
    repository,
    normalizedRepoUrl,
    catalog,
    ownership,
    issues,
  });

  const { bundlesByFile } = extractPropertiesMap(
    parsedArchive,
    entriesByName,
    descriptor.i18n,
    issues,
  );

  const requiresCubism = Boolean(descriptor.environment?.requiresCubism);
  let cubismVersions = [];
  const cubismEntry = entriesByName.get(CUBISM_SIDECAR_ENTRY);
  if (requiresCubism) {
    if (!cubismEntry) {
      issues.push({
        path: "jar.cubismVersions",
        message: `missing ${CUBISM_SIDECAR_ENTRY} when environment.requiresCubism is true`,
      });
    } else {
      try {
        const sidecarBytes = inflateZipEntry(parsedArchive, cubismEntry, MAX_CUBISM_SIDECAR_BYTES);
        cubismVersions = validateCubismSidecar(sidecarBytes, descriptor.id, issues);
      } catch (error) {
        issues.push({
          path: "jar.cubismVersions",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  let bytecodeAudit;
  try {
    bytecodeAudit = scanJarBytecode(parsedArchive, descriptor.permissions ?? []);
  } catch (error) {
    issues.push({
      path: "jar.bytecode",
      message: `bytecode scan failed: ${error instanceof Error ? error.message : String(error)}`,
    });
  }

  if (issues.length > 0) {
    return { ok: false, errors: issues };
  }

  const localized = buildLocalizedTexts(
    descriptor,
    descriptor.i18n,
    bundlesByFile,
    cleanOverrides.summaryOverrides ?? {},
  );
  const extractedReadmes = extractJarReadmes(parsedArchive);
  const initialReadmes = {};
  for (const [locale, doc] of Object.entries(extractedReadmes)) {
    initialReadmes[locale] = doc.content;
  }
  const readmes = mergeBoundedRepoReadmes(initialReadmes, repoReadmes);

  const jarSha256 = sha256Hex(jarBytes);
  const descriptorSha256 = sha256Hex(descriptorBytes);

  const { resolvedProjectUrl, resolvedSupportUrl } = resolveProjectAndSupportUrls({
    isDirectPackageUpload,
    descriptorWebsite: descriptor.website,
    submitterLogin: submitter.login,
    normalizedRepoUrl,
    cleanOverrides,
  });

  const release = {
    version: descriptor.version,
    channel,
    status: "active",
    publishedAt,
    category: cleanOverrides.category ?? descriptor.category,
    tags: [...(cleanOverrides.tags ?? descriptor.tags ?? [])],
    turboismApi: descriptor.turboismApi,
    requiresCubism,
    cubismVersions,
    platforms: [DEFAULT_PLATFORM],
    dependencies: (descriptor.dependencies ?? []).map((dep) => {
      const entry = {
        id: dep.id,
        version: dep.version,
        type: dep.type ?? "required",
        ordering: dep.ordering ?? "none",
      };
      if (dep.reason !== undefined) entry.reason = dep.reason;
      return entry;
    }),
    permissions: (descriptor.permissions ?? []).map((perm) => ({
      id: perm.id,
      scope: perm.scope ?? "application",
      reason: perm.reason,
    })),
    ...(descriptor.lifecycle?.hotReload !== undefined
      ? { hotReload: descriptor.lifecycle.hotReload }
      : {}),
    releaseUrl,
    sourceRevision,
    artifact: {
      mediaType: MEDIA_TYPE_JAR,
      fileName: assetFileName,
      url: artifactUrl,
      sha256: jarSha256,
      descriptorSha256,
      size: jarBytes.byteLength,
    },
  };

  const plugin = {
    id: descriptor.id,
    slug,
    name: localized.name,
    summary: localized.summary,
    trust: REVIEWED_THIRD_PARTY_TRUST,
    author: effectiveAuthorCheck.name,
    license: descriptor.license.trim(),
    repository: resolvedProjectUrl,
    support: resolvedSupportUrl,
    localizations: localized.localizations,
    releases: [release],
  };

  return assembleAndValidateSubmissionManifest({
    submittedAt,
    submitter,
    repository,
    normalizedRepoUrl,
    releaseUrl,
    sourceRevision,
    publishedAt,
    cleanOverrides,
    plugin,
    release,
    bytecodeAudit,
    readmes,
    isFirstClaim: ownershipResult.isFirstClaim,
  });
}

function validateAuthorOwnershipAndVersion({
  pluginId,
  pluginVersion,
  slug,
  effectiveAuthorCandidate,
  hasAuthorOverride,
  submitter,
  repository,
  normalizedRepoUrl,
  catalog,
  ownership,
  issues,
}) {
  const effectiveAuthorCheck = validateThirdPartyAuthorDisplayName(effectiveAuthorCandidate);
  if (!effectiveAuthorCheck.ok) {
    issues.push({
      path: hasAuthorOverride ? "overrides.author" : "descriptor.authors[0].name",
      message: effectiveAuthorCheck.error,
    });
  }

  const ownershipResult = validatePluginNamespaceAndOwnership({
    pluginId,
    slug,
    submitterGithubId: submitter.githubId,
    repoId: repository.id,
    repositoryUrl: normalizedRepoUrl,
    catalog,
    ownership,
    allowSameOwnerHostedSwitch: true,
  });
  if (!ownershipResult.ok) {
    issues.push(...ownershipResult.errors);
  }

  const existingCatalogPlugin = Array.isArray(catalog?.plugins)
    ? catalog.plugins.find((item) => isPlainObject(item) && item.id === pluginId)
    : null;
  if (existingCatalogPlugin && Array.isArray(existingCatalogPlugin.releases)) {
    const incomingVersion = parseStrictVersion(pluginVersion);
    for (const existingRelease of existingCatalogPlugin.releases) {
      const existingVersion = parseStrictVersion(existingRelease.version);
      if (
        incomingVersion &&
        existingVersion &&
        compareVersions(incomingVersion, existingVersion) <= 0
      ) {
        issues.push({
          path: "release.version",
          message: `version ${pluginVersion} must be strictly higher than existing release ${existingRelease.version}`,
        });
      }
    }
  }

  return { effectiveAuthorCheck, ownershipResult };
}

function mergeBoundedRepoReadmes(baseReadmes, repoReadmes) {
  const readmes = { ...baseReadmes };
  for (const [locale, fallbackMarkdown] of Object.entries(repoReadmes)) {
    if (
      !readmes[locale] &&
      typeof fallbackMarkdown === "string" &&
      fallbackMarkdown.trim().length > 0 &&
      Buffer.byteLength(fallbackMarkdown, "utf8") <= MAX_README_BYTES
    ) {
      readmes[locale] = fallbackMarkdown;
    }
  }
  return readmes;
}

function resolveProjectAndSupportUrls({
  isDirectPackageUpload,
  descriptorWebsite,
  submitterLogin,
  normalizedRepoUrl,
  cleanOverrides,
}) {
  const descriptorHttpsWebsite = normalizeCustomHttpsUrl(descriptorWebsite);
  const defaultHomepageUrl = isDirectPackageUpload
    ? (descriptorHttpsWebsite ?? `https://github.com/${submitterLogin}`)
    : normalizedRepoUrl;
  const resolvedProjectUrl = cleanOverrides.homepageUrl ?? defaultHomepageUrl;

  const defaultSupportUrl = isDirectPackageUpload
    ? (cleanOverrides.homepageUrl ?? descriptorHttpsWebsite ?? `${normalizedRepoUrl}/issues`)
    : `${normalizedRepoUrl}/issues`;
  const resolvedSupportUrl = cleanOverrides.supportUrl ?? defaultSupportUrl;

  return { resolvedProjectUrl, resolvedSupportUrl };
}

function assembleAndValidateSubmissionManifest({
  submittedAt,
  submitter,
  repository,
  normalizedRepoUrl,
  releaseUrl,
  sourceRevision,
  publishedAt,
  cleanOverrides,
  plugin,
  release,
  bytecodeAudit,
  readmes,
  isFirstClaim,
}) {
  const hasAnyOverrides = Object.keys(cleanOverrides).length > 0;
  const manifest = {
    format: SUBMISSION_FORMAT,
    schemaVersion: SUBMISSION_SCHEMA_VERSION,
    submittedAt,
    submitter: {
      githubId: submitter.githubId,
      login: submitter.login,
      name: typeof submitter.name === "string" ? submitter.name : "",
      verificationReason: submitter.verificationReason ?? "repo_owner",
    },
    repository: {
      id: repository.id,
      fullName: repository.fullName ?? normalizedRepoUrl.replace("https://github.com/", ""),
      url: normalizedRepoUrl,
      defaultBranch: repository.defaultBranch ?? "main",
      releaseTag: repository.releaseTag,
      releaseUrl,
      sourceRevision,
      publishedAt,
    },
    ...(hasAnyOverrides ? { overrides: cleanOverrides } : {}),
    plugin,
    release,
    bytecodeAudit,
    readmes,
  };

  const manifestValidation = validateSubmissionManifest(manifest);
  if (!manifestValidation.ok) {
    return { ok: false, errors: manifestValidation.errors };
  }

  return {
    ok: true,
    manifest,
    isFirstClaim,
  };
}

function runPythonPluginPreflight({
  zipBytes,
  archiveContext = undefined,
  entriesByName,
  archiveEntries = [],
  totalEntryCount,
  totalUncompressedBytes,
  descriptorEntry,
  assetFileName,
  artifactUrl,
  releaseUrl,
  sourceRevision,
  publishedAt,
  submittedAt,
  channel,
  slug,
  submitter,
  repository,
  normalizedRepoUrl,
  repoReadmes,
  cleanOverrides,
  catalog,
  ownership,
  issues,
}) {
  if (zipBytes.byteLength > MAX_PYTHON_ZIP_BYTES) {
    issues.push({
      path: "zip.size",
      message: `Python plugin ZIP exceeds the 32 MiB (${MAX_PYTHON_ZIP_BYTES} bytes) compressed limit`,
    });
  }
  if (totalUncompressedBytes > MAX_PYTHON_UNCOMPRESSED_BYTES) {
    issues.push({
      path: "zip.uncompressedSize",
      message: `Python plugin ZIP exceeds the 128 MiB (${MAX_PYTHON_UNCOMPRESSED_BYTES} bytes) uncompressed limit`,
    });
  }
  if (totalEntryCount > MAX_PYTHON_ZIP_ENTRIES) {
    issues.push({
      path: "zip.entries",
      message: `Python plugin ZIP exceeds the ${MAX_PYTHON_ZIP_ENTRIES} entry limit`,
    });
  }

  let descriptorBytes;
  try {
    descriptorBytes = inflateZipEntry(
      archiveContext ?? zipBytes,
      descriptorEntry,
      MAX_PYTHON_DESCRIPTOR_BYTES,
    );
  } catch (error) {
    issues.push({
      path: "zip.descriptor",
      message: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, errors: issues };
  }

  const parsed = parseStrictJsonBytes(descriptorBytes);
  if (!parsed.ok || !isPlainObject(parsed.value)) {
    issues.push({
      path: "zip.descriptor",
      message: `Python plugin.json must be valid strict UTF-8 JSON object: ${parsed.ok ? "not an object" : parsed.message}`,
    });
    return { ok: false, errors: issues };
  }
  const d = parsed.value;
  for (const field of Object.keys(d)) {
    if (!PYTHON_ALLOWED_FIELDS.has(field)) {
      issues.push({
        path: `descriptor.${field}`,
        message: `Unknown Python plugin.json field: ${field}`,
      });
    }
  }
  if (!PYTHON_ADMITTED_SCHEMAS.has(d.schemaVersion)) {
    issues.push({
      path: "descriptor.schemaVersion",
      message: "Python plugin.json requires schemaVersion 2, 3, 4, or 5",
    });
  }
  if (d.format !== undefined && d.format !== DESCRIPTOR_FORMAT) {
    issues.push({
      path: "descriptor.format",
      message: `format must be "${DESCRIPTOR_FORMAT}"`,
    });
  }
  if (d.category !== undefined) {
    if (typeof d.category !== "string" || !OFFICIAL_CATEGORIES.includes(d.category)) {
      issues.push({
        path: "descriptor.category",
        message: `category must be one of the official categories: ${OFFICIAL_CATEGORIES.join(", ")}`,
      });
    }
  }
  if (d.tags !== undefined) {
    if (!Array.isArray(d.tags) || d.tags.length > MAX_TAGS) {
      issues.push({
        path: "descriptor.tags",
        message: `tags must be an array of at most ${MAX_TAGS} tokens`,
      });
    } else {
      const seenTags = new Set();
      d.tags.forEach((tag, index) => {
        if (!isValidKebabToken(tag)) {
          issues.push({
            path: `descriptor.tags[${index}]`,
            message: "tag must be a 2-32 character lowercase kebab-case token",
          });
        } else if (seenTags.has(tag)) {
          issues.push({ path: `descriptor.tags[${index}]`, message: `duplicate tag "${tag}"` });
        } else {
          seenTags.add(tag);
        }
      });
    }
  }
  if (d.lifecycle !== undefined) {
    if (d.hotReload !== undefined) {
      issues.push({
        path: "descriptor.lifecycle",
        message: "Python plugin.json cannot declare both hotReload and lifecycle",
      });
    }
    if (!isPlainObject(d.lifecycle)) {
      issues.push({ path: "descriptor.lifecycle", message: "lifecycle must be an object" });
    } else if (d.lifecycle.hotReload !== undefined && typeof d.lifecycle.hotReload !== "boolean") {
      issues.push({
        path: "descriptor.lifecycle.hotReload",
        message: "lifecycle.hotReload must be a boolean",
      });
    }
  }
  if (d.i18n !== undefined && !isPlainObject(d.i18n)) {
    issues.push({ path: "descriptor.i18n", message: "i18n must be an object when provided" });
  }
  if (d.resources !== undefined && !Array.isArray(d.resources)) {
    issues.push({
      path: "descriptor.resources",
      message: "resources must be an array when provided",
    });
  }
  const reqStr = (field, maxLen) => {
    const val = d[field];
    if (typeof val !== "string" || val.trim().length === 0 || val.trim().length > maxLen) {
      issues.push({
        path: `descriptor.${field}`,
        message: `${field} must be a non-empty string (1-${maxLen} chars)`,
      });
      return "";
    }
    return val.trim();
  };
  const pluginId = reqStr("id", 128);
  const pluginName = reqStr("name", 256);
  const pluginVersion = reqStr("version", 128);
  const language = reqStr("language", 32);
  if (language && !PYTHON_ALLOWED_LANGUAGES.has(language.toLowerCase())) {
    issues.push({
      path: "descriptor.language",
      message: `Unsupported Python plugin language "${language}" (expected "py" or "python")`,
    });
  }
  const rawEntry = reqStr("entry", 512);

  const descriptorPrefix = descriptorEntry.name.includes("/")
    ? descriptorEntry.name.slice(0, descriptorEntry.name.lastIndexOf("/") + 1)
    : "";

  const PYTHON_DISALLOWED_ARCHIVE_EXTENSIONS = [
    { ext: ".pyc", label: "precompiled Python bytecode (.pyc)" },
    { ext: ".pyo", label: "precompiled Python bytecode (.pyo)" },
    { ext: ".whl", label: "nested Python wheel archive (.whl)" },
    { ext: ".egg", label: "nested Python egg archive (.egg)" },
  ];
  for (const entry of archiveEntries) {
    if (entry.name.endsWith("/")) continue;
    const lowerName = entry.name.toLowerCase();
    const disallowed = PYTHON_DISALLOWED_ARCHIVE_EXTENSIONS.find(({ ext }) =>
      lowerName.endsWith(ext),
    );
    if (disallowed) {
      issues.push({
        path: `zip.entry.${entry.name}`,
        message: `Python plugin archive must not contain ${disallowed.label}: ${entry.name}`,
      });
    }
  }

  let effectiveVendorDir = "vendor";
  if (
    isPlainObject(d.python) &&
    typeof d.python.vendorDir === "string" &&
    d.python.vendorDir.trim().length > 0
  ) {
    const rawVendorDir = d.python.vendorDir;
    const trimmedVendorDir = rawVendorDir.trim();
    const normalizedVendorDir = trimmedVendorDir.endsWith("/")
      ? trimmedVendorDir.slice(0, -1)
      : trimmedVendorDir;
    if (
      !rawVendorDir.includes("\0") &&
      !trimmedVendorDir.includes("\\") &&
      !trimmedVendorDir.includes(":") &&
      validateSafeEntryPath(normalizedVendorDir, false)
    ) {
      effectiveVendorDir = normalizedVendorDir;
    }
  }
  const effectiveVendorPrefix = `${descriptorPrefix}${effectiveVendorDir}/`;

  if (rawEntry) {
    const colonIdx = rawEntry.indexOf(":");
    const entryFile = (colonIdx >= 0 ? rawEntry.slice(0, colonIdx) : rawEntry)
      .trim()
      .replace(/\\/g, "/");
    if (
      !entryFile ||
      entryFile.includes("\0") ||
      entryFile.startsWith("/") ||
      entryFile.includes("..")
    ) {
      issues.push({
        path: "descriptor.entry",
        message: `Invalid Python plugin entry path: ${rawEntry}`,
      });
    } else if (!entryFile.toLowerCase().endsWith(".py")) {
      issues.push({
        path: "descriptor.entry",
        message: `Python plugin entry must point to a .py source file: ${rawEntry}`,
      });
    } else {
      const normalizedEntrySegments = entryFile
        .split("/")
        .filter((segment) => segment.length > 0 && segment !== ".");
      const normalizedEntryPath = `${descriptorPrefix}${normalizedEntrySegments.join("/")}`;
      if (normalizedEntryPath.toLowerCase().startsWith(effectiveVendorPrefix.toLowerCase())) {
        issues.push({
          path: "descriptor.entry",
          message: `Python plugin entry must not reside inside vendorDir (${effectiveVendorDir}/): ${rawEntry}`,
        });
      } else {
        const expectedEntryPath = `${descriptorPrefix}${entryFile}`;
        if (!entriesByName.has(expectedEntryPath)) {
          issues.push({
            path: "descriptor.entry",
            message: `Python plugin entry file is missing in archive: ${expectedEntryPath}`,
          });
        }
      }
    }
  }

  const authors = Array.isArray(d.authors) ? d.authors : [];
  const firstAuthorName =
    authors.length > 0
      ? typeof authors[0] === "string"
        ? authors[0].trim()
        : isPlainObject(authors[0]) && typeof authors[0].name === "string"
          ? authors[0].name.trim()
          : ""
      : "";
  const { effectiveAuthorCheck, ownershipResult } = validateAuthorOwnershipAndVersion({
    pluginId,
    pluginVersion,
    slug,
    effectiveAuthorCandidate: cleanOverrides.author ?? (firstAuthorName || submitter.login),
    hasAuthorOverride: Boolean(cleanOverrides.author),
    submitter,
    repository,
    normalizedRepoUrl,
    catalog,
    ownership,
    issues,
  });

  if (d.python !== undefined) {
    if (!isPlainObject(d.python)) {
      issues.push({ path: "descriptor.python", message: "python must be an object" });
    } else {
      for (const field of Object.keys(d.python)) {
        if (!PYTHON_ALLOWED_CONFIG_FIELDS.has(field)) {
          issues.push({
            path: `descriptor.python.${field}`,
            message: `Unknown Python plugin.json python field: ${field}`,
          });
        }
      }
      if (d.python.requiresPython !== undefined) {
        if (
          typeof d.python.requiresPython !== "string" ||
          d.python.requiresPython.trim().length === 0 ||
          d.python.requiresPython.trim().length > 128
        ) {
          issues.push({
            path: "descriptor.python.requiresPython",
            message: "python.requiresPython must be a non-empty string (1-128 chars)",
          });
        } else {
          const pep440 = validatePep440RequiresPython(d.python.requiresPython);
          if (!pep440.ok) {
            issues.push({
              path: "descriptor.python.requiresPython",
              message: pep440.message,
            });
          }
        }
      }
      if (d.python.vendorDir !== undefined) {
        const rawVendorDir = d.python.vendorDir;
        if (typeof rawVendorDir !== "string" || rawVendorDir.trim().length === 0) {
          issues.push({
            path: "descriptor.python.vendorDir",
            message: "python.vendorDir must be a non-empty relative directory path",
          });
        } else {
          const trimmedVendorDir = rawVendorDir.trim();
          const normalizedVendorDir = trimmedVendorDir.endsWith("/")
            ? trimmedVendorDir.slice(0, -1)
            : trimmedVendorDir;
          if (
            rawVendorDir.includes("\0") ||
            trimmedVendorDir.includes("\\") ||
            trimmedVendorDir.includes(":") ||
            !validateSafeEntryPath(normalizedVendorDir, false)
          ) {
            issues.push({
              path: "descriptor.python.vendorDir",
              message: `Invalid Python plugin vendorDir path: ${rawVendorDir}`,
            });
          } else {
            const expectedVendorExact = `${descriptorPrefix}${normalizedVendorDir}`;
            const expectedVendorPrefix = `${expectedVendorExact}/`;
            const vendorSegments = normalizedVendorDir.split("/");
            const ancestorPaths = new Set();
            let currentAncestor = descriptorPrefix;
            for (let i = 0; i < vendorSegments.length - 1; i += 1) {
              currentAncestor += vendorSegments[i];
              ancestorPaths.add(currentAncestor);
              ancestorPaths.add(`${currentAncestor}/`);
              currentAncestor += "/";
            }

            let vendorExists = false;
            let vendorTargetInvalid = false;
            for (const entry of archiveEntries) {
              if (ancestorPaths.has(entry.name) && isSymlinkEntry(entry)) {
                vendorTargetInvalid = true;
                issues.push({
                  path: "descriptor.python.vendorDir",
                  message: `Python plugin vendorDir must not traverse symbolic links: ${entry.name}`,
                });
                continue;
              }
              if (entry.name === expectedVendorExact) {
                vendorTargetInvalid = true;
                issues.push({
                  path: "descriptor.python.vendorDir",
                  message: isSymlinkEntry(entry)
                    ? `Python plugin vendorDir must not be a symbolic link: ${entry.name}`
                    : `Python plugin vendorDir must be a directory, not a file: ${entry.name}`,
                });
                continue;
              }
              if (
                entry.name === expectedVendorPrefix ||
                entry.name.startsWith(expectedVendorPrefix)
              ) {
                vendorExists = true;
                if (isSymlinkEntry(entry)) {
                  vendorTargetInvalid = true;
                  issues.push({
                    path: "descriptor.python.vendorDir",
                    message: `Python plugin vendorDir must not contain symbolic links: ${entry.name}`,
                  });
                }
              }
            }
            if (!vendorExists && !vendorTargetInvalid) {
              issues.push({
                path: "descriptor.python.vendorDir",
                message: `Python plugin vendorDir directory is missing in archive: ${expectedVendorExact}`,
              });
            }
          }
        }
      }
    }
  }

  if (d.environment !== undefined) {
    if (!isPlainObject(d.environment)) {
      issues.push({ path: "descriptor.environment", message: "environment must be an object" });
    } else if (
      d.environment.requiresCubism !== undefined &&
      typeof d.environment.requiresCubism !== "boolean"
    ) {
      issues.push({
        path: "descriptor.environment.requiresCubism",
        message: "environment.requiresCubism must be a boolean",
      });
    }
  }

  const requiresCubism = Boolean(isPlainObject(d.environment) && d.environment.requiresCubism);
  let cubismVersions = [];
  if (requiresCubism) {
    const cubismEntry =
      entriesByName.get(`${descriptorPrefix}cubism-versions.json`) ??
      entriesByName.get(CUBISM_SIDECAR_ENTRY);
    if (!cubismEntry) {
      issues.push({
        path: "zip.cubismVersions",
        message: `missing ${descriptorPrefix}cubism-versions.json when environment.requiresCubism is true`,
      });
    } else {
      try {
        const sidecarBytes = inflateZipEntry(
          archiveContext ?? zipBytes,
          cubismEntry,
          MAX_CUBISM_SIDECAR_BYTES,
        );
        cubismVersions = validateCubismSidecar(sidecarBytes, pluginId, issues);
      } catch (error) {
        issues.push({
          path: "zip.cubismVersions",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  const initialReadmes = {};
  try {
    const extractedReadmes = extractJarReadmes(archiveContext ?? zipBytes);
    for (const [locale, doc] of Object.entries(extractedReadmes)) {
      initialReadmes[locale] = doc.content;
    }
  } catch (error) {
    issues.push({
      path: "zip.readmes",
      message: error instanceof Error ? error.message : String(error),
    });
  }

  if (issues.length > 0) {
    return { ok: false, errors: issues };
  }

  const summaryBase =
    typeof d.description === "string" && d.description.trim().length > 0
      ? d.description.trim()
      : pluginName;
  const summaryOverrides = cleanOverrides.summaryOverrides ?? {};
  const englishSummary = sliceByCodePoints(summaryOverrides.en ?? summaryBase, 500);
  const localizedSummary = (locale) =>
    sliceByCodePoints(summaryOverrides[locale] ?? summaryOverrides.en ?? summaryBase, 500);
  const localizedName = sliceByCodePoints(pluginName, 120);
  const localizations = {
    "zh-Hans": { name: localizedName, summary: localizedSummary("zh-Hans") },
    "zh-Hant": { name: localizedName, summary: localizedSummary("zh-Hant") },
    ja: { name: localizedName, summary: localizedSummary("ja") },
    ko: { name: localizedName, summary: localizedSummary("ko") },
  };

  const readmes = mergeBoundedRepoReadmes(initialReadmes, repoReadmes);

  const isDirectPackageUpload = submitter?.verificationReason === "direct_package_upload";
  const { resolvedProjectUrl, resolvedSupportUrl } = resolveProjectAndSupportUrls({
    isDirectPackageUpload,
    descriptorWebsite: d.website,
    submitterLogin: submitter.login,
    normalizedRepoUrl,
    cleanOverrides,
  });

  const baseTags = cleanOverrides.tags
    ? [...cleanOverrides.tags]
    : Array.isArray(d.tags)
      ? [...d.tags]
      : [];
  if (!baseTags.some((t) => t.toLowerCase() === "python") && baseTags.length < MAX_TAGS) {
    baseTags.unshift("python");
  }

  const licenseText =
    typeof d.license === "string" && d.license.trim().length > 0 ? d.license.trim() : "Unspecified";
  const turboismApi =
    typeof d.turboismApi === "string" && d.turboismApi.trim().length > 0
      ? d.turboismApi.trim()
      : DEFAULT_PYTHON_API;
  const resolvedCategory =
    cleanOverrides.category ??
    (typeof d.category === "string" && OFFICIAL_CATEGORIES.includes(d.category)
      ? d.category
      : DEFAULT_PYTHON_CATEGORY);
  const resolvedHotReload =
    isPlainObject(d.lifecycle) && d.lifecycle.hotReload !== undefined
      ? Boolean(d.lifecycle.hotReload)
      : d.hotReload !== undefined
        ? Boolean(d.hotReload)
        : undefined;

  const release = {
    version: pluginVersion,
    channel,
    status: "active",
    publishedAt,
    category: resolvedCategory,
    tags: baseTags,
    turboismApi,
    requiresCubism,
    cubismVersions,
    platforms: [DEFAULT_PLATFORM],
    dependencies: (Array.isArray(d.dependencies) ? d.dependencies : []).map((dep) => ({
      id: dep.id,
      version: dep.version ?? dep.versionRange ?? "[0.0.0,)",
      type: dep.type ?? (dep.optional ? "optional" : "required"),
      ordering: dep.ordering ?? "after",
    })),
    permissions: (Array.isArray(d.permissions) ? d.permissions : []).map((perm) =>
      typeof perm === "string"
        ? { id: perm.trim(), scope: "application", reason: "Declared by Python plugin manifest." }
        : {
            id: perm.id,
            scope: perm.scope ?? "application",
            reason: perm.reason ?? "Declared by Python plugin manifest.",
          },
    ),
    ...(resolvedHotReload !== undefined ? { hotReload: resolvedHotReload } : {}),
    runtime: "python",
    releaseUrl,
    sourceRevision,
    artifact: {
      mediaType: MEDIA_TYPE_ZIP,
      fileName: assetFileName,
      url: artifactUrl,
      sha256: sha256Hex(zipBytes),
      descriptorSha256: sha256Hex(descriptorBytes),
      size: zipBytes.byteLength,
    },
  };

  const plugin = {
    id: pluginId,
    slug,
    name: pluginName,
    summary: englishSummary,
    trust: REVIEWED_THIRD_PARTY_TRUST,
    author: effectiveAuthorCheck.name,
    license: licenseText,
    repository: resolvedProjectUrl,
    support: resolvedSupportUrl,
    localizations,
    releases: [release],
  };

  let bytecodeAudit;
  try {
    bytecodeAudit = scanPythonZip(archiveContext ?? zipBytes, release.permissions, {
      vendorDir: effectiveVendorDir,
    });
  } catch (error) {
    return {
      ok: false,
      errors: [
        {
          path: "artifact",
          message: `Python AST audit failed: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }

  return assembleAndValidateSubmissionManifest({
    submittedAt,
    submitter,
    repository,
    normalizedRepoUrl,
    releaseUrl,
    sourceRevision,
    publishedAt,
    cleanOverrides,
    plugin,
    release,
    bytecodeAudit,
    readmes,
    isFirstClaim: ownershipResult.isFirstClaim,
  });
}
