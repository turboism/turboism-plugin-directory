// Pure Node.js image validation, magic-byte sniffing, dimension parsing, and EXIF/metadata stripping.
import { createHash } from "node:crypto";

export const MAX_MEDIA_BYTES = 2 * 1024 * 1024; // 2 MiB (strictly below Vercel 4.5 MiB body limit)
export const MIN_MEDIA_DIMENSION = 16;
export const MAX_MEDIA_DIMENSION = 4096;
export const MAX_MEDIA_PIXELS = 16_777_216; // 16 MP

export const ALLOWED_IMAGE_CONTENT_TYPES = Object.freeze(["image/png", "image/jpeg", "image/webp"]);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_STRIPPED_CHUNKS = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function detectFormatByMagic(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { contentType: "image/png", extension: "png" };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { contentType: "image/jpeg", extension: "jpg" };
  }

  // WebP: RIFF <4 bytes> WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { contentType: "image/webp", extension: "webp" };
  }

  return null;
}

function inspectAndStripPng(buf) {
  if (buf.length < 33) {
    return { ok: false, code: "invalid_image_data", message: "PNG image is truncated." };
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let sawIend = false;
  const keptChunks = [PNG_SIGNATURE];

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const chunkTotal = 12 + length;
    if (offset + chunkTotal > buf.length) {
      return { ok: false, code: "invalid_image_data", message: "PNG chunk exceeds file bounds." };
    }

    if (!sawIhdr) {
      if (type !== "IHDR" || length !== 13) {
        return {
          ok: false,
          code: "invalid_image_data",
          message: "PNG must start with a valid IHDR chunk.",
        };
      }
      width = buf.readUInt32BE(offset + 8);
      height = buf.readUInt32BE(offset + 12);
      sawIhdr = true;
    }

    if (!PNG_STRIPPED_CHUNKS.has(type)) {
      keptChunks.push(buf.subarray(offset, offset + chunkTotal));
    }

    offset += chunkTotal;
    if (type === "IEND") {
      sawIend = true;
      break;
    }
  }

  if (!sawIhdr || !sawIend) {
    return {
      ok: false,
      code: "invalid_image_data",
      message: "PNG image is missing IHDR or IEND chunk.",
    };
  }

  return {
    ok: true,
    width,
    height,
    bytes: Buffer.concat(keptChunks),
  };
}

function inspectAndStripJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return { ok: false, code: "invalid_image_data", message: "Invalid JPEG header." };
  }

  const kept = [buf.subarray(0, 2)]; // SOI
  let offset = 2;
  let width = 0;
  let height = 0;
  let sawSos = false;

  while (offset < buf.length) {
    if (buf[offset] !== 0xff) {
      return { ok: false, code: "invalid_image_data", message: "Malformed JPEG marker stream." };
    }
    while (offset < buf.length && buf[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buf.length) break;

    const marker = buf[offset];
    offset += 1;

    // EOI
    if (marker === 0xd9) {
      kept.push(Buffer.from([0xff, 0xd9]));
      break;
    }

    // Standalone markers without length (RST0..RST7, TEM)
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      kept.push(Buffer.from([0xff, marker]));
      continue;
    }

    if (offset + 2 > buf.length) {
      return { ok: false, code: "invalid_image_data", message: "Truncated JPEG segment length." };
    }
    const segmentLength = buf.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > buf.length) {
      return { ok: false, code: "invalid_image_data", message: "Invalid JPEG segment bounds." };
    }

    const segmentEnd = offset + segmentLength;

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 7) {
        return { ok: false, code: "invalid_image_data", message: "Truncated JPEG SOF segment." };
      }
      height = buf.readUInt16BE(offset + 3);
      width = buf.readUInt16BE(offset + 5);
    }

    // SOS: keep header + entire entropy-coded scan through EOI
    if (marker === 0xda) {
      sawSos = true;
      kept.push(Buffer.from([0xff, marker]));
      kept.push(buf.subarray(offset));
      break;
    }

    // Strip EXIF/XMP/IPTC/APP1-APP15 and COM (0xFE) segments; preserve APP0 (JFIF) and all decoding tables
    const isMetadataSegment = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!isMetadataSegment) {
      kept.push(Buffer.from([0xff, marker]));
      kept.push(buf.subarray(offset, segmentEnd));
    }

    offset = segmentEnd;
  }

  if (!sawSos || width <= 0 || height <= 0) {
    return {
      ok: false,
      code: "invalid_image_data",
      message: "JPEG image is missing frame dimensions or scan data.",
    };
  }

  return {
    ok: true,
    width,
    height,
    bytes: Buffer.concat(kept),
  };
}

function inspectAndStripWebp(buf) {
  if (buf.length < 20) {
    return { ok: false, code: "invalid_image_data", message: "WebP image is truncated." };
  }

  const riffSize = buf.readUInt32LE(4);
  const riffEnd = Math.min(buf.length, 8 + riffSize);
  let offset = 12;
  let width = 0;
  let height = 0;
  const keptChunks = [];
  let vp8xChunkIndex = -1;

  while (offset + 8 <= riffEnd) {
    const fourcc = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const paddedSize = chunkSize + (chunkSize & 1);
    const dataStart = offset + 8;
    const chunkEnd = dataStart + paddedSize;

    if (dataStart + chunkSize > buf.length) {
      return { ok: false, code: "invalid_image_data", message: "WebP chunk exceeds file bounds." };
    }

    if (fourcc === "VP8 " && chunkSize >= 10 && width === 0) {
      // Lossy VP8 bitstream: 3-byte frame tag + 3-byte start code 9D 01 2A + 2-byte width + 2-byte height
      if (
        buf[dataStart + 3] === 0x9d &&
        buf[dataStart + 4] === 0x01 &&
        buf[dataStart + 5] === 0x2a
      ) {
        width = buf.readUInt16LE(dataStart + 6) & 0x3fff;
        height = buf.readUInt16LE(dataStart + 8) & 0x3fff;
      }
    } else if (fourcc === "VP8L" && chunkSize >= 5 && width === 0) {
      // Lossless VP8L: signature byte 0x2f + 4 bytes packed (14-bit w-1, 14-bit h-1)
      if (buf[dataStart] === 0x2f) {
        const bits = buf.readUInt32LE(dataStart + 1);
        width = (bits & 0x3fff) + 1;
        height = ((bits >>> 14) & 0x3fff) + 1;
      }
    } else if (fourcc === "VP8X" && chunkSize >= 10) {
      width = 1 + (buf[dataStart + 4] | (buf[dataStart + 5] << 8) | (buf[dataStart + 6] << 16));
      height = 1 + (buf[dataStart + 7] | (buf[dataStart + 8] << 8) | (buf[dataStart + 9] << 16));
    }

    // Strip EXIF and XMP metadata chunks
    if (fourcc !== "EXIF" && fourcc !== "XMP ") {
      const chunkSlice = Buffer.from(buf.subarray(offset, Math.min(chunkEnd, buf.length)));
      if (chunkSlice.length < 8 + paddedSize) {
        const padded = Buffer.alloc(8 + paddedSize);
        chunkSlice.copy(padded);
        keptChunks.push(padded);
      } else {
        keptChunks.push(chunkSlice);
      }
      if (fourcc === "VP8X") {
        vp8xChunkIndex = keptChunks.length - 1;
      }
    }

    offset = chunkEnd;
  }

  if (width <= 0 || height <= 0) {
    return {
      ok: false,
      code: "invalid_image_data",
      message: "WebP image is missing valid dimensions.",
    };
  }

  // Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) flags in VP8X header if present
  if (vp8xChunkIndex >= 0 && keptChunks[vp8xChunkIndex].length >= 12) {
    keptChunks[vp8xChunkIndex][8] &= ~(0x08 | 0x04);
  }

  const body = Buffer.concat(keptChunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + body.length, 4);
  header.write("WEBP", 8, "ascii");

  return {
    ok: true,
    width,
    height,
    bytes: Buffer.concat([header, body]),
  };
}

/**
 * Validates raw image bytes via magic numbers, enforces size & dimension bounds,
 * strips EXIF/XMP/text metadata, and computes the SHA-256 digest of the sanitized output.
 */
export function processUploadedImage(rawBytes) {
  const buf = Buffer.isBuffer(rawBytes)
    ? rawBytes
    : rawBytes instanceof Uint8Array
      ? Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)
      : null;

  if (!buf || buf.length === 0) {
    return { ok: false, code: "empty_media_file", message: "Image file is empty." };
  }

  if (buf.length > MAX_MEDIA_BYTES) {
    return {
      ok: false,
      code: "media_file_too_large",
      message: `Image exceeds the maximum allowed size of ${MAX_MEDIA_BYTES} bytes (2 MiB).`,
    };
  }

  const detected = detectFormatByMagic(buf);
  if (!detected) {
    return {
      ok: false,
      code: "unsupported_media_type",
      message: "Only PNG, JPEG, and WebP images are supported.",
    };
  }

  let parsed;
  if (detected.contentType === "image/png") {
    parsed = inspectAndStripPng(buf);
  } else if (detected.contentType === "image/jpeg") {
    parsed = inspectAndStripJpeg(buf);
  } else {
    parsed = inspectAndStripWebp(buf);
  }

  if (!parsed.ok) {
    return parsed;
  }

  const { width, height, bytes } = parsed;
  if (
    width < MIN_MEDIA_DIMENSION ||
    height < MIN_MEDIA_DIMENSION ||
    width > MAX_MEDIA_DIMENSION ||
    height > MAX_MEDIA_DIMENSION ||
    width * height > MAX_MEDIA_PIXELS
  ) {
    return {
      ok: false,
      code: "invalid_media_dimensions",
      message: `Image dimensions must be between ${MIN_MEDIA_DIMENSION}x${MIN_MEDIA_DIMENSION} and ${MAX_MEDIA_DIMENSION}x${MAX_MEDIA_DIMENSION}.`,
    };
  }

  const sha256 = createHash("sha256").update(bytes).digest("hex");

  return {
    ok: true,
    contentType: detected.contentType,
    extension: detected.extension,
    width,
    height,
    byteSize: bytes.length,
    sha256,
    bytes,
  };
}
