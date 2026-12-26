import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { MAX_MEDIA_BYTES, processUploadedImage } from "../lib/media/image-processor.mjs";
import {
  MAX_SCREENSHOTS,
  buildPluginMediaUrl,
  normalizePluginMediaInput,
} from "../lib/media/manifest.mjs";
import { normalizeMetadataEditInput } from "../lib/submissions/metadata-edit.mjs";
import {
  loadPluginMedia,
  loadPluginMediaBlob,
  loadPluginMediaMap,
  resetMemoryMediaForTest,
  resetNeonMediaCacheForTest,
  savePluginMediaManifest,
  storeUploadedPluginMedia,
} from "../lib/storage/neon-store.mjs";
import {
  handleSubmissionsMediaGet,
  handleSubmissionsMediaUpload,
  handleSubmissionsMetadata,
} from "../lib/submissions/http.mjs";
import { SESSION_COOKIE_NAME, sealSession } from "../lib/auth/session.mjs";

const SESSION_SECRET = "test-plugin-media-session-secret-0123456789abcdef";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([len, typeBytes, data, crcBuf]);
}

function buildTestPng({ width = 64, height = 36, withExif = false, withText = false } = {}) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowLen = 1 + width * 3;
  const raw = Buffer.alloc(rowLen * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowLen] = 0;
    for (let x = 0; x < width; x++) {
      const idx = y * rowLen + 1 + x * 3;
      raw[idx] = 0x6a;
      raw[idx + 1] = 0x5a;
      raw[idx + 2] = 0xcd;
    }
  }
  const idat = zlib.deflateSync(raw);

  const chunks = [pngChunk("IHDR", ihdr)];
  if (withText) {
    chunks.push(pngChunk("tEXt", Buffer.from("Author\0SecretCameraGPS", "ascii")));
  }
  if (withExif) {
    chunks.push(pngChunk("eXIf", Buffer.from("Exif\0\0MM\0*\0\0\0\x08SECRET_EXIF", "latin1")));
  }
  chunks.push(pngChunk("IDAT", idat));
  chunks.push(pngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat([sig, ...chunks]);
}

function buildTestJpeg({ width = 120, height = 80, withExif = false } = {}) {
  const parts = [Buffer.from([0xff, 0xd8])]; // SOI
  if (withExif) {
    const exifPayload = Buffer.from("Exif\0\0GPS_LAT_SECRET_12345", "latin1");
    const app1Len = Buffer.alloc(2);
    app1Len.writeUInt16BE(exifPayload.length + 2, 0);
    parts.push(Buffer.from([0xff, 0xe1]), app1Len, exifPayload);

    const commentPayload = Buffer.from("PRIVATE_COMMENT_SECRET", "latin1");
    const comLen = Buffer.alloc(2);
    comLen.writeUInt16BE(commentPayload.length + 2, 0);
    parts.push(Buffer.from([0xff, 0xfe]), comLen, commentPayload);
  }
  // SOF0 marker (width & height)
  const sof0 = Buffer.from([
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01,
    0x01,
    0x11,
    0x00,
  ]);
  // Minimal SOS + EOI
  const sos = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9,
  ]);
  parts.push(sof0, sos);
  return Buffer.concat(parts);
}

function buildTestWebpVp8x({ width = 160, height = 90, withExif = false } = {}) {
  const vp8xPayload = Buffer.alloc(10);
  vp8xPayload[0] = withExif ? 0x08 | 0x04 : 0x00; // EXIF + XMP flags
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  vp8xPayload[4] = wMinus1 & 0xff;
  vp8xPayload[5] = (wMinus1 >> 8) & 0xff;
  vp8xPayload[6] = (wMinus1 >> 16) & 0xff;
  vp8xPayload[7] = hMinus1 & 0xff;
  vp8xPayload[8] = (hMinus1 >> 8) & 0xff;
  vp8xPayload[9] = (hMinus1 >> 16) & 0xff;

  function riffChunk(fourcc, data) {
    const hdr = Buffer.alloc(8);
    hdr.write(fourcc, 0, 4, "ascii");
    hdr.writeUInt32LE(data.length, 4);
    const pad = data.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
    return Buffer.concat([hdr, data, pad]);
  }

  const chunks = [riffChunk("VP8X", vp8xPayload)];
  // Minimal VP8L chunk payload
  const vp8lPayload = Buffer.from([0x2f, 0x00, 0x00, 0x00, 0x00, 0x00]);
  chunks.push(riffChunk("VP8L", vp8lPayload));
  if (withExif) {
    chunks.push(riffChunk("EXIF", Buffer.from("SECRET_WEBP_EXIF_DATA", "latin1")));
    chunks.push(riffChunk("XMP ", Buffer.from("<xmp>SECRET_XMP</xmp>", "latin1")));
  }

  const body = Buffer.concat([Buffer.from("WEBP", "ascii"), ...chunks]);
  const riffHdr = Buffer.alloc(8);
  riffHdr.write("RIFF", 0, 4, "ascii");
  riffHdr.writeUInt32LE(body.length, 4);
  return Buffer.concat([riffHdr, body]);
}

function makeSignedSessionHeader(user = { id: 4242, login: "alice", name: "Alice" }) {
  const cookieValue = sealSession(
    {
      githubId: user.id,
      login: user.login,
      name: user.name,
      avatarUrl: "https://avatars.githubusercontent.com/u/4242",
    },
    SESSION_SECRET,
  );
  return `${SESSION_COOKIE_NAME}=${cookieValue}`;
}

test("processUploadedImage validates PNG, strips tEXt/eXIf metadata, and extracts dimensions", () => {
  const pngWithMeta = buildTestPng({ width: 320, height: 180, withExif: true, withText: true });
  assert.ok(pngWithMeta.includes(Buffer.from("SecretCameraGPS")));
  assert.ok(pngWithMeta.includes(Buffer.from("SECRET_EXIF")));

  const result = processUploadedImage(pngWithMeta);
  assert.equal(result.ok, true);
  assert.equal(result.contentType, "image/png");
  assert.equal(result.width, 320);
  assert.equal(result.height, 180);
  assert.equal(result.sha256.length, 64);
  assert.equal(result.bytes.includes(Buffer.from("SecretCameraGPS")), false);
  assert.equal(result.bytes.includes(Buffer.from("SECRET_EXIF")), false);
});

test("processUploadedImage validates JPEG and strips EXIF APP1 and COM segments", () => {
  const jpegWithMeta = buildTestJpeg({ width: 640, height: 360, withExif: true });
  assert.ok(jpegWithMeta.includes(Buffer.from("GPS_LAT_SECRET_12345")));
  assert.ok(jpegWithMeta.includes(Buffer.from("PRIVATE_COMMENT_SECRET")));

  const result = processUploadedImage(jpegWithMeta);
  assert.equal(result.ok, true);
  assert.equal(result.contentType, "image/jpeg");
  assert.equal(result.width, 640);
  assert.equal(result.height, 360);
  assert.equal(result.bytes.includes(Buffer.from("GPS_LAT_SECRET_12345")), false);
  assert.equal(result.bytes.includes(Buffer.from("PRIVATE_COMMENT_SECRET")), false);
});

test("processUploadedImage validates WebP and strips EXIF/XMP chunks", () => {
  const webpWithMeta = buildTestWebpVp8x({ width: 800, height: 450, withExif: true });
  assert.ok(webpWithMeta.includes(Buffer.from("SECRET_WEBP_EXIF_DATA")));
  assert.ok(webpWithMeta.includes(Buffer.from("SECRET_XMP")));

  const result = processUploadedImage(webpWithMeta);
  assert.equal(result.ok, true);
  assert.equal(result.contentType, "image/webp");
  assert.equal(result.width, 800);
  assert.equal(result.height, 450);
  assert.equal(result.bytes.includes(Buffer.from("SECRET_WEBP_EXIF_DATA")), false);
  assert.equal(result.bytes.includes(Buffer.from("SECRET_XMP")), false);
});

test("processUploadedImage rejects SVG, GIF, oversized payloads, and out-of-bounds dimensions", () => {
  const svg = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  );
  const svgResult = processUploadedImage(svg);
  assert.equal(svgResult.ok, false);
  assert.equal(svgResult.code, "unsupported_media_type");

  const gif = Buffer.from("GIF89a\x10\x00\x10\x00\x00\x00\x00", "latin1");
  const gifResult = processUploadedImage(gif);
  assert.equal(gifResult.ok, false);
  assert.equal(gifResult.code, "unsupported_media_type");

  const oversized = Buffer.alloc(MAX_MEDIA_BYTES + 1);
  const oversizedResult = processUploadedImage(oversized);
  assert.equal(oversizedResult.ok, false);
  assert.equal(oversizedResult.code, "media_file_too_large");

  const tinyPng = buildTestPng({ width: 8, height: 8 });
  const tinyResult = processUploadedImage(tinyPng);
  assert.equal(tinyResult.ok, false);
  assert.equal(tinyResult.code, "invalid_media_dimensions");

  const hugePng = buildTestPng({ width: 5000, height: 100 });
  const hugeResult = processUploadedImage(hugePng);
  assert.equal(hugeResult.ok, false);
  assert.equal(hugeResult.code, "invalid_media_dimensions");
});

test("normalizePluginMediaInput enforces max 6 screenshots and unique mediaIds", () => {
  const id = (n) => `11111111-1111-4111-8111-11111111111${n}`;
  const valid = normalizePluginMediaInput({
    cover: { mediaId: id(0), altText: "  Main cover  " },
    screenshots: [1, 2, 3, 4, 5, 6].map((n) => ({ mediaId: id(n), altText: `Shot ${n}` })),
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.media.cover.altText, "Main cover");
  assert.equal(valid.media.screenshots.length, MAX_SCREENSHOTS);

  const tooMany = normalizePluginMediaInput({
    cover: null,
    screenshots: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ mediaId: id(n), altText: "" })),
  });
  assert.equal(tooMany.ok, false);

  const dup = normalizePluginMediaInput({
    cover: { mediaId: id(1), altText: "" },
    screenshots: [{ mediaId: id(1), altText: "" }],
  });
  assert.equal(dup.ok, false);
});

test("normalizeMetadataEditInput accepts media-only payloads without catalog text fields", () => {
  const res = normalizeMetadataEditInput({
    pluginId: "dev.turboism.sample",
    media: {
      cover: { mediaId: "11111111-1111-4111-8111-111111111111", altText: "Cover" },
      screenshots: [],
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.pluginId, "dev.turboism.sample");
  assert.equal(res.metadata.media.cover.mediaId, "11111111-1111-4111-8111-111111111111");
  assert.equal(res.metadata.author, undefined);
});

test("neon-store memory fallback handles upload, manifest save, reorder, pruning, and owner enforcement", async () => {
  resetMemoryMediaForTest();
  resetNeonMediaCacheForTest();

  const pngBytes = buildTestPng({ width: 128, height: 72 });
  const coverId = "11111111-1111-4111-8111-111111111110";
  const shot1Id = "11111111-1111-4111-8111-111111111111";
  const shot2Id = "11111111-1111-4111-8111-111111111112";
  const coverUp = await storeUploadedPluginMedia({
    mediaId: coverId,
    storageKey: `media/${coverId}.png`,
    ownerGithubId: 4242,
    contentType: "image/png",
    width: 128,
    height: 72,
    byteSize: pngBytes.length,
    sha256: "a".repeat(64),
    bytes: pngBytes,
    altText: "Cover image",
    env: {},
  });
  const shot1Up = await storeUploadedPluginMedia({
    mediaId: shot1Id,
    storageKey: `media/${shot1Id}.png`,
    ownerGithubId: 4242,
    contentType: "image/png",
    width: 128,
    height: 72,
    byteSize: pngBytes.length,
    sha256: "b".repeat(64),
    bytes: pngBytes,
    altText: "Shot 1",
    env: {},
  });
  const shot2Up = await storeUploadedPluginMedia({
    mediaId: shot2Id,
    storageKey: `media/${shot2Id}.png`,
    ownerGithubId: 4242,
    contentType: "image/png",
    width: 128,
    height: 72,
    byteSize: pngBytes.length,
    sha256: "c".repeat(64),
    bytes: pngBytes,
    altText: "Shot 2",
    env: {},
  });

  // Blob is immediately loadable
  const loadedBlob = await loadPluginMediaBlob(coverUp.mediaId, { env: {} });
  assert.ok(loadedBlob);
  assert.equal(loadedBlob.contentType, "image/png");
  assert.equal(loadedBlob.bytes.length, pngBytes.length);

  // Bind to plugin
  const savedResult = await savePluginMediaManifest({
    pluginId: "dev.turboism.media-test",
    ownerGithubId: 4242,
    media: {
      cover: { mediaId: coverUp.mediaId, altText: "Updated cover" },
      screenshots: [
        { mediaId: shot1Up.mediaId, altText: "First" },
        { mediaId: shot2Up.mediaId, altText: "Second" },
      ],
    },
    env: {},
  });
  assert.equal(savedResult.media.cover.mediaId, coverUp.mediaId);
  assert.equal(savedResult.media.cover.url, buildPluginMediaUrl(coverUp.mediaId));
  assert.equal(savedResult.media.cover.altText, "Updated cover");
  assert.deepEqual(
    savedResult.media.screenshots.map((s) => s.mediaId),
    [shot1Up.mediaId, shot2Up.mediaId],
  );

  // Load via map & single getter
  const mediaMap = await loadPluginMediaMap({ env: {} });
  assert.equal(mediaMap["dev.turboism.media-test"]?.cover?.mediaId, coverUp.mediaId);
  const single = await loadPluginMedia("dev.turboism.media-test", { env: {} });
  assert.equal(single.screenshots.length, 2);

  // Different owner cannot steal or mutate media
  await assert.rejects(
    () =>
      savePluginMediaManifest({
        pluginId: "dev.turboism.media-test",
        ownerGithubId: 9999,
        media: {
          cover: { mediaId: coverUp.mediaId, altText: "Hijack" },
          screenshots: [],
        },
        env: {},
      }),
    (err) => err?.code === "not_plugin_owner",
  );

  // Reorder and remove shot1 → shot1 blob should be pruned
  const updatedResult = await savePluginMediaManifest({
    pluginId: "dev.turboism.media-test",
    ownerGithubId: 4242,
    media: {
      cover: { mediaId: coverUp.mediaId, altText: "Updated cover" },
      screenshots: [{ mediaId: shot2Up.mediaId, altText: "Now first" }],
    },
    env: {},
  });
  assert.equal(updatedResult.media.screenshots.length, 1);
  assert.equal(updatedResult.media.screenshots[0].mediaId, shot2Up.mediaId);
  assert.equal(await loadPluginMediaBlob(shot1Up.mediaId, { env: {} }), null);
});

test("handleSubmissionsMediaUpload and handleSubmissionsMediaGet enforce auth and validate image bytes", async () => {
  resetMemoryMediaForTest();
  resetNeonMediaCacheForTest();
  const env = { AUTH_SESSION_SECRET: SESSION_SECRET };
  const originHeaders = { origin: "https://turboism.dev" };

  // Unauthenticated upload rejected with 401
  const unauthForm = new FormData();
  unauthForm.set("file", new Blob([buildTestPng()], { type: "image/png" }), "cover.png");
  const unauthRes = await handleSubmissionsMediaUpload(
    new Request("https://turboism.dev/plugins/api/submissions/media/upload", {
      method: "POST",
      headers: originHeaders,
      body: unauthForm,
    }),
    { env },
  );
  assert.equal(unauthRes.status, 401);

  const cookie = makeSignedSessionHeader({ id: 4242, login: "alice", name: "Alice" });

  // SVG upload rejected with 400
  const svgForm = new FormData();
  svgForm.set(
    "file",
    new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], { type: "image/svg+xml" }),
    "evil.svg",
  );
  const svgRes = await handleSubmissionsMediaUpload(
    new Request("https://turboism.dev/plugins/api/submissions/media/upload", {
      method: "POST",
      headers: { ...originHeaders, cookie },
      body: svgForm,
    }),
    { env },
  );
  assert.equal(svgRes.status, 400);

  // Valid PNG upload succeeds
  const pngForm = new FormData();
  pngForm.set(
    "file",
    new Blob([buildTestPng({ width: 200, height: 112, withExif: true })], { type: "image/png" }),
    "cover.png",
  );
  pngForm.set("altText", "Plugin preview");
  const okRes = await handleSubmissionsMediaUpload(
    new Request("https://turboism.dev/plugins/api/submissions/media/upload", {
      method: "POST",
      headers: { ...originHeaders, cookie },
      body: pngForm,
    }),
    { env },
  );
  assert.equal(okRes.status, 201);
  const okJson = await okRes.json();
  assert.equal(okJson.ok, true);
  assert.equal(okJson.media.contentType, "image/png");
  assert.equal(okJson.media.width, 200);
  assert.equal(okJson.media.height, 112);
  assert.equal(okJson.media.url, buildPluginMediaUrl(okJson.media.mediaId));

  // GET media returns empty manifest before binding
  const getRes = await handleSubmissionsMediaGet(
    new Request("https://turboism.dev/plugins/api/submissions/media?pluginId=dev.turboism.demo", {
      method: "GET",
      headers: { cookie },
    }),
    { env },
  );
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.ok, true);
  assert.equal(getJson.media.cover, null);
  assert.deepEqual(getJson.media.screenshots, []);
});

test("handleSubmissionsMetadata supports media-only updates and enforces plugin ownership", async () => {
  resetMemoryMediaForTest();
  resetNeonMediaCacheForTest();
  const env = { AUTH_SESSION_SECRET: SESSION_SECRET, ALLOW_DEV_MOCK_AUTH: "1" };
  const originHeaders = { origin: "https://turboism.dev" };
  const ownerCookie = makeSignedSessionHeader({
    id: 134304874,
    login: "Murasamesamauwu",
    name: "Murasamesamauwu",
  });
  const otherCookie = makeSignedSessionHeader({ id: 9999, login: "bob", name: "Bob" });

  // Upload a cover as plugin owner
  const pngForm = new FormData();
  pngForm.set(
    "file",
    new Blob([buildTestPng({ width: 256, height: 144 })], { type: "image/png" }),
    "cover.png",
  );
  const upRes = await handleSubmissionsMediaUpload(
    new Request("https://turboism.dev/plugins/api/submissions/media/upload", {
      method: "POST",
      headers: { ...originHeaders, cookie: ownerCookie },
      body: pngForm,
    }),
    { env },
  );
  assert.equal(upRes.status, 201);
  const { media: uploaded } = await upRes.json();

  // Media-only metadata update by owner succeeds without Catalog v2 re-signing
  const updateRes = await handleSubmissionsMetadata(
    new Request("https://turboism.dev/plugins/api/submissions/metadata", {
      method: "POST",
      headers: { ...originHeaders, cookie: ownerCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        pluginId: "local.physics-links",
        media: {
          cover: { mediaId: uploaded.mediaId, altText: "Physics links cover" },
          screenshots: [],
        },
      }),
    }),
    { env },
  );
  assert.equal(updateRes.status, 200);
  const updateJson = await updateRes.json();
  assert.equal(updateJson.ok, true);
  assert.equal(updateJson.changed, true);
  assert.equal(updateJson.media.cover.mediaId, uploaded.mediaId);
  assert.equal(updateJson.media.cover.altText, "Physics links cover");

  // Non-owner receives 403
  const forbiddenRes = await handleSubmissionsMetadata(
    new Request("https://turboism.dev/plugins/api/submissions/metadata", {
      method: "POST",
      headers: { ...originHeaders, cookie: otherCookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        pluginId: "local.physics-links",
        media: { cover: null, screenshots: [] },
      }),
    }),
    { env },
  );
  assert.equal(forbiddenRes.status, 403);
});
