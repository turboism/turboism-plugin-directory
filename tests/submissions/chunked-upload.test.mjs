import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { sha256Hex } from "../../lib/catalog-v2/catalog.mjs";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import {
  buildDeterministicJarBytes,
  normalizeUploadedArchive,
} from "../../lib/submissions/archive-normalizer.mjs";
import { sealChunkReceipt, verifyChunkReceipt } from "../../lib/submissions/chunk-staging.mjs";
import {
  CHUNK_SESSION_STORAGE_KEY,
  CHUNK_UPLOAD_CONCURRENCY,
  EMPTY_SUBMIT_OVERRIDES_DRAFT,
  SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY,
  clearChunkSession,
  clearMemoryChunkSessionsForTest,
  clearSubmitOverridesDraft,
  filterAndCleanDirectoryEntryPath,
  isAbortError,
  isRetryableChunkUploadError,
  loadChunkSession,
  loadSubmitOverridesDraft,
  packDirectoryEntriesToZipBytes,
  readReceiptExpiryMs,
  saveChunkSessionReceipt,
  saveSubmitOverridesDraft,
  sha256HexBrowser,
  sliceBytesIntoChunks,
  toArrayBufferView,
  uploadChunksConcurrently,
} from "../../lib/submissions/client-chunk-packer.ts";
import {
  handleSubmissionsPreflight,
  handleSubmissionsSubmit,
  handleSubmissionsUploadChunk,
} from "../../lib/submissions/http.mjs";
import {
  DIRECTORY_HOSTED_REPO_ID,
  DIRECTORY_HOSTED_REPO_URL,
  OWNERSHIP_FORMAT,
  OWNERSHIP_SCHEMA_VERSION,
} from "../../lib/submissions/ownership.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "chunked-upload-test-session-secret-0123456789abcdef";
const TEST_USER = {
  githubId: 889002,
  login: "heavy-asset-creator",
  name: "Heavy Asset Creator",
  avatarUrl: "https://avatars.githubusercontent.com/u/889002",
};

function makeRsaKeyPair() {
  return generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

function buildMinimalClassBytes() {
  const cpEntries = [];
  const addEntry = (buf) => {
    cpEntries.push(buf);
    return cpEntries.length;
  };
  const addUtf8 = (text) => {
    const strBuf = Buffer.from(text, "utf8");
    const header = Buffer.alloc(3);
    header.writeUInt8(1, 0);
    header.writeUInt16BE(strBuf.byteLength, 1);
    return addEntry(Buffer.concat([header, strBuf]));
  };
  const addClass = (internalName) => {
    const nameIdx = addUtf8(internalName);
    const buf = Buffer.alloc(3);
    buf.writeUInt8(7, 0);
    buf.writeUInt16BE(nameIdx, 1);
    return addEntry(buf);
  };

  const thisClassIdx = addClass("com/heavy/atlas/HeavyAtlasPlugin");
  const superClassIdx = addClass("java/lang/Object");

  const header = Buffer.alloc(10);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(65, 6);
  header.writeUInt16BE(cpEntries.length + 1, 8);

  const body = Buffer.alloc(14);
  body.writeUInt16BE(0x0021, 0);
  body.writeUInt16BE(thisClassIdx, 2);
  body.writeUInt16BE(superClassIdx, 4);
  return Buffer.concat([header, ...cpEntries, body]);
}

function buildLargePluginArchiveZip() {
  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 4,
    id: "com.heavy.atlas-packer",
    name: "Heavy Atlas Packer",
    version: "2.1.0",
    description: "High-res atlas helper packaged with bundled LUT presets.",
    entrypoints: ["com.heavy.atlas.HeavyAtlasPlugin"],
    turboismApi: "[0.67.0,)",
    authors: [{ name: "HeavyStudio" }],
    license: "MIT",
    website: "https://atlas.example.com",
    resources: ["assets/atlas/"],
    i18n: {
      baseName: "assets/atlas/messages",
      locales: ["zh_Hans"],
    },
    dependencies: [],
    permissions: [],
    environment: { requiresCubism: false, ui: "swing" },
    lifecycle: { hotReload: true },
    category: "appearance",
    tags: ["atlas", "texture"],
  };

  // Embed a 5.2 MiB binary asset inside the JAR so total size exceeds Vercel's 4.5 MB single-request cap
  const largePresetBytes = randomBytes(5 * 1024 * 1024 + 200 * 1024);
  const innerJar = buildDeterministicJarBytes([
    { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\n\r\n" },
    { name: "META-INF/turboism/plugin.json", data: JSON.stringify(descriptor) },
    { name: "com/heavy/atlas/HeavyAtlasPlugin.class", data: buildMinimalClassBytes() },
    { name: "assets/atlas/lut-preset.bin", data: largePresetBytes },
    {
      name: "assets/atlas/messages.properties",
      data: "plugin.name=Heavy Atlas Packer\nplugin.description=High-res atlas helper packaged with bundled LUT presets.\n",
    },
    {
      name: "assets/atlas/messages_zh_Hans.properties",
      data: "plugin.name=重装贴图打包器\nplugin.description=内置高清 LUT 预设的贴图辅助插件。\n",
    },
  ]);

  return makeZip([
    { name: "heavy-atlas-folder/build/libs/heavy-atlas-packer-2.1.0.jar", data: innerJar },
    {
      name: "heavy-atlas-folder/README.md",
      data: "# Heavy Atlas Packer\n\nUploaded via 3 MiB stateless chunks!\n",
    },
  ]);
}

function makeBaseCatalog() {
  return {
    format: "turboism.plugin.catalog",
    schemaVersion: 2,
    catalogVersion: 1,
    publishedAt: "2026-10-01T00:00:00Z",
    plugins: [],
  };
}

function makeBaseOwnership() {
  return {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {},
  };
}

test("client-chunk-packer: filters .git/node_modules/OS junk and packs directory entries into a valid ZIP archive", async () => {
  assert.equal(filterAndCleanDirectoryEntryPath("my-plugin/.git/objects/pack/abc"), null);
  assert.equal(filterAndCleanDirectoryEntryPath("my-plugin/node_modules/foo/index.js"), null);
  assert.equal(filterAndCleanDirectoryEntryPath("my-plugin/build/tmp/compileJava/cache"), null);
  assert.equal(filterAndCleanDirectoryEntryPath("my-plugin/.DS_Store"), null);
  assert.equal(
    filterAndCleanDirectoryEntryPath("my-plugin/build/libs/my-plugin-1.0.0.jar"),
    "my-plugin/build/libs/my-plugin-1.0.0.jar",
  );

  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 4,
    id: "com.heavy.folder-test",
    name: "Folder Pack Test",
    version: "1.0.0",
    description: "Packed locally in browser.",
    entrypoints: ["com.heavy.atlas.HeavyAtlasPlugin"],
    turboismApi: "[0.67.0,)",
    authors: [{ name: "HeavyStudio" }],
    license: "MIT",
    dependencies: [],
    permissions: [],
    environment: { requiresCubism: false },
    category: "development",
    tags: ["test"],
  };

  const makeFile = (content, name) =>
    new File([Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8")], name);

  const packed = await packDirectoryEntriesToZipBytes([
    {
      file: makeFile("ignored git pack", "pack"),
      relativePath: "folder-drop/.git/objects/pack",
    },
    {
      file: makeFile(JSON.stringify(descriptor), "plugin.json"),
      relativePath: "folder-drop/META-INF/turboism/plugin.json",
    },
    {
      file: makeFile(buildMinimalClassBytes(), "HeavyAtlasPlugin.class"),
      relativePath: "folder-drop/com/heavy/atlas/HeavyAtlasPlugin.class",
    },
  ]);

  assert.equal(packed.includedCount, 2);
  const normalized = await normalizeUploadedArchive({
    bytes: Buffer.from(packed.zipBytes),
    fileName: "folder-drop.zip",
  });
  assert.equal(normalized.ok, true);
  assert.equal(normalized.descriptor.id, "com.heavy.folder-test");
});

test("chunk-staging: seals and verifies HMAC chunk receipts and rejects cross-user or tampered tokens", () => {
  const token = sealChunkReceipt(
    {
      githubId: 1001,
      uploadId: "up_test_12345678",
      chunkIndex: 0,
      totalChunks: 2,
      chunkSize: 1024,
      chunkSha256: "a".repeat(64),
      blobSha: "b".repeat(40),
    },
    TEST_SESSION_SECRET,
    { nowMs: 1_700_000_000_000 },
  );

  const okCheck = verifyChunkReceipt(token, TEST_SESSION_SECRET, { nowMs: 1_700_000_100_000 });
  assert.equal(okCheck.ok, true);
  assert.equal(okCheck.receipt.githubId, 1001);

  const wrongSecret = verifyChunkReceipt(token, "wrong-secret", { nowMs: 1_700_000_100_000 });
  assert.equal(wrongSecret.ok, false);

  const expired = verifyChunkReceipt(token, TEST_SESSION_SECRET, { nowMs: 1_700_005_000_000 });
  assert.equal(expired.ok, false);
});

test("end-to-end multi-request >5 MiB chunked upload: stages 3 MiB Git Blobs, reassembles on preflight, and reuses receipts on submit without re-uploading", async () => {
  const { privateKey } = makeRsaKeyPair();
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    GITHUB_OAUTH_CLIENT_ID: "Iv23chunkedclientid",
    GITHUB_OAUTH_CLIENT_SECRET: "oauth-secret",
    GITHUB_SUBMISSION_APP_ID: "98765",
    GITHUB_SUBMISSION_INSTALLATION_ID: "54321",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
    GITHUB_DIRECTORY_REPO: "turboism/turboism-plugin-directory",
    GITHUB_DIRECTORY_BASE_BRANCH: "main",
  };
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);

  const archiveBytes = buildLargePluginArchiveZip();
  assert.ok(
    archiveBytes.byteLength > 5 * 1024 * 1024,
    "Archive must exceed Vercel 4.5 MB single-request limit",
  );

  const TWO_MIB = 2 * 1024 * 1024;
  const slices = sliceBytesIntoChunks(new Uint8Array(archiveBytes), TWO_MIB);
  assert.equal(slices.length, 3);

  // Simulated GitHub Git Blob store (verifying stateless cross-instance persistence)
  const githubBlobs = new Map();
  let uploadedReleaseJar = null;
  let committedManifest = null;

  const mockGitHubFetch = async (rawUrl, init = {}) => {
    const url = String(rawUrl);
    const method = (init.method ?? "GET").toUpperCase();

    if (
      url === "https://api.github.com/app/installations/54321/access_tokens" &&
      method === "POST"
    ) {
      return new Response(JSON.stringify({ token: "ghs_chunk_tok" }), { status: 201 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/git/blobs" &&
      method === "POST"
    ) {
      const parsed = JSON.parse(init.body);
      assert.equal(parsed.encoding, "base64");
      const rawBuf = Buffer.from(parsed.content, "base64");
      const blobSha = createHash("sha1").update(rawBuf).digest("hex");
      githubBlobs.set(blobSha, rawBuf);
      return new Response(JSON.stringify({ sha: blobSha }), { status: 201 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/git/blobs/",
      ) &&
      method === "GET"
    ) {
      const sha = url.split("/").pop();
      const stored = githubBlobs.get(sha);
      if (!stored) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(stored, {
        status: 200,
        headers: { "Content-Type": "application/octet-stream" },
      });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls?state=open",
      )
    ) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/issues?state=open",
      )
    ) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory" &&
      method === "GET"
    ) {
      return new Response(
        JSON.stringify({
          id: DIRECTORY_HOSTED_REPO_ID,
          full_name: "turboism/turboism-plugin-directory",
        }),
        { status: 200 },
      );
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/git/ref/heads/main"
    ) {
      return new Response(JSON.stringify({ object: { sha: "f".repeat(40) } }), { status: 200 });
    }
    if (
      url ===
        "https://api.github.com/repos/turboism/turboism-plugin-directory/releases/tags/third-party-heavy-asset-creator-atlas-packer-v2.1.0" &&
      method === "GET"
    ) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/releases" &&
      method === "POST"
    ) {
      const body = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          id: 955,
          tag_name: body.tag_name,
          published_at: "2026-12-21T04:00:00Z",
          upload_url:
            "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/955/assets{?name,label}",
          assets: [],
        }),
        { status: 201 },
      );
    }
    if (
      url.startsWith(
        "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/955/assets?name=",
      )
    ) {
      const assetName = new URL(url).searchParams.get("name");
      uploadedReleaseJar = Buffer.from(init.body);
      return new Response(
        JSON.stringify({
          id: 956,
          name: assetName,
          size: uploadedReleaseJar.byteLength,
          browser_download_url: `${DIRECTORY_HOSTED_REPO_URL}/releases/download/third-party-heavy-asset-creator-atlas-packer-v2.1.0/${assetName}`,
        }),
        { status: 201 },
      );
    }
    if (
      url ===
      "https://api.github.com/repos/turboism/turboism-plugin-directory/git/ref/tags/third-party-heavy-asset-creator-atlas-packer-v2.1.0"
    ) {
      return new Response(JSON.stringify({ object: { type: "commit", sha: "f".repeat(40) } }), {
        status: 200,
      });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/git/ref/heads/submission/",
      )
    ) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/git/refs" &&
      method === "POST"
    ) {
      return new Response(
        JSON.stringify({ ref: "refs/heads/submission/heavy-asset-creator-atlas-packer-v2.1.0" }),
        { status: 201 },
      );
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/contents/catalog/v2/submissions/",
      ) &&
      method === "GET"
    ) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/contents/catalog/v2/submissions/",
      ) &&
      method === "PUT"
    ) {
      const putPayload = JSON.parse(init.body);
      committedManifest = JSON.parse(Buffer.from(putPayload.content, "base64").toString("utf8"));
      return new Response(JSON.stringify({ content: { path: url } }), { status: 201 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls" &&
      method === "POST"
    ) {
      return new Response(
        JSON.stringify({ number: 88, html_url: `${DIRECTORY_HOSTED_REPO_URL}/pull/88` }),
        { status: 201 },
      );
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/issues/88/labels" &&
      method === "POST"
    ) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls/88/merge" &&
      method === "PUT"
    ) {
      return new Response(JSON.stringify({ sha: "f".repeat(40), merged: true }), { status: 200 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/git/refs/heads/submission/",
      ) &&
      method === "DELETE"
    ) {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unhandled mock fetch ${method} ${url}`);
  };

  // Phase 1: Upload 3 binary chunks (each <= 2 MiB) across independent requests
  const uploadId = "up_e2e_heavy_atlas_01";
  const receipts = [];
  for (let i = 0; i < slices.length; i += 1) {
    const sliceBuf = Buffer.from(slices[i]);
    const chunkSha = sha256Hex(sliceBuf);
    const chunkRes = await handleSubmissionsUploadChunk(
      new Request(
        `${PUBLIC_ORIGIN}/plugins/api/submissions/upload-chunk?uploadId=${uploadId}&chunkIndex=${i}&totalChunks=${slices.length}&sha256=${chunkSha}`,
        {
          method: "POST",
          headers: {
            origin: PUBLIC_ORIGIN,
            cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
            "content-type": "application/octet-stream",
          },
          body: sliceBuf,
        },
      ),
      { env, fetchImpl: mockGitHubFetch },
    );
    assert.equal(chunkRes.status, 200);
    const chunkJson = await chunkRes.json();
    assert.equal(chunkJson.ok, true);
    assert.equal(typeof chunkJson.receipt, "string");
    receipts.push(chunkJson.receipt);
  }
  assert.equal(githubBlobs.size, 3);

  const chunkedUpload = {
    fileName: "heavy-atlas-folder.zip",
    totalSize: archiveBytes.byteLength,
    totalSha256: sha256Hex(archiveBytes),
    receipts,
  };

  // Phase 2: Lightweight JSON preflight (< 2 KB request body!) reassembles the 5.2 MiB archive & runs bytecode scan
  const preflightBody = JSON.stringify({
    slug: "atlas-packer",
    category: "workflow",
    tags: ["lut", "hd-atlas"],
    authorOverride: "重装贴图工坊",
    homepageUrl: "https://atlas.example.com/docs",
    chunkedUpload,
  });
  assert.ok(Buffer.byteLength(preflightBody) < 4096, "Preflight request body stays tiny (< 4 KiB)");

  const preflightRes = await handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: preflightBody,
    }),
    {
      env,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
      fetchImpl: mockGitHubFetch,
    },
  );
  const preflightJson = await preflightRes.json();
  assert.equal(preflightRes.status, 200, JSON.stringify(preflightJson));
  assert.equal(preflightJson.ok, true);
  assert.equal(preflightJson.preview.card.id, "com.heavy.atlas-packer");
  assert.equal(preflightJson.preview.card.author, "重装贴图工坊");
  assert.equal(preflightJson.preview.packageNormalization.mode, "unwrapped-nested-jar");
  assert.ok(preflightJson.preview.packageNormalization.size > 5 * 1024 * 1024);

  // Phase 3: Lightweight JSON submit reuses the exact same `chunkedUpload` receipts (zero re-upload!)
  const blobsBeforeSubmit = githubBlobs.size;
  const submitRes = await handleSubmissionsSubmit(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/submit`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: preflightBody,
    }),
    {
      env,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
      fetchImpl: mockGitHubFetch,
    },
  );
  assert.equal(submitRes.status, 201);
  const submitJson = await submitRes.json();
  assert.equal(submitJson.ok, true);
  assert.equal(submitJson.pr.prNumber, 88);
  assert.equal(submitJson.pr.action, "merged");
  assert.equal(committedManifest.plugin.slug, "heavy-asset-creator-atlas-packer");
  assert.equal(committedManifest.release.category, "workflow");
  assert.deepEqual(committedManifest.release.tags, ["lut", "hd-atlas"]);
  assert.equal(
    githubBlobs.size,
    blobsBeforeSubmit,
    "Submit must reuse staged chunk blobs without creating new blobs",
  );
  assert.ok(uploadedReleaseJar && uploadedReleaseJar.byteLength > 5 * 1024 * 1024);
  assert.equal(committedManifest.release.artifact.sha256, sha256Hex(uploadedReleaseJar));
});

test("uploadChunksConcurrently: enforces bounded 4-way concurrency and never exceeds limit", async () => {
  assert.equal(CHUNK_UPLOAD_CONCURRENCY, 4);
  const payload = randomBytes(12 * 1024);
  const slices = sliceBytesIntoChunks(new Uint8Array(payload), 1024);
  assert.equal(slices.length, 12);

  let inFlight = 0;
  let maxInFlight = 0;

  const receipts = await uploadChunksConcurrently({
    slices,
    concurrency: CHUNK_UPLOAD_CONCURRENCY,
    uploadChunk: async ({ chunkIndex }) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 25));
      inFlight -= 1;
      return `receipt-${chunkIndex}`;
    },
  });

  assert.equal(inFlight, 0);
  assert.equal(maxInFlight, 4, "Worker pool must run 4 chunks concurrently without exceeding 4");
  assert.deepEqual(
    receipts,
    Array.from({ length: 12 }, (_, i) => `receipt-${i}`),
  );
});

test("uploadChunksConcurrently: preserves 0..totalChunks-1 receipt ordering and monotonic progress under out-of-order responses", async () => {
  const payload = randomBytes(8 * 1024);
  const slices = sliceBytesIntoChunks(new Uint8Array(payload), 1024);
  assert.equal(slices.length, 8);

  // Reverse delays so later chunks complete before earlier chunks
  const delaysMs = [90, 70, 50, 10, 80, 60, 40, 5];
  const completionOrder = [];
  const progressEvents = [];

  const receipts = await uploadChunksConcurrently({
    slices,
    concurrency: CHUNK_UPLOAD_CONCURRENCY,
    uploadChunk: async ({ slice, chunkIndex, totalChunks }) => {
      assert.equal(totalChunks, 8);
      await new Promise((resolve) => setTimeout(resolve, delaysMs[chunkIndex]));
      completionOrder.push(chunkIndex);
      const digest = await sha256HexBrowser(slice);
      return `rcpt:${chunkIndex}:${digest.slice(0, 8)}`;
    },
    onChunkComplete: (completed, total) => {
      progressEvents.push({ completed, total });
    },
  });

  assert.notDeepEqual(
    completionOrder,
    [0, 1, 2, 3, 4, 5, 6, 7],
    "Responses should complete out of order",
  );

  // Receipts must remain strictly ordered 0..7
  for (let i = 0; i < slices.length; i += 1) {
    const expectedDigest = sha256Hex(Buffer.from(slices[i])).slice(0, 8);
    assert.equal(receipts[i], `rcpt:${i}:${expectedDigest}`);
  }

  // Progress counter must be strictly monotonic 1..8
  assert.deepEqual(
    progressEvents,
    Array.from({ length: 8 }, (_, idx) => ({ completed: idx + 1, total: 8 })),
  );
});

test("uploadChunksConcurrently: aborts all in-flight requests immediately on first failure and surfaces original error", async () => {
  const payload = randomBytes(12 * 1024);
  const slices = sliceBytesIntoChunks(new Uint8Array(payload), 1024);

  const startedIndices = [];
  const abortedIndices = [];
  let completedAfterFailure = 0;

  const expectedError = Object.assign(new Error("Chunk digest mismatch"), {
    apiCode: "chunk_sha_mismatch",
  });

  await assert.rejects(
    () =>
      uploadChunksConcurrently({
        slices,
        concurrency: CHUNK_UPLOAD_CONCURRENCY,
        uploadChunk: ({ chunkIndex, signal }) => {
          startedIndices.push(chunkIndex);
          return new Promise((resolve, reject) => {
            if (signal.aborted) {
              abortedIndices.push(chunkIndex);
              reject(new DOMException("Aborted", "AbortError"));
              return;
            }
            const onAbort = () => {
              abortedIndices.push(chunkIndex);
              reject(new DOMException("Aborted", "AbortError"));
            };
            signal.addEventListener("abort", onAbort, { once: true });

            if (chunkIndex === 1) {
              setTimeout(() => {
                signal.removeEventListener("abort", onAbort);
                reject(expectedError);
              }, 20);
            } else {
              const timer = setTimeout(() => {
                signal.removeEventListener("abort", onAbort);
                completedAfterFailure += 1;
                resolve(`receipt-${chunkIndex}`);
              }, 500);
              signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
            }
          });
        },
      }),
    (err) => {
      assert.equal(err, expectedError);
      assert.equal(err.apiCode, "chunk_sha_mismatch");
      return true;
    },
  );

  // Only the initial 4 workers should have started; chunks 4..11 must never be dispatched
  assert.deepEqual(
    [...startedIndices].sort((a, b) => a - b),
    [0, 1, 2, 3],
  );
  // The other 3 in-flight chunks (0, 2, 3) must all have received the abort signal
  assert.deepEqual(
    [...abortedIndices].sort((a, b) => a - b),
    [0, 2, 3],
  );
  assert.equal(completedAfterFailure, 0);
});

test("sha256HexBrowser: hashes subarray slices accurately without copying ArrayBuffer-backed views", async () => {
  const backing = new Uint8Array(randomBytes(64 * 1024));
  const slice = backing.subarray(10_000, 42_000);
  assert.equal(slice.byteOffset, 10_000);
  assert.equal(slice.byteLength, 32_000);

  // toArrayBufferView returns the exact same view without allocating a copy
  const safeView = toArrayBufferView(slice);
  assert.equal(safeView, slice);
  assert.equal(safeView.buffer, backing.buffer);

  // Spy on crypto.subtle.digest to verify zero-copy pass-through
  const originalDigest = crypto.subtle.digest.bind(crypto.subtle);
  const capturedInputs = [];
  crypto.subtle.digest = async (algorithm, data) => {
    capturedInputs.push(data);
    return originalDigest(algorithm, data);
  };

  try {
    const actualHex = await sha256HexBrowser(slice);
    const expectedHex = sha256Hex(Buffer.from(slice));
    assert.equal(actualHex, expectedHex);
    assert.equal(capturedInputs.length, 1);
    assert.equal(
      capturedInputs[0],
      slice,
      "sha256HexBrowser must pass slice directly without copying",
    );
    assert.equal(capturedInputs[0].buffer, backing.buffer);
    assert.equal(capturedInputs[0].byteOffset, 10_000);
    assert.equal(capturedInputs[0].byteLength, 32_000);
  } finally {
    crypto.subtle.digest = originalDigest;
  }
});

test("benchmark: 4-way concurrent chunk upload is at least 3x faster than serial baseline for 12 chunks at 100 ms latency", async () => {
  const CHUNK_COUNT = 12;
  const SIMULATED_LATENCY_MS = 100;
  const payload = randomBytes(CHUNK_COUNT * 4096);
  const slices = sliceBytesIntoChunks(new Uint8Array(payload), 4096);
  assert.equal(slices.length, CHUNK_COUNT);

  const simulatedUpload = async ({ chunkIndex }) => {
    await new Promise((resolve) => setTimeout(resolve, SIMULATED_LATENCY_MS));
    return `bench-receipt-${chunkIndex}`;
  };

  // Serial baseline (before)
  const serialStart = performance.now();
  const serialReceipts = [];
  for (let i = 0; i < slices.length; i += 1) {
    serialReceipts.push(await simulatedUpload({ chunkIndex: i }));
  }
  const serialElapsedMs = performance.now() - serialStart;

  // Concurrent 4-way worker pool (after)
  const concurrentStart = performance.now();
  const concurrentReceipts = await uploadChunksConcurrently({
    slices,
    concurrency: CHUNK_UPLOAD_CONCURRENCY,
    uploadChunk: simulatedUpload,
  });
  const concurrentElapsedMs = performance.now() - concurrentStart;

  assert.deepEqual(concurrentReceipts, serialReceipts);
  const speedup = serialElapsedMs / concurrentElapsedMs;
  assert.ok(
    speedup >= 3.0,
    `Expected >= 3.0x speedup over serial baseline, got ${speedup.toFixed(2)}x (serial=${serialElapsedMs.toFixed(1)}ms, concurrent=${concurrentElapsedMs.toFixed(1)}ms)`,
  );
});

test("non-chunked multipart upload exceeding 33 MiB names the limit and chunk upload fallback", async () => {
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const env = {
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    PUBLIC_ORIGIN,
  };
  const oversizedContentLength = 40 * 1024 * 1024; // 40 MiB (between 33 MiB and legacy 100 MiB)

  const res = await handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "multipart/form-data; boundary=----testboundary",
        "content-length": String(oversizedContentLength),
      },
      body: "------testboundary--\r\n",
    }),
    { env },
  );

  assert.equal(res.status, 400);
  const json = await res.json();
  assert.equal(json.error?.code, "package_too_large");
  assert.match(json.error?.message ?? "", /33 MiB/);
  assert.match(json.error?.message ?? "", /34603008/);
  assert.match(json.error?.message ?? "", /POST \/api\/submissions\/upload-chunk/);
});

function createMemoryStorage() {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    key(i) {
      return [...store.keys()][i] ?? null;
    },
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
    removeItem(k) {
      store.delete(String(k));
    },
    clear() {
      store.clear();
    },
  };
}

test("uploadChunksConcurrently: retries transient 502/429/network errors per-chunk without aborting healthy sibling workers", async () => {
  const payload = randomBytes(8 * 1024);
  const slices = sliceBytesIntoChunks(new Uint8Array(payload), 1024);
  assert.equal(slices.length, 8);

  const attemptsByChunk = new Map();
  const retryEvents = [];
  let siblingAborted = false;

  const receipts = await uploadChunksConcurrently({
    slices,
    concurrency: 4,
    maxRetries: 3,
    baseRetryDelayMs: 5,
    maxRetryDelayMs: 20,
    uploadChunk: async ({ chunkIndex, signal }) => {
      const attempt = (attemptsByChunk.get(chunkIndex) ?? 0) + 1;
      attemptsByChunk.set(chunkIndex, attempt);

      signal.addEventListener("abort", () => {
        siblingAborted = true;
      });

      if (chunkIndex === 1 && attempt <= 2) {
        const err = new Error("Bad Gateway");
        err.status = 502;
        throw err;
      }
      if (chunkIndex === 3 && attempt === 1) {
        const err = new Error("Too Many Requests");
        err.status = 429;
        throw err;
      }
      if (chunkIndex === 5 && attempt === 1) {
        throw new TypeError("Failed to fetch");
      }

      await new Promise((resolve) => setTimeout(resolve, 10));
      return `rcpt-${chunkIndex}-try${attempt}`;
    },
    onChunkRetry: (info) => {
      retryEvents.push({ chunkIndex: info.chunkIndex, attempt: info.attempt });
    },
  });

  assert.equal(siblingAborted, false, "Transient retries must not abort healthy sibling workers");
  assert.equal(receipts.length, 8);
  assert.equal(receipts[1], "rcpt-1-try3");
  assert.equal(receipts[3], "rcpt-3-try2");
  assert.equal(receipts[5], "rcpt-5-try2");
  assert.equal(receipts[0], "rcpt-0-try1");
  assert.equal(retryEvents.length, 4);
  assert.equal(isRetryableChunkUploadError(Object.assign(new Error("502"), { status: 502 })), true);
  assert.equal(isRetryableChunkUploadError(Object.assign(new Error("429"), { status: 429 })), true);
  assert.equal(isRetryableChunkUploadError(new TypeError("Network down")), true);
  assert.equal(
    isRetryableChunkUploadError(Object.assign(new Error("422"), { status: 422 })),
    false,
  );
  assert.equal(isRetryableChunkUploadError(new DOMException("Aborted", "AbortError")), false);
});

test("uploadChunksConcurrently: external AbortSignal aborts in-flight uploads and preserves completed receipts for resumption", async () => {
  const payload = randomBytes(6 * 1024);
  const slices = sliceBytesIntoChunks(new Uint8Array(payload), 1024);

  const externalController = new AbortController();
  const savedReceipts = {};
  const abortedChunks = [];

  await assert.rejects(
    () =>
      uploadChunksConcurrently({
        slices,
        concurrency: 2,
        maxRetries: 2,
        baseRetryDelayMs: 5,
        signal: externalController.signal,
        uploadChunk: ({ chunkIndex, signal }) =>
          new Promise((resolve, reject) => {
            if (chunkIndex < 2) {
              setTimeout(() => resolve(`first-pass-${chunkIndex}`), 5);
              return;
            }
            const onAbort = () => {
              abortedChunks.push(chunkIndex);
              reject(new DOMException("Aborted", "AbortError"));
            };
            if (signal.aborted) {
              onAbort();
              return;
            }
            signal.addEventListener("abort", onAbort, { once: true });
            const timer = setTimeout(() => {
              signal.removeEventListener("abort", onAbort);
              resolve(`first-pass-${chunkIndex}`);
            }, 500);
            signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
          }),
        onChunkComplete: (completed, _total, chunkIndex, receipt) => {
          savedReceipts[chunkIndex] = receipt;
          if (completed === 2) {
            setTimeout(() => externalController.abort(), 15);
          }
        },
      }),
    (err) => isAbortError(err),
  );

  assert.deepEqual(savedReceipts, {
    0: "first-pass-0",
    1: "first-pass-1",
  });
  assert.ok(abortedChunks.length >= 1, "In-flight chunks should be aborted on external cancel");

  // Resume using savedReceipts: chunks 0 and 1 must NOT be uploaded again
  const resumedUploads = [];
  const completionCounts = [];
  const finalReceipts = await uploadChunksConcurrently({
    slices,
    concurrency: 2,
    initialReceipts: savedReceipts,
    uploadChunk: async ({ chunkIndex }) => {
      resumedUploads.push(chunkIndex);
      return `second-pass-${chunkIndex}`;
    },
    onChunkComplete: (completed, total) => {
      completionCounts.push({ completed, total });
    },
  });

  assert.deepEqual(
    [...resumedUploads].sort((a, b) => a - b),
    [2, 3, 4, 5],
  );
  assert.deepEqual(finalReceipts, [
    "first-pass-0",
    "first-pass-1",
    "second-pass-2",
    "second-pass-3",
    "second-pass-4",
    "second-pass-5",
  ]);
  assert.deepEqual(completionCounts, [
    { completed: 3, total: 6 },
    { completed: 4, total: 6 },
    { completed: 5, total: 6 },
    { completed: 6, total: 6 },
  ]);
});

test("chunk session persistence: caches incremental receipts across memory and sessionStorage, isolates users, and evicts near-expiry sessions", () => {
  clearMemoryChunkSessionsForTest();
  const storage = createMemoryStorage();
  const baseMs = 1_700_000_000_000;
  const fpUserA = {
    githubId: 1001,
    totalSha256: "a".repeat(64),
    totalSize: 10 * 1024 * 1024,
    totalChunks: 4,
  };
  const fpUserB = {
    ...fpUserA,
    githubId: 2002,
  };

  const receipt0 = sealChunkReceipt(
    {
      githubId: 1001,
      uploadId: "up_resume_12345678",
      chunkIndex: 0,
      totalChunks: 4,
      chunkSize: 3 * 1024 * 1024,
      chunkSha256: "b".repeat(64),
      blobSha: "c".repeat(40),
    },
    TEST_SESSION_SECRET,
    { nowMs: baseMs },
  );
  assert.equal(readReceiptExpiryMs(receipt0), (Math.floor(baseMs / 1000) + 30 * 60) * 1000);

  saveChunkSessionReceipt(
    fpUserA,
    { uploadId: "up_resume_12345678", chunkIndex: 0, receipt: receipt0 },
    { storage, nowMs: baseMs },
  );
  assert.ok(storage.getItem(CHUNK_SESSION_STORAGE_KEY));

  // Clear in-memory cache to simulate page refresh -> reload from sessionStorage
  clearMemoryChunkSessionsForTest();
  const restored = loadChunkSession(fpUserA, { storage, nowMs: baseMs + 60_000 });
  assert.ok(restored);
  assert.equal(restored.uploadId, "up_resume_12345678");
  assert.equal(restored.receipts[0], receipt0);

  // Different authenticated user must NOT see user A's cached session
  assert.equal(loadChunkSession(fpUserB, { storage, nowMs: baseMs + 60_000 }), null);

  // Near-expiry (within 2-minute buffer of 30-minute TTL) must auto-evict and return null
  const nearExpiryMs = baseMs + 29 * 60 * 1000;
  assert.equal(loadChunkSession(fpUserA, { storage, nowMs: nearExpiryMs }), null);
  assert.equal(storage.getItem(CHUNK_SESSION_STORAGE_KEY), null);

  // Explicit clearChunkSession removes entry
  saveChunkSessionReceipt(
    fpUserA,
    { uploadId: "up_resume_99999999", chunkIndex: 1, receipt: receipt0 },
    { storage, nowMs: baseMs },
  );
  clearChunkSession(fpUserA, { storage });
  assert.equal(loadChunkSession(fpUserA, { storage, nowMs: baseMs }), null);
});

test("overrides draft persistence: saves/restores text-only metadata fields, clears on empty or explicit clear, and ignores corrupt storage", () => {
  const storage = createMemoryStorage();
  const sampleDraft = {
    slugOverride: "my-awesome-plugin",
    categoryOverride: "workflow",
    tagsInput: "live2d, automation",
    authorOverride: "Alice Studio",
    homepageUrl: "https://example.com/plugin",
    supportUrl: "https://example.com/plugin/issues",
    summaryOverrides: {
      en: "English summary",
      zh: "中文简介",
      ja: "日本語の概要",
      ko: "한국어 요약",
    },
    mediaManifest: {
      cover: null,
      screenshots: [],
    },
    changelogInput: "",
  };

  saveSubmitOverridesDraft(sampleDraft, { storage });
  const raw = storage.getItem(SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY);
  assert.ok(raw);
  assert.deepEqual(loadSubmitOverridesDraft({ storage }), {
    ...sampleDraft,
    authorOverride: "",
  });

  // Legacy stored drafts containing only authorOverride are ignored on load
  storage.setItem(
    SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY,
    JSON.stringify({
      version: 1,
      draft: { ...EMPTY_SUBMIT_OVERRIDES_DRAFT, authorOverride: "Legacy Alias" },
    }),
  );
  assert.equal(loadSubmitOverridesDraft({ storage }), null);

  // Saving an all-empty draft removes the key
  saveSubmitOverridesDraft(EMPTY_SUBMIT_OVERRIDES_DRAFT, { storage });
  assert.equal(storage.getItem(SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY), null);
  assert.equal(loadSubmitOverridesDraft({ storage }), null);

  // Corrupt JSON fails gracefully
  storage.setItem(SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY, "{bad-json");
  assert.equal(loadSubmitOverridesDraft({ storage }), null);

  // Explicit clear removes the key
  saveSubmitOverridesDraft(sampleDraft, { storage });
  clearSubmitOverridesDraft({ storage });
  assert.equal(storage.getItem(SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY), null);
});

test("uploadChunksConcurrently: exhausts retries on persistent 502 error, aborts remaining workers, and surfaces error", async () => {
  const payload = randomBytes(6 * 1024);
  const slices = sliceBytesIntoChunks(new Uint8Array(payload), 1024);

  let chunk0Attempts = 0;
  const abortedSiblings = [];
  const persistentError = Object.assign(new Error("Upstream 502"), { status: 502 });

  await assert.rejects(
    () =>
      uploadChunksConcurrently({
        slices,
        concurrency: 3,
        maxRetries: 2,
        baseRetryDelayMs: 5,
        maxRetryDelayMs: 10,
        uploadChunk: ({ chunkIndex, signal }) =>
          new Promise((resolve, reject) => {
            if (chunkIndex === 0) {
              chunk0Attempts += 1;
              setTimeout(() => reject(persistentError), 5);
              return;
            }
            const onAbort = () => {
              abortedSiblings.push(chunkIndex);
              reject(new DOMException("Aborted", "AbortError"));
            };
            if (signal.aborted) {
              onAbort();
              return;
            }
            signal.addEventListener("abort", onAbort, { once: true });
            const timer = setTimeout(() => {
              signal.removeEventListener("abort", onAbort);
              resolve(`rcpt-${chunkIndex}`);
            }, 500);
            signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
          }),
      }),
    (err) => err === persistentError,
  );

  assert.equal(chunk0Attempts, 3, "Initial attempt + 2 retries = 3 total attempts");
  assert.ok(abortedSiblings.length >= 1, "Sibling workers must abort once retries are exhausted");
});
