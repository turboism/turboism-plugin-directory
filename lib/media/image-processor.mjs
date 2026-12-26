// Pure-Node image validation, magic-byte inspection, dimension extraction,
// and EXIF/XMP/comment metadata stripping for PNG, JPEG, and static WebP uploads.
import { createHash } from "node:crypto";

export const MAX_MEDIA_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MiB (strictly below Vercel 4.5 MiB body cap)
export const MIN_IMAGE_DIMENSION = 64;
export const MAX_IMAGE_DIMENSION = 4096;
export const MAX_IMAGE_PIXELS = 4096 * 4096;

export const ALLOWED_MEDIA_CONTENT_TYPES = Object.freeze(["image/png", "image/webp", "image/jpeg"]);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_STRIPPED_CHUNKS = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);
const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function validateDimensions(width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    return {
      ok: false,
      code: "invalid_image_dimensions",
      message: "Could not read valid image dimensions.",
    };
  }
  if (width < MIN_IMAGE_DIMENSION || height < MIN_IMAGE_DIMENSION) {
    return {
      ok: false,
      code: "image_dimensions_too_small",
      message: `Image dimensions must be at least ${MIN_IMAGE_DIMENSION}x${MIN_IMAGE_DIMENSION} pixels.`,
    };
  }
  if (
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    return {
      ok: false,
      code: "image_dimensions_too_large",
      message: `Image dimensions must not exceed ${MAX_IMAGE_DIMENSION}x${MAX_IMAGE_DIMENSION} pixels.`,
    };
  }
  return { ok: true };
}

function isSvgLikeBuffer(buf) {
  const head = buf
    .subarray(0, Math.min(buf.length, 512))
    .toString("utf8")
    .trimStart()
    .toLowerCase();
  return head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"));
}

function processPng(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { ok: false, code: "corrupt_image", message: "Invalid PNG file header." };
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  const keptChunks = [PNG_SIGNATURE];

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const chunkTotalLength = 12 + length;

    if (offset + chunkTotalLength > buf.length) {
      return { ok: false, code: "corrupt_image", message: "Truncated PNG chunk." };
    }

    const dataStart = offset + 8;
    if (!sawIhdr) {
      if (type !== "IHDR" || length !== 13) {
        return {
          ok: false,
          code: "corrupt_image",
          message: "PNG must begin with a valid IHDR chunk.",
        };
      }
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      sawIhdr = true;
    }

    if (type === "IDAT") {
      sawIdat = true;
    }

    // Reject APNG animated images (acTL / fcTL / fdAT)
    if (type === "acTL" || type === "fcTL" || type === "fdAT") {
      return {
        ok: false,
        code: "unsupported_image_format",
        message:
          "Animated PNG images are not supported. Please upload a static PNG, WebP, or JPEG.",
      };
    }

    if (!PNG_STRIPPED_CHUNKS.has(type)) {
      keptChunks.push(buf.subarray(offset, offset + chunkTotalLength));
    }

    offset += chunkTotalLength;
    if (type === "IEND") {
      sawIend = true;
      break;
    }
  }

  if (!sawIhdr || !sawIdat || !sawIend) {
    return { ok: false, code: "corrupt_image", message: "Incomplete PNG image data." };
  }

  const dimCheck = validateDimensions(width, height);
  if (!dimCheck.ok) return dimCheck;

  const cleanBytes = Buffer.concat(keptChunks);
  return {
    ok: true,
    contentType: "image/png",
    ext: "png",
    width,
    height,
    bytes: cleanBytes,
  };
}

function processJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return { ok: false, code: "corrupt_image", message: "Invalid JPEG file header." };
  }

  const outParts = [Buffer.from([0xff, 0xd8])];
  let offset = 2;
  let width = 0;
  let height = 0;
  let sawSos = false;
  let sawEoi = false;

  while (offset < buf.length) {
    if (buf[offset] !== 0xff) {
      return { ok: false, code: "corrupt_image", message: "Malformed JPEG marker stream." };
    }
    while (offset < buf.length && buf[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buf.length) break;
    const marker = buf[offset];
    offset += 1;

    // Standalone markers without length
    if (marker === 0xd9) {
      outParts.push(Buffer.from([0xff, 0xd9]));
      sawEoi = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      outParts.push(Buffer.from([0xff, marker]));
      continue;
    }

    if (offset + 2 > buf.length) {
      return { ok: false, code: "corrupt_image", message: "Truncated JPEG segment length." };
    }
    const segLength = buf.readUInt16BE(offset);
    if (segLength < 2 || offset + segLength > buf.length) {
      return { ok: false, code: "corrupt_image", message: "Invalid JPEG segment length." };
    }

    const segmentDataStart = offset + 2;
    const segmentEnd = offset + segLength;

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segLength < 7) {
        return { ok: false, code: "corrupt_image", message: "Invalid JPEG SOF segment." };
      }
      height = buf.readUInt16BE(segmentDataStart + 1);
      width = buf.readUInt16BE(segmentDataStart + 3);
    }

    // Strip APP1..APP15 (EXIF, XMP, IPTC, Adobe, etc.) and COM (0xFE) comments.
    // Keep APP0 (JFIF) and all decoding/frame/quantization/Huffman segments.
    const isMetadataMarker = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;

    if (marker === 0xda) {
      // Start of Scan: copy SOS header and entropy-coded scan data up to EOI
      sawSos = true;
      outParts.push(Buffer.from([0xff, marker]));
      outParts.push(buf.subarray(offset, segmentEnd));
      offset = segmentEnd;

      // Scan forward until EOI (FF D9) skipping stuffed 0xFF 0x00 and RST markers
      const scanStart = offset;
      while (offset < buf.length - 1) {
        if (buf[offset] === 0xff) {
          const next = buf[offset + 1];
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            offset += 2;
            continue;
          }
          if (next === 0xff) {
            offset += 1;
            continue;
          }
          if (next === 0xd9) {
            outParts.push(buf.subarray(scanStart, offset + 2));
            sawEoi = true;
            offset += 2;
            break;
          }
          // Another marker (e.g. progressive JPEG DHT/SOS): copy scan data up to marker and continue loop
          outParts.push(buf.subarray(scanStart, offset));
          break;
        }
        offset += 1;
      }
      if (sawEoi) break;
      continue;
    }

    if (!isMetadataMarker) {
      outParts.push(Buffer.from([0xff, marker]));
      outParts.push(buf.subarray(offset, segmentEnd));
    }

    offset = segmentEnd;
  }

  if (!sawSos || !sawEoi) {
    return { ok: false, code: "corrupt_image", message: "Incomplete JPEG image stream." };
  }

  const dimCheck = validateDimensions(width, height);
  if (!dimCheck.ok) return dimCheck;

  const cleanBytes = Buffer.concat(outParts);
  return {
    ok: true,
    contentType: "image/jpeg",
    ext: "jpg",
    width,
    height,
    bytes: cleanBytes,
  };
}

function processWebp(buf) {
  if (
    buf.length < 20 ||
    buf.subarray(0, 4).toString("ascii") !== "RIFF" ||
    buf.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    return { ok: false, code: "corrupt_image", message: "Invalid WebP file header." };
  }

  const riffDeclaredSize = buf.readUInt32LE(4);
  if (riffDeclaredSize < 12 || 8 + riffDeclaredSize > buf.length) {
    return { ok: false, code: "corrupt_image", message: "Truncated WebP RIFF container." };
  }

  const riffEnd = 8 + riffDeclaredSize;
  let offset = 12;
  let width = 0;
  let height = 0;
  let sawImageChunk = false;
  const keptChunks = [];

  while (offset + 8 <= riffEnd) {
    const fourCC = buf.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = buf.readUInt32LE(offset + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const dataStart = offset + 8;
    const chunkEnd = dataStart + paddedSize;

    if (dataStart + chunkSize > riffEnd) {
      return { ok: false, code: "corrupt_image", message: "Truncated WebP chunk." };
    }

    if (fourCC === "ANIM" || fourCC === "ANMF") {
      return {
        ok: false,
        code: "unsupported_image_format",
        message:
          "Animated WebP images are not supported. Please upload a static PNG, WebP, or JPEG.",
      };
    }

    // Strip EXIF and XMP metadata chunks
    if (fourCC === "EXIF" || fourCC === "XMP ") {
      offset = Math.min(chunkEnd, riffEnd);
      continue;
    }

    if (fourCC === "VP8 ") {
      if (chunkSize < 10) {
        return { ok: false, code: "corrupt_image", message: "Invalid VP8 WebP chunk." };
      }
      // Verify VP8 keyframe start code 0x9D 0x01 0x2A
      if (
        buf[dataStart + 3] !== 0x9d ||
        buf[dataStart + 4] !== 0x01 ||
        buf[dataStart + 5] !== 0x2a
      ) {
        return { ok: false, code: "corrupt_image", message: "Invalid VP8 keyframe header." };
      }
      if (!width || !height) {
        width = buf.readUInt16LE(dataStart + 6) & 0x3fff;
        height = buf.readUInt16LE(dataStart + 8) & 0x3fff;
      }
      sawImageChunk = true;
      keptChunks.push(buf.subarray(offset, Math.min(chunkEnd, riffEnd)));
    } else if (fourCC === "VP8L") {
      if (chunkSize < 5 || buf[dataStart] !== 0x2f) {
        return { ok: false, code: "corrupt_image", message: "Invalid VP8L lossless WebP chunk." };
      }
      if (!width || !height) {
        const b1 = buf[dataStart + 1];
        const b2 = buf[dataStart + 2];
        const b3 = buf[dataStart + 3];
        const b4 = buf[dataStart + 4];
        width = 1 + (((b2 & 0x3f) << 8) | b1);
        height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
      }
      sawImageChunk = true;
      keptChunks.push(buf.subarray(offset, Math.min(chunkEnd, riffEnd)));
    } else if (fourCC === "VP8X") {
      if (chunkSize < 10) {
        return { ok: false, code: "corrupt_image", message: "Invalid VP8X WebP chunk." };
      }
      const flags = buf[dataStart];
      if ((flags & 0x02) !== 0) {
        return {
          ok: false,
          code: "unsupported_image_format",
          message:
            "Animated WebP images are not supported. Please upload a static PNG, WebP, or JPEG.",
        };
      }
      width = 1 + (buf[dataStart + 4] | (buf[dataStart + 5] << 8) | (buf[dataStart + 6] << 16));
      height = 1 + (buf[dataStart + 7] | (buf[dataStart + 8] << 8) | (buf[dataStart + 9] << 16));
      // Clone VP8X chunk and clear EXIF (bit 3, 0x08) and XMP (bit 2, 0x04) flags
      const vp8xCopy = Buffer.from(buf.subarray(offset, Math.min(chunkEnd, riffEnd)));
      vp8xCopy[8] = flags & ~(0x08 | 0x04);
      keptChunks.push(vp8xCopy);
    } else {
      keptChunks.push(buf.subarray(offset, Math.min(chunkEnd, riffEnd)));
    }

    offset = Math.min(chunkEnd, riffEnd);
  }

  if (!sawImageChunk) {
    return { ok: false, code: "corrupt_image", message: "WebP file contains no image data." };
  }

  const dimCheck = validateDimensions(width, height);
  if (!dimCheck.ok) return dimCheck;

  const bodyBytes = Buffer.concat(keptChunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + bodyBytes.length, 4);
  header.write("WEBP", 8, "ascii");
  const cleanBytes = Buffer.concat([header, bodyBytes]);

  return {
    ok: true,
    contentType: "image/webp",
    ext: "webp",
    width,
    height,
    bytes: cleanBytes,
  };
}

/**
 * Validates an uploaded image buffer via magic bytes (PNG, static WebP, JPEG),
 * enforces size & resolution limits, strips EXIF/XMP/comment metadata,
 * and returns the sanitized bytes with SHA-256 and content-addressed storage key.
 * @param {Buffer | Uint8Array} rawBytes
 */
export function processUploadedImage(rawBytes) {
  const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);

  if (buf.length === 0) {
    return { ok: false, code: "empty_image", message: "Uploaded image file is empty." };
  }
  if (buf.length > MAX_MEDIA_IMAGE_BYTES) {
    return {
      ok: false,
      code: "image_too_large",
      message: `Image exceeds the ${Math.floor(MAX_MEDIA_IMAGE_BYTES / (1024 * 1024))} MiB maximum size limit.`,
    };
  }
  if (isSvgLikeBuffer(buf)) {
    return {
      ok: false,
      code: "unsupported_image_format",
      message: "SVG files are not permitted. Please upload a PNG, WebP, or JPEG image.",
    };
  }

  let processed = null;
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    processed = processPng(buf);
  } else if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) {
    processed = processJpeg(buf);
  } else if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    processed = processWebp(buf);
  } else {
    return {
      ok: false,
      code: "unsupported_image_format",
      message: "Unsupported image format. Only PNG, WebP, and JPEG static images are accepted.",
    };
  }

  if (!processed.ok) {
    return processed;
  }

  const sha256 = sha256Hex(processed.bytes);
  const storageKey = `media/${sha256}.${processed.ext}`;

  return {
    ok: true,
    contentType: processed.contentType,
    width: processed.width,
    height: processed.height,
    byteSize: processed.bytes.length,
    sha256,
    storageKey,
    bytes: processed.bytes,
  };
}
