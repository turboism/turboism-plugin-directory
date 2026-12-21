// Zero-dependency ZIP / JAR / unpacked-folder normalizer for Direct Package Upload.
// Converts user-uploaded .jar, .zip (including nested single-JAR wrappers or zipped
// build output folders), or multi-file folder drops into a clean, deterministic
// Turboism plugin JAR ready for runSubmissionPreflight.
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import {
  MAX_ARTIFACT_SIZE,
  MAX_DESCRIPTOR_BYTES,
  MAX_JAR_ENTRIES,
  decodeUtf8Fatal,
  parseStrictJsonBytes,
} from "../catalog-v2/catalog.mjs";

export const DESCRIPTOR_ENTRY = "META-INF/turboism/plugin.json";
export const PYTHON_DESCRIPTOR_ENTRY = "plugin.json";
export const CUBISM_SIDECAR_ENTRY = "META-INF/turboism/cubism-versions.json";
export const MANIFEST_ENTRY = "META-INF/MANIFEST.MF";

const ZIP_LOCAL_SIG = 0x04034b50;
const ZIP_CENTRAL_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_EOCD_SIZE = 22;
const ZIP_EOCD_MAX_SEARCH = 65557;
const ZIP_METHOD_STORED = 0;
const ZIP_METHOD_DEFLATE = 8;
const ZIP_VERSION_MADE_BY = 20;
const ZIP_VERSION_NEEDED = 20;
const ZIP_UTF8_FLAG = 0x0800;
// Deterministic DOS timestamp: 2026-01-01 00:00:00 so identical inputs build byte-identical JARs.
const DETERMINISTIC_DOS_TIME = 0x0000;
const DETERMINISTIC_DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

const RAR4_MAGIC = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
const RAR5_MAGIC = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
const SEVENZ_MAGIC = Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);

const MAX_UPLOAD_PACKAGE_BYTES = MAX_ARTIFACT_SIZE; // 100 MiB
const MAX_TOTAL_UNCOMPRESSED_BYTES = MAX_ARTIFACT_SIZE * 4; // 400 MiB
const MAX_SINGLE_ENTRY_BYTES = MAX_ARTIFACT_SIZE;
const MAX_PATH_BYTES = 1024;
const MAX_PATH_DEPTH = 32;
const MAX_COMPRESSION_RATIO = 100;

const OS_JUNK_BASENAMES = new Set([
  ".ds_store",
  "thumbs.db",
  "desktop.ini",
]);

const OS_JUNK_PREFIXES = [
  "__macosx/",
  ".git/",
  ".github/",
  ".gradle/",
  ".idea/",
  ".vscode/",
  "node_modules/",
  "__pycache__/",
];

const RE_CANONICAL_JAR_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.jar$/;
const RE_UNSAFE_FILENAME_CHARS = /[^A-Za-z0-9._-]+/g;

export const ARCHIVE_ERROR_CODES = Object.freeze({
  UNSUPPORTED_RAR_ARCHIVE: "unsupported_rar_archive",
  UNSUPPORTED_7Z_ARCHIVE: "unsupported_7z_archive",
  UNSUPPORTED_TAR_GZ_ARCHIVE: "unsupported_tar_gz_archive",
  EMPTY_PACKAGE: "empty_package",
  PACKAGE_TOO_LARGE: "package_too_large",
  INVALID_ARCHIVE_FORMAT: "invalid_archive_format",
  AMBIGUOUS_NESTED_JARS: "ambiguous_nested_jars",
  UNCOMPILED_JAVA_SOURCE: "uncompiled_java_source",
  PYTHON_SCRIPT_NOT_STANDALONE_PLUGIN: "python_script_not_standalone_plugin",
  MISSING_PLUGIN_DESCRIPTOR: "missing_plugin_descriptor",
  UNSAFE_ENTRY_PATH: "unsafe_entry_path",
});

function hasMagicPrefix(bytes, magic) {
  if (bytes.byteLength < magic.byteLength) return false;
  for (let i = 0; i < magic.byteLength; i += 1) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

function normalizeRelativePath(rawPath) {
  if (typeof rawPath !== "string") return null;
  const unified = rawPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (unified.length === 0) return null;
  const normalized = unified.normalize("NFC");
  if (Buffer.byteLength(normalized, "utf8") > MAX_PATH_BYTES) return null;
  const isDir = normalized.endsWith("/");
  const clean = isDir ? normalized.slice(0, -1) : normalized;
  if (clean.length === 0) return null;
  const segments = clean.split("/");
  if (segments.length > MAX_PATH_DEPTH) return null;
  if (!segments.every((seg) => seg.length > 0 && seg !== "." && seg !== "..")) {
    return null;
  }
  return isDir ? `${clean}/` : clean;
}

function isOsOrIdeJunkPath(entryPath) {
  const lower = entryPath.toLowerCase();
  for (const prefix of OS_JUNK_PREFIXES) {
    if (lower.startsWith(prefix) || lower.includes(`/${prefix}`)) {
      return true;
    }
  }
  const segments = lower.split("/");
  const baseName = segments[segments.length - 1];
  if (OS_JUNK_BASENAMES.has(baseName)) return true;
  if (baseName.startsWith("._")) return true;
  if (lower === ".gitignore" || lower === ".gitattributes" || lower.endsWith("/.gitignore")) {
    return true;
  }
  return false;
}

function findZipEocd(bytes) {
  const size = bytes.byteLength;
  if (size < ZIP_EOCD_SIZE) return null;
  const start = Math.max(0, size - ZIP_EOCD_MAX_SEARCH);
  for (let i = size - ZIP_EOCD_SIZE; i >= start; i -= 1) {
    if (bytes.readUInt32LE(i) !== ZIP_EOCD_SIG) continue;
    const commentLen = bytes.readUInt16LE(i + 20);
    if (i + ZIP_EOCD_SIZE + commentLen !== size) continue;
    if (i >= 20 && bytes.readUInt32LE(i - 20) === 0x07064b50) return null;
    return i;
  }
  return null;
}

/**
 * Extracts file entries from a ZIP/JAR buffer with bounded decompression and path safety checks.
 * @param {Buffer} bytes
 * @returns {{ ok: true, files: Map<string, Buffer> } | { ok: false, code: string, message: string }}
 */
export function extractZipEntriesToMap(bytes) {
  if (bytes.byteLength > MAX_UPLOAD_PACKAGE_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Archive exceeds the ${MAX_UPLOAD_PACKAGE_BYTES}-byte upload limit.`,
    };
  }
  if (hasMagicPrefix(bytes, RAR4_MAGIC) || hasMagicPrefix(bytes, RAR5_MAGIC)) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.UNSUPPORTED_RAR_ARCHIVE,
      message: "RAR archives use proprietary compression. Please upload the .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
    };
  }
  if (hasMagicPrefix(bytes, SEVENZ_MAGIC)) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.UNSUPPORTED_7Z_ARCHIVE,
      message: "7z archives are not supported. Please upload a .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
    };
  }
  if (hasMagicPrefix(bytes, GZIP_MAGIC)) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.UNSUPPORTED_TAR_GZ_ARCHIVE,
      message: "Gzip/tar archives are not supported. Please upload a .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
    };
  }

  const eocd = findZipEocd(bytes);
  if (eocd === null) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
      message: "Uploaded file is not a valid .jar or .zip archive.",
    };
  }

  const diskNumber = bytes.readUInt16LE(eocd + 4);
  const cdStartDisk = bytes.readUInt16LE(eocd + 6);
  const entriesOnDisk = bytes.readUInt16LE(eocd + 8);
  const totalEntries = bytes.readUInt16LE(eocd + 10);
  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
      message: "Multi-disk ZIP archives are not supported.",
    };
  }
  const cdSize = bytes.readUInt32LE(eocd + 12);
  const cdOffset = bytes.readUInt32LE(eocd + 16);
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
      message: "ZIP64 archives are not supported.",
    };
  }
  if (cdOffset + cdSize > eocd) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
      message: "Malformed ZIP central directory bounds.",
    };
  }
  if (totalEntries > MAX_JAR_ENTRIES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Archive exceeds maximum entry count (${MAX_JAR_ENTRIES}).`,
    };
  }

  const files = new Map();
  let totalUncompressed = 0;
  let offset = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (offset + 46 > bytes.byteLength || bytes.readUInt32LE(offset) !== ZIP_CENTRAL_SIG) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
        message: "Malformed ZIP central directory entry.",
      };
    }
    const flags = bytes.readUInt16LE(offset + 8);
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const uncompressedSize = bytes.readUInt32LE(offset + 24);
    const nameLen = bytes.readUInt16LE(offset + 28);
    const extraLen = bytes.readUInt16LE(offset + 30);
    const commentLen = bytes.readUInt16LE(offset + 32);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const nameStart = offset + 46;

    if ((flags & 0x0001) !== 0) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
        message: "Password-protected / encrypted ZIP archives are not allowed.",
      };
    }
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
        message: "ZIP64 entries are not supported.",
      };
    }
    if (nameStart + nameLen > bytes.byteLength) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
        message: "ZIP entry path exceeds buffer bounds.",
      };
    }

    const rawName = bytes.toString("utf8", nameStart, nameStart + nameLen);
    offset = nameStart + nameLen + extraLen + commentLen;

    const normalizedName = normalizeRelativePath(rawName);
    if (!normalizedName) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.UNSAFE_ENTRY_PATH,
        message: `Archive contains an unsafe or malformed entry path "${rawName}".`,
      };
    }
    if (normalizedName.endsWith("/")) {
      continue;
    }
    if (isOsOrIdeJunkPath(normalizedName)) {
      continue;
    }

    if (uncompressedSize > MAX_SINGLE_ENTRY_BYTES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `Entry "${normalizedName}" exceeds ${MAX_SINGLE_ENTRY_BYTES} uncompressed bytes.`,
      };
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `Total uncompressed archive size exceeds ${MAX_TOTAL_UNCOMPRESSED_BYTES} bytes.`,
      };
    }

    if (localOffset + 30 > bytes.byteLength || bytes.readUInt32LE(localOffset) !== ZIP_LOCAL_SIG) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
        message: `Entry "${normalizedName}" has a malformed local ZIP header.`,
      };
    }
    const localNameLen = bytes.readUInt16LE(localOffset + 26);
    const localExtraLen = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > bytes.byteLength) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
        message: `Entry "${normalizedName}" data exceeds archive bounds.`,
      };
    }
    if (method === ZIP_METHOD_DEFLATE && compressedSize > 0) {
      if (uncompressedSize / compressedSize > MAX_COMPRESSION_RATIO) {
        return {
          ok: false,
          code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
          message: `Entry "${normalizedName}" exceeds maximum compression ratio.`,
        };
      }
    }

    const slice = bytes.subarray(dataStart, dataStart + compressedSize);
    let content;
    try {
      if (method === ZIP_METHOD_STORED) {
        content = Buffer.from(slice);
      } else if (method === ZIP_METHOD_DEFLATE) {
        content = inflateRawSync(slice, { maxOutputLength: MAX_SINGLE_ENTRY_BYTES });
      } else {
        return {
          ok: false,
          code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
          message: `Entry "${normalizedName}" uses unsupported ZIP compression method ${method}.`,
        };
      }
    } catch {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
        message: `Failed to decompress entry "${normalizedName}".`,
      };
    }

    if (content.byteLength !== uncompressedSize) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
        message: `Entry "${normalizedName}" uncompressed size mismatch.`,
      };
    }
    files.set(normalizedName, content);
  }

  return { ok: true, files };
}

/**
 * Builds a deterministic, strictly standards-compliant JAR/ZIP buffer from a map of relative file paths.
 * Places META-INF/MANIFEST.MF and META-INF/turboism/plugin.json first in canonical order.
 * @param {Map<string, Buffer> | Array<{ name: string, data: Buffer | Uint8Array | string }>} entriesInput
 * @returns {Buffer}
 */
export function buildDeterministicJarBytes(entriesInput) {
  const entriesList = [];
  if (entriesInput instanceof Map) {
    for (const [name, data] of entriesInput.entries()) {
      entriesList.push({ name, data: Buffer.isBuffer(data) ? data : Buffer.from(data) });
    }
  } else {
    for (const item of entriesInput) {
      const buf = typeof item.data === "string"
        ? Buffer.from(item.data, "utf8")
        : Buffer.isBuffer(item.data)
          ? item.data
          : Buffer.from(item.data);
      entriesList.push({ name: item.name, data: buf });
    }
  }

  entriesList.sort((a, b) => {
    const rank = (name) => {
      if (name === MANIFEST_ENTRY) return 0;
      if (name === DESCRIPTOR_ENTRY) return 1;
      if (name === CUBISM_SIDECAR_ENTRY) return 2;
      if (name.startsWith("META-INF/")) return 3;
      return 4;
    };
    const ra = rank(a.name);
    const rb = rank(b.name);
    if (ra !== rb) return ra - rb;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });

  const localChunks = [];
  const centralChunks = [];
  let localOffset = 0;

  for (const entry of entriesList) {
    const nameBuf = Buffer.from(entry.name.normalize("NFC"), "utf8");
    const rawData = entry.data;
    const checksum = crc32(rawData) >>> 0;
    const deflated = rawData.byteLength > 0 ? deflateRawSync(rawData, { level: 9 }) : Buffer.alloc(0);
    const useDeflate = rawData.byteLength > 0 && deflated.byteLength < rawData.byteLength;
    const method = useDeflate ? ZIP_METHOD_DEFLATE : ZIP_METHOD_STORED;
    const payload = useDeflate ? deflated : rawData;

    const localHeader = Buffer.alloc(30 + nameBuf.byteLength);
    localHeader.writeUInt32LE(ZIP_LOCAL_SIG, 0);
    localHeader.writeUInt16LE(ZIP_VERSION_NEEDED, 4);
    localHeader.writeUInt16LE(ZIP_UTF8_FLAG, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(DETERMINISTIC_DOS_TIME, 10);
    localHeader.writeUInt16LE(DETERMINISTIC_DOS_DATE, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.byteLength, 18);
    localHeader.writeUInt32LE(rawData.byteLength, 22);
    localHeader.writeUInt16LE(nameBuf.byteLength, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    const centralHeader = Buffer.alloc(46 + nameBuf.byteLength);
    centralHeader.writeUInt32LE(ZIP_CENTRAL_SIG, 0);
    centralHeader.writeUInt16LE(ZIP_VERSION_MADE_BY, 4);
    centralHeader.writeUInt16LE(ZIP_VERSION_NEEDED, 6);
    centralHeader.writeUInt16LE(ZIP_UTF8_FLAG, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(DETERMINISTIC_DOS_TIME, 12);
    centralHeader.writeUInt16LE(DETERMINISTIC_DOS_DATE, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.byteLength, 20);
    centralHeader.writeUInt32LE(rawData.byteLength, 24);
    centralHeader.writeUInt16LE(nameBuf.byteLength, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(localOffset, 42);
    nameBuf.copy(centralHeader, 46);

    localChunks.push(localHeader, payload);
    centralChunks.push(centralHeader);
    localOffset += localHeader.byteLength + payload.byteLength;
  }

  const centralDirBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(ZIP_EOCD_SIZE);
  eocd.writeUInt32LE(ZIP_EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entriesList.length, 8);
  eocd.writeUInt16LE(entriesList.length, 10);
  eocd.writeUInt32LE(centralDirBuf.byteLength, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDirBuf, eocd]);
}

function stripRedundantOuterRoot(filesMap) {
  let current = filesMap;
  // Unwrap single top-level wrapper folders (e.g. "my-plugin-folder/...") up to 4 levels deep
  // until META-INF/turboism/plugin.json is at root or paths diverge.
  for (let depth = 0; depth < 4; depth += 1) {
    if (current.has(DESCRIPTOR_ENTRY)) {
      return { files: current, strippedLevels: depth };
    }
    const keys = [...current.keys()];
    if (keys.length === 0) {
      return { files: current, strippedLevels: depth };
    }
    const firstSlash = keys[0].indexOf("/");
    if (firstSlash <= 0) {
      break;
    }
    const candidatePrefix = keys[0].slice(0, firstSlash + 1);
    if (candidatePrefix.toLowerCase() === "meta-inf/") {
      break;
    }
    if (!keys.every((key) => key.startsWith(candidatePrefix) && key.length > candidatePrefix.length)) {
      break;
    }
    const next = new Map();
    for (const [key, buf] of current.entries()) {
      next.set(key.slice(candidatePrefix.length), buf);
    }
    current = next;
  }

  // Also check if plugin.json sits under a known build output subpath like build/classes/java/main + build/resources/main,
  // or if there is a single subfolder containing META-INF/turboism/plugin.json alongside README.md at root.
  if (!current.has(DESCRIPTOR_ENTRY) && !current.has(PYTHON_DESCRIPTOR_ENTRY)) {
    const javaCandidates = [...current.keys()].filter((key) =>
      key.endsWith(`/${DESCRIPTOR_ENTRY}`),
    );
    const pyCandidates = [...current.keys()].filter((key) =>
      /^[^/]+\/plugin\.json$/.test(key),
    );
    const descriptorCandidates = javaCandidates.length > 0 ? javaCandidates : pyCandidates;
    const suffixToStrip = javaCandidates.length > 0 ? DESCRIPTOR_ENTRY : PYTHON_DESCRIPTOR_ENTRY;
    if (descriptorCandidates.length === 1) {
      const prefix = descriptorCandidates[0].slice(0, -suffixToStrip.length);
      if (prefix.length > 0) {
        const next = new Map();
        for (const [key, buf] of current.entries()) {
          if (key.startsWith(prefix)) {
            next.set(key.slice(prefix.length), buf);
          } else if (!current.has(`${prefix}${key}`)) {
            next.set(key, buf);
          }
        }
        return { files: next, strippedLevels: 1 };
      }
    }
  }
  return { files: current, strippedLevels: 0 };
}

function selectPrimaryNestedJar(jarEntries) {
  // Filter out Gradle companion auxiliary JARs (-sources.jar, -javadoc.jar, turboism-sdk-*.jar, turboism-event-processor-*.jar)
  const nonAuxiliary = jarEntries.filter(([entryPath]) => {
    const base = entryPath.split("/").pop().toLowerCase();
    if (base.endsWith("-sources.jar") || base.endsWith("-javadoc.jar")) return false;
    if (base.startsWith("turboism-sdk-") || base.startsWith("turboism-event-processor-")) return false;
    if (entryPath.toLowerCase().includes("/libs/turboism-")) return false;
    return true;
  });
  return nonAuxiliary;
}

function deriveSafeArchiveFileName(rawFileName, descriptor, ext = "jar") {
  const re = ext === "zip" ? /^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$/ : RE_CANONICAL_JAR_NAME;
  if (typeof rawFileName === "string") {
    const base = rawFileName.trim().split(/[\\/]/).pop() ?? "";
    const withoutExt = base.replace(/\.(?:jar|zip)$/i, "");
    const cleaned = withoutExt.replace(RE_UNSAFE_FILENAME_CHARS, "-").replace(/^[-._]+|[-._]+$/g, "");
    if (cleaned.length > 0) {
      const candidate = `${cleaned}.${ext}`;
      if (re.test(candidate) && candidate.length <= 200) {
        return candidate;
      }
    }
  }
  if (descriptor && typeof descriptor.id === "string" && typeof descriptor.version === "string") {
    const shortName = descriptor.id.split(".").pop() || "plugin";
    const candidate = `${shortName}-${descriptor.version}.${ext}`.replace(RE_UNSAFE_FILENAME_CHARS, "-");
    if (re.test(candidate)) {
      return candidate;
    }
  }
  return `plugin-package.${ext}`;
}
function deriveSafeJarFileName(rawFileName, descriptor) {
  return deriveSafeArchiveFileName(rawFileName, descriptor, "jar");
}


function applyDescriptorClassificationOverrides(filesMap, descriptor, descriptorOverrides) {
  if (!descriptorOverrides || typeof descriptorOverrides !== "object" || !descriptor) {
    return { mutated: false, filesMap, descriptor };
  }
  const nextCategory =
    typeof descriptorOverrides.category === "string" && descriptorOverrides.category.trim().length > 0
      ? descriptorOverrides.category.trim()
      : undefined;
  const nextTags = Array.isArray(descriptorOverrides.tags)
    ? descriptorOverrides.tags
    : undefined;

  let mutated = false;
  const nextDescriptor = { ...descriptor };
  if (nextCategory !== undefined && nextDescriptor.category !== nextCategory) {
    nextDescriptor.category = nextCategory;
    mutated = true;
  }
  if (nextTags !== undefined) {
    const prevTags = Array.isArray(nextDescriptor.tags) ? nextDescriptor.tags : [];
    const sameTags =
      prevTags.length === nextTags.length && prevTags.every((t, idx) => t === nextTags[idx]);
    if (!sameTags) {
      nextDescriptor.tags = [...nextTags];
      mutated = true;
    }
  }
  if (!mutated) {
    return { mutated: false, filesMap, descriptor };
  }
  const clonedMap = new Map(filesMap);
  clonedMap.set(DESCRIPTOR_ENTRY, Buffer.from(`${JSON.stringify(nextDescriptor, null, 2)}\n`, "utf8"));
  return { mutated: true, filesMap: clonedMap, descriptor: nextDescriptor };
}

function isPythonPluginManifestObject(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    value.schemaVersion === 2 &&
    typeof value.language === "string" &&
    typeof value.entry === "string"
  );
}

function inspectExtractedPluginTree(filesMap) {
  const javaBuf = filesMap.get(DESCRIPTOR_ENTRY);
  if (javaBuf) {
    if (javaBuf.byteLength > MAX_DESCRIPTOR_BYTES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `${DESCRIPTOR_ENTRY} exceeds ${MAX_DESCRIPTOR_BYTES} bytes.`,
      };
    }
    let descriptor = null;
    const parsed = parseStrictJsonBytes(javaBuf);
    if (parsed.ok && typeof parsed.value === "object" && parsed.value !== null && !Array.isArray(parsed.value)) {
      descriptor = parsed.value;
    }
    return { ok: true, descriptor, runtime: "java" };
  }

  const pyBuf = filesMap.get(PYTHON_DESCRIPTOR_ENTRY);
  if (pyBuf) {
    if (pyBuf.byteLength > MAX_DESCRIPTOR_BYTES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `${PYTHON_DESCRIPTOR_ENTRY} exceeds ${MAX_DESCRIPTOR_BYTES} bytes.`,
      };
    }
    const parsed = parseStrictJsonBytes(pyBuf);
    if (parsed.ok && isPythonPluginManifestObject(parsed.value)) {
      return { ok: true, descriptor: parsed.value, runtime: "python" };
    }
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.MISSING_PLUGIN_DESCRIPTOR,
      message: `Found "${PYTHON_DESCRIPTOR_ENTRY}" at archive root, but it is not a valid Python plugin manifest (requires schemaVersion: 2, language, and entry).`,
    };
  }

  return {
    ok: false,
    code: ARCHIVE_ERROR_CODES.MISSING_PLUGIN_DESCRIPTOR,
    message: `Missing required "${DESCRIPTOR_ENTRY}" (Java plugin) or "${PYTHON_DESCRIPTOR_ENTRY}" (Python plugin) inside the uploaded package.`,
  };
}

/**
 * Normalizes a direct-uploaded archive (.jar or .zip) into a clean, canonical plugin .jar buffer.
 * - If the upload is already a clean .jar without OS junk, preserves exact original bytes so
 *   author-computed SHA-256 digests remain unchanged!
 * - If the upload is a .zip wrapping a single plugin .jar (e.g., zipped build/libs/ folder),
 *   extracts that inner .jar (and folds in any top-level README*.md files if missing inside the JAR).
 * - If the upload is a .zip of an unpacked plugin directory tree, strips wrapper folders & OS junk
 *   and packs a deterministic standards-compliant .jar.
 *
 * @param {{ bytes: Buffer | Uint8Array, fileName?: string }} input
 * @returns {{
 *   ok: true,
 *   jarBytes: Buffer,
 *   suggestedFileName: string,
 *   normalizationMode: "passthrough-jar" | "unwrapped-nested-jar" | "repacked-archive",
 *   extractedReadmes: Partial<Record<"en" | "zh" | "ja" | "ko", string>>,
 *   descriptor: Record<string, unknown> | null
 * } | {
 *   ok: false,
 *   code: string,
 *   message: string
 * }}
 */
export function normalizeUploadedArchive({ bytes, fileName = "plugin.jar", descriptorOverrides = undefined }) {
  const rawBuffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (rawBuffer.byteLength === 0) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.EMPTY_PACKAGE,
      message: "Uploaded package file is empty.",
    };
  }
  if (rawBuffer.byteLength > MAX_UPLOAD_PACKAGE_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Uploaded package exceeds the 100 MiB (${MAX_UPLOAD_PACKAGE_BYTES} bytes) limit.`,
    };
  }

  const extracted = extractZipEntriesToMap(rawBuffer);
  if (!extracted.ok) {
    return extracted;
  }

  if (extracted.files.size === 0) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.EMPTY_PACKAGE,
      message: "Uploaded archive contains no plugin files.",
    };
  }

  const extractedReadmes = collectOuterReadmes(extracted.files);

  // Fast path: if META-INF/turboism/plugin.json is already at the archive root
  if (extracted.files.has(DESCRIPTOR_ENTRY)) {
    const treeCheck = inspectExtractedPluginTree(extracted.files);
    if (!treeCheck.ok) return treeCheck;
    const patched = applyDescriptorClassificationOverrides(extracted.files, treeCheck.descriptor, descriptorOverrides);
    const isNamedJar = /\.jar$/i.test(fileName.trim());
    // Check if the raw archive had any OS junk entries stripped; if it was a clean .jar and no overrides mutated plugin.json, preserve exact bytes!
    const hasJunkInRaw = archiveContainsRawJunkOrNestedWrapper(rawBuffer);
    const preservePassthrough = isNamedJar && !hasJunkInRaw && !patched.mutated;
    const jarBytes = preservePassthrough
      ? rawBuffer
      : buildDeterministicJarBytes(patched.filesMap);
    return {
      ok: true,
      jarBytes,
      suggestedFileName: deriveSafeJarFileName(fileName, patched.descriptor),
      normalizationMode: preservePassthrough ? "passthrough-jar" : "repacked-archive",
      extractedReadmes,
      descriptor: patched.descriptor,
    };
  }

  // Fast path: Python plugin ZIP with plugin.json at root
  if (extracted.files.has(PYTHON_DESCRIPTOR_ENTRY)) {
    const treeCheck = inspectExtractedPluginTree(extracted.files);
    if (!treeCheck.ok) return treeCheck;
    const isNamedZip = /\.zip$/i.test(fileName.trim());
    const hasJunkInRaw = archiveContainsRawJunkOrNestedWrapper(rawBuffer);
    const preservePassthrough = isNamedZip && !hasJunkInRaw;
    const zipBytes = preservePassthrough ? rawBuffer : buildDeterministicJarBytes(extracted.files);
    return {
      ok: true,
      jarBytes: zipBytes,
      suggestedFileName: deriveSafeArchiveFileName(fileName, treeCheck.descriptor, "zip"),
      normalizationMode: preservePassthrough ? "passthrough-jar" : "repacked-archive",
      runtime: "python",
      extractedReadmes,
      descriptor: treeCheck.descriptor,
    };
  }

  // Case 2: User zipped a folder that contains their built .jar file (e.g., my-plugin.zip -> my-plugin-1.0.0.jar + README.md)
  const nestedJars = [...extracted.files.entries()].filter(([entryPath]) =>
    entryPath.toLowerCase().endsWith(".jar"),
  );
  if (nestedJars.length > 0) {
    const primaryJars = selectPrimaryNestedJar(nestedJars);
    if (primaryJars.length > 1) {
      // Inspect which nested JARs actually carry META-INF/turboism/plugin.json
      const pluginJars = [];
      for (const [jarEntryPath, jarBuf] of primaryJars) {
        const inner = extractZipEntriesToMap(jarBuf);
        if (inner.ok && inner.files.has(DESCRIPTOR_ENTRY)) {
          pluginJars.push([jarEntryPath, jarBuf, inner.files]);
        }
      }
      if (pluginJars.length === 1) {
        const [innerPath, innerBuf, innerFiles] = pluginJars[0];
        const treeCheck = inspectExtractedPluginTree(innerFiles);
        if (!treeCheck.ok) return treeCheck;
        const patched = applyDescriptorClassificationOverrides(innerFiles, treeCheck.descriptor, descriptorOverrides);
        const innerHasJunk = archiveContainsRawJunkOrNestedWrapper(innerBuf);
        return {
          ok: true,
          jarBytes: innerHasJunk || patched.mutated ? buildDeterministicJarBytes(patched.filesMap) : innerBuf,
          suggestedFileName: deriveSafeJarFileName(innerPath, patched.descriptor),
          normalizationMode: "unwrapped-nested-jar",
          extractedReadmes: { ...extractedReadmes, ...collectOuterReadmes(innerFiles) },
          descriptor: patched.descriptor,
        };
      }
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.AMBIGUOUS_NESTED_JARS,
        message: `Archive contains multiple .jar files (${primaryJars.map(([p]) => p).join(", ")}). Please upload only the target plugin .jar file.`,
      };
    }
    if (primaryJars.length === 1) {
      const [innerPath, innerBuf] = primaryJars[0];
      const innerExtracted = extractZipEntriesToMap(innerBuf);
      if (!innerExtracted.ok) return innerExtracted;
      const treeCheck = inspectExtractedPluginTree(innerExtracted.files);
      if (!treeCheck.ok) return treeCheck;
      const patched = applyDescriptorClassificationOverrides(innerExtracted.files, treeCheck.descriptor, descriptorOverrides);
      const innerHasJunk = archiveContainsRawJunkOrNestedWrapper(innerBuf);
      return {
        ok: true,
        jarBytes: innerHasJunk || patched.mutated ? buildDeterministicJarBytes(patched.filesMap) : innerBuf,
        suggestedFileName: deriveSafeJarFileName(innerPath, patched.descriptor),
        normalizationMode: "unwrapped-nested-jar",
        extractedReadmes: { ...extractedReadmes, ...collectOuterReadmes(innerExtracted.files) },
        descriptor: patched.descriptor,
      };
    }
  }

  // Case 3: User zipped an unpacked plugin folder (e.g., my-plugin/META-INF/turboism/plugin.json + classes + resources)
  const { files: unwrappedFiles } = stripRedundantOuterRoot(extracted.files);
  const unwrappedReadmes = { ...extractedReadmes, ...collectOuterReadmes(unwrappedFiles) };
  const treeCheck = inspectExtractedPluginTree(unwrappedFiles);
  if (!treeCheck.ok) {
    return treeCheck;
  }
  const isPython = treeCheck.runtime === "python";
  const patched = isPython
    ? { mutated: false, filesMap: unwrappedFiles, descriptor: treeCheck.descriptor }
    : applyDescriptorClassificationOverrides(unwrappedFiles, treeCheck.descriptor, descriptorOverrides);

  const packedArchive = buildDeterministicJarBytes(patched.filesMap);
  if (packedArchive.byteLength > MAX_UPLOAD_PACKAGE_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Normalized plugin ${isPython ? "ZIP" : "JAR"} exceeds ${MAX_UPLOAD_PACKAGE_BYTES} bytes.`,
    };
  }

  return {
    ok: true,
    jarBytes: packedArchive,
    suggestedFileName: deriveSafeArchiveFileName(fileName, patched.descriptor, isPython ? "zip" : "jar"),
    normalizationMode: "repacked-archive",
    runtime: treeCheck.runtime,
    extractedReadmes: unwrappedReadmes,
    descriptor: patched.descriptor,
  };
}

/**
 * Normalizes an array of files from a dropped or selected local directory (`webkitRelativePath`)
 * into a clean, canonical plugin .jar buffer.
 *
 * @param {{ entries: Array<{ path: string, bytes: Buffer | Uint8Array }>, folderName?: string }} input
 */
export function normalizeUploadedDirectoryEntries({ entries, folderName = "plugin", descriptorOverrides = undefined }) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.EMPTY_PACKAGE,
      message: "Dropped folder contains no files.",
    };
  }
  if (entries.length > MAX_JAR_ENTRIES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Folder exceeds maximum file count (${MAX_JAR_ENTRIES}).`,
    };
  }

  const filesMap = new Map();
  let totalBytes = 0;

  for (const item of entries) {
    if (!item || typeof item.path !== "string") continue;
    const normalizedPath = normalizeRelativePath(item.path);
    if (!normalizedPath) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.UNSAFE_ENTRY_PATH,
        message: `Folder contains an unsafe file path "${item.path}".`,
      };
    }
    if (normalizedPath.endsWith("/") || isOsOrIdeJunkPath(normalizedPath)) {
      continue;
    }
    const buf = Buffer.isBuffer(item.bytes) ? item.bytes : Buffer.from(item.bytes);
    if (buf.byteLength > MAX_SINGLE_ENTRY_BYTES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `File "${normalizedPath}" exceeds ${MAX_SINGLE_ENTRY_BYTES} bytes.`,
      };
    }
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `Folder total size exceeds ${MAX_TOTAL_UNCOMPRESSED_BYTES} bytes.`,
      };
    }
    filesMap.set(normalizedPath, buf);
  }

  if (filesMap.size === 0) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.EMPTY_PACKAGE,
      message: "Folder contains no eligible plugin files after filtering OS metadata.",
    };
  }

  const outerReadmes = collectOuterReadmes(filesMap);

  // Check if user dropped a project/build folder containing a compiled .jar (e.g. build/libs/my-plugin.jar)
  if (!filesMap.has(DESCRIPTOR_ENTRY)) {
    const nestedJars = [...filesMap.entries()].filter(([entryPath]) =>
      entryPath.toLowerCase().endsWith(".jar"),
    );
    const primaryJars = selectPrimaryNestedJar(nestedJars);
    if (primaryJars.length >= 1) {
      const pluginJars = [];
      for (const [jarPath, jarBuf] of primaryJars) {
        const inner = extractZipEntriesToMap(jarBuf);
        if (inner.ok && inner.files.has(DESCRIPTOR_ENTRY)) {
          pluginJars.push([jarPath, jarBuf, inner.files]);
        }
      }
      if (pluginJars.length === 1) {
        const [innerPath, innerBuf, innerFiles] = pluginJars[0];
        const treeCheck = inspectExtractedPluginTree(innerFiles);
        if (!treeCheck.ok) return treeCheck;
        const patched = applyDescriptorClassificationOverrides(innerFiles, treeCheck.descriptor, descriptorOverrides);
        const innerHasJunk = archiveContainsRawJunkOrNestedWrapper(innerBuf);
        return {
          ok: true,
          jarBytes: innerHasJunk || patched.mutated ? buildDeterministicJarBytes(patched.filesMap) : innerBuf,
          suggestedFileName: deriveSafeJarFileName(innerPath, patched.descriptor),
          normalizationMode: "unwrapped-nested-jar",
          extractedReadmes: { ...outerReadmes, ...collectOuterReadmes(innerFiles) },
          descriptor: patched.descriptor,
        };
      }
      if (pluginJars.length > 1) {
        return {
          ok: false,
          code: ARCHIVE_ERROR_CODES.AMBIGUOUS_NESTED_JARS,
          message: `Folder contains multiple built plugin .jar files (${pluginJars.map(([p]) => p).join(", ")}). Select the exact .jar file you want to submit.`,
        };
      }
    }
  }

  const { files: unwrappedFiles } = stripRedundantOuterRoot(filesMap);
  const unwrappedReadmes = { ...outerReadmes, ...collectOuterReadmes(unwrappedFiles) };
  const treeCheck = inspectExtractedPluginTree(unwrappedFiles);
  if (!treeCheck.ok) {
    return treeCheck;
  }
  const isPython = treeCheck.runtime === "python";
  const patched = isPython
    ? { mutated: false, filesMap: unwrappedFiles, descriptor: treeCheck.descriptor }
    : applyDescriptorClassificationOverrides(unwrappedFiles, treeCheck.descriptor, descriptorOverrides);

  const packedArchive = buildDeterministicJarBytes(patched.filesMap);
  if (packedArchive.byteLength > MAX_UPLOAD_PACKAGE_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Packed plugin ${isPython ? "ZIP" : "JAR"} exceeds ${MAX_UPLOAD_PACKAGE_BYTES} bytes.`,
    };
  }

  return {
    ok: true,
    jarBytes: packedArchive,
    suggestedFileName: deriveSafeArchiveFileName(folderName, patched.descriptor, isPython ? "zip" : "jar"),
    normalizationMode: "repacked-archive",
    runtime: treeCheck.runtime,
    extractedReadmes: unwrappedReadmes,
    descriptor: patched.descriptor,
  };
}

function archiveContainsRawJunkOrNestedWrapper(bytes) {
  const eocd = findZipEocd(bytes);
  if (eocd === null) return true;
  const totalEntries = bytes.readUInt16LE(eocd + 10);
  const cdSize = bytes.readUInt32LE(eocd + 12);
  const cdOffset = bytes.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize !== eocd) return true;
  let offset = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (offset + 46 > bytes.byteLength || bytes.readUInt32LE(offset) !== ZIP_CENTRAL_SIG) return true;
    const nameLen = bytes.readUInt16LE(offset + 28);
    const extraLen = bytes.readUInt16LE(offset + 30);
    const commentLen = bytes.readUInt16LE(offset + 32);
    const nameStart = offset + 46;
    if (nameStart + nameLen > bytes.byteLength) return true;
    const rawName = bytes.toString("utf8", nameStart, nameStart + nameLen);
    offset = nameStart + nameLen + extraLen + commentLen;
    if (rawName.includes("\\") || rawName.startsWith("/")) return true;
    if (!rawName.endsWith("/") && isOsOrIdeJunkPath(rawName)) return true;
  }
  return false;
}

const README_FILENAME_LOCALE_MAP = Object.freeze([
  [/^(?:[^/]+\/)?README\.md$/i, "en"],
  [/^(?:[^/]+\/)?README[-_](?:zh|zh[-_]cn|zh[-_]hans)\.md$/i, "zh"],
  [/^(?:[^/]+\/)?README[-_](?:ja|jp)\.md$/i, "ja"],
  [/^(?:[^/]+\/)?README[-_](?:ko|kr)\.md$/i, "ko"],
]);

function collectOuterReadmes(filesMap) {
  const readmes = {};
  for (const [entryPath, buf] of filesMap.entries()) {
    if (buf.byteLength === 0 || buf.byteLength > 1024 * 1024) continue;
    for (const [pattern, locale] of README_FILENAME_LOCALE_MAP) {
      if (!readmes[locale] && pattern.test(entryPath)) {
        try {
          const text = decodeUtf8Fatal(buf).trim();
          if (text.length > 0) {
            readmes[locale] = text;
          }
        } catch {
          // Ignore non-UTF8 text files
        }
      }
    }
  }
  return readmes;
}
