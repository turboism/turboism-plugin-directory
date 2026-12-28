/**
 * Single shared Python plugin.json validation and normalization module for both
 * submission preflight (`lib/submissions/preflight.mjs`) and catalog descriptor
 * binding (`lib/catalog-v2/catalog.mjs`).
 *
 * Strictly aligned with `PythonPluginManifestReader.java` and
 * `PythonVersionSpec.java` in `turboism/Turboism`:
 * - 64 KiB (`64 * 1024`) maximum size for `plugin.json`
 * - `language` must be `"python"` or `"py"` (case-insensitive, matching `ScriptLanguage.fromId`)
 * - `entry` validates `file[:symbol]` syntax (rejecting empty file/symbol, trailing colon,
 *   absolute paths, or path traversal)
 * - `python.requiresPython` is strictly parsed against PEP 440 version specifier syntax
 * - `environment.requiresCubism` defaults to `true` when `environment` is omitted/null;
 *   when `environment` is an explicit object without `requiresCubism`, v2 defaults to `true`
 *   while v3-v5 default to `false` (matching `PythonPluginManifestReader` + `PluginDescriptorParser`)
 * - `turboismApi` is required as a non-empty string in `schemaVersion` 3-5; only
 *   `schemaVersion === 2` falls back to the deprecated `[0.70.0,1.0.0)` default when
 *   omitted or `null` (emitting a deprecation warning), while blank or non-string values
 *   are rejected across all schema versions.
 * - Legacy v2 shorthands (top-level `hotReload`, string `permissions`, string `authors`,
 *   missing `permissions[].reason`, dependency `versionRange`/`optional`) are allowed ONLY
 *   when `schemaVersion === 2`; `schemaVersion` 3-5 require canonical forms (`category`,
 *   `lifecycle.hotReload`, object permissions with non-empty `reason`, object authors,
 *   dependency `version`/`type`).
 */

import { isKnownPermissionId } from "../permissions/taxonomy.mjs";

export const MAX_PYTHON_MANIFEST_BYTES = 64 * 1024;
export const MAX_PYTHON_PERMISSIONS = 64;
export const MAX_PERMISSION_REASON_CODE_POINTS = 2000;
export const PYTHON_ADMITTED_SCHEMAS = new Set([2, 3, 4, 5]);
export const DEFAULT_PYTHON_API = "[0.70.0,1.0.0)";
export const DEFAULT_DEPENDENCY_RANGE = "[0.0.0,)";
export const DEFAULT_PERMISSION_SCOPE = "application";
export const DEFAULT_PERMISSION_REASON = "Declared by Python plugin manifest.";
export const CANONICAL_DESCRIPTOR_FORMAT = "turboism.plugin.meta";

// Cumulative per-schema allowed root fields aligned with DescriptorSchemaTier.java:L68-L118
// plus Python-only root fields (`language`, `entry`, `python`, and v2-only `hotReload`).
const PYTHON_BASE_FIELDS = Object.freeze([
  "format",
  "schemaVersion",
  "id",
  "name",
  "version",
  "description",
  "turboismApi",
  "language",
  "entry",
  "authors",
  "license",
  "website",
  "permissions",
  "dependencies",
  "environment",
  "lifecycle",
  "python",
  "i18n",
  "capabilities",
  "resources",
]);

const PYTHON_V2_ALLOWED_FIELDS = new Set([...PYTHON_BASE_FIELDS, "hotReload"]);
const PYTHON_V3_ALLOWED_FIELDS = new Set([...PYTHON_BASE_FIELDS, "category", "tags"]);
const PYTHON_V4_ALLOWED_FIELDS = new Set([
  ...PYTHON_V3_ALLOWED_FIELDS,
  "eventExports",
  "eventImports",
]);
const PYTHON_V5_ALLOWED_FIELDS = new Set([...PYTHON_V4_ALLOWED_FIELDS, "eventContracts"]);
const PYTHON_ALL_KNOWN_FIELDS = new Set([...PYTHON_V5_ALLOWED_FIELDS, "hotReload"]);

export const PYTHON_ALLOWED_FIELDS_BY_SCHEMA = new Map([
  [2, PYTHON_V2_ALLOWED_FIELDS],
  [3, PYTHON_V3_ALLOWED_FIELDS],
  [4, PYTHON_V4_ALLOWED_FIELDS],
  [5, PYTHON_V5_ALLOWED_FIELDS],
]);

export const PYTHON_ALLOWED_CONFIG_FIELDS = new Set(["requiresPython", "vendorDir"]);
export const PYTHON_ALLOWED_ENV_FIELDS = new Set(["requiresCubism", "ui"]);
export const PYTHON_ALLOWED_I18N_FIELDS = new Set(["baseName", "locales"]);
export const ALLOWED_ENV_UI = Object.freeze(["none", "swing", "embedded"]);

const RE_LOCALE_ID = /^[A-Za-z]{2,8}(?:[-_][A-Za-z0-9]{1,8})*$/;

const DEFAULT_PERMISSION_SCOPES = ["application", "user"];
const DEFAULT_DEPENDENCY_TYPES = ["required", "optional"];
const DEFAULT_ORDERING_VALUES = ["none", "before", "after"];

const MAX_INT32 = 2147483647;
const CLAUSE_PATTERN = /^\s*(===|~=|==|!=|<=|>=|<|>)\s*([^\s,;]+)\s*$/;
const PEP440_VERSION_PATTERN =
  /^v?(?:(?<epoch>[0-9]+)!)?(?<release>[0-9]+(?:\.[0-9]+)*)(?:[._-]?(?<preL>alpha|beta|preview|pre|rc|a|b|c)[._-]?(?<preN>[0-9]+)?)?(?:(?:-(?<postN1>[0-9]+))|(?:[._-]?(?<postL>post|rev|r)[._-]?(?<postN2>[0-9]+)?))?(?:[._-]?(?<devL>dev)[._-]?(?<devN>[0-9]+)?)?(?:\+(?<local>[a-z0-9]+(?:[._-][a-z0-9]+)*))?$/i;
const WILDCARD_VERSION_PATTERN = /^v?(?:(?<epoch>[0-9]+)!)?(?<release>[0-9]+(?:\.[0-9]+)*)\.\*$/i;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Matches `DescriptorPredicates.isResourceBaseName` in `Turboism`.
 * @param {unknown} value
 * @returns {boolean}
 */
function isNormalizedResourceBaseName(value) {
  if (typeof value !== "string") return false;
  if (
    value.trim().length === 0 ||
    value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    value.endsWith(".properties") ||
    value.endsWith("/")
  ) {
    return false;
  }
  const parts = value.split("/");
  for (const part of parts) {
    if (part.length === 0 || part === "." || part === "..") {
      return false;
    }
  }
  return true;
}

/**
 * Matches `DescriptorPredicates.isLocaleId` in `Turboism`.
 * @param {unknown} value
 * @returns {boolean}
 */
function isValidLocaleId(value) {
  return typeof value === "string" && (value === "base" || RE_LOCALE_ID.test(value));
}

/**
 * Matches `ScriptLanguage.fromId` in `Turboism`: accepts `"py"` or `"python"`
 * (case-insensitive after trimming).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidPythonLanguage(value) {
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "python" || normalized === "py";
}

/**
 * Parses and validates a Python `entry` string (`path/to/main.py` or `path/to/main.py:Symbol`),
 * matching `PythonPluginManifestReader.splitEntry` and `validateEntryInMemory`.
 * @param {unknown} rawEntry
 * @returns {{ ok: true, filePart: string, symbolPart: string } | { ok: false, message: string }}
 */
export function parsePythonEntry(rawEntry) {
  if (typeof rawEntry !== "string") {
    return { ok: false, message: "entry must be a non-empty string (1-512 chars)" };
  }
  const trimmed = rawEntry.trim();
  if (trimmed.length === 0 || trimmed.length > 512) {
    return { ok: false, message: "entry must be a non-empty string (1-512 chars)" };
  }
  if (trimmed.includes("\0")) {
    return { ok: false, message: `Invalid Python plugin entry format: ${rawEntry}` };
  }

  let filePart;
  let symbolPart;
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx >= 0) {
    filePart = trimmed.slice(0, colonIdx).trim();
    symbolPart = trimmed.slice(colonIdx + 1).trim();
    if (filePart.length === 0 || symbolPart.length === 0) {
      return { ok: false, message: `Invalid Python plugin entry format: ${rawEntry}` };
    }
  } else {
    filePart = trimmed;
    symbolPart = "";
  }

  const normalizedRaw = filePart.replace(/\\/g, "/");
  if (
    normalizedRaw.startsWith("/") ||
    normalizedRaw.includes(":") ||
    normalizedRaw.includes("\0")
  ) {
    return { ok: false, message: `Python plugin entry must be relative: ${rawEntry}` };
  }

  const rawSegments = normalizedRaw.split("/");
  const stack = [];
  for (const segment of rawSegments) {
    if (segment === "" || segment === ".") {
      if (segment === "" && rawSegments.length > 1) {
        return { ok: false, message: `Invalid Python plugin entry path: ${rawEntry}` };
      }
      continue;
    }
    if (segment === "..") {
      return { ok: false, message: `Invalid Python plugin entry path: ${rawEntry}` };
    }
    stack.push(segment);
  }
  if (stack.length === 0) {
    return { ok: false, message: `Invalid Python plugin entry path: ${rawEntry}` };
  }

  return { ok: true, filePart: stack.join("/"), symbolPart };
}

function isNonNegativeInt32(digits) {
  if (typeof digits !== "string" || digits.length === 0) return false;
  const value = Number(digits);
  return Number.isInteger(value) && value >= 0 && value <= MAX_INT32;
}

/**
 * Parses and validates a PEP 440 version specifier set (e.g. `">=3.10,<3.14"`,
 * `"~=3.11"`, `"==3.12.*"`), matching `PythonVersionSpec.parse` in `Turboism`.
 * @param {unknown} specifier
 * @returns {{ ok: true, normalized: string } | { ok: false, message: string }}
 */
export function parsePep440VersionSpec(specifier) {
  if (typeof specifier !== "string") {
    return { ok: false, message: "requiresPython must be a string" };
  }
  const trimmed = specifier.trim();
  if (trimmed.length === 0 || trimmed.length > 128) {
    return { ok: false, message: "requiresPython must contain 1-128 characters" };
  }

  const parts = trimmed.split(",");
  const normalizedClauses = [];
  for (const part of parts) {
    const clauseText = part.trim();
    if (clauseText.length === 0) {
      return { ok: false, message: `Invalid PEP 440 requiresPython specifier: ${trimmed}` };
    }
    const matcher = CLAUSE_PATTERN.exec(clauseText);
    if (!matcher) {
      return {
        ok: false,
        message: `Invalid PEP 440 requiresPython clause '${clauseText}' in '${trimmed}'`,
      };
    }
    const op = matcher[1];
    const versionToken = matcher[2];
    const normalizedClause = `${op}${versionToken}`;

    if (op === "===") {
      normalizedClauses.push(normalizedClause);
      continue;
    }

    if (versionToken.endsWith(".*")) {
      if (op !== "==" && op !== "!=") {
        return {
          ok: false,
          message: `Wildcard '.*' is only allowed with '==' or '!=' in requiresPython: ${trimmed}`,
        };
      }
      const wc = WILDCARD_VERSION_PATTERN.exec(versionToken);
      if (!wc) {
        return {
          ok: false,
          message: `Invalid wildcard version '${versionToken}' in requiresPython: ${trimmed}`,
        };
      }
      if (wc.groups?.epoch !== undefined && !isNonNegativeInt32(wc.groups.epoch)) {
        return { ok: false, message: `Numeric version segment out of range in: ${trimmed}` };
      }
      for (const seg of wc.groups.release.split(".")) {
        if (!isNonNegativeInt32(seg)) {
          return { ok: false, message: `Numeric version segment out of range in: ${trimmed}` };
        }
      }
      normalizedClauses.push(normalizedClause);
      continue;
    }

    const ver = PEP440_VERSION_PATTERN.exec(versionToken);
    if (!ver) {
      return { ok: false, message: `Invalid PEP 440 version: ${versionToken}` };
    }
    const g = ver.groups;
    if (g.epoch !== undefined && !isNonNegativeInt32(g.epoch)) {
      return { ok: false, message: `Numeric version segment out of range in: ${trimmed}` };
    }
    const releaseSegments = g.release.split(".");
    for (const seg of releaseSegments) {
      if (!isNonNegativeInt32(seg)) {
        return { ok: false, message: `Numeric version segment out of range in: ${trimmed}` };
      }
    }
    for (const numField of [g.preN, g.postN1, g.postN2, g.devN]) {
      if (numField !== undefined && !isNonNegativeInt32(numField)) {
        return { ok: false, message: `Numeric version segment out of range in: ${trimmed}` };
      }
    }
    const hasLocal = g.local !== undefined;
    if (op === "~=") {
      if (releaseSegments.length < 2) {
        return {
          ok: false,
          message: `Compatible release operator '~=' requires at least two release segments in requiresPython: ${trimmed}`,
        };
      }
      if (hasLocal) {
        return {
          ok: false,
          message: `Local version label is not allowed with '~=' in requiresPython: ${trimmed}`,
        };
      }
    } else if ((op === "<" || op === "<=" || op === ">" || op === ">=") && hasLocal) {
      return {
        ok: false,
        message: `Local version label is not allowed with ordered comparison '${op}' in requiresPython: ${trimmed}`,
      };
    }
    normalizedClauses.push(normalizedClause);
  }

  return { ok: true, normalized: normalizedClauses.join(",") };
}

/**
 * Determines whether a descriptor / release pair should be validated as a
 * Python plugin manifest rather than a Java JAR descriptor.
 * @param {unknown} descriptor
 * @param {object | null} [release]
 * @returns {boolean}
 */
export function isPythonPluginDescriptor(descriptor, release = null) {
  if (!isPlainObject(descriptor)) return false;
  if (release?.runtime === "python" || release?.artifact?.mediaType === "application/zip") {
    return true;
  }
  return descriptor.language !== undefined || descriptor.entry !== undefined;
}

/**
 * Validates and normalizes a parsed Python `plugin.json` object into canonical
 * fields shared by both preflight and catalog descriptor binding.
 *
 * @param {unknown} descriptor
 * @param {{
 *   officialCategories?: readonly string[],
 *   maxTags?: number,
 *   isValidKebabToken?: (value: unknown) => boolean,
 *   permissionScopes?: readonly string[],
 *   dependencyTypes?: readonly string[],
 *   orderingValues?: readonly string[],
 *   descriptorFormat?: string,
 * }} [options]
 */
export function validateAndNormalizePythonManifest(descriptor, options = {}) {
  const issues = [];
  const warnings = [];
  if (!isPlainObject(descriptor)) {
    issues.push({
      path: "descriptor",
      message: "Python plugin.json must be a JSON object",
    });
    return { ok: false, issues, warnings, normalized: null };
  }

  const officialCategories = options.officialCategories ?? null;
  const maxTags = options.maxTags ?? 12;
  const isValidKebabToken = options.isValidKebabToken ?? null;
  const permissionScopes = options.permissionScopes ?? DEFAULT_PERMISSION_SCOPES;
  const dependencyTypes = options.dependencyTypes ?? DEFAULT_DEPENDENCY_TYPES;
  const orderingValues = options.orderingValues ?? DEFAULT_ORDERING_VALUES;
  const descriptorFormat = options.descriptorFormat ?? CANONICAL_DESCRIPTOR_FORMAT;

  const validSchema = PYTHON_ADMITTED_SCHEMAS.has(descriptor.schemaVersion);
  if (!validSchema) {
    issues.push({
      path: "descriptor.schemaVersion",
      message: "Python plugin.json requires schemaVersion 2, 3, 4, or 5",
    });
  }
  const isLegacyV2 = descriptor.schemaVersion === 2;
  const allowedFields =
    PYTHON_ALLOWED_FIELDS_BY_SCHEMA.get(descriptor.schemaVersion) ?? PYTHON_ALL_KNOWN_FIELDS;

  for (const field of Object.keys(descriptor)) {
    if (!allowedFields.has(field)) {
      if (field === "hotReload" && !isLegacyV2) {
        issues.push({
          path: "descriptor.hotReload",
          message:
            "top-level hotReload is only allowed in schemaVersion 2; use lifecycle.hotReload in schemaVersion 3-5",
        });
      } else {
        issues.push({
          path: `descriptor.${field}`,
          message: validSchema
            ? `Unknown Python plugin.json field for schemaVersion ${descriptor.schemaVersion}: ${field}`
            : `Unknown Python plugin.json field: ${field}`,
        });
      }
    }
  }

  if (descriptor.format !== undefined && descriptor.format !== descriptorFormat) {
    issues.push({
      path: "descriptor.format",
      message: `format must be "${descriptorFormat}"`,
    });
  }

  const reqStr = (field, maxLen) => {
    const val = descriptor[field];
    if (typeof val !== "string" || val.trim().length === 0 || val.trim().length > maxLen) {
      issues.push({
        path: `descriptor.${field}`,
        message: `${field} must be a non-empty string (1-${maxLen} chars)`,
      });
      return "";
    }
    return val.trim();
  };

  const id = reqStr("id", 128);
  const name = reqStr("name", 256);
  const version = reqStr("version", 128);

  const rawLanguage = reqStr("language", 32);
  if (rawLanguage && !isValidPythonLanguage(rawLanguage)) {
    issues.push({
      path: "descriptor.language",
      message: `Unsupported Python plugin language "${rawLanguage}" (must be "python" or "py")`,
    });
  }

  const rawEntry = reqStr("entry", 512);
  let entryFile = "";
  let entrySymbol = "";
  if (rawEntry) {
    const parsedEntry = parsePythonEntry(rawEntry);
    if (!parsedEntry.ok) {
      issues.push({ path: "descriptor.entry", message: parsedEntry.message });
    } else {
      entryFile = parsedEntry.filePart;
      entrySymbol = parsedEntry.symbolPart;
    }
  }

  if (validSchema && !isLegacyV2) {
    if (typeof descriptor.category !== "string" || descriptor.category.trim().length === 0) {
      issues.push({
        path: "descriptor.category",
        message:
          officialCategories !== null
            ? `category is required in schemaVersion 3-5 and must be one of the official categories: ${officialCategories.join(", ")}`
            : "category is required in schemaVersion 3-5",
      });
    } else if (officialCategories !== null && !officialCategories.includes(descriptor.category)) {
      issues.push({
        path: "descriptor.category",
        message: `category must be one of the official categories: ${officialCategories.join(", ")}`,
      });
    }
  }

  if (descriptor.tags !== undefined && allowedFields.has("tags")) {
    if (!Array.isArray(descriptor.tags) || descriptor.tags.length > maxTags) {
      issues.push({
        path: "descriptor.tags",
        message: `tags must be an array of at most ${maxTags} tokens`,
      });
    } else if (isValidKebabToken) {
      const seenTags = new Set();
      descriptor.tags.forEach((tag, index) => {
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

  let turboismApi = "";
  if (descriptor.turboismApi === undefined || descriptor.turboismApi === null) {
    if (isLegacyV2) {
      turboismApi = DEFAULT_PYTHON_API;
      warnings.push({
        path: "descriptor.turboismApi",
        message: `Python plugin manifest (schemaVersion=2) omits 'turboismApi'; falling back to deprecated default ${DEFAULT_PYTHON_API}. Declare an explicit 'turboismApi' version range (for example, "[0.70.17,)") and migrate to schemaVersion >= 3.`,
      });
    } else if (validSchema) {
      issues.push({
        path: "descriptor.turboismApi",
        message:
          'turboismApi is required in schemaVersion 3-5 and must declare a valid version range (for example, "[0.70.17,)")',
      });
    }
  } else if (typeof descriptor.turboismApi !== "string") {
    issues.push({ path: "descriptor.turboismApi", message: "must be a string when present" });
  } else if (descriptor.turboismApi.trim().length === 0) {
    issues.push({
      path: "descriptor.turboismApi",
      message: isLegacyV2
        ? 'turboismApi must be a non-empty version range string when present (for example, "[0.70.17,)")'
        : 'turboismApi is required in schemaVersion 3-5 and must declare a valid version range (for example, "[0.70.17,)")',
    });
  } else {
    turboismApi = descriptor.turboismApi.trim();
  }

  if (descriptor.hotReload !== undefined && isLegacyV2) {
    if (typeof descriptor.hotReload !== "boolean") {
      issues.push({ path: "descriptor.hotReload", message: "hotReload must be a boolean" });
    }
  }

  if (descriptor.lifecycle !== undefined) {
    if (descriptor.hotReload !== undefined) {
      issues.push({
        path: "descriptor.lifecycle",
        message: "Python plugin.json cannot declare both hotReload and lifecycle",
      });
    }
    if (!isPlainObject(descriptor.lifecycle)) {
      issues.push({ path: "descriptor.lifecycle", message: "lifecycle must be an object" });
    } else if (
      descriptor.lifecycle.hotReload !== undefined &&
      typeof descriptor.lifecycle.hotReload !== "boolean"
    ) {
      issues.push({
        path: "descriptor.lifecycle.hotReload",
        message: "lifecycle.hotReload must be a boolean",
      });
    }
  }

  const hotReload =
    isPlainObject(descriptor.lifecycle) && descriptor.lifecycle.hotReload !== undefined
      ? Boolean(descriptor.lifecycle.hotReload)
      : isLegacyV2 && descriptor.hotReload !== undefined
        ? Boolean(descriptor.hotReload)
        : undefined;

  if (descriptor.environment !== undefined && descriptor.environment !== null) {
    if (!isPlainObject(descriptor.environment)) {
      issues.push({ path: "descriptor.environment", message: "environment must be an object" });
    } else {
      for (const key of Object.keys(descriptor.environment)) {
        if (!PYTHON_ALLOWED_ENV_FIELDS.has(key)) {
          issues.push({
            path: "descriptor.environment",
            message: `unknown environment field "${key}"`,
          });
        }
      }
      if (
        descriptor.environment.requiresCubism !== undefined &&
        !(isLegacyV2 && descriptor.environment.requiresCubism === null) &&
        typeof descriptor.environment.requiresCubism !== "boolean"
      ) {
        issues.push({
          path: "descriptor.environment.requiresCubism",
          message: "environment.requiresCubism must be a boolean",
        });
      }
      if (
        descriptor.environment.ui !== undefined &&
        !ALLOWED_ENV_UI.includes(descriptor.environment.ui)
      ) {
        issues.push({
          path: "descriptor.environment.ui",
          message: `ui must be one of ${ALLOWED_ENV_UI.join(", ")}`,
        });
      }
    }
  }
  // Matches PythonPluginManifestReader.normalize + PluginDescriptorParser.readEnvironment:
  // - omitted/null environment defaults requiresCubism to true for all versions
  // - explicit environment object without requiresCubism defaults to true ONLY in v2, false in v3-v5
  let requiresCubism;
  if (descriptor.environment === undefined || descriptor.environment === null) {
    requiresCubism = true;
  } else if (isPlainObject(descriptor.environment)) {
    requiresCubism =
      typeof descriptor.environment.requiresCubism === "boolean"
        ? descriptor.environment.requiresCubism
        : isLegacyV2;
  } else {
    requiresCubism = true;
  }

  let firstAuthorName = "";
  if (descriptor.authors !== undefined) {
    if (!Array.isArray(descriptor.authors)) {
      issues.push({ path: "descriptor.authors", message: "authors must be an array" });
    } else {
      descriptor.authors.forEach((item, index) => {
        if (typeof item === "string") {
          if (!isLegacyV2) {
            issues.push({
              path: `descriptor.authors[${index}]`,
              message:
                "string author shorthand is only allowed in schemaVersion 2; use { name } objects in schemaVersion 3-5",
            });
          } else if (item.trim().length === 0) {
            issues.push({
              path: `descriptor.authors[${index}]`,
              message: "author string must be non-empty",
            });
          } else if (!firstAuthorName) {
            firstAuthorName = item.trim();
          }
        } else if (isPlainObject(item)) {
          if (typeof item.name !== "string" || item.name.trim().length === 0) {
            issues.push({
              path: `descriptor.authors[${index}].name`,
              message: "author object must have a non-empty string name",
            });
          } else if (!firstAuthorName) {
            firstAuthorName = item.name.trim();
          }
        } else {
          issues.push({
            path: `descriptor.authors[${index}]`,
            message: isLegacyV2
              ? "author must be a non-empty string or object with a string name"
              : "author must be an object with a string name",
          });
        }
      });
    }
  }

  const permissions = [];
  if (descriptor.permissions !== undefined) {
    if (!Array.isArray(descriptor.permissions)) {
      issues.push({ path: "descriptor.permissions", message: "must be an array" });
    } else if (descriptor.permissions.length > MAX_PYTHON_PERMISSIONS) {
      issues.push({
        path: "descriptor.permissions",
        message: `permissions must be an array of at most ${MAX_PYTHON_PERMISSIONS} entries`,
      });
    } else {
      for (let i = 0; i < descriptor.permissions.length; i += 1) {
        const item = descriptor.permissions[i];
        if (typeof item === "string") {
          if (!isLegacyV2) {
            issues.push({
              path: `descriptor.permissions[${i}]`,
              message:
                "string permission shorthand is only allowed in schemaVersion 2; use permission objects in schemaVersion 3-5",
            });
            continue;
          }
          const permId = item.trim();
          if (permId.length === 0) {
            issues.push({
              path: `descriptor.permissions[${i}]`,
              message: "must be a non-empty string or object with a string id",
            });
            continue;
          }
          if (!isKnownPermissionId(permId)) {
            issues.push({
              path: `descriptor.permissions[${i}]`,
              message: `unknown permission id "${permId}"; must be a canonical Turboism SDK permission ID`,
            });
            continue;
          }
          permissions.push({
            id: permId,
            scope: DEFAULT_PERMISSION_SCOPE,
            reason: DEFAULT_PERMISSION_REASON,
          });
          continue;
        }
        if (!isPlainObject(item) || typeof item.id !== "string" || item.id.trim().length === 0) {
          issues.push({
            path: `descriptor.permissions[${i}]`,
            message: isLegacyV2
              ? "must be a non-empty string or object with a string id"
              : "must be an object with a string id",
          });
          continue;
        }
        const permId = item.id.trim();
        if (!isKnownPermissionId(permId)) {
          issues.push({
            path: `descriptor.permissions[${i}].id`,
            message: `unknown permission id "${permId}"; must be a canonical Turboism SDK permission ID`,
          });
          continue;
        }
        const rawScope =
          item.scope === undefined ||
          item.scope === null ||
          (isLegacyV2 && typeof item.scope === "string" && item.scope.trim().length === 0)
            ? DEFAULT_PERMISSION_SCOPE
            : item.scope;
        if (!permissionScopes.includes(rawScope)) {
          issues.push({
            path: `descriptor.permissions[${i}].scope`,
            message: `must be one of ${permissionScopes.join(", ")}`,
          });
          continue;
        }
        let reason;
        if (isLegacyV2) {
          if (
            item.reason === undefined ||
            item.reason === null ||
            (typeof item.reason === "string" && item.reason.trim().length === 0)
          ) {
            reason = DEFAULT_PERMISSION_REASON;
          } else if (
            typeof item.reason !== "string" ||
            [...item.reason].length > MAX_PERMISSION_REASON_CODE_POINTS
          ) {
            issues.push({
              path: `descriptor.permissions[${i}].reason`,
              message: `permission reason must be a non-empty string up to ${MAX_PERMISSION_REASON_CODE_POINTS} code points`,
            });
            continue;
          } else {
            reason = item.reason.trim();
          }
        } else {
          if (
            typeof item.reason !== "string" ||
            item.reason.trim().length === 0 ||
            [...item.reason].length > MAX_PERMISSION_REASON_CODE_POINTS
          ) {
            issues.push({
              path: `descriptor.permissions[${i}].reason`,
              message: `permission reason must be a non-empty string up to ${MAX_PERMISSION_REASON_CODE_POINTS} code points`,
            });
            continue;
          }
          reason = item.reason.trim();
        }
        permissions.push({ id: item.id.trim(), scope: rawScope, reason });
      }
    }
  }

  const dependencies = [];
  if (descriptor.dependencies !== undefined) {
    if (!Array.isArray(descriptor.dependencies)) {
      issues.push({ path: "descriptor.dependencies", message: "must be an array" });
    } else {
      for (let i = 0; i < descriptor.dependencies.length; i += 1) {
        const item = descriptor.dependencies[i];
        if (!isPlainObject(item) || typeof item.id !== "string" || item.id.trim().length === 0) {
          issues.push({
            path: `descriptor.dependencies[${i}]`,
            message: "must be an object with a string id",
          });
          continue;
        }
        const hasVersion = item.version !== undefined && item.version !== null;
        const hasVersionRange = item.versionRange !== undefined;
        const hasType = item.type !== undefined && item.type !== null;
        const hasOptional = item.optional !== undefined;

        if (!isLegacyV2 && hasVersionRange) {
          issues.push({
            path: `descriptor.dependencies[${i}].versionRange`,
            message:
              "dependency.versionRange is only allowed in schemaVersion 2; use version in schemaVersion 3-5",
          });
          continue;
        }
        if (!isLegacyV2 && hasOptional) {
          issues.push({
            path: `descriptor.dependencies[${i}].optional`,
            message:
              "dependency.optional is only allowed in schemaVersion 2; use type in schemaVersion 3-5",
          });
          continue;
        }
        if (hasVersion && hasVersionRange) {
          issues.push({
            path: `descriptor.dependencies[${i}]`,
            message: "Dependency cannot declare both version and versionRange",
          });
          continue;
        }
        if (hasType && hasOptional) {
          issues.push({
            path: `descriptor.dependencies[${i}]`,
            message: "Dependency cannot declare both type and optional",
          });
          continue;
        }
        if (hasOptional && typeof item.optional !== "boolean") {
          issues.push({
            path: `descriptor.dependencies[${i}].optional`,
            message: "Dependency optional must be boolean",
          });
          continue;
        }

        const usedLegacy = isLegacyV2 && (hasVersionRange || hasOptional || !hasVersion);
        let depVersion;
        if (hasVersionRange) {
          if (item.versionRange === null) {
            depVersion = DEFAULT_DEPENDENCY_RANGE;
          } else if (typeof item.versionRange === "string") {
            depVersion =
              item.versionRange.trim().length > 0
                ? item.versionRange.trim()
                : DEFAULT_DEPENDENCY_RANGE;
          } else {
            issues.push({
              path: `descriptor.dependencies[${i}].versionRange`,
              message: "must be a string",
            });
            continue;
          }
        } else if (hasVersion) {
          if (typeof item.version !== "string" || item.version.trim().length === 0) {
            issues.push({
              path: `descriptor.dependencies[${i}].version`,
              message: "must be a non-empty string",
            });
            continue;
          }
          depVersion = item.version.trim();
        } else if (isLegacyV2) {
          depVersion = DEFAULT_DEPENDENCY_RANGE;
        } else {
          issues.push({
            path: `descriptor.dependencies[${i}].version`,
            message: "must be a non-empty string",
          });
          continue;
        }

        const depType = hasType ? item.type : item.optional ? "optional" : "required";
        if (!dependencyTypes.includes(depType)) {
          issues.push({
            path: `descriptor.dependencies[${i}].type`,
            message: `must be one of ${dependencyTypes.join(", ")}`,
          });
          continue;
        }

        const depOrdering =
          item.ordering !== undefined && item.ordering !== null
            ? item.ordering
            : usedLegacy
              ? "after"
              : "none";
        if (!orderingValues.includes(depOrdering)) {
          issues.push({
            path: `descriptor.dependencies[${i}].ordering`,
            message: `must be one of ${orderingValues.join(", ")}`,
          });
          continue;
        }

        let depReason;
        if (item.reason !== undefined) {
          if (typeof item.reason !== "string" || item.reason.trim().length === 0) {
            issues.push({
              path: `descriptor.dependencies[${i}].reason`,
              message: "reason must be a non-empty string",
            });
            continue;
          }
          depReason = item.reason.trim();
        }

        const depEntry = {
          id: item.id.trim(),
          version: depVersion,
          type: depType,
          ordering: depOrdering,
        };
        if (depReason !== undefined) {
          depEntry.reason = depReason;
        }
        dependencies.push(depEntry);
      }
    }
  }

  let requiresPython;
  let vendorDir;
  if (descriptor.python !== undefined && descriptor.python !== null) {
    if (!isPlainObject(descriptor.python)) {
      issues.push({ path: "descriptor.python", message: "python must be an object" });
    } else {
      for (const field of Object.keys(descriptor.python)) {
        if (!PYTHON_ALLOWED_CONFIG_FIELDS.has(field)) {
          issues.push({
            path: `descriptor.python.${field}`,
            message: `Unknown Python plugin.json python field: ${field}`,
          });
        }
      }
      if (
        descriptor.python.requiresPython !== undefined &&
        descriptor.python.requiresPython !== null
      ) {
        const parsedSpec = parsePep440VersionSpec(descriptor.python.requiresPython);
        if (!parsedSpec.ok) {
          issues.push({
            path: "descriptor.python.requiresPython",
            message: parsedSpec.message,
          });
        } else {
          requiresPython = parsedSpec.normalized;
        }
      }
      if (descriptor.python.vendorDir !== undefined && descriptor.python.vendorDir !== null) {
        if (
          typeof descriptor.python.vendorDir !== "string" ||
          descriptor.python.vendorDir.trim().length === 0 ||
          descriptor.python.vendorDir.trim().length > 512
        ) {
          issues.push({
            path: "descriptor.python.vendorDir",
            message: "python.vendorDir must be a non-empty relative directory path",
          });
        } else {
          vendorDir = descriptor.python.vendorDir.trim();
        }
      }
    }
  }

  if (descriptor.i18n !== undefined) {
    if (!isPlainObject(descriptor.i18n)) {
      issues.push({ path: "descriptor.i18n", message: "i18n must be an object when provided" });
    } else {
      for (const field of Object.keys(descriptor.i18n)) {
        if (!PYTHON_ALLOWED_I18N_FIELDS.has(field)) {
          issues.push({
            path: `descriptor.i18n.${field}`,
            message: `Unknown i18n field: ${field}`,
          });
        }
      }
      if (!isNormalizedResourceBaseName(descriptor.i18n.baseName)) {
        issues.push({
          path: "descriptor.i18n.baseName",
          message:
            "i18n.baseName must be a normalized relative resource base name without .properties extension",
        });
      }
      if (!Array.isArray(descriptor.i18n.locales)) {
        issues.push({
          path: "descriptor.i18n.locales",
          message: "i18n.locales must be an array",
        });
      } else {
        const seenLocales = new Set();
        descriptor.i18n.locales.forEach((locale, index) => {
          if (!isValidLocaleId(locale)) {
            issues.push({
              path: `descriptor.i18n.locales[${index}]`,
              message: "Invalid locale catalog ID",
            });
          } else if (seenLocales.has(locale)) {
            issues.push({
              path: `descriptor.i18n.locales[${index}]`,
              message: `Duplicate locale catalog ID "${locale}"`,
            });
          } else {
            seenLocales.add(locale);
          }
        });
      }
    }
  }
  if (descriptor.resources !== undefined && !Array.isArray(descriptor.resources)) {
    issues.push({
      path: "descriptor.resources",
      message: "resources must be an array when provided",
    });
  }
  if (descriptor.eventContracts !== undefined && allowedFields.has("eventContracts")) {
    if (!Array.isArray(descriptor.eventContracts)) {
      issues.push({
        path: "descriptor.eventContracts",
        message: "eventContracts must be an array",
      });
    } else if (descriptor.eventContracts.length > 0) {
      issues.push({
        path: "descriptor.eventContracts",
        message:
          "Embedded public-event-contract artifacts are not supported; eventContracts must be empty",
      });
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    warnings,
    normalized: {
      schemaVersion: descriptor.schemaVersion,
      isLegacyV2,
      id,
      name,
      version,
      language: rawLanguage,
      entry: rawEntry,
      entryFile,
      entrySymbol,
      turboismApi,
      requiresCubism,
      hotReload,
      requiresPython,
      vendorDir,
      permissions,
      dependencies,
      firstAuthorName,
    },
  };
}
