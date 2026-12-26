import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { MAX_MEDIA_IMAGE_BYTES, processUploadedImage } from "../lib/media/image-processor.mjs";
import { MAX_SCREENSHOTS, normalizeMediaManifestInput } from "../lib/media/media-manifest.mjs";
import {
  loadPluginMedia,
  loadPluginMediaMap,
  resetMemoryMediaForTest,
  savePluginMediaManifest,
  stagePluginMediaUpload,
} from "../lib/storage/neon-store.mjs";
import {
  handleMediaServe,
  handleMediaUpload,
  handleSubmissionsMetadata,
} from "../lib/submissions/http.mjs";
import { sealSession, SESSION_COOKIE_NAME } from "../lib/auth/session.mjs";

const TEST_SESSION_SECRET = "test-media-session-secret-0123456789abcdef";
const TEST_ORIGIN = "https://turboism.dev";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createSyntheticPng(width, height, { includeExif = false } = {}) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rawScanline = Buffer.alloc(1 + width * 3, 0);
  const idatData = deflateSync(Buffer.concat(Array.from({ length: height }, () => rawScanline)));
  const chunks = [sig, makePngChunk("IHDR", ihdr)];
  if (includeExif) {
    chunks.push(makePngChunk("eXIf", Buffer.from("Exif\0\0SECRET_GPS_TAG")));
    chunks.push(makePngChunk("tEXt", Buffer.from("Author\0SecretCamera")));
  }
  chunks.push(makePngChunk("IDAT", idatData));
  chunks.push(makePngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

function createSyntheticJpeg(width, height, { includeExif = false } = {}) {
  const parts = [Buffer.from([0xff, 0xd8])];
  // APP0 JFIF
  const app0Data = Buffer.from("JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00", "binary");
  const app0Len = Buffer.alloc(2);
  app0Len.writeUInt16BE(app0Data.length + 2, 0);
  parts.push(Buffer.from([0xff, 0xe0]), app0Len, app0Data);

  if (includeExif) {
    const exifData = Buffer.from("Exif\0\0SECRET_EXIF_PAYLOAD");
    const exifLen = Buffer.alloc(2);
    exifLen.writeUInt16BE(exifData.length + 2, 0);
    parts.push(Buffer.from([0xff, 0xe1]), exifLen, exifData);

    const commentData = Buffer.from("SECRET_COMMENT");
    const commentLen = Buffer.alloc(2);
    commentLen.writeUInt16BE(commentData.length + 2, 0);
    parts.push(Buffer.from([0xff, 0xfe]), commentLen, commentData);
  }

  // SOF0
  const sofData = Buffer.alloc(15);
  sofData[0] = 8;
  sofData.writeUInt16BE(height, 1);
  sofData.writeUInt16BE(width, 3);
  sofData[5] = 3;
  const sofLen = Buffer.alloc(2);
  sofLen.writeUInt16BE(sofData.length + 2, 0);
  parts.push(Buffer.from([0xff, 0xc0]), sofLen, sofData);

  // SOS + dummy scan data + EOI
  const sosData = Buffer.from([0x01, 0x01, 0x00, 0x00, 0x3f, 0x00]);
  const sosLen = Buffer.alloc(2);
  sosLen.writeUInt16BE(sosData.length + 2, 0);
  parts.push(Buffer.from([0xff, 0xda]), sosLen, sosData, Buffer.from([0x12, 0x34, 0xff, 0xd9]));
  return Buffer.concat(parts);
}

function makeRiffChunk(fourCC, data) {
  const header = Buffer.alloc(8);
  header.write(fourCC, 0, "ascii");
  header.writeUInt32LE(data.length, 4);
  const pad = data.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
  return Buffer.concat([header, data, pad]);
}

function createSyntheticWebp(width, height, { includeExif = false, animated = false } = {}) {
  const vp8x = Buffer.alloc(10);
  let flags = 0;
  if (includeExif) flags |= 0x08 | 0x04; // EXIF + XMP
  if (animated) flags |= 0x02;
  vp8x[0] = flags;
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  vp8x[4] = wMinus1 & 0xff;
  vp8x[5] = (wMinus1 >> 8) & 0xff;
  vp8x[6] = (wMinus1 >> 16) & 0xff;
  vp8x[7] = hMinus1 & 0xff;
  vp8x[8] = (hMinus1 >> 8) & 0xff;
  vp8x[9] = (hMinus1 >> 16) & 0xff;

  // Minimal VP8L chunk with valid 0x2F signature
  const vp8l = Buffer.alloc(8);
  vp8l[0] = 0x2f;
  const chunks = [makeRiffChunk("VP8X", vp8x), makeRiffChunk("VP8L", vp8l)];
  if (includeExif) {
    chunks.push(makeRiffChunk("EXIF", Buffer.from("SECRET_WEBP_EXIF")));
    chunks.push(makeRiffChunk("XMP ", Buffer.from("<xmp>SECRET_XMP</xmp>")));
  }
  const body = Buffer.concat(chunks);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write("WEBP", 8, "ascii");
  return Buffer.concat([riff, body]);
}

function makeAuthedCookie(githubId = 4242, login = "aria-dev") {
  const token = sealSession(
    { githubId, login, name: "Aria Dev", avatarUrl: "https://example.com/a.png" },
    TEST_SESSION_SECRET,
  );
  return `${SESSION_COOKIE_NAME}=${token}`;
}

test("processUploadedImage validates PNG, extracts dimensions, and strips eXIf/tEXt chunks", () => {
  const pngWithExif = createSyntheticPng(320, 180, { includeExif: true });
  assert.ok(pngWithExif.includes(Buffer.from("SECRET_GPS_TAG")));

  const result = processUploadedImage(pngWithExif);
  assert.equal(result.ok, true);
  assert.equal(result.contentType, "image/png");
  assert.equal(result.width, 320);
  assert.equal(result.height, 180);
  assert.match(result.storageKey, /^media\/[a-f0-9]{64}\.png$/);
  assert.equal(result.bytes.includes(Buffer.from("SECRET_GPS_TAG")), false);
  assert.equal(result.bytes.includes(Buffer.from("SecretCamera")), false);
});

test("processUploadedImage validates JPEG, extracts dimensions, and strips APP1 EXIF & COM", () => {
  const jpegWithExif = createSyntheticJpeg(640, 360, { includeExif: true });
  assert.ok(jpegWithExif.includes(Buffer.from("SECRET_EXIF_PAYLOAD")));

  const result = processUploadedImage(jpegWithExif);
  assert.equal(result.ok, true);
  assert.equal(result.contentType, "image/jpeg");
  assert.equal(result.width, 640);
  assert.equal(result.height, 360);
  assert.equal(result.bytes.includes(Buffer.from("SECRET_EXIF_PAYLOAD")), false);
  assert.equal(result.bytes.includes(Buffer.from("SECRET_COMMENT")), false);
});

test("processUploadedImage validates static WebP, strips EXIF/XMP, and rejects animated WebP", () => {
  const webpWithExif = createSyntheticWebp(800, 450, { includeExif: true });
  const result = processUploadedImage(webpWithExif);
  assert.equal(result.ok, true);
  assert.equal(result.contentType, "image/webp");
  assert.equal(result.width, 800);
  assert.equal(result.height, 450);
  assert.equal(result.bytes.includes(Buffer.from("SECRET_WEBP_EXIF")), false);
  assert.equal(result.bytes.includes(Buffer.from("SECRET_XMP")), false);

  const animatedWebp = createSyntheticWebp(800, 450, { animated: true });
  const rejected = processUploadedImage(animatedWebp);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, "unsupported_image_format");
});

test("processUploadedImage rejects SVG, GIF, undersized, and oversized uploads", () => {
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  );
  assert.equal(processUploadedImage(svg).ok, false);

  const gif = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!");
  assert.equal(processUploadedImage(gif).ok, false);

  const tinyPng = createSyntheticPng(32, 32);
  const tinyRes = processUploadedImage(tinyPng);
  assert.equal(tinyRes.ok, false);
  assert.equal(tinyRes.code, "image_dimensions_too_small");

  const huge = Buffer.alloc(MAX_MEDIA_IMAGE_BYTES + 1, 0);
  const hugeRes = processUploadedImage(huge);
  assert.equal(hugeRes.ok, false);
  assert.equal(hugeRes.code, "image_too_large");
});

test("normalizeMediaManifestInput enforces 1 cover + max 6 distinct screenshots", () => {
  const ids = Array.from(
    { length: MAX_SCREENSHOTS + 1 },
    (_, i) => `med_${String(i).padStart(24, "a")}`,
  );
  const valid = normalizeMediaManifestInput({
    cover: { mediaId: ids[0], altText: "  Main   cover  " },
    screenshots: ids.slice(1).map((mediaId, idx) => ({ mediaId, altText: `Shot ${idx + 1}` })),
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.value.cover.altText, "Main cover");
  assert.equal(valid.value.screenshots.length, MAX_SCREENSHOTS);

  const tooMany = normalizeMediaManifestInput({
    cover: null,
    screenshots: ids.map((mediaId) => ({ mediaId })),
  });
  assert.equal(tooMany.ok, false);

  const duplicate = normalizeMediaManifestInput({
    cover: { mediaId: ids[0] },
    screenshots: [{ mediaId: ids[0] }],
  });
  assert.equal(duplicate.ok, false);
});

test("handleMediaUpload and handleMediaServe enforce auth, nosniff, immutable cache, and ETag", async () => {
  resetMemoryMediaForTest();
  const env = {
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    PUBLIC_APP_ORIGIN: TEST_ORIGIN,
    ALLOW_DEV_MOCK_AUTH: "1",
  };

  // Unauthenticated upload rejected
  const unauthForm = new FormData();
  unauthForm.append(
    "file",
    new Blob([createSyntheticPng(160, 90)], { type: "image/png" }),
    "c.png",
  );
  const unauthReq = new Request(`${TEST_ORIGIN}/plugins/api/media/upload`, {
    method: "POST",
    headers: { origin: TEST_ORIGIN },
    body: unauthForm,
  });
  const unauthRes = await handleMediaUpload(unauthReq, { env });
  assert.equal(unauthRes.status, 401);

  // Authenticated upload succeeds
  const pngBytes = createSyntheticPng(320, 180, { includeExif: true });
  const form = new FormData();
  form.append("file", new Blob([pngBytes], { type: "image/png" }), "cover.png");
  const uploadReq = new Request(`${TEST_ORIGIN}/plugins/api/media/upload`, {
    method: "POST",
    headers: {
      origin: TEST_ORIGIN,
      cookie: makeAuthedCookie(4242, "aria-dev"),
    },
    body: form,
  });
  const uploadRes = await handleMediaUpload(uploadReq, { env });
  assert.equal(uploadRes.status, 201);
  const uploadJson = await uploadRes.json();
  assert.equal(uploadJson.ok, true);
  assert.match(uploadJson.media.mediaId, /^med_[a-f0-9]{24}$/);
  assert.equal(uploadJson.media.url, `/plugins/api/media/${uploadJson.media.mediaId}`);

  // Serve uploaded image with strict headers
  const serveReq = new Request(`${TEST_ORIGIN}${uploadJson.media.url}`, { method: "GET" });
  const serveRes = await handleMediaServe(serveReq, uploadJson.media.mediaId, { env });
  assert.equal(serveRes.status, 200);
  assert.equal(serveRes.headers.get("content-type"), "image/png");
  assert.equal(serveRes.headers.get("x-content-type-options"), "nosniff");
  assert.equal(serveRes.headers.get("cache-control"), "public, max-age=31536000, immutable");
  const etag = serveRes.headers.get("etag");
  assert.ok(etag);
  const servedBytes = Buffer.from(await serveRes.arrayBuffer());
  assert.equal(servedBytes.includes(Buffer.from("SECRET_GPS_TAG")), false);

  // Conditional GET returns 304
  const notModReq = new Request(`${TEST_ORIGIN}${uploadJson.media.url}`, {
    method: "GET",
    headers: { "if-none-match": etag },
  });
  const notModRes = await handleMediaServe(notModReq, uploadJson.media.mediaId, { env });
  assert.equal(notModRes.status, 304);

  // Missing mediaId returns 404
  const missingRes = await handleMediaServe(
    new Request(`${TEST_ORIGIN}/plugins/api/media/med_000000000000000000000000`),
    "med_000000000000000000000000",
    { env },
  );
  assert.equal(missingRes.status, 404);
});

test("savePluginMediaManifest and handleSubmissionsMetadata persist ordered cover and screenshots", async () => {
  resetMemoryMediaForTest();
  const env = {
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    PUBLIC_APP_ORIGIN: TEST_ORIGIN,
    ALLOW_DEV_MOCK_AUTH: "1",
  };

  const pngA = processUploadedImage(createSyntheticPng(320, 180));
  const pngB = processUploadedImage(createSyntheticPng(400, 225));
  const pngC = processUploadedImage(createSyntheticPng(480, 270));
  assert.equal(pngA.ok && pngB.ok && pngC.ok, true);

  const stagedCover = await stagePluginMediaUpload({
    ownerGithubId: 4242,
    pluginId: "dev.aria.demo",
    ...pngA,
    env,
  });
  const stagedShot1 = await stagePluginMediaUpload({
    ownerGithubId: 4242,
    pluginId: "dev.aria.demo",
    ...pngB,
    env,
  });
  const stagedShot2 = await stagePluginMediaUpload({
    ownerGithubId: 4242,
    pluginId: "dev.aria.demo",
    ...pngC,
    env,
  });

  const saved = await savePluginMediaManifest({
    pluginId: "dev.aria.demo",
    ownerGithubId: 4242,
    requireOwnership: false,
    media: {
      cover: { mediaId: stagedCover.mediaId, altText: "Cover preview" },
      screenshots: [
        { mediaId: stagedShot1.mediaId, altText: "First screenshot" },
        { mediaId: stagedShot2.mediaId, altText: "Second screenshot" },
      ],
    },
    env,
  });
  assert.equal(saved.changed, true);
  assert.equal(saved.media.cover?.mediaId, stagedCover.mediaId);
  assert.equal(saved.media.screenshots.length, 2);
  assert.equal(saved.media.screenshots[0].sortOrder, 0);
  assert.equal(saved.media.screenshots[1].sortOrder, 1);

  const loaded = await loadPluginMedia("dev.aria.demo", { env });
  assert.equal(loaded.cover?.altText, "Cover preview");
  assert.deepEqual(
    loaded.screenshots.map((s) => s.mediaId),
    [stagedShot1.mediaId, stagedShot2.mediaId],
  );

  const mediaMap = await loadPluginMediaMap({ env });
  assert.equal(mediaMap["dev.aria.demo"]?.cover?.mediaId, stagedCover.mediaId);

  // Media-only metadata update via handleSubmissionsMetadata (reorder screenshots)
  const catalog = {
    format: "turboism-plugin-catalog",
    schemaVersion: 2,
    catalogVersion: 1,
    publishedAt: "2026-01-01T00:00:00Z",
    plugins: [
      {
        id: "dev.aria.demo",
        slug: "aria-demo",
        name: "Aria Demo",
        summary: "Demo plugin",
        localizations: {},
        trust: "reviewed-third-party",
        author: "Aria",
        license: "MIT",
        repository: "https://example.com/aria",
        support: "https://example.com/aria/issues",
        releases: [],
      },
    ],
  };
  const ownership = {
    claims: {
      "dev.aria.demo": {
        pluginId: "dev.aria.demo",
        slug: "aria-demo",
        ownerGithubId: 4242,
        ownerLogin: "aria-dev",
        repoId: 0,
        repository: "https://example.com/aria",
        claimedAt: "2026-01-01T00:00:00Z",
        hidden: false,
      },
    },
  };

  const reorderReq = new Request(`${TEST_ORIGIN}/plugins/api/submissions/metadata`, {
    method: "POST",
    headers: {
      origin: TEST_ORIGIN,
      "content-type": "application/json",
      cookie: makeAuthedCookie(4242, "aria-dev"),
    },
    body: JSON.stringify({
      pluginId: "dev.aria.demo",
      media: {
        cover: { mediaId: stagedCover.mediaId, altText: "Updated cover" },
        screenshots: [
          { mediaId: stagedShot2.mediaId, altText: "Second first" },
          { mediaId: stagedShot1.mediaId, altText: "First second" },
        ],
      },
    }),
  });
  const reorderRes = await handleSubmissionsMetadata(reorderReq, { env, catalog, ownership });
  assert.equal(reorderRes.status, 200);
  const reorderJson = await reorderRes.json();
  assert.equal(reorderJson.ok, true);
  assert.equal(reorderJson.changed, true);
  assert.equal(reorderJson.media.cover.altText, "Updated cover");
  assert.deepEqual(
    reorderJson.media.screenshots.map((s) => s.mediaId),
    [stagedShot2.mediaId, stagedShot1.mediaId],
  );

  // Non-owner cannot modify media for another publisher's plugin
  const forbiddenReq = new Request(`${TEST_ORIGIN}/plugins/api/submissions/metadata`, {
    method: "POST",
    headers: {
      origin: TEST_ORIGIN,
      "content-type": "application/json",
      cookie: makeAuthedCookie(9999, "intruder"),
    },
    body: JSON.stringify({
      pluginId: "dev.aria.demo",
      media: { cover: null, screenshots: [] },
    }),
  });
  const forbiddenRes = await handleSubmissionsMetadata(forbiddenReq, { env, catalog, ownership });
  assert.equal(forbiddenRes.status, 403);
});
