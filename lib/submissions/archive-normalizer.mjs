// Zero-dependency ZIP / JAR / unpacked-folder normalizer for Direct Package Upload.
// Converts user-uploaded .jar, .zip (including nested single-JAR wrappers or zipped
// build output folders), or multi-file folder drops into a clean, deterministic
// Turboism plugin JAR ready for runSubmissionPreflight.
import { promisify } from "node:util";
import { crc32, deflateRaw, deflateRawSync } from "node:zlib";
import {
  MAX_ARTIFACT_SIZE,
  MAX_DESCRIPTOR_BYTES,
  MAX_JAR_ENTRIES,
  decodeUtf8Fatal,
  parseStrictJsonBytes,
} from "../catalog-v2/catalog.mjs";
import {
  ZIP_CENTRAL_SIG,
  ZIP_EOCD_SIG,
  ZIP_EOCD_SIZE,
  ZIP_ERROR_CODES,
  ZIP_LOCAL_SIG,
  ZIP_METHOD_DEFLATE,
  ZIP_METHOD_STORED,
  ZipArchiveError,
  createParsedArchiveContext,
  createParsedArchiveContextFromEntries,
} from "../zip/archive-reader.mjs";
import publishContract from "./publish-contract.json" with { type: "json" };

const JAVA_ARTIFACT_CONTRACT = publishContract.artifacts.java;
const PYTHON_ARTIFACT_CONTRACT = publishContract.artifacts.python;

export const DESCRIPTOR_ENTRY = JAVA_ARTIFACT_CONTRACT.descriptorPath;
export const PYTHON_DESCRIPTOR_ENTRY = PYTHON_ARTIFACT_CONTRACT.descriptorPath;
export const CUBISM_SIDECAR_ENTRY = "META-INF/turboism/cubism-versions.json";
export const MANIFEST_ENTRY = "META-INF/MANIFEST.MF";

const ZIP_VERSION_MADE_BY = 20;
const ZIP_VERSION_NEEDED = 20;
const ZIP_UTF8_FLAG = 0x0800;
const DEFAULT_DEFLATE_LEVEL = 6;
const DEFAULT_DEFLATE_CONCURRENCY = 4;
const ASYNC_MATERIALIZE_YIELD_BYTES = 256 * 1024;
const ASYNC_MATERIALIZE_YIELD_ENTRIES = 8;
const deflateRawAsync = promisify(deflateRaw);
// Deterministic DOS timestamp: 2026-01-01 00:00:00 so identical inputs build byte-identical JARs.
const DETERMINISTIC_DOS_TIME = 0x0000;
const DETERMINISTIC_DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

const RAR4_MAGIC = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
const RAR5_MAGIC = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
const SEVENZ_MAGIC = Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);

const MAX_UPLOAD_PACKAGE_BYTES = JAVA_ARTIFACT_CONTRACT.maxCompressedBytes; // 100 MiB
const MAX_TOTAL_UNCOMPRESSED_BYTES = JAVA_ARTIFACT_CONTRACT.maxUncompressedBytes; // 400 MiB
const MAX_PYTHON_ZIP_BYTES = PYTHON_ARTIFACT_CONTRACT.maxCompressedBytes; // 32 MiB
const MAX_PYTHON_UNCOMPRESSED_BYTES = PYTHON_ARTIFACT_CONTRACT.maxUncompressedBytes; // 128 MiB
const MAX_PYTHON_ZIP_ENTRIES = PYTHON_ARTIFACT_CONTRACT.maxEntries;
const MAX_PYTHON_DESCRIPTOR_BYTES = PYTHON_ARTIFACT_CONTRACT.maxDescriptorBytes; // 64 KiB
const PYTHON_ADMITTED_SCHEMAS = new Set(PYTHON_ARTIFACT_CONTRACT.admittedSchemaVersions);
const MAX_SINGLE_ENTRY_BYTES = MAX_ARTIFACT_SIZE;
const MAX_PATH_BYTES = 1024;
const MAX_PATH_DEPTH = 32;
const MAX_COMPRESSION_RATIO = 100;

const OS_JUNK_BASENAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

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

function mapZipEntryReadError(error, normalizedName) {
  if (
    error instanceof ZipArchiveError &&
    (error.code === ZIP_ERROR_CODES.ENTRY_TOO_LARGE ||
      error.code === ZIP_ERROR_CODES.COMPRESSION_RATIO_EXCEEDED)
  ) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: error.message,
    };
  }
  return {
    ok: false,
    code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
    message:
      error instanceof Error ? error.message : `Failed to decompress entry "${normalizedName}".`,
  };
}

function readNormalizedEntryBytes(
  archiveContext,
  entry,
  normalizedName,
  { maxBytes = MAX_SINGLE_ENTRY_BYTES } = {},
) {
  try {
    const bytes = archiveContext.readEntryBytes(entry, {
      maxBytes,
      maxCompressionRatio: MAX_COMPRESSION_RATIO,
    });
    return { ok: true, bytes };
  } catch (error) {
    return mapZipEntryReadError(error, normalizedName);
  }
}

/**
 * Inspects a ZIP/JAR central directory once without decompressing file payloads.
 * Validates archive magic, entry count, safe normalized paths, OS/IDE junk presence,
 * single-entry & total uncompressed byte caps, and deflate compression ratio caps.
 *
 * @param {Buffer} bytes
 */
function inspectZipCentralDirectoryForNormalization(bytes) {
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
      message:
        "RAR archives use proprietary compression. Please upload the .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
    };
  }
  if (hasMagicPrefix(bytes, SEVENZ_MAGIC)) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.UNSUPPORTED_7Z_ARCHIVE,
      message:
        "7z archives are not supported. Please upload a .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
    };
  }
  if (hasMagicPrefix(bytes, GZIP_MAGIC)) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.UNSUPPORTED_TAR_GZ_ARCHIVE,
      message:
        "Gzip/tar archives are not supported. Please upload a .jar file, a .zip archive, or drop the unpacked plugin folder directly.",
    };
  }

  let archiveContext;
  try {
    archiveContext = createParsedArchiveContext(bytes, { maxEntries: MAX_JAR_ENTRIES });
  } catch (error) {
    if (error instanceof ZipArchiveError && error.code === ZIP_ERROR_CODES.TOO_MANY_ENTRIES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `Archive exceeds maximum entry count (${MAX_JAR_ENTRIES}).`,
      };
    }
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.INVALID_ARCHIVE_FORMAT,
      message:
        error instanceof Error
          ? error.message
          : "Uploaded file is not a valid .jar or .zip archive.",
    };
  }

  const fileEntries = new Map();
  let hasRawJunk = false;
  let totalUncompressed = 0;

  for (const entry of archiveContext.entries) {
    const rawName = entry.name;
    if (rawName.includes("\\") || rawName.startsWith("/")) {
      hasRawJunk = true;
    }
    if (!rawName.endsWith("/") && isOsOrIdeJunkPath(rawName)) {
      hasRawJunk = true;
    }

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
      hasRawJunk = true;
      continue;
    }

    if (entry.uncompressedSize > MAX_SINGLE_ENTRY_BYTES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `Entry "${normalizedName}" exceeds ${MAX_SINGLE_ENTRY_BYTES} uncompressed bytes.`,
      };
    }
    if (
      entry.method === ZIP_METHOD_DEFLATE &&
      entry.compressedSize > 0 &&
      entry.uncompressedSize / entry.compressedSize > MAX_COMPRESSION_RATIO
    ) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `ZIP entry "${entry.name}" compression ratio exceeds limit`,
      };
    }
    totalUncompressed += entry.uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `Total uncompressed archive size exceeds ${MAX_TOTAL_UNCOMPRESSED_BYTES} bytes.`,
      };
    }

    fileEntries.set(normalizedName, entry);
  }

  return {
    ok: true,
    archiveContext,
    fileEntries,
    hasRawJunk,
    rawEntryCount: archiveContext.entries.length,
    totalUncompressedBytes: totalUncompressed,
  };
}

function materializeFileEntriesToMap(archiveContext, fileEntries) {
  const files = new Map();
  for (const [normalizedName, entry] of fileEntries.entries()) {
    const read = readNormalizedEntryBytes(archiveContext, entry, normalizedName);
    if (!read.ok) {
      return read;
    }
    files.set(normalizedName, read.bytes);
  }
  return { ok: true, files };
}

async function materializeFileEntriesToMapAsync(archiveContext, fileEntries) {
  const files = new Map();
  let bytesSinceYield = 0;
  let entriesSinceYield = 0;
  for (const [normalizedName, entry] of fileEntries.entries()) {
    const read = readNormalizedEntryBytes(archiveContext, entry, normalizedName);
    if (!read.ok) {
      return read;
    }
    files.set(normalizedName, read.bytes);
    bytesSinceYield += read.bytes.byteLength;
    entriesSinceYield += 1;
    if (
      bytesSinceYield >= ASYNC_MATERIALIZE_YIELD_BYTES ||
      entriesSinceYield >= ASYNC_MATERIALIZE_YIELD_ENTRIES
    ) {
      bytesSinceYield = 0;
      entriesSinceYield = 0;
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  return { ok: true, files };
}

/**
 * Extracts file entries from a ZIP/JAR buffer with bounded decompression and path safety checks.
 * Records in a single pass whether the raw archive contains OS/IDE junk entries, backslashes,
 * or leading slashes so callers can decide on passthrough without re-scanning the central directory.
 * @param {Buffer} bytes
 * @returns {{ ok: true, files: Map<string, Buffer>, hasRawJunk: boolean, rawEntryCount: number, totalUncompressedBytes: number } | { ok: false, code: string, message: string }}
 */
export function extractZipEntriesToMap(bytes) {
  const inspected = inspectZipCentralDirectoryForNormalization(bytes);
  if (!inspected.ok) {
    return inspected;
  }
  const materialized = materializeFileEntriesToMap(inspected.archiveContext, inspected.fileEntries);
  if (!materialized.ok) {
    return materialized;
  }
  return {
    ok: true,
    files: materialized.files,
    hasRawJunk: inspected.hasRawJunk,
    rawEntryCount: inspected.rawEntryCount,
    totalUncompressedBytes: inspected.totalUncompressedBytes,
  };
}

function prepareDeterministicEntries(entriesInput) {
  const entriesList = [];
  if (entriesInput instanceof Map) {
    for (const [name, data] of entriesInput.entries()) {
      entriesList.push({ name, data: Buffer.isBuffer(data) ? data : Buffer.from(data) });
    }
  } else {
    for (const item of entriesInput) {
      const buf =
        typeof item.data === "string"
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

  return entriesList.map((entry) => {
    const normalizedName = entry.name.normalize("NFC");
    return {
      name: normalizedName,
      nameBuf: Buffer.from(normalizedName, "utf8"),
      rawData: entry.data,
    };
  });
}

function assembleDeterministicJarArchive(compressedEntries) {
  const localChunks = [];
  const centralChunks = [];
  const cdEntries = [];
  const preloadedEntryBytes = new Map();
  let localOffset = 0;

  for (const entry of compressedEntries) {
    const { name, nameBuf, rawData, checksum, deflated } = entry;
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

    cdEntries.push({
      name,
      flags: ZIP_UTF8_FLAG,
      method,
      compressedSize: payload.byteLength,
      uncompressedSize: rawData.byteLength,
      nameLen: nameBuf.byteLength,
      extraLen: 0,
      commentLen: 0,
      externalAttrs: 0,
      localOffset,
    });
    if (!preloadedEntryBytes.has(name)) {
      preloadedEntryBytes.set(name, rawData);
    }

    localChunks.push(localHeader, payload);
    centralChunks.push(centralHeader);
    localOffset += localHeader.byteLength + payload.byteLength;
  }

  const centralDirBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(ZIP_EOCD_SIZE);
  eocd.writeUInt32LE(ZIP_EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(compressedEntries.length, 8);
  eocd.writeUInt16LE(compressedEntries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.byteLength, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20);

  const bytes = Buffer.concat([...localChunks, centralDirBuf, eocd]);
  const eocdInfo = {
    eocdOffset: localOffset + centralDirBuf.byteLength,
    diskNumber: 0,
    cdStartDisk: 0,
    entriesOnDisk: compressedEntries.length,
    totalEntries: compressedEntries.length,
    cdSize: centralDirBuf.byteLength,
    cdOffset: localOffset,
    commentLen: 0,
  };
  const archiveContext = createParsedArchiveContextFromEntries({
    bytes,
    eocd: eocdInfo,
    entries: cdEntries,
    preloadedEntryBytes,
  });
  return { bytes, archiveContext };
}

function buildDeterministicJarArchiveSync(entriesInput, { level = DEFAULT_DEFLATE_LEVEL } = {}) {
  const prepared = prepareDeterministicEntries(entriesInput);
  const compressed = prepared.map((entry) => ({
    ...entry,
    checksum: crc32(entry.rawData) >>> 0,
    deflated:
      entry.rawData.byteLength > 0 ? deflateRawSync(entry.rawData, { level }) : Buffer.alloc(0),
  }));
  return assembleDeterministicJarArchive(compressed);
}

async function buildDeterministicJarArchiveAsync(
  entriesInput,
  { concurrency = DEFAULT_DEFLATE_CONCURRENCY, level = DEFAULT_DEFLATE_LEVEL } = {},
) {
  const prepared = prepareDeterministicEntries(entriesInput);
  const compressed = new Array(prepared.length);
  const workerCount = Math.min(
    Math.max(
      1,
      Number.isFinite(concurrency) ? Math.floor(concurrency) : DEFAULT_DEFLATE_CONCURRENCY,
    ),
    prepared.length,
  );
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < prepared.length) {
      const idx = nextIndex;
      nextIndex += 1;
      const entry = prepared[idx];
      const checksum = crc32(entry.rawData) >>> 0;
      const deflated =
        entry.rawData.byteLength > 0
          ? await deflateRawAsync(entry.rawData, { level })
          : Buffer.alloc(0);
      compressed[idx] = { ...entry, checksum, deflated };
    }
  }

  const workers = [];
  for (let i = 0; i < workerCount; i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);

  return assembleDeterministicJarArchive(compressed);
}

/**
 * Builds a deterministic, strictly standards-compliant JAR/ZIP buffer from a map of relative file paths.
 * Places META-INF/MANIFEST.MF and META-INF/turboism/plugin.json first in canonical order.
 * @param {Map<string, Buffer> | Array<{ name: string, data: Buffer | Uint8Array | string }>} entriesInput
 * @returns {Buffer}
 */
export function buildDeterministicJarBytes(entriesInput) {
  return buildDeterministicJarArchiveSync(entriesInput).bytes;
}

/**
 * Asynchronously builds a deterministic, strictly standards-compliant JAR/ZIP buffer using
 * bounded libuv-threadpool deflateRaw compression at deterministic level 6.
 * @param {Map<string, Buffer> | Array<{ name: string, data: Buffer | Uint8Array | string }>} entriesInput
 * @param {{ concurrency?: number, level?: number }} [options]
 * @returns {Promise<Buffer>}
 */
export async function buildDeterministicJarBytesAsync(entriesInput, options = {}) {
  const { bytes } = await buildDeterministicJarArchiveAsync(entriesInput, options);
  return bytes;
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
    if (
      !keys.every((key) => key.startsWith(candidatePrefix) && key.length > candidatePrefix.length)
    ) {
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
    const pyCandidates = [...current.keys()].filter((key) => /^[^/]+\/plugin\.json$/.test(key));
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
    if (base.startsWith("turboism-sdk-") || base.startsWith("turboism-event-processor-"))
      return false;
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
    const cleaned = withoutExt
      .replace(RE_UNSAFE_FILENAME_CHARS, "-")
      .replace(/^[-._]+|[-._]+$/g, "");
    if (cleaned.length > 0) {
      const candidate = `${cleaned}.${ext}`;
      if (re.test(candidate) && candidate.length <= 200) {
        return candidate;
      }
    }
  }
  if (descriptor && typeof descriptor.id === "string" && typeof descriptor.version === "string") {
    const shortName = descriptor.id.split(".").pop() || "plugin";
    const candidate = `${shortName}-${descriptor.version}.${ext}`.replace(
      RE_UNSAFE_FILENAME_CHARS,
      "-",
    );
    if (re.test(candidate)) {
      return candidate;
    }
  }
  return `plugin-package.${ext}`;
}
function deriveSafeJarFileName(rawFileName, descriptor) {
  return deriveSafeArchiveFileName(rawFileName, descriptor, "jar");
}

function validatePythonArchiveCaps({ compressedBytes, uncompressedBytes, entryCount }) {
  if (compressedBytes > MAX_PYTHON_ZIP_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Python plugin ZIP exceeds the 32 MiB (${MAX_PYTHON_ZIP_BYTES} bytes) compressed limit.`,
    };
  }
  if (uncompressedBytes > MAX_PYTHON_UNCOMPRESSED_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Python plugin ZIP exceeds the 128 MiB (${MAX_PYTHON_UNCOMPRESSED_BYTES} bytes) uncompressed limit.`,
    };
  }
  if (entryCount > MAX_PYTHON_ZIP_ENTRIES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Python plugin ZIP exceeds the ${MAX_PYTHON_ZIP_ENTRIES} entry limit.`,
    };
  }
  return null;
}

function sumFilesMapBytes(filesMap) {
  let total = 0;
  for (const buf of filesMap.values()) {
    total += buf.byteLength;
  }
  return total;
}

function computeDescriptorClassificationOverrides(descriptor, descriptorOverrides) {
  if (!descriptorOverrides || typeof descriptorOverrides !== "object" || !descriptor) {
    return { mutated: false, descriptor };
  }
  const nextCategory =
    typeof descriptorOverrides.category === "string" &&
    descriptorOverrides.category.trim().length > 0
      ? descriptorOverrides.category.trim()
      : undefined;
  const nextTags = Array.isArray(descriptorOverrides.tags) ? descriptorOverrides.tags : undefined;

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
    return { mutated: false, descriptor };
  }
  return { mutated: true, descriptor: nextDescriptor };
}

function applyDescriptorClassificationOverrides(
  filesMap,
  descriptor,
  descriptorOverrides,
  descriptorEntry = DESCRIPTOR_ENTRY,
) {
  const computed = computeDescriptorClassificationOverrides(descriptor, descriptorOverrides);
  if (!computed.mutated) {
    return { mutated: false, filesMap, descriptor };
  }
  const clonedMap = new Map(filesMap);
  clonedMap.set(
    descriptorEntry,
    Buffer.from(`${JSON.stringify(computed.descriptor, null, 2)}\n`, "utf8"),
  );
  return { mutated: true, filesMap: clonedMap, descriptor: computed.descriptor };
}

function isPythonPluginManifestObject(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    PYTHON_ADMITTED_SCHEMAS.has(value.schemaVersion) &&
    typeof value.language === "string" &&
    typeof value.entry === "string"
  );
}

function inspectJavaDescriptorBytes(javaBuf) {
  if (javaBuf.byteLength > MAX_DESCRIPTOR_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `${DESCRIPTOR_ENTRY} exceeds ${MAX_DESCRIPTOR_BYTES} bytes.`,
    };
  }
  let descriptor = null;
  const parsed = parseStrictJsonBytes(javaBuf);
  if (
    parsed.ok &&
    typeof parsed.value === "object" &&
    parsed.value !== null &&
    !Array.isArray(parsed.value)
  ) {
    descriptor = parsed.value;
  }
  return { ok: true, descriptor, runtime: "java" };
}

function inspectPythonDescriptorBytes(pyBuf) {
  if (pyBuf.byteLength > MAX_PYTHON_DESCRIPTOR_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `${PYTHON_DESCRIPTOR_ENTRY} exceeds ${MAX_PYTHON_DESCRIPTOR_BYTES} bytes.`,
    };
  }
  const parsed = parseStrictJsonBytes(pyBuf);
  if (parsed.ok && isPythonPluginManifestObject(parsed.value)) {
    return { ok: true, descriptor: parsed.value, runtime: "python" };
  }
  return {
    ok: false,
    code: ARCHIVE_ERROR_CODES.MISSING_PLUGIN_DESCRIPTOR,
    message: `Found "${PYTHON_DESCRIPTOR_ENTRY}" at archive root, but it is not a valid Python plugin manifest (requires schemaVersion 2-5, language, and entry).`,
  };
}

function inspectLazyPluginDescriptor(archiveContext, fileEntries) {
  const javaEntry = fileEntries.get(DESCRIPTOR_ENTRY);
  if (javaEntry) {
    if (javaEntry.uncompressedSize > MAX_DESCRIPTOR_BYTES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `${DESCRIPTOR_ENTRY} exceeds ${MAX_DESCRIPTOR_BYTES} bytes.`,
      };
    }
    const read = readNormalizedEntryBytes(archiveContext, javaEntry, DESCRIPTOR_ENTRY, {
      maxBytes: MAX_DESCRIPTOR_BYTES,
    });
    if (!read.ok) return read;
    return inspectJavaDescriptorBytes(read.bytes);
  }

  const pyEntry = fileEntries.get(PYTHON_DESCRIPTOR_ENTRY);
  if (pyEntry) {
    if (pyEntry.uncompressedSize > MAX_PYTHON_DESCRIPTOR_BYTES) {
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
        message: `${PYTHON_DESCRIPTOR_ENTRY} exceeds ${MAX_PYTHON_DESCRIPTOR_BYTES} bytes.`,
      };
    }
    const read = readNormalizedEntryBytes(archiveContext, pyEntry, PYTHON_DESCRIPTOR_ENTRY, {
      maxBytes: MAX_PYTHON_DESCRIPTOR_BYTES,
    });
    if (!read.ok) return read;
    return inspectPythonDescriptorBytes(read.bytes);
  }

  return {
    ok: false,
    code: ARCHIVE_ERROR_CODES.MISSING_PLUGIN_DESCRIPTOR,
    message: `Missing required "${DESCRIPTOR_ENTRY}" (Java plugin) or "${PYTHON_DESCRIPTOR_ENTRY}" (Python plugin) inside the uploaded package.`,
  };
}

function inspectExtractedPluginTree(filesMap) {
  const javaBuf = filesMap.get(DESCRIPTOR_ENTRY);
  if (javaBuf) {
    return inspectJavaDescriptorBytes(javaBuf);
  }

  const pyBuf = filesMap.get(PYTHON_DESCRIPTOR_ENTRY);
  if (pyBuf) {
    return inspectPythonDescriptorBytes(pyBuf);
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
 *   normalizationMode:
 *     "passthrough-jar" | "passthrough-zip" | "unwrapped-nested-jar" | "repacked-archive" | "repacked-zip",
 *   extractedReadmes: Partial<Record<"en" | "zh" | "ja" | "ko", string>>,
 *   descriptor: Record<string, unknown> | null
 * } | {
 *   ok: false,
 *   code: string,
 *   message: string
 * }}
 */
export function normalizeUploadedArchive({
  bytes,
  fileName = "plugin.jar",
  descriptorOverrides = undefined,
}) {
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

  const inspected = inspectZipCentralDirectoryForNormalization(rawBuffer);
  if (!inspected.ok) {
    return inspected;
  }

  if (inspected.fileEntries.size === 0) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.EMPTY_PACKAGE,
      message: "Uploaded archive contains no plugin files.",
    };
  }

  const outerReadmesResult = collectOuterReadmesFromEntries(
    inspected.archiveContext,
    inspected.fileEntries,
  );
  if (!outerReadmesResult.ok) {
    return outerReadmesResult;
  }
  const extractedReadmes = outerReadmesResult.readmes;

  // Fast path: if META-INF/turboism/plugin.json is already at the archive root
  if (inspected.fileEntries.has(DESCRIPTOR_ENTRY)) {
    const treeCheck = inspectLazyPluginDescriptor(inspected.archiveContext, inspected.fileEntries);
    if (!treeCheck.ok) return treeCheck;
    const overridePatch = computeDescriptorClassificationOverrides(
      treeCheck.descriptor,
      descriptorOverrides,
    );
    const isNamedJar = /\.jar$/i.test(fileName.trim());
    // Check if the raw archive had any OS junk entries stripped; if it was a clean .jar and no overrides mutated plugin.json, preserve exact bytes without decompressing unrelated entries!
    const preservePassthrough = isNamedJar && !inspected.hasRawJunk && !overridePatch.mutated;
    if (preservePassthrough) {
      return {
        ok: true,
        jarBytes: rawBuffer,
        archiveContext: inspected.archiveContext,
        suggestedFileName: deriveSafeJarFileName(fileName, overridePatch.descriptor),
        normalizationMode: "passthrough-jar",
        extractedReadmes,
        descriptor: overridePatch.descriptor,
      };
    }
    const materialized = materializeFileEntriesToMap(
      inspected.archiveContext,
      inspected.fileEntries,
    );
    if (!materialized.ok) return materialized;
    const patched = applyDescriptorClassificationOverrides(
      materialized.files,
      treeCheck.descriptor,
      descriptorOverrides,
    );
    const packed = buildDeterministicJarArchiveSync(patched.filesMap);
    return {
      ok: true,
      jarBytes: packed.bytes,
      archiveContext: packed.archiveContext,
      suggestedFileName: deriveSafeJarFileName(fileName, patched.descriptor),
      normalizationMode: "repacked-archive",
      extractedReadmes,
      descriptor: patched.descriptor,
    };
  }

  // Fast path: Python plugin ZIP with plugin.json at root
  if (inspected.fileEntries.has(PYTHON_DESCRIPTOR_ENTRY)) {
    const treeCheck = inspectLazyPluginDescriptor(inspected.archiveContext, inspected.fileEntries);
    if (!treeCheck.ok) return treeCheck;
    const overridePatch = computeDescriptorClassificationOverrides(
      treeCheck.descriptor,
      descriptorOverrides,
    );
    const isNamedZip = /\.zip$/i.test(fileName.trim());
    const preservePassthrough = isNamedZip && !inspected.hasRawJunk && !overridePatch.mutated;
    if (preservePassthrough) {
      const capError = validatePythonArchiveCaps({
        compressedBytes: rawBuffer.byteLength,
        uncompressedBytes: inspected.totalUncompressedBytes,
        entryCount: inspected.rawEntryCount,
      });
      if (capError) return capError;
      return {
        ok: true,
        jarBytes: rawBuffer,
        archiveContext: inspected.archiveContext,
        suggestedFileName: deriveSafeArchiveFileName(fileName, overridePatch.descriptor, "zip"),
        normalizationMode: "passthrough-zip",
        runtime: "python",
        extractedReadmes,
        descriptor: overridePatch.descriptor,
      };
    }
    const materialized = materializeFileEntriesToMap(
      inspected.archiveContext,
      inspected.fileEntries,
    );
    if (!materialized.ok) return materialized;
    const patched = applyDescriptorClassificationOverrides(
      materialized.files,
      treeCheck.descriptor,
      descriptorOverrides,
      PYTHON_DESCRIPTOR_ENTRY,
    );
    const packed = buildDeterministicJarArchiveSync(patched.filesMap);
    const capError = validatePythonArchiveCaps({
      compressedBytes: packed.bytes.byteLength,
      uncompressedBytes: sumFilesMapBytes(patched.filesMap),
      entryCount: patched.filesMap.size,
    });
    if (capError) return capError;
    return {
      ok: true,
      jarBytes: packed.bytes,
      archiveContext: packed.archiveContext,
      suggestedFileName: deriveSafeArchiveFileName(fileName, patched.descriptor, "zip"),
      normalizationMode: "repacked-zip",
      runtime: "python",
      extractedReadmes,
      descriptor: patched.descriptor,
    };
  }

  // Case 2: User zipped a folder that contains their built .jar file (e.g., my-plugin.zip -> my-plugin-1.0.0.jar + README.md)
  const nestedJarEntries = [...inspected.fileEntries.entries()].filter(([entryPath]) =>
    entryPath.toLowerCase().endsWith(".jar"),
  );
  if (nestedJarEntries.length > 0) {
    const primaryJars = selectPrimaryNestedJar(nestedJarEntries);
    const finalizeNestedJar = (innerPath, innerBuf, innerInspected) => {
      const treeCheck = inspectLazyPluginDescriptor(
        innerInspected.archiveContext,
        innerInspected.fileEntries,
      );
      if (!treeCheck.ok) return treeCheck;
      const innerReadmesResult = collectOuterReadmesFromEntries(
        innerInspected.archiveContext,
        innerInspected.fileEntries,
      );
      if (!innerReadmesResult.ok) return innerReadmesResult;
      const overridePatch = computeDescriptorClassificationOverrides(
        treeCheck.descriptor,
        descriptorOverrides,
      );
      const preserveInner = !innerInspected.hasRawJunk && !overridePatch.mutated;
      if (preserveInner) {
        return {
          ok: true,
          jarBytes: innerBuf,
          archiveContext: innerInspected.archiveContext,
          suggestedFileName: deriveSafeJarFileName(innerPath, overridePatch.descriptor),
          normalizationMode: "unwrapped-nested-jar",
          extractedReadmes: { ...extractedReadmes, ...innerReadmesResult.readmes },
          descriptor: overridePatch.descriptor,
        };
      }
      const materializedInner = materializeFileEntriesToMap(
        innerInspected.archiveContext,
        innerInspected.fileEntries,
      );
      if (!materializedInner.ok) return materializedInner;
      const patched = applyDescriptorClassificationOverrides(
        materializedInner.files,
        treeCheck.descriptor,
        descriptorOverrides,
      );
      const packed = buildDeterministicJarArchiveSync(patched.filesMap);
      return {
        ok: true,
        jarBytes: packed.bytes,
        archiveContext: packed.archiveContext,
        suggestedFileName: deriveSafeJarFileName(innerPath, patched.descriptor),
        normalizationMode: "unwrapped-nested-jar",
        extractedReadmes: { ...extractedReadmes, ...innerReadmesResult.readmes },
        descriptor: patched.descriptor,
      };
    };

    if (primaryJars.length > 1) {
      // Inspect which nested JARs actually carry META-INF/turboism/plugin.json
      const pluginJars = [];
      for (const [jarEntryPath, jarEntry] of primaryJars) {
        const jarRead = readNormalizedEntryBytes(inspected.archiveContext, jarEntry, jarEntryPath);
        if (!jarRead.ok) return jarRead;
        const inner = inspectZipCentralDirectoryForNormalization(jarRead.bytes);
        if (inner.ok && inner.fileEntries.has(DESCRIPTOR_ENTRY)) {
          pluginJars.push([jarEntryPath, jarRead.bytes, inner]);
        }
      }
      if (pluginJars.length === 1) {
        const [innerPath, innerBuf, innerInspected] = pluginJars[0];
        return finalizeNestedJar(innerPath, innerBuf, innerInspected);
      }
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.AMBIGUOUS_NESTED_JARS,
        message: `Archive contains multiple .jar files (${primaryJars.map(([p]) => p).join(", ")}). Please upload only the target plugin .jar file.`,
      };
    }
    if (primaryJars.length === 1) {
      const [innerPath, innerEntry] = primaryJars[0];
      const jarRead = readNormalizedEntryBytes(inspected.archiveContext, innerEntry, innerPath);
      if (!jarRead.ok) return jarRead;
      const innerInspected = inspectZipCentralDirectoryForNormalization(jarRead.bytes);
      if (!innerInspected.ok) return innerInspected;
      return finalizeNestedJar(innerPath, jarRead.bytes, innerInspected);
    }
  }

  // Case 3: User zipped an unpacked plugin folder (e.g., my-plugin/META-INF/turboism/plugin.json + classes + resources)
  const materialized = materializeFileEntriesToMap(inspected.archiveContext, inspected.fileEntries);
  if (!materialized.ok) {
    return materialized;
  }
  const { files: unwrappedFiles } = stripRedundantOuterRoot(materialized.files);
  const unwrappedReadmes = { ...extractedReadmes, ...collectOuterReadmes(unwrappedFiles) };
  const treeCheck = inspectExtractedPluginTree(unwrappedFiles);
  if (!treeCheck.ok) {
    return treeCheck;
  }
  const isPython = treeCheck.runtime === "python";
  const patched = applyDescriptorClassificationOverrides(
    unwrappedFiles,
    treeCheck.descriptor,
    descriptorOverrides,
    isPython ? PYTHON_DESCRIPTOR_ENTRY : DESCRIPTOR_ENTRY,
  );

  const packed = buildDeterministicJarArchiveSync(patched.filesMap);
  if (isPython) {
    const capError = validatePythonArchiveCaps({
      compressedBytes: packed.bytes.byteLength,
      uncompressedBytes: sumFilesMapBytes(patched.filesMap),
      entryCount: patched.filesMap.size,
    });
    if (capError) return capError;
  } else if (packed.bytes.byteLength > MAX_UPLOAD_PACKAGE_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Normalized plugin JAR exceeds ${MAX_UPLOAD_PACKAGE_BYTES} bytes.`,
    };
  }

  return {
    ok: true,
    jarBytes: packed.bytes,
    archiveContext: packed.archiveContext,
    suggestedFileName: deriveSafeArchiveFileName(
      fileName,
      patched.descriptor,
      isPython ? "zip" : "jar",
    ),
    normalizationMode: isPython ? "repacked-zip" : "repacked-archive",
    runtime: treeCheck.runtime,
    extractedReadmes: unwrappedReadmes,
    descriptor: patched.descriptor,
  };
}

/**
 * Asynchronous counterpart to normalizeUploadedArchive that performs repacking compression
 * in the libuv threadpool via buildDeterministicJarArchiveAsync and returns a preloaded
 * ParsedArchiveContext on every branch.
 *
 * @param {{ bytes: Buffer | Uint8Array, fileName?: string, descriptorOverrides?: { category?: string, tags?: string[] } }} input
 */
export async function normalizeUploadedArchiveAsync({
  bytes,
  fileName = "plugin.jar",
  descriptorOverrides = undefined,
}) {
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

  const inspected = inspectZipCentralDirectoryForNormalization(rawBuffer);
  if (!inspected.ok) {
    return inspected;
  }

  if (inspected.fileEntries.size === 0) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.EMPTY_PACKAGE,
      message: "Uploaded archive contains no plugin files.",
    };
  }

  const outerReadmesResult = collectOuterReadmesFromEntries(
    inspected.archiveContext,
    inspected.fileEntries,
  );
  if (!outerReadmesResult.ok) {
    return outerReadmesResult;
  }
  const extractedReadmes = outerReadmesResult.readmes;

  // Fast path: if META-INF/turboism/plugin.json is already at the archive root
  if (inspected.fileEntries.has(DESCRIPTOR_ENTRY)) {
    const treeCheck = inspectLazyPluginDescriptor(inspected.archiveContext, inspected.fileEntries);
    if (!treeCheck.ok) return treeCheck;
    const overridePatch = computeDescriptorClassificationOverrides(
      treeCheck.descriptor,
      descriptorOverrides,
    );
    const isNamedJar = /\.jar$/i.test(fileName.trim());
    const preservePassthrough = isNamedJar && !inspected.hasRawJunk && !overridePatch.mutated;
    if (preservePassthrough) {
      return {
        ok: true,
        jarBytes: rawBuffer,
        archiveContext: inspected.archiveContext,
        suggestedFileName: deriveSafeJarFileName(fileName, overridePatch.descriptor),
        normalizationMode: "passthrough-jar",
        extractedReadmes,
        descriptor: overridePatch.descriptor,
      };
    }
    const materialized = await materializeFileEntriesToMapAsync(
      inspected.archiveContext,
      inspected.fileEntries,
    );
    if (!materialized.ok) return materialized;
    const patched = applyDescriptorClassificationOverrides(
      materialized.files,
      treeCheck.descriptor,
      descriptorOverrides,
    );
    const packed = await buildDeterministicJarArchiveAsync(patched.filesMap);
    return {
      ok: true,
      jarBytes: packed.bytes,
      archiveContext: packed.archiveContext,
      suggestedFileName: deriveSafeJarFileName(fileName, patched.descriptor),
      normalizationMode: "repacked-archive",
      extractedReadmes,
      descriptor: patched.descriptor,
    };
  }

  // Fast path: Python plugin ZIP with plugin.json at root
  if (inspected.fileEntries.has(PYTHON_DESCRIPTOR_ENTRY)) {
    const treeCheck = inspectLazyPluginDescriptor(inspected.archiveContext, inspected.fileEntries);
    if (!treeCheck.ok) return treeCheck;
    const overridePatch = computeDescriptorClassificationOverrides(
      treeCheck.descriptor,
      descriptorOverrides,
    );
    const isNamedZip = /\.zip$/i.test(fileName.trim());
    const preservePassthrough = isNamedZip && !inspected.hasRawJunk && !overridePatch.mutated;
    if (preservePassthrough) {
      const capError = validatePythonArchiveCaps({
        compressedBytes: rawBuffer.byteLength,
        uncompressedBytes: inspected.totalUncompressedBytes,
        entryCount: inspected.rawEntryCount,
      });
      if (capError) return capError;
      return {
        ok: true,
        jarBytes: rawBuffer,
        archiveContext: inspected.archiveContext,
        suggestedFileName: deriveSafeArchiveFileName(fileName, overridePatch.descriptor, "zip"),
        normalizationMode: "passthrough-zip",
        runtime: "python",
        extractedReadmes,
        descriptor: overridePatch.descriptor,
      };
    }
    const materialized = await materializeFileEntriesToMapAsync(
      inspected.archiveContext,
      inspected.fileEntries,
    );
    if (!materialized.ok) return materialized;
    const patched = applyDescriptorClassificationOverrides(
      materialized.files,
      treeCheck.descriptor,
      descriptorOverrides,
      PYTHON_DESCRIPTOR_ENTRY,
    );
    const packed = await buildDeterministicJarArchiveAsync(patched.filesMap);
    const capError = validatePythonArchiveCaps({
      compressedBytes: packed.bytes.byteLength,
      uncompressedBytes: sumFilesMapBytes(patched.filesMap),
      entryCount: patched.filesMap.size,
    });
    if (capError) return capError;
    return {
      ok: true,
      jarBytes: packed.bytes,
      archiveContext: packed.archiveContext,
      suggestedFileName: deriveSafeArchiveFileName(fileName, patched.descriptor, "zip"),
      normalizationMode: "repacked-zip",
      runtime: "python",
      extractedReadmes,
      descriptor: patched.descriptor,
    };
  }

  // Case 2: User zipped a folder that contains their built .jar file
  const nestedJarEntries = [...inspected.fileEntries.entries()].filter(([entryPath]) =>
    entryPath.toLowerCase().endsWith(".jar"),
  );
  if (nestedJarEntries.length > 0) {
    const primaryJars = selectPrimaryNestedJar(nestedJarEntries);
    const finalizeNestedJarAsync = async (innerPath, innerBuf, innerInspected) => {
      const treeCheck = inspectLazyPluginDescriptor(
        innerInspected.archiveContext,
        innerInspected.fileEntries,
      );
      if (!treeCheck.ok) return treeCheck;
      const innerReadmesResult = collectOuterReadmesFromEntries(
        innerInspected.archiveContext,
        innerInspected.fileEntries,
      );
      if (!innerReadmesResult.ok) return innerReadmesResult;
      const overridePatch = computeDescriptorClassificationOverrides(
        treeCheck.descriptor,
        descriptorOverrides,
      );
      const preserveInner = !innerInspected.hasRawJunk && !overridePatch.mutated;
      if (preserveInner) {
        return {
          ok: true,
          jarBytes: innerBuf,
          archiveContext: innerInspected.archiveContext,
          suggestedFileName: deriveSafeJarFileName(innerPath, overridePatch.descriptor),
          normalizationMode: "unwrapped-nested-jar",
          extractedReadmes: { ...extractedReadmes, ...innerReadmesResult.readmes },
          descriptor: overridePatch.descriptor,
        };
      }
      const materializedInner = await materializeFileEntriesToMapAsync(
        innerInspected.archiveContext,
        innerInspected.fileEntries,
      );
      if (!materializedInner.ok) return materializedInner;
      const patched = applyDescriptorClassificationOverrides(
        materializedInner.files,
        treeCheck.descriptor,
        descriptorOverrides,
      );
      const packed = await buildDeterministicJarArchiveAsync(patched.filesMap);
      return {
        ok: true,
        jarBytes: packed.bytes,
        archiveContext: packed.archiveContext,
        suggestedFileName: deriveSafeJarFileName(innerPath, patched.descriptor),
        normalizationMode: "unwrapped-nested-jar",
        extractedReadmes: { ...extractedReadmes, ...innerReadmesResult.readmes },
        descriptor: patched.descriptor,
      };
    };

    if (primaryJars.length > 1) {
      const pluginJars = [];
      for (const [jarEntryPath, jarEntry] of primaryJars) {
        const jarRead = readNormalizedEntryBytes(inspected.archiveContext, jarEntry, jarEntryPath);
        if (!jarRead.ok) return jarRead;
        const inner = inspectZipCentralDirectoryForNormalization(jarRead.bytes);
        if (inner.ok && inner.fileEntries.has(DESCRIPTOR_ENTRY)) {
          pluginJars.push([jarEntryPath, jarRead.bytes, inner]);
        }
      }
      if (pluginJars.length === 1) {
        const [innerPath, innerBuf, innerInspected] = pluginJars[0];
        return finalizeNestedJarAsync(innerPath, innerBuf, innerInspected);
      }
      return {
        ok: false,
        code: ARCHIVE_ERROR_CODES.AMBIGUOUS_NESTED_JARS,
        message: `Archive contains multiple .jar files (${primaryJars.map(([p]) => p).join(", ")}). Please upload only the target plugin .jar file.`,
      };
    }
    if (primaryJars.length === 1) {
      const [innerPath, innerEntry] = primaryJars[0];
      const jarRead = readNormalizedEntryBytes(inspected.archiveContext, innerEntry, innerPath);
      if (!jarRead.ok) return jarRead;
      const innerInspected = inspectZipCentralDirectoryForNormalization(jarRead.bytes);
      if (!innerInspected.ok) return innerInspected;
      return finalizeNestedJarAsync(innerPath, jarRead.bytes, innerInspected);
    }
  }

  // Case 3: User zipped an unpacked plugin folder
  const materialized = await materializeFileEntriesToMapAsync(
    inspected.archiveContext,
    inspected.fileEntries,
  );
  if (!materialized.ok) {
    return materialized;
  }
  const { files: unwrappedFiles } = stripRedundantOuterRoot(materialized.files);
  const unwrappedReadmes = { ...extractedReadmes, ...collectOuterReadmes(unwrappedFiles) };
  const treeCheck = inspectExtractedPluginTree(unwrappedFiles);
  if (!treeCheck.ok) {
    return treeCheck;
  }
  const isPython = treeCheck.runtime === "python";
  const patched = applyDescriptorClassificationOverrides(
    unwrappedFiles,
    treeCheck.descriptor,
    descriptorOverrides,
    isPython ? PYTHON_DESCRIPTOR_ENTRY : DESCRIPTOR_ENTRY,
  );

  const packed = await buildDeterministicJarArchiveAsync(patched.filesMap);
  if (isPython) {
    const capError = validatePythonArchiveCaps({
      compressedBytes: packed.bytes.byteLength,
      uncompressedBytes: sumFilesMapBytes(patched.filesMap),
      entryCount: patched.filesMap.size,
    });
    if (capError) return capError;
  } else if (packed.bytes.byteLength > MAX_UPLOAD_PACKAGE_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Normalized plugin JAR exceeds ${MAX_UPLOAD_PACKAGE_BYTES} bytes.`,
    };
  }

  return {
    ok: true,
    jarBytes: packed.bytes,
    archiveContext: packed.archiveContext,
    suggestedFileName: deriveSafeArchiveFileName(
      fileName,
      patched.descriptor,
      isPython ? "zip" : "jar",
    ),
    normalizationMode: isPython ? "repacked-zip" : "repacked-archive",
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
export function normalizeUploadedDirectoryEntries({
  entries,
  folderName = "plugin",
  descriptorOverrides = undefined,
}) {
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
        const inner = inspectZipCentralDirectoryForNormalization(jarBuf);
        if (inner.ok && inner.fileEntries.has(DESCRIPTOR_ENTRY)) {
          pluginJars.push([jarPath, jarBuf, inner]);
        }
      }
      if (pluginJars.length === 1) {
        const [innerPath, innerBuf, innerInspected] = pluginJars[0];
        const treeCheck = inspectLazyPluginDescriptor(
          innerInspected.archiveContext,
          innerInspected.fileEntries,
        );
        if (!treeCheck.ok) return treeCheck;
        const innerReadmesResult = collectOuterReadmesFromEntries(
          innerInspected.archiveContext,
          innerInspected.fileEntries,
        );
        if (!innerReadmesResult.ok) return innerReadmesResult;
        const overridePatch = computeDescriptorClassificationOverrides(
          treeCheck.descriptor,
          descriptorOverrides,
        );
        if (!innerInspected.hasRawJunk && !overridePatch.mutated) {
          return {
            ok: true,
            jarBytes: innerBuf,
            archiveContext: innerInspected.archiveContext,
            suggestedFileName: deriveSafeJarFileName(innerPath, overridePatch.descriptor),
            normalizationMode: "unwrapped-nested-jar",
            extractedReadmes: { ...outerReadmes, ...innerReadmesResult.readmes },
            descriptor: overridePatch.descriptor,
          };
        }
        const materializedInner = materializeFileEntriesToMap(
          innerInspected.archiveContext,
          innerInspected.fileEntries,
        );
        if (!materializedInner.ok) return materializedInner;
        const patched = applyDescriptorClassificationOverrides(
          materializedInner.files,
          treeCheck.descriptor,
          descriptorOverrides,
        );
        const packed = buildDeterministicJarArchiveSync(patched.filesMap);
        return {
          ok: true,
          jarBytes: packed.bytes,
          archiveContext: packed.archiveContext,
          suggestedFileName: deriveSafeJarFileName(innerPath, patched.descriptor),
          normalizationMode: "unwrapped-nested-jar",
          extractedReadmes: { ...outerReadmes, ...innerReadmesResult.readmes },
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
  const patched = applyDescriptorClassificationOverrides(
    unwrappedFiles,
    treeCheck.descriptor,
    descriptorOverrides,
    isPython ? PYTHON_DESCRIPTOR_ENTRY : DESCRIPTOR_ENTRY,
  );

  const packed = buildDeterministicJarArchiveSync(patched.filesMap);
  if (isPython) {
    const capError = validatePythonArchiveCaps({
      compressedBytes: packed.bytes.byteLength,
      uncompressedBytes: sumFilesMapBytes(patched.filesMap),
      entryCount: patched.filesMap.size,
    });
    if (capError) return capError;
  } else if (packed.bytes.byteLength > MAX_UPLOAD_PACKAGE_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Packed plugin JAR exceeds ${MAX_UPLOAD_PACKAGE_BYTES} bytes.`,
    };
  }

  return {
    ok: true,
    jarBytes: packed.bytes,
    archiveContext: packed.archiveContext,
    suggestedFileName: deriveSafeArchiveFileName(
      folderName,
      patched.descriptor,
      isPython ? "zip" : "jar",
    ),
    normalizationMode: isPython ? "repacked-zip" : "repacked-archive",
    runtime: treeCheck.runtime,
    extractedReadmes: unwrappedReadmes,
    descriptor: patched.descriptor,
  };
}

/**
 * Asynchronous counterpart to normalizeUploadedDirectoryEntries that performs repacking
 * compression in the libuv threadpool via buildDeterministicJarArchiveAsync and returns a
 * preloaded ParsedArchiveContext on every branch.
 *
 * @param {{ entries: Array<{ path: string, bytes: Buffer | Uint8Array }>, folderName?: string, descriptorOverrides?: { category?: string, tags?: string[] } }} input
 */
export async function normalizeUploadedDirectoryEntriesAsync({
  entries,
  folderName = "plugin",
  descriptorOverrides = undefined,
}) {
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

  if (!filesMap.has(DESCRIPTOR_ENTRY)) {
    const nestedJars = [...filesMap.entries()].filter(([entryPath]) =>
      entryPath.toLowerCase().endsWith(".jar"),
    );
    const primaryJars = selectPrimaryNestedJar(nestedJars);
    if (primaryJars.length >= 1) {
      const pluginJars = [];
      for (const [jarPath, jarBuf] of primaryJars) {
        const inner = inspectZipCentralDirectoryForNormalization(jarBuf);
        if (inner.ok && inner.fileEntries.has(DESCRIPTOR_ENTRY)) {
          pluginJars.push([jarPath, jarBuf, inner]);
        }
      }
      if (pluginJars.length === 1) {
        const [innerPath, innerBuf, innerInspected] = pluginJars[0];
        const treeCheck = inspectLazyPluginDescriptor(
          innerInspected.archiveContext,
          innerInspected.fileEntries,
        );
        if (!treeCheck.ok) return treeCheck;
        const innerReadmesResult = collectOuterReadmesFromEntries(
          innerInspected.archiveContext,
          innerInspected.fileEntries,
        );
        if (!innerReadmesResult.ok) return innerReadmesResult;
        const overridePatch = computeDescriptorClassificationOverrides(
          treeCheck.descriptor,
          descriptorOverrides,
        );
        if (!innerInspected.hasRawJunk && !overridePatch.mutated) {
          return {
            ok: true,
            jarBytes: innerBuf,
            archiveContext: innerInspected.archiveContext,
            suggestedFileName: deriveSafeJarFileName(innerPath, overridePatch.descriptor),
            normalizationMode: "unwrapped-nested-jar",
            extractedReadmes: { ...outerReadmes, ...innerReadmesResult.readmes },
            descriptor: overridePatch.descriptor,
          };
        }
        const materializedInner = await materializeFileEntriesToMapAsync(
          innerInspected.archiveContext,
          innerInspected.fileEntries,
        );
        if (!materializedInner.ok) return materializedInner;
        const patched = applyDescriptorClassificationOverrides(
          materializedInner.files,
          treeCheck.descriptor,
          descriptorOverrides,
        );
        const packed = await buildDeterministicJarArchiveAsync(patched.filesMap);
        return {
          ok: true,
          jarBytes: packed.bytes,
          archiveContext: packed.archiveContext,
          suggestedFileName: deriveSafeJarFileName(innerPath, patched.descriptor),
          normalizationMode: "unwrapped-nested-jar",
          extractedReadmes: { ...outerReadmes, ...innerReadmesResult.readmes },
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
  const patched = applyDescriptorClassificationOverrides(
    unwrappedFiles,
    treeCheck.descriptor,
    descriptorOverrides,
    isPython ? PYTHON_DESCRIPTOR_ENTRY : DESCRIPTOR_ENTRY,
  );

  const packed = await buildDeterministicJarArchiveAsync(patched.filesMap);
  if (isPython) {
    const capError = validatePythonArchiveCaps({
      compressedBytes: packed.bytes.byteLength,
      uncompressedBytes: sumFilesMapBytes(patched.filesMap),
      entryCount: patched.filesMap.size,
    });
    if (capError) return capError;
  } else if (packed.bytes.byteLength > MAX_UPLOAD_PACKAGE_BYTES) {
    return {
      ok: false,
      code: ARCHIVE_ERROR_CODES.PACKAGE_TOO_LARGE,
      message: `Packed plugin JAR exceeds ${MAX_UPLOAD_PACKAGE_BYTES} bytes.`,
    };
  }

  return {
    ok: true,
    jarBytes: packed.bytes,
    archiveContext: packed.archiveContext,
    suggestedFileName: deriveSafeArchiveFileName(
      folderName,
      patched.descriptor,
      isPython ? "zip" : "jar",
    ),
    normalizationMode: isPython ? "repacked-zip" : "repacked-archive",
    runtime: treeCheck.runtime,
    extractedReadmes: unwrappedReadmes,
    descriptor: patched.descriptor,
  };
}

const README_FILENAME_LOCALE_MAP = Object.freeze([
  [/^(?:[^/]+\/)?README\.md$/i, "en"],
  [/^(?:[^/]+\/)?README[-_](?:zh|zh[-_]cn|zh[-_]hans)\.md$/i, "zh"],
  [/^(?:[^/]+\/)?README[-_](?:ja|jp)\.md$/i, "ja"],
  [/^(?:[^/]+\/)?README[-_](?:ko|kr)\.md$/i, "ko"],
]);

function collectOuterReadmesFromEntries(archiveContext, fileEntries) {
  const readmes = {};
  for (const [entryPath, entry] of fileEntries.entries()) {
    if (entry.uncompressedSize === 0 || entry.uncompressedSize > 1024 * 1024) continue;
    let matchedLocale = null;
    for (const [pattern, locale] of README_FILENAME_LOCALE_MAP) {
      if (!readmes[locale] && pattern.test(entryPath)) {
        matchedLocale = locale;
        break;
      }
    }
    if (!matchedLocale) continue;
    const read = readNormalizedEntryBytes(archiveContext, entry, entryPath, {
      maxBytes: 1024 * 1024,
    });
    if (!read.ok) {
      return read;
    }
    try {
      const text = decodeUtf8Fatal(read.bytes).trim();
      if (text.length > 0) {
        readmes[matchedLocale] = text;
      }
    } catch {
      // Ignore non-UTF8 text files
    }
  }
  return { ok: true, readmes };
}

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
