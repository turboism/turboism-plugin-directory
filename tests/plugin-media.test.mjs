import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { MAX_MEDIA_IMAGE_BYTES, processUploadedImage } from "../lib/media/image-processor.mjs";
import { MAX_SCREENSHOTS, normalizeMediaManifestInput } from "../lib/media/media-manifest.mjs";
import {
  loadPluginMedia,
  loadPluginMediaBlob,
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
import { deployPair, makeCatalog, makePlugin, makeRelease } from "./catalog-v2/fixtures.mjs";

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

function createMockNeonMediaSql(state, options = {}) {
  const latencyMs = options.latencyMs ?? 5;
  const supportTransaction = options.supportTransaction ?? true;
  const waves = [];
  const statements = [];

  const isInitStatement = (rawSql) => {
    const sql = String(rawSql).trim();
    return (
      sql.startsWith("CREATE TABLE") ||
      sql.startsWith("CREATE INDEX") ||
      sql.startsWith("CREATE UNIQUE INDEX") ||
      sql.startsWith("ALTER TABLE")
    );
  };

  const executeStatement = (rawSql, params = []) => {
    const sql = String(rawSql).trim();
    if (isInitStatement(sql)) {
      return [];
    }

    if (sql.startsWith("INSERT INTO plugin_visibility")) {
      for (let i = 0; i < params.length; i += 8) {
        const [pluginId, slug, ownerGithubId, ownerLogin, repoId, repository, claimedAt, hidden] =
          params.slice(i, i + 8);
        if (!state.visibility.has(pluginId)) {
          state.visibility.set(pluginId, {
            plugin_id: String(pluginId),
            slug: String(slug),
            owner_github_id: Number(ownerGithubId),
            owner_login: String(ownerLogin),
            repo_id: Number(repoId),
            repository: String(repository),
            claimed_at: String(claimedAt),
            hidden: hidden === true || hidden === "true",
          });
        }
      }
      return [];
    }

    if (sql.includes("FROM plugin_visibility")) {
      const row = state.visibility.get(String(params[0]));
      return row ? [{ ...row }] : [];
    }

    if (sql.startsWith("INSERT INTO catalog_snapshots")) {
      const [, generationId, catalogVersion, catalogJson, signatureJson] = params;
      const conditional = sql.includes(
        "WHERE catalog_snapshots.catalog_version < EXCLUDED.catalog_version",
      );
      if (
        !conditional ||
        !state.snapshot ||
        Number(state.snapshot.catalog_version) < Number(catalogVersion)
      ) {
        state.snapshot = {
          generation_id: String(generationId),
          catalog_version: Number(catalogVersion),
          catalog_json: String(catalogJson),
          signature_json: String(signatureJson),
          updated_at: "2026-12-28T10:00:00.000Z",
        };
      }
      return [];
    }

    if (sql.includes("FROM catalog_snapshots")) {
      return state.snapshot ? [{ ...state.snapshot }] : [];
    }

    if (sql.startsWith("INSERT INTO plugin_media_blobs")) {
      const [storageKey, contentType, byteSize, width, height, sha256, bytesB64, ownerGithubId] =
        params;
      if (!state.blobs.has(storageKey)) {
        state.blobs.set(storageKey, {
          storage_key: String(storageKey),
          content_type: String(contentType),
          byte_size: Number(byteSize),
          width: Number(width),
          height: Number(height),
          sha256: String(sha256),
          bytes_b64: String(bytesB64),
          owner_github_id: Number(ownerGithubId),
        });
      }
      return [];
    }

    if (sql.startsWith("INSERT INTO plugin_media_staging")) {
      const [mediaId, ownerGithubId, pluginId, contentType, width, height, sha256, storageKey] =
        params;
      if (!state.blobs.has(storageKey)) {
        throw new Error(`FK violation: missing plugin_media_blobs(${storageKey})`);
      }
      state.staging.set(String(mediaId), {
        media_id: String(mediaId),
        owner_github_id: Number(ownerGithubId),
        plugin_id: pluginId ?? null,
        content_type: String(contentType),
        width: Number(width),
        height: Number(height),
        sha256: String(sha256),
        storage_key: String(storageKey),
      });
      return [];
    }

    if (sql.includes("UNION ALL") && sql.includes("plugin_media_staging")) {
      const mediaId = String(params[0]);
      const ifNoneMatchSha256 =
        typeof params[1] === "string" && params[1].length > 0 ? params[1] : null;
      const candidates = [];
      for (const row of state.media) {
        if (row.media_id === mediaId) {
          candidates.push({ priority: 1, storage_key: row.storage_key });
        }
      }
      const staged = state.staging.get(mediaId);
      if (staged) {
        candidates.push({ priority: 2, storage_key: staged.storage_key });
      }
      candidates.sort((a, b) => a.priority - b.priority);
      if (candidates.length === 0) return [];
      const topCandidate = candidates[0];
      const top = state.blobs.get(topCandidate.storage_key);
      if (!top) return [];

      const hasConditionalSkip =
        sql.includes("CASE") && sql.includes("b.sha256 = $2") && sql.includes("THEN NULL");
      const shouldSkipEncode =
        hasConditionalSkip && ifNoneMatchSha256 !== null && top.sha256 === ifNoneMatchSha256;

      return [
        {
          content_type: top.content_type,
          byte_size: top.byte_size,
          width: top.width,
          height: top.height,
          sha256: top.sha256,
          bytes_b64: shouldSkipEncode ? null : top.bytes_b64,
        },
      ];
    }

    if (sql.includes("FROM plugin_media_staging")) {
      if (options.failStagedQuery) {
        throw new Error("Simulated plugin_media_staging read failure");
      }
      const ids = new Set(params[0] ?? []);
      const ownerGithubId = Number(params[1]);
      return [...state.staging.values()].filter(
        (row) => ids.has(row.media_id) && row.owner_github_id === ownerGithubId,
      );
    }

    if (sql.includes("FROM plugin_media") && sql.startsWith("SELECT")) {
      if (options.failExistingQuery) {
        throw new Error("Simulated plugin_media read failure");
      }
      const pluginId = String(params[0]);
      return state.media
        .filter((row) => row.plugin_id === pluginId)
        .sort(
          (a, b) => a.kind.localeCompare(b.kind) || Number(a.sort_order) - Number(b.sort_order),
        );
    }

    if (sql.startsWith("DELETE FROM plugin_media")) {
      const pluginId = String(params[0]);
      state.media = state.media.filter((row) => row.plugin_id !== pluginId);
      return [];
    }

    if (sql.startsWith("INSERT INTO plugin_media")) {
      const [
        mediaId,
        pluginId,
        kind,
        contentType,
        width,
        height,
        sha256,
        altText,
        storageKey,
        sortOrder,
      ] = params;
      state.media.push({
        media_id: String(mediaId),
        plugin_id: String(pluginId),
        kind: String(kind),
        content_type: String(contentType),
        width: Number(width),
        height: Number(height),
        sha256: String(sha256),
        alt_text: String(altText ?? ""),
        storage_key: String(storageKey),
        sort_order: Number(sortOrder) || 0,
      });
      return [];
    }

    if (sql.startsWith("INSERT INTO store_audit_log")) {
      state.auditLog.push({
        actorGithubId: Number(params[0]),
        action: String(params[1]),
        pluginId: String(params[2]),
        details: JSON.parse(String(params[3])),
      });
      return [];
    }

    throw new Error(`Unhandled SQL in mock Neon media client: ${sql}`);
  };

  let pendingWave = null;

  const flushPendingWave = () => {
    const wave = pendingWave;
    pendingWave = null;
    if (!wave) return;
    const finish = () => {
      for (const entry of wave.entries) {
        try {
          entry.resolve(entry.fn());
        } catch (err) {
          entry.reject(err);
        }
      }
    };
    if (latencyMs > 0) {
      setTimeout(finish, latencyMs);
    } else {
      finish();
    }
  };

  const trackDataCall = (kind, sqlList, fn, paramsList = []) => {
    const isInitOnly = sqlList.every(
      (s) =>
        isInitStatement(s) ||
        (kind === "transaction" &&
          sqlList.some((item) => isInitStatement(item)) &&
          (s.startsWith("INSERT INTO plugin_visibility") ||
            s.startsWith("INSERT INTO catalog_snapshots"))),
    );
    if (isInitOnly) {
      return Promise.resolve().then(fn);
    }

    if (!pendingWave) {
      const waveRecord = { waveIndex: waves.length + 1, calls: [] };
      waves.push(waveRecord);
      pendingWave = { record: waveRecord, entries: [] };
      setImmediate(flushPendingWave);
    }
    pendingWave.record.calls.push({ kind, sqls: sqlList, paramsList });
    for (const s of sqlList) statements.push(s);

    return new Promise((resolve, reject) => {
      pendingWave.entries.push({ fn, resolve, reject });
    });
  };

  const sqlImpl = {
    async query(rawSql, params = []) {
      const normalized = String(rawSql).trim();
      return trackDataCall("query", [normalized], () => executeStatement(normalized, params), [
        params,
      ]);
    },
  };

  if (supportTransaction) {
    sqlImpl.transaction = async (builder) => {
      const queued = [];
      const txn = {
        query(rawSql, params = []) {
          queued.push({ sql: String(rawSql).trim(), params });
          return queued.length - 1;
        },
      };
      builder(txn);
      return trackDataCall(
        "transaction",
        queued.map((q) => q.sql),
        () => queued.map((q) => executeStatement(q.sql, q.params)),
      );
    };
  }

  return {
    sqlImpl,
    waves,
    statements,
    resetTelemetry() {
      waves.length = 0;
      statements.length = 0;
    },
  };
}

function createSignedNeonFixture(pluginId = "dev.aria.neon", ownerGithubId = 4242) {
  const dir = mkdtempSync(path.join(tmpdir(), "turboism-neon-media-"));
  const catalog = makeCatalog({
    catalogVersion: 1,
    plugins: [
      makePlugin({
        id: pluginId,
        slug: "aria-neon",
        name: "Aria Neon",
        summary: "Initial Neon summary.",
        trust: "reviewed-third-party",
        author: "Aria",
        license: "MIT",
        repository: "https://github.com/aria-dev/aria-neon",
        support: "https://github.com/aria-dev/aria-neon/issues",
        releases: [makeRelease({ version: "1.0.0", channel: "stable", status: "active" })],
      }),
    ],
  });
  const deployed = deployPair(dir, { catalog, generationId: "00000001" });
  const ownershipPath = path.join(dir, "ownership.json");
  writeFileSync(
    ownershipPath,
    JSON.stringify({
      format: "turboism.plugin.ownership",
      schemaVersion: 1,
      claims: {
        [pluginId]: {
          slug: "aria-neon",
          ownerGithubId,
          ownerLogin: "aria-dev",
          repoId: 1001,
          repository: "https://github.com/aria-dev/aria-neon",
          claimedAt: "2026-10-01T12:00:00Z",
        },
      },
    }),
    "utf8",
  );
  const env = {
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    PUBLIC_APP_ORIGIN: TEST_ORIGIN,
    DATABASE_URL: "postgres://mock:mock@ep-media-test.neon.tech/neondb",
    PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: deployed.keys.privateKey,
    PLUGIN_CATALOG_SIGNING_KEY_ID: deployed.keyId,
  };
  const state = {
    visibility: new Map([
      [
        pluginId,
        {
          plugin_id: pluginId,
          slug: "aria-neon",
          owner_github_id: ownerGithubId,
          owner_login: "aria-dev",
          repo_id: 1001,
          repository: "https://github.com/aria-dev/aria-neon",
          claimed_at: "2026-10-01T12:00:00Z",
          hidden: false,
        },
      ],
    ]),
    snapshot: {
      generation_id: deployed.generationId,
      catalog_version: 1,
      catalog_json: deployed.catalogBytes.toString("utf8"),
      signature_json: deployed.sigBytes.toString("utf8"),
      updated_at: "2026-12-28T09:00:00.000Z",
    },
    blobs: new Map(),
    staging: new Map(),
    media: [],
    auditLog: [],
  };
  return {
    dir,
    trustedKeysFile: path.join(dir, "trusted-keys.json"),
    ownershipPath,
    env,
    state,
    cleanup() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("stagePluginMediaUpload batches blob and staging inserts in 1 transaction wave (and falls back without sql.transaction)", async () => {
  const fixture = createSignedNeonFixture();
  try {
    const mock = createMockNeonMediaSql(fixture.state, { latencyMs: 5 });
    const imgA = processUploadedImage(createSyntheticPng(320, 180));
    const imgB = processUploadedImage(createSyntheticPng(400, 225));
    assert.equal(imgA.ok && imgB.ok, true);

    // With pluginId: Wave 1 = plugin_visibility, Wave 2 = single transaction(blobs + staging)
    const stagedWithPlugin = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: "dev.aria.neon",
      ...imgA,
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });
    assert.match(stagedWithPlugin.mediaId, /^med_[a-f0-9]{24}$/);
    assert.equal(mock.waves.length, 2);
    assert.equal(mock.waves[0].calls.length, 1);
    assert.ok(mock.waves[0].calls[0].sqls[0].includes("FROM plugin_visibility"));
    assert.equal(mock.waves[1].calls.length, 1);
    assert.equal(mock.waves[1].calls[0].kind, "transaction");
    assert.equal(mock.waves[1].calls[0].sqls.length, 2);
    assert.ok(mock.waves[1].calls[0].sqls[0].startsWith("INSERT INTO plugin_media_blobs"));
    assert.ok(mock.waves[1].calls[0].sqls[1].startsWith("INSERT INTO plugin_media_staging"));

    // Without pluginId: 1 wave = single transaction(blobs + staging)
    mock.resetTelemetry();
    const stagedGlobal = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: null,
      ...imgB,
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });
    assert.match(stagedGlobal.mediaId, /^med_[a-f0-9]{24}$/);
    assert.equal(mock.waves.length, 1);
    assert.equal(mock.waves[0].calls[0].kind, "transaction");
    assert.equal(mock.waves[0].calls[0].sqls.length, 2);

    // Non-owner rejected in 1 wave without executing writes
    mock.resetTelemetry();
    await assert.rejects(
      () =>
        stagePluginMediaUpload({
          ownerGithubId: 9999,
          pluginId: "dev.aria.neon",
          ...imgA,
          env: fixture.env,
          sqlImpl: mock.sqlImpl,
        }),
      (err) => err?.code === "not_plugin_owner",
    );
    assert.equal(mock.waves.length, 1);
    assert.equal(
      mock.statements.some((s) => s.startsWith("INSERT INTO")),
      false,
    );

    // Fallback when sqlImpl does not implement sql.transaction
    const fallbackMock = createMockNeonMediaSql(fixture.state, {
      latencyMs: 5,
      supportTransaction: false,
    });
    const stagedFallback = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: null,
      ...imgA,
      env: fixture.env,
      sqlImpl: fallbackMock.sqlImpl,
    });
    assert.match(stagedFallback.mediaId, /^med_[a-f0-9]{24}$/);
    assert.equal(fallbackMock.waves.length, 2);
    assert.ok(fallbackMock.statements[0].startsWith("INSERT INTO plugin_media_blobs"));
    assert.ok(fallbackMock.statements[1].startsWith("INSERT INTO plugin_media_staging"));
  } finally {
    fixture.cleanup();
  }
});

test("loadPluginMediaBlob resolves staged preview and published priority in a single UNION ALL wave", async () => {
  const fixture = createSignedNeonFixture();
  try {
    const mock = createMockNeonMediaSql(fixture.state, { latencyMs: 5 });
    const stagedImg = processUploadedImage(createSyntheticPng(320, 180));
    const publishedImg = processUploadedImage(createSyntheticPng(640, 360));
    assert.equal(stagedImg.ok && publishedImg.ok, true);

    const staged = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: "dev.aria.neon",
      ...stagedImg,
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });

    // Staged-only preview: 1 wave, single UNION ALL query
    mock.resetTelemetry();
    const previewBlob = await loadPluginMediaBlob(staged.mediaId, {
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });
    assert.ok(previewBlob);
    assert.equal(previewBlob.width, 320);
    assert.equal(previewBlob.height, 180);
    assert.equal(mock.waves.length, 1);
    assert.equal(mock.waves[0].calls.length, 1);
    assert.ok(mock.waves[0].calls[0].sqls[0].includes("UNION ALL"));

    // When same mediaId exists in both plugin_media and plugin_media_staging, plugin_media wins
    fixture.state.blobs.set(publishedImg.storageKey, {
      storage_key: publishedImg.storageKey,
      content_type: publishedImg.contentType,
      byte_size: publishedImg.byteSize,
      width: publishedImg.width,
      height: publishedImg.height,
      sha256: publishedImg.sha256,
      bytes_b64: publishedImg.bytes.toString("base64"),
      owner_github_id: 4242,
    });
    fixture.state.media.push({
      media_id: staged.mediaId,
      plugin_id: "dev.aria.neon",
      kind: "cover",
      content_type: publishedImg.contentType,
      width: publishedImg.width,
      height: publishedImg.height,
      sha256: publishedImg.sha256,
      alt_text: "Published",
      storage_key: publishedImg.storageKey,
      sort_order: 0,
    });

    mock.resetTelemetry();
    const publishedOverStaged = await loadPluginMediaBlob(staged.mediaId, {
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });
    assert.ok(publishedOverStaged);
    assert.equal(publishedOverStaged.width, 640);
    assert.equal(publishedOverStaged.height, 360);
    assert.equal(publishedOverStaged.sha256, publishedImg.sha256);
    assert.equal(mock.waves.length, 1);

    // Missing mediaId returns null in 1 wave
    mock.resetTelemetry();
    const missing = await loadPluginMediaBlob("med_ffffffffffffffffffffffff", {
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });
    assert.equal(missing, null);
    assert.equal(mock.waves.length, 1);
  } finally {
    fixture.cleanup();
  }
});

test("savePluginMediaManifest parallelizes pre-reads into 2 waves and preserves ownership/priority semantics", async () => {
  const fixture = createSignedNeonFixture();
  try {
    const mock = createMockNeonMediaSql(fixture.state, { latencyMs: 5 });
    const coverImg = processUploadedImage(createSyntheticPng(320, 180));
    const shotImg = processUploadedImage(createSyntheticPng(400, 225));
    const otherPluginImg = processUploadedImage(createSyntheticPng(480, 270));
    assert.equal(coverImg.ok && shotImg.ok && otherPluginImg.ok, true);

    const stagedCover = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: "dev.aria.neon",
      ...coverImg,
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });
    const stagedShot = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: "dev.aria.neon",
      ...shotImg,
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });
    const stagedOther = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: "dev.other.plugin",
      ...otherPluginImg,
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });

    // Standalone savePluginMediaManifest: Wave 1 = 3 parallel reads, Wave 2 = 1 write transaction
    mock.resetTelemetry();
    const saved = await savePluginMediaManifest({
      pluginId: "dev.aria.neon",
      ownerGithubId: 4242,
      requireOwnership: true,
      media: {
        cover: { mediaId: stagedCover.mediaId, altText: "Cover" },
        screenshots: [{ mediaId: stagedShot.mediaId, altText: "Shot 1" }],
      },
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });
    assert.equal(saved.changed, true);
    assert.equal(saved.media.cover?.mediaId, stagedCover.mediaId);
    assert.equal(saved.media.screenshots.length, 1);
    assert.equal(mock.waves.length, 2);
    assert.equal(mock.waves[0].calls.length, 3);
    assert.equal(mock.waves[1].calls.length, 1);
    assert.equal(mock.waves[1].calls[0].kind, "transaction");

    // Cross-plugin staged media is rejected
    mock.resetTelemetry();
    await assert.rejects(
      () =>
        savePluginMediaManifest({
          pluginId: "dev.aria.neon",
          ownerGithubId: 4242,
          requireOwnership: true,
          media: {
            cover: { mediaId: stagedOther.mediaId, altText: "Cross-plugin" },
            screenshots: [],
          },
          env: fixture.env,
          sqlImpl: mock.sqlImpl,
        }),
      (err) => err?.code === "invalid_metadata_request",
    );
    assert.equal(mock.waves.length, 1);

    // Non-owner error takes precedence even when sibling read fails, and executes 0 writes
    const failingSiblingMock = createMockNeonMediaSql(fixture.state, {
      latencyMs: 5,
      failExistingQuery: true,
      failStagedQuery: true,
    });
    await assert.rejects(
      () =>
        savePluginMediaManifest({
          pluginId: "dev.aria.neon",
          ownerGithubId: 9999,
          requireOwnership: true,
          media: { cover: null, screenshots: [] },
          env: fixture.env,
          sqlImpl: failingSiblingMock.sqlImpl,
        }),
      (err) => err?.code === "not_plugin_owner",
    );
    assert.equal(failingSiblingMock.waves.length, 1);
    assert.equal(
      failingSiblingMock.statements.some(
        (s) => s.startsWith("DELETE FROM") || s.startsWith("INSERT INTO"),
      ),
      false,
    );

    // Unclaimed plugin returns PLUGIN_NOT_FOUND even if sibling reads fail
    await assert.rejects(
      () =>
        savePluginMediaManifest({
          pluginId: "dev.missing.plugin",
          ownerGithubId: 4242,
          requireOwnership: true,
          media: { cover: null, screenshots: [] },
          env: fixture.env,
          sqlImpl: failingSiblingMock.sqlImpl,
        }),
      (err) => err?.code === "plugin_not_found",
    );
  } finally {
    fixture.cleanup();
  }
});

test("handleSubmissionsMetadata Neon paths deduplicate ownership and parallelize media-only reads (40ms RTT)", async () => {
  const fixture = createSignedNeonFixture();
  try {
    const mock = createMockNeonMediaSql(fixture.state, { latencyMs: 40 });
    const img1 = processUploadedImage(createSyntheticPng(320, 180));
    const img2 = processUploadedImage(createSyntheticPng(400, 225));
    assert.equal(img1.ok && img2.ok, true);

    const staged1 = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: "dev.aria.neon",
      ...img1,
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });
    const staged2 = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: "dev.aria.neon",
      ...img2,
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });

    // 1) Combined metadata + media update: 4 waves, only 1 plugin_visibility query
    mock.resetTelemetry();
    const combinedStart = performance.now();
    const combinedReq = new Request(`${TEST_ORIGIN}/plugins/api/submissions/metadata`, {
      method: "POST",
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "application/json",
        cookie: makeAuthedCookie(4242, "aria-dev"),
      },
      body: JSON.stringify({
        pluginId: "dev.aria.neon",
        summaryOverrides: { en: "Updated Neon summary with cover." },
        media: {
          cover: { mediaId: staged1.mediaId, altText: "Combined cover" },
          screenshots: [],
        },
      }),
    });
    const combinedRes = await handleSubmissionsMetadata(combinedReq, {
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
      dir: fixture.dir,
      trustedKeysFile: fixture.trustedKeysFile,
      ownershipPath: fixture.ownershipPath,
    });
    const combinedElapsedMs = performance.now() - combinedStart;
    assert.equal(combinedRes.status, 200);
    const combinedJson = await combinedRes.json();
    assert.equal(combinedJson.ok, true);
    assert.equal(combinedJson.changed, true);
    assert.equal(combinedJson.metadata.summary, "Updated Neon summary with cover.");
    assert.equal(combinedJson.media.cover?.mediaId, staged1.mediaId);
    assert.equal(mock.waves.length, 4);
    const visibilityQueries = mock.statements.filter((s) => s.includes("FROM plugin_visibility"));
    assert.equal(visibilityQueries.length, 1);
    assert.ok(
      combinedElapsedMs < 240,
      `Expected combined update < 240ms at 40ms RTT (4 waves), got ${combinedElapsedMs.toFixed(1)}ms`,
    );

    // 2) Media-only update: 2 waves (savePluginMediaManifest pre-reads overlapped with loadNeonSignedCatalog)
    mock.resetTelemetry();
    const mediaOnlyStart = performance.now();
    const mediaOnlyReq = new Request(`${TEST_ORIGIN}/plugins/api/submissions/metadata`, {
      method: "POST",
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "application/json",
        cookie: makeAuthedCookie(4242, "aria-dev"),
      },
      body: JSON.stringify({
        pluginId: "dev.aria.neon",
        media: {
          cover: { mediaId: staged1.mediaId, altText: "Combined cover" },
          screenshots: [{ mediaId: staged2.mediaId, altText: "New screenshot" }],
        },
      }),
    });
    const mediaOnlyRes = await handleSubmissionsMetadata(mediaOnlyReq, {
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
      dir: fixture.dir,
      trustedKeysFile: fixture.trustedKeysFile,
      ownershipPath: fixture.ownershipPath,
    });
    const mediaOnlyElapsedMs = performance.now() - mediaOnlyStart;
    assert.equal(mediaOnlyRes.status, 200);
    const mediaOnlyJson = await mediaOnlyRes.json();
    assert.equal(mediaOnlyJson.ok, true);
    assert.equal(mediaOnlyJson.changed, true);
    assert.equal(mediaOnlyJson.signed, false);
    assert.equal(mediaOnlyJson.metadata.summary, "Updated Neon summary with cover.");
    assert.equal(mediaOnlyJson.media.screenshots.length, 1);
    assert.equal(mediaOnlyJson.media.screenshots[0].mediaId, staged2.mediaId);
    assert.equal(mock.waves.length, 2);
    assert.ok(
      mock.waves[0].calls.some((c) => c.sqls[0].includes("FROM catalog_snapshots")),
      "Expected catalog_snapshots read to overlap in wave 1",
    );
    assert.ok(
      mock.waves[0].calls.some((c) => c.sqls[0].includes("FROM plugin_visibility")),
      "Expected plugin_visibility read in wave 1",
    );
    assert.ok(
      mediaOnlyElapsedMs < 160,
      `Expected media-only update < 160ms at 40ms RTT (2 waves), got ${mediaOnlyElapsedMs.toFixed(1)}ms`,
    );

    // 3) Non-owner media-only update returns 403 in 1 wave and performs 0 writes
    mock.resetTelemetry();
    const forbiddenReq = new Request(`${TEST_ORIGIN}/plugins/api/submissions/metadata`, {
      method: "POST",
      headers: {
        origin: TEST_ORIGIN,
        "content-type": "application/json",
        cookie: makeAuthedCookie(9999, "intruder"),
      },
      body: JSON.stringify({
        pluginId: "dev.aria.neon",
        media: { cover: null, screenshots: [] },
      }),
    });
    const forbiddenRes = await handleSubmissionsMetadata(forbiddenReq, {
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
      dir: fixture.dir,
      trustedKeysFile: fixture.trustedKeysFile,
      ownershipPath: fixture.ownershipPath,
    });
    assert.equal(forbiddenRes.status, 403);
    assert.equal(mock.waves.length, 1);
    assert.equal(
      mock.statements.some((s) => s.startsWith("DELETE FROM") || s.startsWith("INSERT INTO")),
      false,
    );
  } finally {
    fixture.cleanup();
  }
});

const MEDIA_SERVE_HEADER_NAMES = [
  "etag",
  "content-type",
  "content-length",
  "cache-control",
  "x-content-type-options",
  "content-security-policy",
];

function pickMediaServeHeaders(response) {
  return Object.fromEntries(
    MEDIA_SERVE_HEADER_NAMES.map((name) => [name, response.headers.get(name)]),
  );
}

test("loadPluginMediaBlob pushes LIMIT 1 before blob join, encodes once, and short-circuits 304 in SQL mode", async () => {
  const fixture = createSignedNeonFixture();
  try {
    const mock = createMockNeonMediaSql(fixture.state, { latencyMs: 5 });
    const stagedImg = processUploadedImage(createSyntheticPng(320, 180));
    const publishedImg = processUploadedImage(createSyntheticPng(640, 360));
    assert.equal(stagedImg.ok && publishedImg.ok, true);

    const staged = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: "dev.aria.neon",
      ...stagedImg,
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });

    // Staged-only 304 short-circuit skips base64 payload and Buffer allocation
    mock.resetTelemetry();
    const staged304 = await loadPluginMediaBlob(staged.mediaId, {
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
      ifNoneMatchSha256: stagedImg.sha256,
    });
    assert.ok(staged304);
    assert.equal(staged304.notModified, true);
    assert.equal(staged304.bytes, null);
    assert.equal(staged304.byteSize, stagedImg.byteSize);
    assert.equal(staged304.sha256, stagedImg.sha256);
    assert.equal(mock.waves.length, 1);

    const executedSql = mock.waves[0].calls[0].sqls[0];
    const encodeOccurrences = executedSql.match(/encode\(b\.bytes,\s*'base64'\)/g) ?? [];
    assert.equal(
      encodeOccurrences.length,
      1,
      "Expected encode(b.bytes, 'base64') to appear exactly once in SQL",
    );
    const limitIndex = executedSql.indexOf("LIMIT 1");
    const joinIndex = executedSql.indexOf("INNER JOIN plugin_media_blobs");
    assert.ok(limitIndex > 0 && joinIndex > 0 && limitIndex < joinIndex);
    assert.ok(executedSql.includes("WHEN $2::text IS NOT NULL AND b.sha256 = $2 THEN NULL"));
    assert.deepEqual(mock.waves[0].calls[0].paramsList[0], [staged.mediaId, stagedImg.sha256]);

    // Add published row with same mediaId (simulating published asset still present in staging)
    fixture.state.blobs.set(publishedImg.storageKey, {
      storage_key: publishedImg.storageKey,
      content_type: publishedImg.contentType,
      byte_size: publishedImg.byteSize,
      width: publishedImg.width,
      height: publishedImg.height,
      sha256: publishedImg.sha256,
      bytes_b64: publishedImg.bytes.toString("base64"),
      owner_github_id: 4242,
    });
    fixture.state.media.push({
      media_id: staged.mediaId,
      plugin_id: "dev.aria.neon",
      kind: "cover",
      content_type: publishedImg.contentType,
      width: publishedImg.width,
      height: publishedImg.height,
      sha256: publishedImg.sha256,
      alt_text: "Published",
      storage_key: publishedImg.storageKey,
      sort_order: 0,
    });

    // Published 200 OK when If-None-Match does not match published sha256 (even if it matches stale staged sha256)
    mock.resetTelemetry();
    const published200 = await loadPluginMediaBlob(staged.mediaId, {
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
      ifNoneMatchSha256: stagedImg.sha256,
    });
    assert.ok(published200);
    assert.equal(published200.notModified, false);
    assert.ok(Buffer.isBuffer(published200.bytes));
    assert.deepEqual(published200.bytes, publishedImg.bytes);
    assert.equal(published200.sha256, publishedImg.sha256);
    assert.equal(mock.waves.length, 1);

    // Published 304 short-circuit in 1 wave without Buffer.from(..., "base64")
    mock.resetTelemetry();
    const origBufferFrom = Buffer.from;
    let base64DecodeCalls = 0;
    Buffer.from = function patchedBufferFrom(...args) {
      if (args[1] === "base64") base64DecodeCalls += 1;
      return origBufferFrom.apply(Buffer, args);
    };
    try {
      const published304 = await loadPluginMediaBlob(staged.mediaId, {
        env: fixture.env,
        sqlImpl: mock.sqlImpl,
        ifNoneMatchSha256: publishedImg.sha256,
      });
      assert.ok(published304);
      assert.equal(published304.notModified, true);
      assert.equal(published304.bytes, null);
      assert.equal(published304.byteSize, publishedImg.byteSize);
      assert.equal(base64DecodeCalls, 0);
      assert.equal(mock.waves.length, 1);
    } finally {
      Buffer.from = origBufferFrom;
    }
  } finally {
    fixture.cleanup();
  }
});

test("handleMediaServe supports 200/304 parity, ETag edge cases, and short-circuit in both Neon SQL and memory modes", async () => {
  const otherSha = "b".repeat(64);

  // 1) Memory mode: staged + published, 200/304 header parity, ETag formats, and 404
  resetMemoryMediaForTest();
  const memEnv = {
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    PUBLIC_APP_ORIGIN: TEST_ORIGIN,
    ALLOW_DEV_MOCK_AUTH: "1",
  };
  const memImg = processUploadedImage(createSyntheticPng(320, 180));
  assert.equal(memImg.ok, true);
  const memStaged = await stagePluginMediaUpload({
    ownerGithubId: 4242,
    pluginId: "dev.aria.demo",
    ...memImg,
    env: memEnv,
  });

  // Direct loadPluginMediaBlob memory short-circuit skips Buffer.from copy
  const origBufferFromMem = Buffer.from;
  let memBufferCopies = 0;
  Buffer.from = function patchedMemBufferFrom(...args) {
    memBufferCopies += 1;
    return origBufferFromMem.apply(Buffer, args);
  };
  try {
    const memHit = await loadPluginMediaBlob(memStaged.mediaId, {
      env: memEnv,
      ifNoneMatchSha256: memImg.sha256,
    });
    assert.ok(memHit);
    assert.equal(memHit.notModified, true);
    assert.equal(memHit.bytes, null);
    assert.equal(memHit.byteSize, memImg.byteSize);
    assert.equal(memBufferCopies, 0);
  } finally {
    Buffer.from = origBufferFromMem;
  }

  const mem200 = await handleMediaServe(
    new Request(`${TEST_ORIGIN}${memStaged.url}`, { method: "GET" }),
    memStaged.mediaId,
    { env: memEnv },
  );
  assert.equal(mem200.status, 200);
  const mem200Headers = pickMediaServeHeaders(mem200);
  assert.equal(mem200Headers.etag, `"${memImg.sha256}"`);
  assert.equal(mem200Headers["content-type"], "image/png");
  assert.equal(mem200Headers["content-length"], String(memImg.byteSize));
  assert.equal(mem200Headers["cache-control"], "public, max-age=31536000, immutable");
  assert.equal(mem200Headers["x-content-type-options"], "nosniff");
  assert.equal(mem200Headers["content-security-policy"], "default-src 'none'; sandbox");
  assert.deepEqual(Buffer.from(await mem200.arrayBuffer()), memImg.bytes);

  const etagVariants = [
    `"${memImg.sha256}"`,
    `W/"${memImg.sha256}"`,
    `"${memImg.sha256}", "${otherSha}"`,
    `"${otherSha}", "${memImg.sha256}"`,
    `"not-a-sha", W/"${memImg.sha256}"`,
    "*",
  ];
  for (const headerValue of etagVariants) {
    const res304 = await handleMediaServe(
      new Request(`${TEST_ORIGIN}${memStaged.url}`, {
        method: "GET",
        headers: { "if-none-match": headerValue },
      }),
      memStaged.mediaId,
      { env: memEnv },
    );
    assert.equal(res304.status, 304, `Expected 304 for If-None-Match: ${headerValue}`);
    assert.deepEqual(
      pickMediaServeHeaders(res304),
      mem200Headers,
      `Header mismatch for If-None-Match: ${headerValue}`,
    );
    assert.equal((await res304.arrayBuffer()).byteLength, 0);
  }

  // Non-matching and malformed (unquoted) If-None-Match return 200 OK
  for (const missHeader of [`"${otherSha}"`, memImg.sha256, `""`, "invalid"]) {
    const res200 = await handleMediaServe(
      new Request(`${TEST_ORIGIN}${memStaged.url}`, {
        method: "GET",
        headers: { "if-none-match": missHeader },
      }),
      memStaged.mediaId,
      { env: memEnv },
    );
    assert.equal(res200.status, 200, `Expected 200 for If-None-Match: ${missHeader}`);
    assert.deepEqual(pickMediaServeHeaders(res200), mem200Headers);
    assert.deepEqual(Buffer.from(await res200.arrayBuffer()), memImg.bytes);
  }

  // Missing and malformed mediaId return 404 media_not_found even with If-None-Match: *
  for (const badId of ["med_000000000000000000000000", "not-a-valid-media-id"]) {
    const res404 = await handleMediaServe(
      new Request(`${TEST_ORIGIN}/plugins/api/media/${badId}`, {
        method: "GET",
        headers: { "if-none-match": "*" },
      }),
      badId,
      { env: memEnv },
    );
    assert.equal(res404.status, 404);
    const body404 = await res404.json();
    assert.equal(body404.error?.code, "media_not_found");
  }

  // 2) Neon SQL mode: single wave for 200 and 304, identical 6 headers, no base64 decode on 304
  const fixture = createSignedNeonFixture();
  try {
    const mock = createMockNeonMediaSql(fixture.state, { latencyMs: 5 });
    const sqlImg = processUploadedImage(createSyntheticPng(400, 225));
    assert.equal(sqlImg.ok, true);
    const staged = await stagePluginMediaUpload({
      ownerGithubId: 4242,
      pluginId: "dev.aria.neon",
      ...sqlImg,
      env: fixture.env,
      sqlImpl: mock.sqlImpl,
    });

    mock.resetTelemetry();
    const sql200 = await handleMediaServe(
      new Request(`${TEST_ORIGIN}${staged.url}`, { method: "GET" }),
      staged.mediaId,
      { env: fixture.env, sqlImpl: mock.sqlImpl },
    );
    assert.equal(sql200.status, 200);
    assert.equal(mock.waves.length, 1);
    assert.deepEqual(mock.waves[0].calls[0].paramsList[0], [staged.mediaId, null]);
    const sql200Headers = pickMediaServeHeaders(sql200);
    assert.deepEqual(Buffer.from(await sql200.arrayBuffer()), sqlImg.bytes);

    mock.resetTelemetry();
    const sql304 = await handleMediaServe(
      new Request(`${TEST_ORIGIN}${staged.url}`, {
        method: "GET",
        headers: { "if-none-match": `W/"${sqlImg.sha256}"` },
      }),
      staged.mediaId,
      { env: fixture.env, sqlImpl: mock.sqlImpl },
    );
    assert.equal(sql304.status, 304);
    assert.equal(mock.waves.length, 1);
    assert.deepEqual(mock.waves[0].calls[0].paramsList[0], [staged.mediaId, sqlImg.sha256]);
    assert.deepEqual(pickMediaServeHeaders(sql304), sql200Headers);
    assert.equal((await sql304.arrayBuffer()).byteLength, 0);
  } finally {
    fixture.cleanup();
  }
});
