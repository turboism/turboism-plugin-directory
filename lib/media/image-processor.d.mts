export const MAX_MEDIA_BYTES: number;
export const MIN_MEDIA_DIMENSION: number;
export const MAX_MEDIA_DIMENSION: number;
export const MAX_MEDIA_PIXELS: number;
export const ALLOWED_IMAGE_CONTENT_TYPES: readonly ["image/png", "image/jpeg", "image/webp"];

export type ProcessedUploadedImage =
  | {
      ok: true;
      contentType: "image/png" | "image/jpeg" | "image/webp";
      extension: "png" | "jpg" | "webp";
      width: number;
      height: number;
      byteSize: number;
      sha256: string;
      bytes: Buffer;
    }
  | {
      ok: false;
      code: string;
      message: string;
    };

export function processUploadedImage(rawBytes: Buffer | Uint8Array): ProcessedUploadedImage;
