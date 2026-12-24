// Stateless multi-request chunk staging and reassembly for Direct Package Upload.
// Bypasses Vercel Serverless Function's 4.5 MB single-request body ceiling by accepting
// <=3.5 MiB binary chunks (`application/octet-stream`), staging each chunk across serverless
// instances as a content-addressed loose Git Blob via the existing GitHub App installation token
// (or in-memory store in dev-mock mode), and returning an HMAC-SHA256 sealed receipt token.
import { createHmac, timingSafeEqual } from "node:crypto";
import { parseStrictJson, sha256Hex } from "../catalog-v2/catalog.mjs";
import { ERROR_CODES } from "./github-client.mjs";

export const MAX_CHUNK_BYTE_SIZE = Math.floor(3.5 * 1024 * 1024); // 3.5 MiB max per chunk (client defaults to 3 MiB)
export const MAX_CHUNK_COUNT = 48; // Up to 48 * 3 MiB = 144 MiB theoretical, capped by MAX_CHUNKED_TOTAL_BYTES
export const MAX_CHUNKED_TOTAL_BYTES = 128 * 1024 * 1024; // 128 MiB raw archive cap (normalized artifact remains strictly <= 32 MiB)
export const CHUNK_RECEIPT_TTL_SECONDS = 30 * 60; // 30 minutes across preflight -> submit

const CHUNK_TOKEN_VERSION = "chunk1";
const GITHUB_API_ORIGIN = "https://api.github.com";
const GITHUB_API_VERSION = "2022-11-28";
const GITHUB_API_ACCEPT = "application/vnd.github+json";
const GITHUB_RAW_ACCEPT = "application/vnd.github.raw";
const USER_AGENT_HEADER = "turboism-plugin-directory/2.0";
const BLOB_TIMEOUT_MS = 30_000;
const RE_UPLOAD_ID = /^[A-Za-z0-9_-]{8,64}$/;
const RE_SHA256_HEX = /^[0-9a-f]{64}$/;
const RE_BLOB_SHA = /^(?:[0-9a-f]{40}|mock:[0-9a-f]{64})$/;
const RE_REPO_SLUG = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

// Ephemeral fallback store ONLY for local dev-mock mode when GitHub App credentials are absent.
const devMockBlobStore = new Map();
const MAX_DEV_MOCK_BLOBS = 128;

function toBase64Url(buf) {
  return Buffer.from(buf).toString("base64url");
}

function fromBase64Url(encoded) {
  if (typeof encoded !== "string" || encoded.length === 0 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return null;
  }
  const buf = Buffer.from(encoded, "base64url");
  if (buf.toString("base64url") !== encoded) return null;
  return buf;
}

/**
 * Seals a verified chunk receipt bound to `githubId`, `uploadId`, `chunkIndex`, `totalChunks`,
 * `chunkSize`, `chunkSha256`, and `blobSha`.
 * @param {{
 *   githubId: number,
 *   uploadId: string,
 *   chunkIndex: number,
 *   totalChunks: number,
 *   chunkSize: number,
 *   chunkSha256: string,
 *   blobSha: string,
 * }} payload
 * @param {string} secret
 * @param {{ nowMs?: number, ttlSeconds?: number }} [options]
 * @returns {string}
 */
export function sealChunkReceipt(payload, secret, options = {}) {
  if (typeof secret !== "string" || secret.length === 0) {
    throw new Error("Chunk receipt secret must be a non-empty string.");
  }
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const ttlSec = options.ttlSeconds ?? CHUNK_RECEIPT_TTL_SECONDS;
  const canonical = {
    githubId: payload.githubId,
    uploadId: payload.uploadId,
    chunkIndex: payload.chunkIndex,
    totalChunks: payload.totalChunks,
    chunkSize: payload.chunkSize,
    chunkSha256: payload.chunkSha256,
    blobSha: payload.blobSha,
    iat: nowSec,
    exp: nowSec + ttlSec,
  };
  const encoded = toBase64Url(Buffer.from(JSON.stringify(canonical), "utf8"));
  const signingInput = `${CHUNK_TOKEN_VERSION}.${encoded}`;
  const sig = createHmac("sha256", secret).update(signingInput, "utf8").digest();
  return `${signingInput}.${toBase64Url(sig)}`;
}

/**
 * Verifies an HMAC-sealed chunk receipt token.
 * @param {string} token
 * @param {string} secret
 * @param {{ nowMs?: number }} [options]
 */
export function verifyChunkReceipt(token, secret, options = {}) {
  if (typeof secret !== "string" || secret.length === 0) {
    return { ok: false, error: "Chunk receipt secret is missing." };
  }
  if (typeof token !== "string" || token.length === 0 || token.length > 4096) {
    return { ok: false, error: "Chunk receipt token is missing or oversized." };
  }
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== CHUNK_TOKEN_VERSION) {
    return { ok: false, error: "Chunk receipt token version is invalid." };
  }
  const actualSig = fromBase64Url(parts[2]);
  if (!actualSig) {
    return { ok: false, error: "Chunk receipt signature encoding is invalid." };
  }
  const signingInput = `${parts[0]}.${parts[1]}`;
  const expectedSig = createHmac("sha256", secret).update(signingInput, "utf8").digest();
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    return { ok: false, error: "Chunk receipt signature verification failed." };
  }
  const payloadBytes = fromBase64Url(parts[1]);
  if (!payloadBytes) {
    return { ok: false, error: "Chunk receipt payload encoding is invalid." };
  }
  let parsed;
  try {
    parsed = parseStrictJson(new TextDecoder("utf-8", { fatal: true }).decode(payloadBytes));
  } catch {
    return { ok: false, error: "Chunk receipt payload is not valid JSON." };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "Chunk receipt payload must be an object." };
  }
  const { githubId, uploadId, chunkIndex, totalChunks, chunkSize, chunkSha256, blobSha, iat, exp } =
    parsed;

  if (!Number.isSafeInteger(githubId) || githubId <= 0) {
    return { ok: false, error: "Chunk receipt githubId is invalid." };
  }
  if (typeof uploadId !== "string" || !RE_UPLOAD_ID.test(uploadId)) {
    return { ok: false, error: "Chunk receipt uploadId is invalid." };
  }
  if (
    !Number.isSafeInteger(totalChunks) ||
    totalChunks < 1 ||
    totalChunks > MAX_CHUNK_COUNT ||
    !Number.isSafeInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex >= totalChunks
  ) {
    return { ok: false, error: "Chunk receipt chunk bounds are invalid." };
  }
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > MAX_CHUNK_BYTE_SIZE) {
    return { ok: false, error: "Chunk receipt chunkSize is out of bounds." };
  }
  if (typeof chunkSha256 !== "string" || !RE_SHA256_HEX.test(chunkSha256)) {
    return { ok: false, error: "Chunk receipt chunkSha256 is invalid." };
  }
  if (typeof blobSha !== "string" || !RE_BLOB_SHA.test(blobSha)) {
    return { ok: false, error: "Chunk receipt blobSha is invalid." };
  }
  if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp) || exp <= iat) {
    return { ok: false, error: "Chunk receipt timestamps are invalid." };
  }
  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (nowSec >= exp) {
    return { ok: false, error: "Chunk receipt has expired; please re-run package verification." };
  }

  return {
    ok: true,
    receipt: {
      githubId,
      uploadId,
      chunkIndex,
      totalChunks,
      chunkSize,
      chunkSha256,
      blobSha,
      iat,
      exp,
    },
  };
}

/**
 * Stages a single binary chunk into a loose Git Blob on `directoryRepo` (or dev-mock memory when
 * `devMockEnabled` is active without a submission bot).
 * @param {{
 *   chunkBytes: Buffer,
 *   directoryRepo: string,
 *   installationToken?: string,
 *   devMockEnabled?: boolean,
 *   fetchImpl?: typeof fetch,
 * }} params
 * @returns {Promise<{ blobSha: string, chunkSha256: string, chunkSize: number }>}
 */
export async function stageUploadChunkBlob({
  chunkBytes,
  directoryRepo,
  installationToken = "",
  devMockEnabled = false,
  fetchImpl = fetch,
}) {
  const buf = Buffer.isBuffer(chunkBytes) ? chunkBytes : Buffer.from(chunkBytes);
  if (buf.byteLength < 1 || buf.byteLength > MAX_CHUNK_BYTE_SIZE) {
    const err = new Error(`Chunk size must be between 1 and ${MAX_CHUNK_BYTE_SIZE} bytes.`);
    err.code = "invalid_chunk_size";
    throw err;
  }
  const chunkSha256 = sha256Hex(buf);

  if (!installationToken) {
    if (!devMockEnabled) {
      const err = new Error("GitHub App installation token is required for chunk staging.");
      err.code = ERROR_CODES.GITHUB_APP_CONFIG_MISSING;
      throw err;
    }
    const mockSha = `mock:${chunkSha256}`;
    if (devMockBlobStore.size >= MAX_DEV_MOCK_BLOBS && !devMockBlobStore.has(mockSha)) {
      const oldestKey = devMockBlobStore.keys().next().value;
      if (oldestKey) devMockBlobStore.delete(oldestKey);
    }
    devMockBlobStore.set(mockSha, Buffer.from(buf));
    return {
      blobSha: mockSha,
      chunkSha256,
      chunkSize: buf.byteLength,
    };
  }

  if (!RE_REPO_SLUG.test(directoryRepo)) {
    throw new Error(`Invalid directoryRepo "${directoryRepo}".`);
  }

  const url = `${GITHUB_API_ORIGIN}/repos/${directoryRepo}/git/blobs`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      Accept: GITHUB_API_ACCEPT,
      Authorization: `Bearer ${installationToken}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
      "User-Agent": USER_AGENT_HEADER,
    },
    body: JSON.stringify({
      content: buf.toString("base64"),
      encoding: "base64",
    }),
    signal: AbortSignal.timeout(BLOB_TIMEOUT_MS),
  });

  const text = await response.text();
  if (!response.ok) {
    const err = new Error(`GitHub Blob stage failed with HTTP ${response.status}.`);
    err.code = ERROR_CODES.GITHUB_API_ERROR;
    err.status = response.status;
    throw err;
  }
  let payload;
  try {
    payload = parseStrictJson(text);
  } catch {
    const err = new Error("GitHub Blob stage returned invalid JSON.");
    err.code = ERROR_CODES.GITHUB_API_ERROR;
    throw err;
  }
  const blobSha = payload?.sha;
  if (typeof blobSha !== "string" || !/^[0-9a-f]{40}$/.test(blobSha)) {
    const err = new Error("GitHub Blob stage did not return a valid 40-char blob SHA.");
    err.code = ERROR_CODES.GITHUB_API_ERROR;
    throw err;
  }

  return {
    blobSha,
    chunkSha256,
    chunkSize: buf.byteLength,
  };
}

async function fetchSingleChunkBlobBytes({
  blobSha,
  expectedSize,
  expectedSha256,
  directoryRepo,
  installationToken,
  devMockEnabled,
  fetchImpl,
}) {
  if (blobSha.startsWith("mock:")) {
    if (!devMockEnabled) {
      throw new Error("Mock chunk receipt is not permitted outside dev-mock mode.");
    }
    const stored = devMockBlobStore.get(blobSha);
    if (!stored) {
      throw new Error("Dev-mock staged chunk expired from memory; please re-upload.");
    }
    if (stored.byteLength !== expectedSize || sha256Hex(stored) !== expectedSha256) {
      throw new Error("Dev-mock staged chunk failed integrity verification.");
    }
    return stored;
  }

  if (!installationToken) {
    const err = new Error("GitHub App installation token is required to reassemble staged chunks.");
    err.code = ERROR_CODES.GITHUB_APP_CONFIG_MISSING;
    throw err;
  }

  const url = `${GITHUB_API_ORIGIN}/repos/${directoryRepo}/git/blobs/${blobSha}`;
  const response = await fetchImpl(url, {
    method: "GET",
    headers: {
      Accept: GITHUB_RAW_ACCEPT,
      Authorization: `Bearer ${installationToken}`,
      "X-GitHub-Api-Version": GITHUB_API_VERSION,
      "User-Agent": USER_AGENT_HEADER,
    },
    signal: AbortSignal.timeout(BLOB_TIMEOUT_MS),
  });

  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    const err = new Error(
      `Failed to fetch staged chunk blob ${blobSha.slice(0, 8)} (HTTP ${response.status}).`,
    );
    err.code = ERROR_CODES.GITHUB_API_ERROR;
    err.status = response.status;
    throw err;
  }

  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  let buf;
  if (contentType.includes("application/json")) {
    // Fallback in case a mock or proxy returned base64 JSON envelope instead of raw bytes
    const json = parseStrictJson(await response.text());
    buf = Buffer.from(String(json?.content ?? "").replace(/\s+/g, ""), "base64");
  } else {
    buf = Buffer.from(await response.arrayBuffer());
  }

  if (buf.byteLength !== expectedSize) {
    const err = new Error(
      `Staged chunk blob ${blobSha.slice(0, 8)} size mismatch (${buf.byteLength} vs ${expectedSize}).`,
    );
    err.code = "chunk_integrity_failed";
    throw err;
  }
  if (sha256Hex(buf) !== expectedSha256) {
    const err = new Error(`Staged chunk blob ${blobSha.slice(0, 8)} SHA-256 mismatch.`);
    err.code = "chunk_integrity_failed";
    throw err;
  }
  return buf;
}

/**
 * Validates an ordered list of HMAC-sealed chunk receipts for the current `githubId`,
 * fetches all staged blobs with bounded concurrency (4), verifies per-chunk and end-to-end
 * SHA-256 integrity, and returns the reassembled archive Buffer.
 * @param {{
 *   chunkedUpload: {
 *     fileName?: string,
 *     totalSize?: number,
 *     totalSha256?: string,
 *     receipts?: string[],
 *   },
 *   githubId: number,
 *   secret: string,
 *   directoryRepo: string,
 *   installationToken?: string,
 *   devMockEnabled?: boolean,
 *   fetchImpl?: typeof fetch,
 *   nowMs?: number,
 * }} params
 */
export async function reassembleChunkedUpload({
  chunkedUpload,
  githubId,
  secret,
  directoryRepo,
  installationToken = "",
  devMockEnabled = false,
  fetchImpl = fetch,
  nowMs,
}) {
  if (!chunkedUpload || typeof chunkedUpload !== "object") {
    return {
      ok: false,
      code: "invalid_chunked_upload",
      error: "chunkedUpload object is required.",
    };
  }
  const fileName =
    typeof chunkedUpload.fileName === "string" && chunkedUpload.fileName.trim().length > 0
      ? chunkedUpload.fileName.trim()
      : "plugin.zip";
  const totalSize = chunkedUpload.totalSize;
  const totalSha256 =
    typeof chunkedUpload.totalSha256 === "string"
      ? chunkedUpload.totalSha256.trim().toLowerCase()
      : "";
  const rawReceipts = chunkedUpload.receipts;

  if (!Number.isSafeInteger(totalSize) || totalSize < 1 || totalSize > MAX_CHUNKED_TOTAL_BYTES) {
    return {
      ok: false,
      code: "package_too_large",
      error: `Total upload size must be between 1 and ${MAX_CHUNKED_TOTAL_BYTES} bytes.`,
    };
  }
  if (!RE_SHA256_HEX.test(totalSha256)) {
    return {
      ok: false,
      code: "invalid_chunked_upload",
      error: "chunkedUpload.totalSha256 must be a 64-char lowercase hex SHA-256 digest.",
    };
  }
  if (
    !Array.isArray(rawReceipts) ||
    rawReceipts.length < 1 ||
    rawReceipts.length > MAX_CHUNK_COUNT
  ) {
    return {
      ok: false,
      code: "invalid_chunked_upload",
      error: `chunkedUpload.receipts must contain between 1 and ${MAX_CHUNK_COUNT} chunk tokens.`,
    };
  }

  const verifiedReceipts = [];
  let expectedUploadId = null;
  let computedTotalBytes = 0;

  for (let i = 0; i < rawReceipts.length; i += 1) {
    const check = verifyChunkReceipt(rawReceipts[i], secret, { nowMs });
    if (!check.ok) {
      return { ok: false, code: "invalid_chunk_receipt", error: `Chunk ${i}: ${check.error}` };
    }
    const rec = check.receipt;
    if (rec.githubId !== githubId) {
      return {
        ok: false,
        code: "invalid_chunk_receipt",
        error: "Chunk receipt belongs to a different authenticated user.",
      };
    }
    if (expectedUploadId === null) {
      expectedUploadId = rec.uploadId;
    } else if (rec.uploadId !== expectedUploadId) {
      return {
        ok: false,
        code: "invalid_chunk_receipt",
        error: "All chunk receipts must belong to the same upload session.",
      };
    }
    if (rec.totalChunks !== rawReceipts.length || rec.chunkIndex !== i) {
      return {
        ok: false,
        code: "invalid_chunk_receipt",
        error: `Chunk receipt sequence mismatch at index ${i}.`,
      };
    }
    computedTotalBytes += rec.chunkSize;
    verifiedReceipts.push(rec);
  }

  if (computedTotalBytes !== totalSize) {
    return {
      ok: false,
      code: "invalid_chunked_upload",
      error: `Sum of chunk sizes (${computedTotalBytes}) does not match declared totalSize (${totalSize}).`,
    };
  }

  // Fetch staged blobs with bounded concurrency (max 4 parallel requests)
  const buffers = new Array(verifiedReceipts.length);
  const CONCURRENCY = 4;
  for (let start = 0; start < verifiedReceipts.length; start += CONCURRENCY) {
    const slice = verifiedReceipts.slice(start, start + CONCURRENCY);
    const fetched = await Promise.all(
      slice.map((rec) =>
        fetchSingleChunkBlobBytes({
          blobSha: rec.blobSha,
          expectedSize: rec.chunkSize,
          expectedSha256: rec.chunkSha256,
          directoryRepo,
          installationToken,
          devMockEnabled,
          fetchImpl,
        }),
      ),
    );
    for (let j = 0; j < fetched.length; j += 1) {
      buffers[start + j] = fetched[j];
    }
  }

  const combined = Buffer.concat(buffers, computedTotalBytes);
  const actualTotalSha256 = sha256Hex(combined);
  if (actualTotalSha256 !== totalSha256) {
    return {
      ok: false,
      code: "chunk_integrity_failed",
      error: `Reassembled archive SHA-256 (${actualTotalSha256}) did not match declared digest (${totalSha256}).`,
    };
  }

  return {
    ok: true,
    fileName,
    bytes: combined,
  };
}
