// Browser-safe, zero-dependency ZIP builder (STORE method 0) and chunking helpers
// so multi-file dropped folders and >3 MiB archives can be filtered locally and uploaded
// in <=3 MiB chunks well beneath Vercel Serverless Function's 4.5 MB request body cap.

export const CHUNK_UPLOAD_THRESHOLD_BYTES = 3 * 1024 * 1024; // 3 MiB
export const CHUNK_BYTE_SIZE = 3 * 1024 * 1024; // 3 MiB per chunk
export const MAX_TOTAL_UPLOAD_BYTES = 128 * 1024 * 1024; // 128 MiB raw archive cap (normalized artifact remains capped at 32 MiB)
export const CHUNK_UPLOAD_CONCURRENCY = 4; // Matches server reassembly concurrency in chunk-staging.mjs

const ZIP_LOCAL_SIG = 0x04034b50;
const ZIP_CENTRAL_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const UTF8_FLAG = 0x0800;
const VERSION_20 = 20;
// Deterministic DOS timestamp: 2025-01-01 00:00:00
const FIXED_DOS_TIME = 0x0000;
const FIXED_DOS_DATE = 0x5a21;

const IGNORED_PATH_SEGMENTS = new Set([
  ".git",
  ".svn",
  ".hg",
  ".idea",
  ".vscode",
  ".gradle",
  "node_modules",
  "__macosx",
  "__pycache__",
]);

const IGNORED_BASENAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Normalizes and filters a relative file path inside a dropped directory, returning null
 * for OS/IDE/VCS/build junk so huge `.git` or `node_modules` directories are never uploaded.
 */
export function filterAndCleanDirectoryEntryPath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+/, "").trim();
  if (!normalized) return null;
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0) return null;

  for (const seg of parts) {
    if (seg === "." || seg === "..") return null;
    if (IGNORED_PATH_SEGMENTS.has(seg.toLowerCase())) {
      return null;
    }
  }
  const base = parts[parts.length - 1].toLowerCase();
  if (IGNORED_BASENAMES.has(base) || base.startsWith("._")) {
    return null;
  }
  // Skip Gradle intermediate dirs under build/ while keeping build/libs/, build/classes/, build/resources/
  const buildIdx = parts.findIndex((p) => p.toLowerCase() === "build");
  if (buildIdx >= 0 && buildIdx + 1 < parts.length) {
    const sub = parts[buildIdx + 1].toLowerCase();
    if (sub === "tmp" || sub === "reports" || sub === "test-results" || sub === "generated") {
      return null;
    }
  }
  return parts.join("/");
}

/**
 * Packs a list of relative directory files into an uncompressed (STORE) standard ZIP Uint8Array
 * in memory using deterministic ordering.
 */
export async function packDirectoryEntriesToZipBytes(
  entries: ReadonlyArray<{ file: File; relativePath: string }>,
): Promise<{ zipBytes: Uint8Array; includedCount: number }> {
  const encoder = new TextEncoder();
  const prepared: Array<{ path: string; pathBytes: Uint8Array; data: Uint8Array; crc: number }> =
    [];

  let runningBytes = 0;
  for (const item of entries) {
    const cleanPath = filterAndCleanDirectoryEntryPath(item.relativePath || item.file.name);
    if (!cleanPath) continue;
    runningBytes += item.file.size;
    if (runningBytes > MAX_TOTAL_UPLOAD_BYTES) {
      throw new Error("PACKAGE_TOO_LARGE");
    }
    const ab = await item.file.arrayBuffer();
    const data = new Uint8Array(ab);
    const pathBytes = encoder.encode(cleanPath);
    prepared.push({
      path: cleanPath,
      pathBytes,
      data,
      crc: crc32Bytes(data),
    });
  }

  prepared.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  let localTotalSize = 0;
  let centralTotalSize = 0;
  for (const entry of prepared) {
    localTotalSize += 30 + entry.pathBytes.byteLength + entry.data.byteLength;
    centralTotalSize += 46 + entry.pathBytes.byteLength;
  }

  const totalSize = localTotalSize + centralTotalSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  let localOffset = 0;
  let centralOffset = localTotalSize;

  for (const entry of prepared) {
    const entryLocalOffset = localOffset;
    // Local file header (30 bytes)
    view.setUint32(localOffset, ZIP_LOCAL_SIG, true);
    view.setUint16(localOffset + 4, VERSION_20, true);
    view.setUint16(localOffset + 6, UTF8_FLAG, true);
    view.setUint16(localOffset + 8, 0, true); // STORE method 0
    view.setUint16(localOffset + 10, FIXED_DOS_TIME, true);
    view.setUint16(localOffset + 12, FIXED_DOS_DATE, true);
    view.setUint32(localOffset + 14, entry.crc, true);
    view.setUint32(localOffset + 18, entry.data.byteLength, true);
    view.setUint32(localOffset + 22, entry.data.byteLength, true);
    view.setUint16(localOffset + 26, entry.pathBytes.byteLength, true);
    view.setUint16(localOffset + 28, 0, true);
    out.set(entry.pathBytes, localOffset + 30);
    out.set(entry.data, localOffset + 30 + entry.pathBytes.byteLength);
    localOffset += 30 + entry.pathBytes.byteLength + entry.data.byteLength;

    // Central directory header (46 bytes)
    view.setUint32(centralOffset, ZIP_CENTRAL_SIG, true);
    view.setUint16(centralOffset + 4, VERSION_20, true);
    view.setUint16(centralOffset + 6, VERSION_20, true);
    view.setUint16(centralOffset + 8, UTF8_FLAG, true);
    view.setUint16(centralOffset + 10, 0, true);
    view.setUint16(centralOffset + 12, FIXED_DOS_TIME, true);
    view.setUint16(centralOffset + 14, FIXED_DOS_DATE, true);
    view.setUint32(centralOffset + 16, entry.crc, true);
    view.setUint32(centralOffset + 20, entry.data.byteLength, true);
    view.setUint32(centralOffset + 24, entry.data.byteLength, true);
    view.setUint16(centralOffset + 28, entry.pathBytes.byteLength, true);
    view.setUint16(centralOffset + 30, 0, true);
    view.setUint16(centralOffset + 32, 0, true);
    view.setUint16(centralOffset + 34, 0, true);
    view.setUint16(centralOffset + 36, 0, true);
    view.setUint32(centralOffset + 38, 0, true);
    view.setUint32(centralOffset + 42, entryLocalOffset, true);
    out.set(entry.pathBytes, centralOffset + 46);
    centralOffset += 46 + entry.pathBytes.byteLength;
  }

  // End of Central Directory (22 bytes)
  const eocdOffset = localTotalSize + centralTotalSize;
  view.setUint32(eocdOffset, ZIP_EOCD_SIG, true);
  view.setUint16(eocdOffset + 4, 0, true);
  view.setUint16(eocdOffset + 6, 0, true);
  view.setUint16(eocdOffset + 8, prepared.length, true);
  view.setUint16(eocdOffset + 10, prepared.length, true);
  view.setUint32(eocdOffset + 12, centralTotalSize, true);
  view.setUint32(eocdOffset + 16, localTotalSize, true);
  view.setUint16(eocdOffset + 20, 0, true);

  return { zipBytes: out, includedCount: prepared.length };
}

/**
 * Returns a Web Crypto / Fetch safe Uint8Array view backed by a standard ArrayBuffer.
 * Avoids copying when `bytes` is already backed by an ArrayBuffer (including `subarray` slices);
 * only copies when backed by a SharedArrayBuffer.
 */
export function toArrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.buffer instanceof ArrayBuffer) {
    return bytes as Uint8Array<ArrayBuffer>;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

/**
 * Computes lowercase hex SHA-256 of a Uint8Array using Web Crypto API without redundant copies.
 */
export async function sha256HexBrowser(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", toArrayBufferView(bytes));
  const arr = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < arr.length; i += 1) {
    hex += arr[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Splits a byte buffer into fixed-size slices of at most `chunkSize` bytes.
 */
export function sliceBytesIntoChunks(
  bytes: Uint8Array,
  chunkSize: number = CHUNK_BYTE_SIZE,
): Uint8Array[] {
  if (bytes.byteLength === 0) return [];
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    chunks.push(bytes.subarray(offset, Math.min(offset + chunkSize, bytes.byteLength)));
  }
  return chunks;
}

export interface UploadChunkTaskContext {
  slice: Uint8Array;
  chunkIndex: number;
  totalChunks: number;
  signal: AbortSignal;
}

export interface UploadChunksConcurrentlyOptions<TResult = string> {
  slices: ReadonlyArray<Uint8Array>;
  uploadChunk: (context: UploadChunkTaskContext) => Promise<TResult>;
  concurrency?: number;
  onChunkComplete?: (completedCount: number, totalChunks: number, chunkIndex: number) => void;
  signal?: AbortSignal;
}

/**
 * Dispatches chunk uploads through a bounded worker pool (default 4 concurrent workers),
 * preserves strict `0..totalChunks-1` receipt ordering regardless of completion order,
 * reports monotonic completion counts, and aborts all in-flight requests on the first error.
 */
export async function uploadChunksConcurrently<TResult = string>(
  options: UploadChunksConcurrentlyOptions<TResult>,
): Promise<TResult[]> {
  const { slices, uploadChunk, onChunkComplete } = options;
  if (slices.length === 0) return [];

  const rawConcurrency = options.concurrency ?? CHUNK_UPLOAD_CONCURRENCY;
  const normalizedConcurrency =
    Number.isFinite(rawConcurrency) && rawConcurrency >= 1
      ? Math.floor(rawConcurrency)
      : CHUNK_UPLOAD_CONCURRENCY;
  const workerCount = Math.min(slices.length, normalizedConcurrency);

  const controller = new AbortController();
  const externalSignal = options.signal;
  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
      throw externalSignal.reason instanceof Error
        ? externalSignal.reason
        : new DOMException("Chunk upload aborted", "AbortError");
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const receipts = new Array<TResult>(slices.length);
  let nextIndex = 0;
  let completedCount = 0;
  let hasFailed = false;
  let firstError: unknown = null;

  const runWorker = async (): Promise<void> => {
    while (!hasFailed && !controller.signal.aborted) {
      const chunkIndex = nextIndex;
      if (chunkIndex >= slices.length) return;
      nextIndex += 1;

      try {
        const receipt = await uploadChunk({
          slice: slices[chunkIndex],
          chunkIndex,
          totalChunks: slices.length,
          signal: controller.signal,
        });
        if (hasFailed || controller.signal.aborted) {
          return;
        }
        receipts[chunkIndex] = receipt;
        completedCount += 1;
        onChunkComplete?.(completedCount, slices.length, chunkIndex);
      } catch (err) {
        if (!hasFailed) {
          hasFailed = true;
          firstError = err;
          controller.abort(err);
        }
        return;
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } finally {
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }

  if (hasFailed) {
    throw firstError;
  }
  if (controller.signal.aborted) {
    throw controller.signal.reason instanceof Error
      ? controller.signal.reason
      : new DOMException("Chunk upload aborted", "AbortError");
  }

  return receipts;
}
