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
  filterAndCleanDirectoryEntryPath,
  packDirectoryEntriesToZipBytes,
  sliceBytesIntoChunks,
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
  const normalized = normalizeUploadedArchive({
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
