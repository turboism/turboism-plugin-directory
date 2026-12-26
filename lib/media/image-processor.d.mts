export const MAX_MEDIA_IMAGE_BYTES: number;
export const MIN_IMAGE_DIMENSION: number;
export const MAX_IMAGE_DIMENSION: number;
export const MAX_IMAGE_PIXELS: number;
export const ALLOWED_MEDIA_CONTENT_TYPES: readonly ["image/png", "image/webp", "image/jpeg"];

export type AllowedMediaContentType = (typeof ALLOWED_MEDIA_CONTENT_TYPES)[number];

export type ProcessUploadedImageResult =
  | {
      ok: true;
      contentType: AllowedMediaContentType;
      width: number;
      height: number;
      byteSize: number;
      sha256: string;
      storageKey: string;
      bytes: Buffer;
    }
  | {
      ok: false;
      code: string;
      message: string;
    };

export function processUploadedImage(rawBytes: Buffer | Uint8Array): ProcessUploadedImageResult;
