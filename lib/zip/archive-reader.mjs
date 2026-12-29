// Zero-dependency strict ZIP / JAR archive reader shared across catalog and submission modules.
// Uses only Node.js built-ins (node:fs, node:util, node:zlib).
// Enforces uniform security invariants: symlink rejection, pre-read fstat size caps,
// strict EOCD endpoint, single-disk only, no ZIP64, no encrypted entries, exact central
// directory bounds, local-to-central header agreement, optional compression ratio caps,
// bounded inflation, and exact uncompressed size verification.
import { closeSync, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import { inflateRaw, inflateRawSync } from "node:zlib";

const inflateRawAsync = promisify(inflateRaw);

export const ZIP_LOCAL_SIG = 0x04034b50;
export const ZIP_CENTRAL_SIG = 0x02014b50;
export const ZIP_EOCD_SIG = 0x06054b50;
export const ZIP_64_EOCD_LOCATOR_SIG = 0x07064b50;
export const ZIP_EOCD_SIZE = 22;
export const ZIP_EOCD_MAX_SEARCH = 65557; // 65535 max comment + 22-byte EOCD record
export const ZIP_METHOD_STORED = 0;
export const ZIP_METHOD_DEFLATE = 8;

export const ZIP_ERROR_CODES = Object.freeze({
  INVALID_INPUT: "invalid_input",
  UNREADABLE_FILE: "unreadable_file",
  SYMLINK_NOT_ALLOWED: "symlink_not_allowed",
  NOT_REGULAR_FILE: "not_regular_file",
  FILE_TOO_SMALL: "file_too_small",
  FILE_TOO_LARGE: "file_too_large",
  EOCD_NOT_FOUND: "eocd_not_found",
  ZIP64_NOT_SUPPORTED: "zip64_not_supported",
  MULTI_DISK_NOT_SUPPORTED: "multi_disk_not_supported",
  CD_BOUNDS_INVALID: "cd_bounds_invalid",
  TOO_MANY_ENTRIES: "too_many_entries",
  MALFORMED_CENTRAL_DIRECTORY: "malformed_central_directory",
  ENCRYPTED_ENTRY_NOT_ALLOWED: "encrypted_entry_not_allowed",
  ENTRY_TOO_LARGE: "entry_too_large",
  MALFORMED_LOCAL_HEADER: "malformed_local_header",
  LOCAL_CENTRAL_MISMATCH: "local_central_mismatch",
  LOCAL_CENTRAL_NAME_MISMATCH: "local_central_name_mismatch",
  ENTRY_DATA_OUT_OF_BOUNDS: "entry_data_out_of_bounds",
  COMPRESSION_RATIO_EXCEEDED: "compression_ratio_exceeded",
  UNSUPPORTED_COMPRESSION_METHOD: "unsupported_compression_method",
  DECOMPRESSION_FAILED: "decompression_failed",
  UNCOMPRESSED_SIZE_MISMATCH: "uncompressed_size_mismatch",
});

export class ZipArchiveError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = "ZipArchiveError";
    this.code = code;
  }
}

const PARSED_ARCHIVE_CONTEXT_BRAND = Symbol.for("turboism.zip.ParsedArchiveContext");

let zipReaderMetricsRecording = false;
let zipReaderMetrics = {
  parseCentralDirectoryCalls: 0,
  readEntryCalls: 0,
  readEntryNames: [],
};

/**
 * Resets ZIP reader call counters and optionally enables entry-name recording for tests.
 * @param {{ recordEntryNames?: boolean }} [options]
 */
export function resetZipReaderMetricsForTest({ recordEntryNames = true } = {}) {
  zipReaderMetricsRecording = Boolean(recordEntryNames);
  zipReaderMetrics = {
    parseCentralDirectoryCalls: 0,
    readEntryCalls: 0,
    readEntryNames: [],
  };
}

/**
 * Returns a snapshot of ZIP reader call counts for tests.
 * @returns {{ parseCentralDirectoryCalls: number, readEntryCalls: number, readEntryNames: string[] }}
 */
export function getZipReaderMetricsForTest() {
  return {
    parseCentralDirectoryCalls: zipReaderMetrics.parseCentralDirectoryCalls,
    readEntryCalls: zipReaderMetrics.readEntryCalls,
    readEntryNames: [...zipReaderMetrics.readEntryNames],
  };
}

/**
 * Checks whether a ZIP entry path is empty, absolute, contains backslashes, or traverses "..".
 * @param {string} name
 * @returns {boolean}
 */
export function isUnsafeArchivePath(name) {
  return (
    typeof name !== "string" ||
    name.length === 0 ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.split("/").some((segment) => segment === "..")
  );
}

/**
 * Checks whether a ZIP central directory entry represents a Unix symbolic link.
 * @param {{ externalAttrs: number }} entry
 * @returns {boolean}
 */
export function isSymlinkEntry(entry) {
  const mode = (entry.externalAttrs >>> 16) & 0xffff;
  return (mode & 0xf000) === 0xa000;
}

/**
 * Ensures the input is a Buffer without copying when already a Buffer.
 * @param {Buffer | Uint8Array} input
 * @returns {Buffer}
 */
function asBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new ZipArchiveError(
    ZIP_ERROR_CODES.INVALID_INPUT,
    "ZIP archive bytes must be a Buffer or Uint8Array",
  );
}

/**
 * Reads archive bytes from a file path, Buffer, or Uint8Array with strict bounds.
 * For file paths, rejects symlinks via lstatSync, checks regular file status and size
 * via fstatSync BEFORE reading any bytes, and closes the file descriptor in finally.
 *
 * @param {string | Buffer | Uint8Array} pathOrBytes
 * @param {{ maxBytes?: number, minBytes?: number }} [options]
 * @returns {Buffer}
 */
export function readBoundedArchiveBytes(pathOrBytes, { maxBytes = undefined, minBytes = 0 } = {}) {
  if (Buffer.isBuffer(pathOrBytes) || pathOrBytes instanceof Uint8Array) {
    const bytes = Buffer.isBuffer(pathOrBytes) ? pathOrBytes : Buffer.from(pathOrBytes);
    if (minBytes > 0 && bytes.byteLength < minBytes) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.FILE_TOO_SMALL,
        maxBytes !== undefined
          ? `archive size must be between ${minBytes} and ${maxBytes} bytes`
          : `archive size must be at least ${minBytes} bytes`,
      );
    }
    if (maxBytes !== undefined && bytes.byteLength > maxBytes) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.FILE_TOO_LARGE,
        `archive must be at most ${maxBytes} bytes`,
      );
    }
    return bytes;
  }

  if (typeof pathOrBytes !== "string" || pathOrBytes.length === 0) {
    throw new ZipArchiveError(ZIP_ERROR_CODES.INVALID_INPUT, "archive path or buffer is required");
  }

  let lstat;
  try {
    lstat = lstatSync(pathOrBytes);
  } catch {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.UNREADABLE_FILE,
      `archive file "${pathOrBytes}" is not readable`,
    );
  }
  if (lstat.isSymbolicLink()) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.SYMLINK_NOT_ALLOWED,
      "archive must not be a symbolic link",
    );
  }

  let fd;
  try {
    fd = openSync(pathOrBytes, "r");
  } catch {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.UNREADABLE_FILE,
      `archive file "${pathOrBytes}" is not readable`,
    );
  }

  try {
    let stats;
    try {
      stats = fstatSync(fd);
    } catch {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.UNREADABLE_FILE,
        `archive file "${pathOrBytes}" is not stat-able`,
      );
    }
    if (!stats.isFile()) {
      throw new ZipArchiveError(ZIP_ERROR_CODES.NOT_REGULAR_FILE, "archive must be a regular file");
    }
    if (minBytes > 0 && stats.size < minBytes) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.FILE_TOO_SMALL,
        maxBytes !== undefined
          ? `archive size must be between ${minBytes} and ${maxBytes} bytes`
          : `archive size must be at least ${minBytes} bytes`,
      );
    }
    if (maxBytes !== undefined && stats.size > maxBytes) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.FILE_TOO_LARGE,
        `archive must be at most ${maxBytes} bytes`,
      );
    }

    let bytes;
    try {
      bytes = readFileSync(fd);
    } catch {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.UNREADABLE_FILE,
        `archive file "${pathOrBytes}" is not readable`,
      );
    }

    if (minBytes > 0 && bytes.byteLength < minBytes) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.FILE_TOO_SMALL,
        maxBytes !== undefined
          ? `archive size must be between ${minBytes} and ${maxBytes} bytes`
          : `archive size must be at least ${minBytes} bytes`,
      );
    }
    if (maxBytes !== undefined && bytes.byteLength > maxBytes) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.FILE_TOO_LARGE,
        `archive must be at most ${maxBytes} bytes`,
      );
    }
    return bytes;
  } finally {
    closeSync(fd);
  }
}

/**
 * Locates and validates the ZIP end-of-central-directory (EOCD) record with a strict endpoint:
 * - requires `eocd + 22 + commentLen === bytes.byteLength`
 * - rejects ZIP64 EOCD locators (`0x07064b50`) immediately before the EOCD
 * - rejects multi-disk records
 * - requires `cdOffset + cdSize === eocd`
 * - rejects ZIP64 sentinel values (`0xffff` / `0xffffffff`)
 *
 * @param {Buffer | Uint8Array} inputBytes
 * @returns {{ eocdOffset: number, diskNumber: number, cdStartDisk: number, entriesOnDisk: number, totalEntries: number, cdSize: number, cdOffset: number, commentLen: number }}
 */
export function findStrictZipEocd(inputBytes) {
  const bytes = asBuffer(inputBytes);
  const size = bytes.byteLength;
  if (size < ZIP_EOCD_SIZE) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.EOCD_NOT_FOUND,
      "missing or misplaced ZIP end-of-central-directory record",
    );
  }

  const start = Math.max(0, size - ZIP_EOCD_MAX_SEARCH);
  let eocdOffset = -1;
  let commentLen = 0;

  for (let i = size - ZIP_EOCD_SIZE; i >= start; i -= 1) {
    if (bytes.readUInt32LE(i) !== ZIP_EOCD_SIG) continue;
    const candidateCommentLen = bytes.readUInt16LE(i + 20);
    if (i + ZIP_EOCD_SIZE + candidateCommentLen !== size) continue;
    if (i >= 20 && bytes.readUInt32LE(i - 20) === ZIP_64_EOCD_LOCATOR_SIG) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.ZIP64_NOT_SUPPORTED,
        "ZIP64 archives are not supported",
      );
    }
    eocdOffset = i;
    commentLen = candidateCommentLen;
    break;
  }

  if (eocdOffset === -1) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.EOCD_NOT_FOUND,
      "missing or misplaced ZIP end-of-central-directory record",
    );
  }

  const diskNumber = bytes.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = bytes.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = bytes.readUInt16LE(eocdOffset + 8);
  const totalEntries = bytes.readUInt16LE(eocdOffset + 10);
  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.MULTI_DISK_NOT_SUPPORTED,
      "multi-disk ZIP archives are not allowed",
    );
  }

  const cdSize = bytes.readUInt32LE(eocdOffset + 12);
  const cdOffset = bytes.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > size || cdOffset + cdSize !== eocdOffset) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.CD_BOUNDS_INVALID,
      "central directory must end exactly at the end-of-central-directory record",
    );
  }

  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.ZIP64_NOT_SUPPORTED,
      "ZIP64 archives are not supported",
    );
  }

  return {
    eocdOffset,
    diskNumber,
    cdStartDisk,
    entriesOnDisk,
    totalEntries,
    cdSize,
    cdOffset,
    commentLen,
  };
}

/**
 * Parses and validates the ZIP central directory using strict EOCD and entry invariants.
 *
 * @param {Buffer | Uint8Array} inputBytes
 * @param {{ maxEntries?: number }} [options]
 * @returns {{
 *   eocd: { eocdOffset: number, diskNumber: number, cdStartDisk: number, entriesOnDisk: number, totalEntries: number, cdSize: number, cdOffset: number, commentLen: number },
 *   entries: Array<{
 *     name: string,
 *     flags: number,
 *     method: number,
 *     compressedSize: number,
 *     uncompressedSize: number,
 *     nameLen: number,
 *     extraLen: number,
 *     commentLen: number,
 *     externalAttrs: number,
 *     localOffset: number,
 *   }>
 * }}
 */
export function parseZipCentralDirectory(inputBytes, { maxEntries = undefined } = {}) {
  zipReaderMetrics.parseCentralDirectoryCalls += 1;
  const bytes = asBuffer(inputBytes);
  const eocd = findStrictZipEocd(bytes);

  if (maxEntries !== undefined && eocd.totalEntries > maxEntries) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.TOO_MANY_ENTRIES,
      `ZIP archive has more than ${maxEntries} entries`,
    );
  }

  const cdEnd = eocd.cdOffset + eocd.cdSize;
  const entries = [];
  let offset = eocd.cdOffset;

  for (let i = 0; i < eocd.totalEntries; i += 1) {
    if (offset + 46 > cdEnd || bytes.readUInt32LE(offset) !== ZIP_CENTRAL_SIG) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.MALFORMED_CENTRAL_DIRECTORY,
        "malformed central directory",
      );
    }

    const flags = bytes.readUInt16LE(offset + 8);
    const method = bytes.readUInt16LE(offset + 10);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const uncompressedSize = bytes.readUInt32LE(offset + 24);
    const nameLen = bytes.readUInt16LE(offset + 28);
    const extraLen = bytes.readUInt16LE(offset + 30);
    const commentLen = bytes.readUInt16LE(offset + 32);
    const externalAttrs = bytes.readUInt32LE(offset + 38);
    const localOffset = bytes.readUInt32LE(offset + 42);

    if ((flags & 0x0001) !== 0) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.ENCRYPTED_ENTRY_NOT_ALLOWED,
        "encrypted entries are not allowed",
      );
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.ZIP64_NOT_SUPPORTED,
        "ZIP64 entries are not supported",
      );
    }

    const nameStart = offset + 46;
    const nextOffset = nameStart + nameLen + extraLen + commentLen;
    if (nameStart + nameLen > bytes.byteLength || nextOffset > cdEnd) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.MALFORMED_CENTRAL_DIRECTORY,
        "entry name exceeds file bounds",
      );
    }

    const name = bytes.toString("utf8", nameStart, nameStart + nameLen);
    entries.push({
      name,
      flags,
      method,
      compressedSize,
      uncompressedSize,
      nameLen,
      extraLen,
      commentLen,
      externalAttrs,
      localOffset,
    });
    offset = nextOffset;
  }

  if (offset !== cdEnd) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.MALFORMED_CENTRAL_DIRECTORY,
      "central directory length does not match the declared size",
    );
  }

  return { eocd, entries };
}

/**
 * Validates local-to-central header agreement, bounds, and compression ratio before decompression.
 * @param {Buffer | Uint8Array} inputBytes
 * @param {{ name: string, flags: number, method: number, compressedSize: number, uncompressedSize: number, localOffset: number }} entry
 * @param {{ maxBytes?: number, maxCompressionRatio?: number }} [options]
 * @returns {{ compressed: Buffer, outputCap: number }}
 */
function prepareZipEntryRead(
  inputBytes,
  entry,
  { maxBytes = undefined, maxCompressionRatio = undefined } = {},
) {
  zipReaderMetrics.readEntryCalls += 1;
  if (zipReaderMetricsRecording && entry && typeof entry.name === "string") {
    zipReaderMetrics.readEntryNames.push(entry.name);
  }
  const bytes = asBuffer(inputBytes);

  if (maxBytes !== undefined && entry.uncompressedSize > maxBytes) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.ENTRY_TOO_LARGE,
      `ZIP entry "${entry.name}" exceeds ${maxBytes} uncompressed bytes`,
    );
  }

  if (
    entry.localOffset + 30 > bytes.byteLength ||
    bytes.readUInt32LE(entry.localOffset) !== ZIP_LOCAL_SIG
  ) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.MALFORMED_LOCAL_HEADER,
      `ZIP entry "${entry.name}" local header is malformed`,
    );
  }

  const localFlags = bytes.readUInt16LE(entry.localOffset + 6);
  const localMethod = bytes.readUInt16LE(entry.localOffset + 8);
  const localNameLen = bytes.readUInt16LE(entry.localOffset + 26);
  const localExtraLen = bytes.readUInt16LE(entry.localOffset + 28);

  if (localFlags !== entry.flags || localMethod !== entry.method) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.LOCAL_CENTRAL_MISMATCH,
      `ZIP entry "${entry.name}" local and central flags/method differ`,
    );
  }

  const localNameStart = entry.localOffset + 30;
  if (localNameStart + localNameLen > bytes.byteLength) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.MALFORMED_LOCAL_HEADER,
      `ZIP entry "${entry.name}" local header name exceeds file bounds`,
    );
  }

  const localName = bytes.toString("utf8", localNameStart, localNameStart + localNameLen);
  if (localName !== entry.name) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.LOCAL_CENTRAL_NAME_MISMATCH,
      `ZIP entry "${entry.name}" local and central entry names differ`,
    );
  }

  const dataStart = localNameStart + localNameLen + localExtraLen;
  if (dataStart + entry.compressedSize > bytes.byteLength) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.ENTRY_DATA_OUT_OF_BOUNDS,
      `ZIP entry "${entry.name}" data exceeds file bounds`,
    );
  }

  if (
    maxCompressionRatio !== undefined &&
    entry.method === ZIP_METHOD_DEFLATE &&
    entry.compressedSize > 0 &&
    entry.uncompressedSize / entry.compressedSize > maxCompressionRatio
  ) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.COMPRESSION_RATIO_EXCEEDED,
      `ZIP entry "${entry.name}" compression ratio exceeds limit`,
    );
  }

  const compressed = bytes.subarray(dataStart, dataStart + entry.compressedSize);
  const outputCap = maxBytes !== undefined ? maxBytes : entry.uncompressedSize;
  return { compressed, outputCap };
}

/**
 * Validates exact uncompressed byte length and maxBytes cap after decompression.
 * @param {{ name: string, uncompressedSize: number }} entry
 * @param {Buffer} output
 * @param {number | undefined} maxBytes
 * @returns {Buffer}
 */
function validateDecompressedZipEntry(entry, output, maxBytes) {
  if (output.byteLength !== entry.uncompressedSize) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.UNCOMPRESSED_SIZE_MISMATCH,
      `ZIP entry "${entry.name}" bytes do not equal the declared uncompressed size`,
    );
  }

  if (maxBytes !== undefined && output.byteLength > maxBytes) {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.ENTRY_TOO_LARGE,
      `ZIP entry "${entry.name}" exceeds ${maxBytes} uncompressed bytes`,
    );
  }

  return output;
}

/**
 * Reads and decompresses a single ZIP entry with strict local-to-central header verification,
 * bounds checking, optional compression ratio cap, bounded inflation, and exact size verification.
 *
 * @param {Buffer | Uint8Array} inputBytes
 * @param {{ name: string, flags: number, method: number, compressedSize: number, uncompressedSize: number, localOffset: number }} entry
 * @param {{ maxBytes?: number, maxCompressionRatio?: number }} [options]
 * @returns {Buffer}
 */
export function readZipEntryBytes(
  inputBytes,
  entry,
  { maxBytes = undefined, maxCompressionRatio = undefined } = {},
) {
  const { compressed, outputCap } = prepareZipEntryRead(inputBytes, entry, {
    maxBytes,
    maxCompressionRatio,
  });
  let output;

  if (entry.method === ZIP_METHOD_STORED) {
    output = Buffer.from(compressed);
  } else if (entry.method === ZIP_METHOD_DEFLATE) {
    try {
      output = inflateRawSync(compressed, { maxOutputLength: Math.max(1, outputCap) });
    } catch {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.DECOMPRESSION_FAILED,
        `ZIP entry "${entry.name}" is not valid deflate`,
      );
    }
  } else {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.UNSUPPORTED_COMPRESSION_METHOD,
      `unsupported ZIP method ${entry.method} for "${entry.name}"`,
    );
  }

  return validateDecompressedZipEntry(entry, output, maxBytes);
}

/**
 * Asynchronously reads and decompresses a single ZIP entry with the same strict header,
 * bounds, compression ratio, maxOutputLength, and exact uncompressed size verification as
 * readZipEntryBytes, offloading DEFLATE inflation to Node.js's libuv threadpool.
 *
 * @param {Buffer | Uint8Array} inputBytes
 * @param {{ name: string, flags: number, method: number, compressedSize: number, uncompressedSize: number, localOffset: number }} entry
 * @param {{ maxBytes?: number, maxCompressionRatio?: number }} [options]
 * @returns {Promise<Buffer>}
 */
export async function readZipEntryBytesAsync(
  inputBytes,
  entry,
  { maxBytes = undefined, maxCompressionRatio = undefined } = {},
) {
  const { compressed, outputCap } = prepareZipEntryRead(inputBytes, entry, {
    maxBytes,
    maxCompressionRatio,
  });
  let output;

  if (entry.method === ZIP_METHOD_STORED) {
    output = Buffer.from(compressed);
  } else if (entry.method === ZIP_METHOD_DEFLATE) {
    try {
      output = await inflateRawAsync(compressed, { maxOutputLength: Math.max(1, outputCap) });
    } catch {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.DECOMPRESSION_FAILED,
        `ZIP entry "${entry.name}" is not valid deflate`,
      );
    }
  } else {
    throw new ZipArchiveError(
      ZIP_ERROR_CODES.UNSUPPORTED_COMPRESSION_METHOD,
      `unsupported ZIP method ${entry.method} for "${entry.name}"`,
    );
  }

  return validateDecompressedZipEntry(entry, output, maxBytes);
}

/**
 * Reusable parsed ZIP/JAR archive context encapsulating a single central-directory parse,
 * entry name index, cached path/symlink validation state, and bounded on-demand entry reads.
 */
export class ParsedArchiveContext {
  /**
   * @param {{
   *   bytes: Buffer,
   *   eocd: ReturnType<typeof findStrictZipEocd>,
   *   entries: ReturnType<typeof parseZipCentralDirectory>["entries"],
   *   safePathsValidated?: boolean,
   *   symlinksValidated?: boolean,
   *   preloadedEntryBytes?: Map<string, Buffer>,
   * }} init
   */
  constructor({
    bytes,
    eocd,
    entries,
    safePathsValidated = false,
    symlinksValidated = false,
    preloadedEntryBytes = undefined,
  }) {
    this[PARSED_ARCHIVE_CONTEXT_BRAND] = true;
    this.bytes = bytes;
    this.eocd = eocd;
    this.entries = entries;
    /** @type {Map<string, ReturnType<typeof parseZipCentralDirectory>["entries"][number]>} */
    this.entriesByName = new Map();
    for (const entry of entries) {
      if (!this.entriesByName.has(entry.name)) {
        this.entriesByName.set(entry.name, entry);
      }
    }
    this.safePathsValidated = Boolean(safePathsValidated);
    this.symlinksValidated = Boolean(symlinksValidated);
    /** @type {Map<string, Buffer> | null} */
    this.preloadedEntryBytes = preloadedEntryBytes instanceof Map ? preloadedEntryBytes : null;
  }

  /**
   * Looks up a central-directory entry by exact name in O(1).
   * @param {string} name
   */
  getEntry(name) {
    return this.entriesByName.get(name);
  }

  /**
   * Marks all entries in this archive context as having passed unsafe-path and symlink checks.
   */
  markSafePathsAndSymlinksValidated() {
    this.safePathsValidated = true;
    this.symlinksValidated = true;
  }

  /**
   * Ensures every entry path is traversal-safe and no entry is a Unix symlink.
   * No-op when this context has already passed both checks.
   */
  ensureSafePathsAndNoSymlinks() {
    if (this.safePathsValidated && this.symlinksValidated) {
      return;
    }
    for (const entry of this.entries) {
      if (!this.safePathsValidated && isUnsafeArchivePath(entry.name)) {
        throw new Error(`Unsafe archive entry path: ${entry.name}`);
      }
      if (!this.symlinksValidated && isSymlinkEntry(entry)) {
        throw new Error(`Symbolic link entry is not allowed: ${entry.name}`);
      }
    }
    this.safePathsValidated = true;
    this.symlinksValidated = true;
  }

  /**
   * Resolves a central-directory entry and returns validated preloaded bytes when present.
   * @param {string | ReturnType<typeof parseZipCentralDirectory>["entries"][number]} entryOrName
   * @param {{ maxBytes?: number, maxCompressionRatio?: number }} [options]
   * @returns {{ entry: ReturnType<typeof parseZipCentralDirectory>["entries"][number], preloaded: Buffer | null }}
   */
  _resolveEntryAndPreloaded(entryOrName, options = {}) {
    const entry =
      typeof entryOrName === "string" ? this.entriesByName.get(entryOrName) : entryOrName;
    if (!entry) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.INVALID_INPUT,
        `ZIP entry "${String(entryOrName)}" was not found in parsed archive context`,
      );
    }
    if (this.preloadedEntryBytes && this.preloadedEntryBytes.has(entry.name)) {
      const preloaded = asBuffer(this.preloadedEntryBytes.get(entry.name));
      const { maxBytes = undefined, maxCompressionRatio = undefined } = options;
      if (maxBytes !== undefined && entry.uncompressedSize > maxBytes) {
        throw new ZipArchiveError(
          ZIP_ERROR_CODES.ENTRY_TOO_LARGE,
          `ZIP entry "${entry.name}" exceeds ${maxBytes} uncompressed bytes`,
        );
      }
      if (
        maxCompressionRatio !== undefined &&
        entry.method === ZIP_METHOD_DEFLATE &&
        entry.compressedSize > 0 &&
        entry.uncompressedSize / entry.compressedSize > maxCompressionRatio
      ) {
        throw new ZipArchiveError(
          ZIP_ERROR_CODES.COMPRESSION_RATIO_EXCEEDED,
          `ZIP entry "${entry.name}" compression ratio exceeds limit`,
        );
      }
      if (preloaded.byteLength !== entry.uncompressedSize) {
        throw new ZipArchiveError(
          ZIP_ERROR_CODES.UNCOMPRESSED_SIZE_MISMATCH,
          `ZIP entry "${entry.name}" bytes do not equal the declared uncompressed size`,
        );
      }
      if (maxBytes !== undefined && preloaded.byteLength > maxBytes) {
        throw new ZipArchiveError(
          ZIP_ERROR_CODES.ENTRY_TOO_LARGE,
          `ZIP entry "${entry.name}" exceeds ${maxBytes} uncompressed bytes`,
        );
      }
      return { entry, preloaded };
    }
    return { entry, preloaded: null };
  }

  /**
   * Lazily reads and decompresses a single entry with strict ZIP security invariants.
   * When preloaded in-memory entry bytes are available (e.g. from deterministic archive
   * repacking), enforces the same size and compression-ratio security bounds and returns
   * the preloaded Buffer directly without re-inflating from the compressed archive.
   *
   * @param {string | ReturnType<typeof parseZipCentralDirectory>["entries"][number]} entryOrName
   * @param {{ maxBytes?: number, maxCompressionRatio?: number }} [options]
   * @returns {Buffer}
   */
  readEntryBytes(entryOrName, options = {}) {
    const { entry, preloaded } = this._resolveEntryAndPreloaded(entryOrName, options);
    if (preloaded !== null) {
      return preloaded;
    }
    return readZipEntryBytes(this.bytes, entry, options);
  }

  /**
   * Asynchronously reads and decompresses a single entry with strict ZIP security invariants.
   * Reuses preloaded in-memory entry bytes directly when available without re-inflating.
   *
   * @param {string | ReturnType<typeof parseZipCentralDirectory>["entries"][number]} entryOrName
   * @param {{ maxBytes?: number, maxCompressionRatio?: number }} [options]
   * @returns {Promise<Buffer>}
   */
  async readEntryBytesAsync(entryOrName, options = {}) {
    const { entry, preloaded } = this._resolveEntryAndPreloaded(entryOrName, options);
    if (preloaded !== null) {
      return preloaded;
    }
    return readZipEntryBytesAsync(this.bytes, entry, options);
  }
}

/**
 * Constructs a ParsedArchiveContext directly from archive-builder metadata and optional
 * preloaded uncompressed entry bytes, avoiding a redundant central-directory parse and
 * redundant inflateRawSync calls during downstream preflight checks.
 *
 * @param {{
 *   bytes: Buffer | Uint8Array,
 *   eocd: ReturnType<typeof findStrictZipEocd>,
 *   entries: ReturnType<typeof parseZipCentralDirectory>["entries"],
 *   preloadedEntryBytes?: Map<string, Buffer>,
 *   safePathsValidated?: boolean,
 *   symlinksValidated?: boolean,
 * }} init
 * @returns {ParsedArchiveContext}
 */
export function createParsedArchiveContextFromEntries({
  bytes,
  eocd,
  entries,
  preloadedEntryBytes = undefined,
  safePathsValidated = false,
  symlinksValidated = false,
}) {
  return new ParsedArchiveContext({
    bytes: asBuffer(bytes),
    eocd,
    entries,
    preloadedEntryBytes,
    safePathsValidated,
    symlinksValidated,
  });
}

/**
 * Type guard for ParsedArchiveContext instances.
 * @param {unknown} value
 * @returns {value is ParsedArchiveContext}
 */
export function isParsedArchiveContext(value) {
  return Boolean(
    value && typeof value === "object" && value[PARSED_ARCHIVE_CONTEXT_BRAND] === true,
  );
}

/**
 * Reads bounded archive bytes (from path, Buffer, or Uint8Array) and parses the central directory
 * once into a reusable ParsedArchiveContext.
 *
 * @param {string | Buffer | Uint8Array} pathOrBytes
 * @param {{ maxBytes?: number, minBytes?: number, maxEntries?: number, validateSafePaths?: boolean, rejectSymlinks?: boolean }} [options]
 * @returns {ParsedArchiveContext}
 */
export function createParsedArchiveContext(
  pathOrBytes,
  {
    maxBytes = undefined,
    minBytes = 0,
    maxEntries = undefined,
    validateSafePaths = false,
    rejectSymlinks = false,
  } = {},
) {
  const bytes = readBoundedArchiveBytes(pathOrBytes, { maxBytes, minBytes });
  const { eocd, entries } = parseZipCentralDirectory(bytes, { maxEntries });
  const context = new ParsedArchiveContext({ bytes, eocd, entries });
  if (validateSafePaths || rejectSymlinks) {
    for (const entry of entries) {
      if (validateSafePaths && isUnsafeArchivePath(entry.name)) {
        throw new Error(`Unsafe archive entry path: ${entry.name}`);
      }
      if (rejectSymlinks && isSymlinkEntry(entry)) {
        throw new Error(`Symbolic link entry is not allowed: ${entry.name}`);
      }
    }
    if (validateSafePaths) context.safePathsValidated = true;
    if (rejectSymlinks) context.symlinksValidated = true;
  }
  return context;
}

/**
 * Reuses an existing ParsedArchiveContext (still enforcing byte/entry bounds) or creates one
 * from a file path, Buffer, or Uint8Array.
 *
 * @param {string | Buffer | Uint8Array | ParsedArchiveContext} pathOrBytesOrContext
 * @param {{ maxBytes?: number, minBytes?: number, maxEntries?: number }} [options]
 * @returns {ParsedArchiveContext}
 */
export function resolveParsedArchiveContext(
  pathOrBytesOrContext,
  { maxBytes = undefined, minBytes = 0, maxEntries = undefined } = {},
) {
  if (isParsedArchiveContext(pathOrBytesOrContext)) {
    const bytes = pathOrBytesOrContext.bytes;
    if (minBytes > 0 && bytes.byteLength < minBytes) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.FILE_TOO_SMALL,
        maxBytes !== undefined
          ? `archive size must be between ${minBytes} and ${maxBytes} bytes`
          : `archive size must be at least ${minBytes} bytes`,
      );
    }
    if (maxBytes !== undefined && bytes.byteLength > maxBytes) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.FILE_TOO_LARGE,
        `archive must be at most ${maxBytes} bytes`,
      );
    }
    if (maxEntries !== undefined && pathOrBytesOrContext.entries.length > maxEntries) {
      throw new ZipArchiveError(
        ZIP_ERROR_CODES.TOO_MANY_ENTRIES,
        `ZIP archive has more than ${maxEntries} entries`,
      );
    }
    return pathOrBytesOrContext;
  }
  return createParsedArchiveContext(pathOrBytesOrContext, { maxBytes, minBytes, maxEntries });
}
