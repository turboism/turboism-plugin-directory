// Browser-safe, zero-dependency ZIP builder (STORE method 0) and chunking helpers
// so multi-file dropped folders and >3 MiB archives can be filtered locally and uploaded
// in <=3 MiB chunks well beneath Vercel Serverless Function's 4.5 MB request body cap.

import {
  buildMediaPublicUrl,
  createEmptyMediaManifest,
  normalizeMediaManifestInput,
  type PluginMediaItem,
  type PluginMediaManifest,
} from "../media/media-manifest.mjs";

export const CHUNK_UPLOAD_THRESHOLD_BYTES = 3 * 1024 * 1024; // 3 MiB
export const CHUNK_BYTE_SIZE = 3 * 1024 * 1024; // 3 MiB per chunk
export const MAX_TOTAL_UPLOAD_BYTES = 128 * 1024 * 1024; // 128 MiB raw archive cap (normalized artifact remains capped at 32 MiB)
export const CHUNK_UPLOAD_CONCURRENCY = 4; // Matches server reassembly concurrency in chunk-staging.mjs
export const CHUNK_RECEIPT_TTL_MS = 30 * 60 * 1000; // Matches server CHUNK_RECEIPT_TTL_SECONDS (30 min)
export const CHUNK_RECEIPT_EXPIRY_BUFFER_MS = 2 * 60 * 1000; // Invalidate 2 min before server expiry
export const DEFAULT_CHUNK_MAX_RETRIES = 3;
export const DEFAULT_CHUNK_RETRY_BASE_DELAY_MS = 400;
export const DEFAULT_CHUNK_RETRY_MAX_DELAY_MS = 4000;
export const CHUNK_SESSION_STORAGE_KEY = "turboism:submit:chunk-sessions:v1";
export const SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY = "turboism:submit:overrides-draft:v1";
export const SUBMIT_OVERRIDES_DRAFT_SCHEMA_VERSION = 2;
export const MAX_DRAFT_CHANGELOG_BYTES = 64 * 1024; // 64 KiB UTF-8 cap matching server validation
const MAX_STORED_CHUNK_SESSIONS = 8;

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
  options?: { signal?: AbortSignal },
): Promise<{ zipBytes: Uint8Array; includedCount: number }> {
  const signal = options?.signal;
  const throwIfAborted = () => {
    if (signal?.aborted) {
      throw signal.reason instanceof Error
        ? signal.reason
        : new DOMException("Directory packing aborted", "AbortError");
    }
  };
  throwIfAborted();

  const encoder = new TextEncoder();
  const prepared: Array<{ path: string; pathBytes: Uint8Array; data: Uint8Array; crc: number }> =
    [];

  let runningBytes = 0;
  for (const item of entries) {
    throwIfAborted();
    const cleanPath = filterAndCleanDirectoryEntryPath(item.relativePath || item.file.name);
    if (!cleanPath) continue;
    runningBytes += item.file.size;
    if (runningBytes > MAX_TOTAL_UPLOAD_BYTES) {
      throw new Error("PACKAGE_TOO_LARGE");
    }
    const ab = await item.file.arrayBuffer();
    throwIfAborted();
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

export interface ChunkRetryInfo {
  chunkIndex: number;
  attempt: number;
  maxRetries: number;
  delayMs: number;
  error: unknown;
}

export interface UploadChunksConcurrentlyOptions<TResult = string> {
  slices: ReadonlyArray<Uint8Array>;
  uploadChunk: (context: UploadChunkTaskContext) => Promise<TResult>;
  concurrency?: number;
  initialReceipts?: Readonly<Record<number, TResult>> | ReadonlyArray<TResult | undefined>;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  maxRetryDelayMs?: number;
  onChunkComplete?: (
    completedCount: number,
    totalChunks: number,
    chunkIndex: number,
    receipt: TResult,
  ) => void;
  onChunkRetry?: (info: ChunkRetryInfo) => void;
  signal?: AbortSignal;
}

/**
 * Returns true when an error represents an explicit AbortController cancellation.
 */
export function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return true;
  }
  return false;
}

/**
 * Determines whether a chunk upload failure is transient and eligible for automatic retry:
 * - Network failures (`TypeError` from `fetch` or errors marked `isNetworkError: true`)
 * - HTTP 429 (Too Many Requests)
 * - HTTP 5xx (Server / Gateway errors)
 * Aborts and 4xx client/validation errors are never retried.
 */
export function isRetryableChunkUploadError(error: unknown): boolean {
  if (isAbortError(error)) {
    return false;
  }
  if (error instanceof TypeError) {
    return true;
  }
  if (typeof error === "object" && error !== null) {
    const candidate = error as { status?: unknown; isNetworkError?: unknown };
    if (candidate.isNetworkError === true) {
      return true;
    }
    if (typeof candidate.status === "number") {
      return candidate.status === 429 || (candidate.status >= 500 && candidate.status <= 599);
    }
  }
  return false;
}

function sleepWithAbort(delayMs: number, signal: AbortSignal): Promise<void> {
  if (delayMs <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new DOMException("Chunk upload aborted", "AbortError"),
      );
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : new DOMException("Chunk upload aborted", "AbortError"),
      );
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Dispatches chunk uploads through a bounded worker pool (default 4 concurrent workers),
 * skips chunks already present in `initialReceipts`, retries transient per-chunk failures
 * with exponential backoff without interrupting healthy sibling workers, preserves strict
 * `0..totalChunks-1` receipt ordering regardless of completion order, reports monotonic
 * completion counts with incremental receipts, and aborts in-flight requests on external
 * cancellation or non-retryable / retry-exhausted failure.
 */
export async function uploadChunksConcurrently<TResult = string>(
  options: UploadChunksConcurrentlyOptions<TResult>,
): Promise<TResult[]> {
  const { slices, uploadChunk, onChunkComplete, onChunkRetry } = options;
  if (slices.length === 0) return [];

  const rawConcurrency = options.concurrency ?? CHUNK_UPLOAD_CONCURRENCY;
  const normalizedConcurrency =
    Number.isFinite(rawConcurrency) && rawConcurrency >= 1
      ? Math.floor(rawConcurrency)
      : CHUNK_UPLOAD_CONCURRENCY;

  const rawMaxRetries = options.maxRetries ?? DEFAULT_CHUNK_MAX_RETRIES;
  const maxRetries =
    Number.isFinite(rawMaxRetries) && rawMaxRetries >= 0
      ? Math.floor(rawMaxRetries)
      : DEFAULT_CHUNK_MAX_RETRIES;
  const baseRetryDelayMs =
    typeof options.baseRetryDelayMs === "number" &&
    Number.isFinite(options.baseRetryDelayMs) &&
    options.baseRetryDelayMs >= 0
      ? options.baseRetryDelayMs
      : DEFAULT_CHUNK_RETRY_BASE_DELAY_MS;
  const maxRetryDelayMs =
    typeof options.maxRetryDelayMs === "number" &&
    Number.isFinite(options.maxRetryDelayMs) &&
    options.maxRetryDelayMs >= 0
      ? options.maxRetryDelayMs
      : DEFAULT_CHUNK_RETRY_MAX_DELAY_MS;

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
  const completedMask = new Array<boolean>(slices.length).fill(false);
  let completedCount = 0;

  if (options.initialReceipts) {
    for (let i = 0; i < slices.length; i += 1) {
      const existing = Array.isArray(options.initialReceipts)
        ? options.initialReceipts[i]
        : (options.initialReceipts as Readonly<Record<number, TResult>>)[i];
      if (existing !== undefined) {
        receipts[i] = existing;
        completedMask[i] = true;
        completedCount += 1;
      }
    }
  }

  const pendingIndices: number[] = [];
  for (let i = 0; i < slices.length; i += 1) {
    if (!completedMask[i]) {
      pendingIndices.push(i);
    }
  }

  if (pendingIndices.length === 0) {
    externalSignal?.removeEventListener("abort", onExternalAbort);
    return receipts;
  }

  const workerCount = Math.min(pendingIndices.length, normalizedConcurrency);
  let nextQueuePos = 0;
  let hasFailed = false;
  let firstError: unknown = null;

  const runWorker = async (): Promise<void> => {
    while (!hasFailed && !controller.signal.aborted) {
      const queuePos = nextQueuePos;
      if (queuePos >= pendingIndices.length) return;
      nextQueuePos += 1;
      const chunkIndex = pendingIndices[queuePos];

      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        if (hasFailed || controller.signal.aborted) {
          return;
        }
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
          completedMask[chunkIndex] = true;
          completedCount += 1;
          onChunkComplete?.(completedCount, slices.length, chunkIndex, receipt);
          break;
        } catch (err) {
          if (controller.signal.aborted || externalSignal?.aborted) {
            return;
          }
          if (attempt < maxRetries && isRetryableChunkUploadError(err)) {
            const delayMs = Math.min(maxRetryDelayMs, baseRetryDelayMs * 2 ** attempt);
            onChunkRetry?.({
              chunkIndex,
              attempt: attempt + 1,
              maxRetries,
              delayMs,
              error: err,
            });
            try {
              await sleepWithAbort(delayMs, controller.signal);
            } catch {
              return;
            }
            continue;
          }
          if (!hasFailed) {
            hasFailed = true;
            firstError = err;
            controller.abort(err);
          }
          return;
        }
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  } finally {
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }

  if (externalSignal?.aborted) {
    throw externalSignal.reason instanceof Error
      ? externalSignal.reason
      : new DOMException("Chunk upload aborted", "AbortError");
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

/**
 * Generates a unique uploadId compatible with server chunk-staging validation (`/^[A-Za-z0-9_-]{8,64}$/`).
 */
export function createChunkUploadId(): string {
  const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(12)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `up_${Date.now().toString(36)}_${randomHex}`;
}

export interface ChunkSessionFingerprint {
  githubId: number;
  totalSha256: string;
  totalSize: number;
  totalChunks: number;
}

export interface CachedChunkSession extends ChunkSessionFingerprint {
  version: 1;
  uploadId: string;
  receipts: Record<number, string>;
  expiresAtMs: number;
  updatedAtMs: number;
}

const memoryChunkSessions = new Map<string, CachedChunkSession>();

/** Clears the in-memory chunk session cache (useful for isolated unit tests). */
export function clearMemoryChunkSessionsForTest(): void {
  memoryChunkSessions.clear();
}

export function buildChunkSessionKey(fp: ChunkSessionFingerprint): string {
  return `${fp.githubId}:${fp.totalSha256}:${fp.totalSize}:${fp.totalChunks}`;
}

/**
 * Extracts the `exp` timestamp (in ms) from an HMAC-sealed chunk receipt payload (`chunk1.<b64url>.<sig>`)
 * without performing server-side signature verification. Returns null if malformed.
 */
export function readReceiptExpiryMs(receipt: string): number | null {
  if (typeof receipt !== "string") return null;
  const parts = receipt.split(".");
  if (parts.length !== 3 || parts[0] !== "chunk1") return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const jsonStr =
      typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("utf8");
    const parsed = JSON.parse(jsonStr) as { exp?: unknown };
    if (typeof parsed.exp === "number" && Number.isFinite(parsed.exp) && parsed.exp > 0) {
      return parsed.exp * 1000;
    }
  } catch {
    return null;
  }
  return null;
}

function getDefaultSessionStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function readStoredChunkSessionMap(storage: Storage | null): Record<string, CachedChunkSession> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(CHUNK_SESSION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, CachedChunkSession>;
  } catch {
    return {};
  }
}

function writeStoredChunkSessionMap(
  storage: Storage | null,
  map: Record<string, CachedChunkSession>,
): void {
  if (!storage) return;
  try {
    const entries = Object.entries(map);
    if (entries.length === 0) {
      storage.removeItem(CHUNK_SESSION_STORAGE_KEY);
      return;
    }
    if (entries.length > MAX_STORED_CHUNK_SESSIONS) {
      entries.sort((a, b) => (b[1]?.updatedAtMs ?? 0) - (a[1]?.updatedAtMs ?? 0));
      entries.length = MAX_STORED_CHUNK_SESSIONS;
    }
    storage.setItem(CHUNK_SESSION_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage quota / privacy-mode errors; memory cache remains active.
  }
}

export function isChunkSessionUsable(
  session: CachedChunkSession | null | undefined,
  options?: { nowMs?: number; expiryBufferMs?: number },
): session is CachedChunkSession {
  if (!session || session.version !== 1) return false;
  if (typeof session.uploadId !== "string" || session.uploadId.length < 8) return false;
  if (
    typeof session.githubId !== "number" ||
    !Number.isFinite(session.githubId) ||
    typeof session.totalChunks !== "number" ||
    session.totalChunks < 1 ||
    typeof session.totalSize !== "number" ||
    session.totalSize < 1 ||
    typeof session.totalSha256 !== "string" ||
    session.totalSha256.length !== 64
  ) {
    return false;
  }
  if (typeof session.expiresAtMs !== "number" || !Number.isFinite(session.expiresAtMs)) {
    return false;
  }
  if (typeof session.receipts !== "object" || session.receipts === null) {
    return false;
  }
  const nowMs = options?.nowMs ?? Date.now();
  const expiryBufferMs = options?.expiryBufferMs ?? CHUNK_RECEIPT_EXPIRY_BUFFER_MS;
  return session.expiresAtMs - expiryBufferMs > nowMs;
}

/**
 * Loads an unexpired chunk upload session for the exact `(githubId, totalSha256, totalSize, totalChunks)`
 * fingerprint from memory or `sessionStorage`. Automatically evicts expired or near-expiry entries.
 */
export function loadChunkSession(
  fingerprint: ChunkSessionFingerprint,
  options?: { storage?: Storage | null; nowMs?: number; expiryBufferMs?: number },
): CachedChunkSession | null {
  const key = buildChunkSessionKey(fingerprint);
  const storage =
    options && "storage" in options ? (options.storage ?? null) : getDefaultSessionStorage();

  const fromMemory = memoryChunkSessions.get(key);
  if (fromMemory) {
    if (isChunkSessionUsable(fromMemory, options)) {
      return {
        ...fromMemory,
        receipts: { ...fromMemory.receipts },
      };
    }
    clearChunkSession(fingerprint, { storage });
    return null;
  }

  const storedMap = readStoredChunkSessionMap(storage);
  const fromStorage = storedMap[key];
  if (!fromStorage) return null;

  if (
    fromStorage.githubId !== fingerprint.githubId ||
    fromStorage.totalSha256 !== fingerprint.totalSha256 ||
    fromStorage.totalSize !== fingerprint.totalSize ||
    fromStorage.totalChunks !== fingerprint.totalChunks ||
    !isChunkSessionUsable(fromStorage, options)
  ) {
    clearChunkSession(fingerprint, { storage });
    return null;
  }

  const sanitizedReceipts: Record<number, string> = {};
  for (const [idxStr, val] of Object.entries(fromStorage.receipts)) {
    const idx = Number(idxStr);
    if (
      Number.isSafeInteger(idx) &&
      idx >= 0 &&
      idx < fingerprint.totalChunks &&
      typeof val === "string" &&
      val.length > 0
    ) {
      sanitizedReceipts[idx] = val;
    }
  }

  const hydrated: CachedChunkSession = {
    ...fromStorage,
    receipts: sanitizedReceipts,
  };
  memoryChunkSessions.set(key, hydrated);
  return {
    ...hydrated,
    receipts: { ...hydrated.receipts },
  };
}

/**
 * Incrementally records a completed chunk receipt in both memory and `sessionStorage`
 * while keeping the earliest receipt expiration timestamp for the session.
 */
export function saveChunkSessionReceipt(
  fingerprint: ChunkSessionFingerprint,
  update: { uploadId: string; chunkIndex: number; receipt: string },
  options?: { storage?: Storage | null; nowMs?: number },
): CachedChunkSession {
  const key = buildChunkSessionKey(fingerprint);
  const nowMs = options?.nowMs ?? Date.now();
  const storage =
    options && "storage" in options ? (options.storage ?? null) : getDefaultSessionStorage();

  const existing = memoryChunkSessions.get(key) ?? readStoredChunkSessionMap(storage)[key];
  const receiptExpMs = readReceiptExpiryMs(update.receipt) ?? nowMs + CHUNK_RECEIPT_TTL_MS;

  const sameUpload = existing && existing.uploadId === update.uploadId;
  const nextReceipts: Record<number, string> = sameUpload ? { ...existing.receipts } : {};
  nextReceipts[update.chunkIndex] = update.receipt;

  const nextExpiresAtMs =
    sameUpload && typeof existing.expiresAtMs === "number"
      ? Math.min(existing.expiresAtMs, receiptExpMs)
      : receiptExpMs;

  const nextSession: CachedChunkSession = {
    version: 1,
    githubId: fingerprint.githubId,
    totalSha256: fingerprint.totalSha256,
    totalSize: fingerprint.totalSize,
    totalChunks: fingerprint.totalChunks,
    uploadId: update.uploadId,
    receipts: nextReceipts,
    expiresAtMs: nextExpiresAtMs,
    updatedAtMs: nowMs,
  };

  memoryChunkSessions.set(key, nextSession);
  const storedMap = readStoredChunkSessionMap(storage);
  storedMap[key] = nextSession;
  writeStoredChunkSessionMap(storage, storedMap);

  return {
    ...nextSession,
    receipts: { ...nextSession.receipts },
  };
}

/**
 * Removes a cached chunk session from both memory and `sessionStorage`.
 */
export function clearChunkSession(
  fingerprint: ChunkSessionFingerprint,
  options?: { storage?: Storage | null },
): void {
  const key = buildChunkSessionKey(fingerprint);
  memoryChunkSessions.delete(key);
  const storage =
    options && "storage" in options ? (options.storage ?? null) : getDefaultSessionStorage();
  if (!storage) return;
  const storedMap = readStoredChunkSessionMap(storage);
  if (key in storedMap) {
    delete storedMap[key];
    writeStoredChunkSessionMap(storage, storedMap);
  }
}

export type SubmitOverridesSummaryDraft = Record<"zh" | "en" | "ja" | "ko", string>;

export interface SubmitOverridesDraft {
  slugOverride: string;
  categoryOverride: string;
  tagsInput: string;
  authorOverride: string;
  homepageUrl: string;
  supportUrl: string;
  summaryOverrides: SubmitOverridesSummaryDraft;
  mediaManifest: PluginMediaManifest;
  changelogInput: string;
}

interface SerializedDraftMediaRef {
  mediaId: string;
  altText: string;
}

interface SerializedSubmitOverridesDraft {
  schemaVersion: number;
  slugOverride: string;
  categoryOverride: string;
  tagsInput: string;
  authorOverride: string;
  homepageUrl: string;
  supportUrl: string;
  summaryOverrides: SubmitOverridesSummaryDraft;
  mediaManifest: {
    cover: SerializedDraftMediaRef | null;
    screenshots: SerializedDraftMediaRef[];
  };
  changelogInput: string;
}

export function createEmptySubmitOverridesDraft(): SubmitOverridesDraft {
  return {
    slugOverride: "",
    categoryOverride: "",
    tagsInput: "",
    authorOverride: "",
    homepageUrl: "",
    supportUrl: "",
    summaryOverrides: {
      en: "",
      zh: "",
      ja: "",
      ko: "",
    },
    mediaManifest: createEmptyMediaManifest(),
    changelogInput: "",
  };
}

export const EMPTY_SUBMIT_OVERRIDES_DRAFT: SubmitOverridesDraft = createEmptySubmitOverridesDraft();

function getDefaultLocalStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function asTrimmedDraftString(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

/**
 * Truncates a string so its UTF-8 byte length does not exceed `maxBytes`,
 * without splitting multi-byte UTF-8 sequences.
 */
export function truncateUtf8ToMaxBytes(value: unknown, maxBytes: number): string {
  if (typeof value !== "string" || value.length === 0 || maxBytes <= 0) return "";
  const encoder = new TextEncoder();
  const bytes = encoder.encode(value);
  if (bytes.byteLength <= maxBytes) return value;
  let end = maxBytes;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return new TextDecoder().decode(bytes.subarray(0, end));
}

function toHydratedMediaItem(
  ref: SerializedDraftMediaRef,
  kind: "cover" | "screenshot",
  sortOrder: number,
): PluginMediaItem {
  return {
    mediaId: ref.mediaId,
    url: buildMediaPublicUrl(ref.mediaId),
    kind,
    contentType: "",
    width: 0,
    height: 0,
    sha256: "",
    altText: ref.altText,
    sortOrder,
  };
}

/**
 * Validates raw persisted media manifest references with `normalizeMediaManifestInput`
 * and reconstructs public same-origin URLs via `buildMediaPublicUrl`.
 * Corrupt or invalid media fragments are safely discarded to an empty manifest.
 */
export function hydrateDraftMediaManifest(rawMedia: unknown): PluginMediaManifest {
  if (rawMedia === undefined || rawMedia === null) {
    return createEmptyMediaManifest();
  }
  const normalized = normalizeMediaManifestInput(rawMedia);
  if (!normalized.ok) {
    return createEmptyMediaManifest();
  }
  return {
    cover: normalized.value.cover ? toHydratedMediaItem(normalized.value.cover, "cover", 0) : null,
    screenshots: normalized.value.screenshots.map((shot, idx) =>
      toHydratedMediaItem(shot, "screenshot", idx),
    ),
  };
}

function serializeDraftMediaManifest(rawMedia: unknown): {
  cover: SerializedDraftMediaRef | null;
  screenshots: SerializedDraftMediaRef[];
} {
  if (rawMedia === undefined || rawMedia === null) {
    return { cover: null, screenshots: [] };
  }
  const normalized = normalizeMediaManifestInput(rawMedia);
  if (!normalized.ok) {
    return { cover: null, screenshots: [] };
  }
  return {
    cover: normalized.value.cover
      ? { mediaId: normalized.value.cover.mediaId, altText: normalized.value.cover.altText }
      : null,
    screenshots: normalized.value.screenshots.map((shot) => ({
      mediaId: shot.mediaId,
      altText: shot.altText,
    })),
  };
}

export function hasSubmitOverridesDraftContent(
  draft: Partial<SubmitOverridesDraft> | null | undefined,
): boolean {
  if (!draft) return false;
  const summaries = draft.summaryOverrides;
  const hasMedia =
    Boolean(draft.mediaManifest?.cover) ||
    (Array.isArray(draft.mediaManifest?.screenshots) && draft.mediaManifest.screenshots.length > 0);
  const hasChangelog =
    typeof draft.changelogInput === "string" && draft.changelogInput.trim().length > 0;
  return (
    (typeof draft.slugOverride === "string" && draft.slugOverride.trim().length > 0) ||
    (typeof draft.categoryOverride === "string" && draft.categoryOverride.trim().length > 0) ||
    (typeof draft.tagsInput === "string" && draft.tagsInput.trim().length > 0) ||
    (typeof draft.authorOverride === "string" && draft.authorOverride.trim().length > 0) ||
    (typeof draft.homepageUrl === "string" && draft.homepageUrl.trim().length > 0) ||
    (typeof draft.supportUrl === "string" && draft.supportUrl.trim().length > 0) ||
    (typeof summaries?.en === "string" && summaries.en.trim().length > 0) ||
    (typeof summaries?.zh === "string" && summaries.zh.trim().length > 0) ||
    (typeof summaries?.ja === "string" && summaries.ja.trim().length > 0) ||
    (typeof summaries?.ko === "string" && summaries.ko.trim().length > 0) ||
    hasMedia ||
    hasChangelog
  );
}

/**
 * Loads persisted `OptionalOverridesPanel` draft fields (text overrides, validated lightweight
 * media references, and 64 KiB-capped changelog markdown) from `localStorage`.
 * Backward-compatible with legacy v1 drafts containing only the 7 text fields.
 * Never reads or stores authentication credentials, tokens, or binary package payloads.
 */
export function loadSubmitOverridesDraft(options?: {
  storage?: Storage | null;
}): SubmitOverridesDraft | null {
  const storage =
    options && "storage" in options ? (options.storage ?? null) : getDefaultLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const rawSummaries =
      typeof parsed.summaryOverrides === "object" &&
      parsed.summaryOverrides !== null &&
      !Array.isArray(parsed.summaryOverrides)
        ? (parsed.summaryOverrides as Record<string, unknown>)
        : {};
    const draft: SubmitOverridesDraft = {
      slugOverride: asTrimmedDraftString(parsed.slugOverride, 64),
      categoryOverride: asTrimmedDraftString(parsed.categoryOverride, 64),
      tagsInput: asTrimmedDraftString(parsed.tagsInput, 512),
      authorOverride: asTrimmedDraftString(parsed.authorOverride, 120),
      homepageUrl: asTrimmedDraftString(parsed.homepageUrl, 512),
      supportUrl: asTrimmedDraftString(parsed.supportUrl, 512),
      summaryOverrides: {
        en: asTrimmedDraftString(rawSummaries.en, 500),
        zh: asTrimmedDraftString(rawSummaries.zh, 500),
        ja: asTrimmedDraftString(rawSummaries.ja, 500),
        ko: asTrimmedDraftString(rawSummaries.ko, 500),
      },
      mediaManifest: hydrateDraftMediaManifest(parsed.mediaManifest),
      changelogInput: truncateUtf8ToMaxBytes(parsed.changelogInput, MAX_DRAFT_CHANGELOG_BYTES),
    };
    return hasSubmitOverridesDraftContent(draft) ? draft : null;
  } catch {
    return null;
  }
}

/**
 * Persists `OptionalOverridesPanel` draft fields (text overrides, lightweight validated media
 * references, and 64 KiB-capped changelog markdown) to `localStorage`, or removes the key
 * when all fields are empty.
 */
export function saveSubmitOverridesDraft(
  draft: SubmitOverridesDraft,
  options?: { storage?: Storage | null },
): void {
  const storage =
    options && "storage" in options ? (options.storage ?? null) : getDefaultLocalStorage();
  if (!storage) return;
  try {
    const serializedMedia = serializeDraftMediaManifest(draft.mediaManifest);
    const sanitizedChangelog = truncateUtf8ToMaxBytes(
      draft.changelogInput,
      MAX_DRAFT_CHANGELOG_BYTES,
    );
    const sanitizedDraft: SubmitOverridesDraft = {
      slugOverride: asTrimmedDraftString(draft.slugOverride, 64),
      categoryOverride: asTrimmedDraftString(draft.categoryOverride, 64),
      tagsInput: asTrimmedDraftString(draft.tagsInput, 512),
      authorOverride: asTrimmedDraftString(draft.authorOverride, 120),
      homepageUrl: asTrimmedDraftString(draft.homepageUrl, 512),
      supportUrl: asTrimmedDraftString(draft.supportUrl, 512),
      summaryOverrides: {
        en: asTrimmedDraftString(draft.summaryOverrides?.en, 500),
        zh: asTrimmedDraftString(draft.summaryOverrides?.zh, 500),
        ja: asTrimmedDraftString(draft.summaryOverrides?.ja, 500),
        ko: asTrimmedDraftString(draft.summaryOverrides?.ko, 500),
      },
      mediaManifest: hydrateDraftMediaManifest(serializedMedia),
      changelogInput: sanitizedChangelog,
    };
    if (!hasSubmitOverridesDraftContent(sanitizedDraft)) {
      storage.removeItem(SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY);
      return;
    }
    const payload: SerializedSubmitOverridesDraft = {
      schemaVersion: SUBMIT_OVERRIDES_DRAFT_SCHEMA_VERSION,
      slugOverride: sanitizedDraft.slugOverride,
      categoryOverride: sanitizedDraft.categoryOverride,
      tagsInput: sanitizedDraft.tagsInput,
      authorOverride: sanitizedDraft.authorOverride,
      homepageUrl: sanitizedDraft.homepageUrl,
      supportUrl: sanitizedDraft.supportUrl,
      summaryOverrides: sanitizedDraft.summaryOverrides,
      mediaManifest: serializedMedia,
      changelogInput: sanitizedDraft.changelogInput,
    };
    storage.setItem(SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota / privacy-mode errors.
  }
}

/**
 * Clears the persisted `OptionalOverridesPanel` draft from `localStorage`.
 */
export function clearSubmitOverridesDraft(options?: { storage?: Storage | null }): void {
  const storage =
    options && "storage" in options ? (options.storage ?? null) : getDefaultLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
