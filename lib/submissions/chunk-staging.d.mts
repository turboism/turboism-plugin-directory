export const MAX_CHUNK_BYTE_SIZE: number;
export const MAX_CHUNK_COUNT: number;
export const MAX_CHUNKED_TOTAL_BYTES: number;
export const CHUNK_RECEIPT_TTL_SECONDS: number;

export interface ChunkReceiptPayload {
  githubId: number;
  uploadId: string;
  chunkIndex: number;
  totalChunks: number;
  chunkSize: number;
  chunkSha256: string;
  blobSha: string;
}

export interface VerifiedChunkReceipt extends ChunkReceiptPayload {
  iat: number;
  exp: number;
}

export function sealChunkReceipt(
  payload: ChunkReceiptPayload,
  secret: string,
  options?: { nowMs?: number; ttlSeconds?: number },
): string;

export function verifyChunkReceipt(
  token: string,
  secret: string,
  options?: { nowMs?: number },
): { ok: true; receipt: VerifiedChunkReceipt } | { ok: false; error: string };

export function stageUploadChunkBlob(params: {
  chunkBytes: Buffer | Uint8Array;
  directoryRepo: string;
  installationToken?: string;
  devMockEnabled?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ blobSha: string; chunkSha256: string; chunkSize: number }>;

export interface ChunkedUploadDescriptor {
  fileName: string;
  totalSize: number;
  totalSha256: string;
  receipts: string[];
}

export function reassembleChunkedUpload(params: {
  chunkedUpload: ChunkedUploadDescriptor;
  githubId: number;
  secret: string;
  directoryRepo: string;
  installationToken?: string;
  devMockEnabled?: boolean;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<
  | { ok: true; fileName: string; bytes: Buffer }
  | { ok: false; code: string; error: string }
>;
