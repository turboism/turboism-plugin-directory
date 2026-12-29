import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { sha256Hex, validateCatalogBytes } from "../../lib/catalog-v2/catalog.mjs";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import {
  ARCHIVE_ERROR_CODES,
  buildDeterministicJarBytes,
  normalizeUploadedArchive,
  normalizeUploadedDirectoryEntries,
} from "../../lib/submissions/archive-normalizer.mjs";
import {
  handleSubmissionsMine,
  handleSubmissionsPreflight,
  handleSubmissionsSubmit,
} from "../../lib/submissions/http.mjs";
import {
  DIRECTORY_HOSTED_REPO_ID,
  DIRECTORY_HOSTED_REPO_URL,
  OWNERSHIP_FORMAT,
  OWNERSHIP_SCHEMA_VERSION,
  normalizeCustomHttpsUrl,
  parseOwnershipRegistry,
  validatePluginNamespaceAndOwnership,
  validateThirdPartyAuthorDisplayName,
} from "../../lib/submissions/ownership.mjs";
import {
  finalizeDirectUploadManifest,
  runSubmissionPreflight,
} from "../../lib/submissions/preflight.mjs";
import { runIngestSubmission } from "../../scripts/catalog-v2/ingest-submission.mjs";
import { syncMergedSubmissions } from "../../scripts/catalog-v2/sync-merged-submissions.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "direct-upload-test-session-secret-0123456789abcdef";
const TEST_USER = {
  githubId: 889001,
  login: "starlight-creator",
  name: "Starlight Creator",
  avatarUrl: "https://avatars.githubusercontent.com/u/889001",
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

  const thisClassIdx = addClass("com/starlight/rig/RigHelperPlugin");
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

function buildSamplePluginEntries(version = "1.0.0") {
  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 4,
    id: "com.starlight.rig-helper",
    name: "Starlight Rig Helper",
    version,
    description: "One-click deformer symmetry and rigging helper.",
    entrypoints: ["com.starlight.rig.RigHelperPlugin"],
    turboismApi: "[0.67.0,)",
    authors: [{ name: "RawBuildAuthor" }],
    license: "MIT",
    website: "https://space.bilibili.com/123456",
    resources: ["assets/rig-helper/"],
    i18n: {
      baseName: "assets/rig-helper/messages",
      locales: ["zh_Hans", "ja"],
    },
    dependencies: [],
    permissions: [],
    environment: { requiresCubism: true, ui: "swing" },
    lifecycle: { hotReload: true },
    category: "modeling",
    tags: ["rigging", "symmetry"],
  };
  const cubismSidecar = {
    format: "turboism.plugin-cubism-versions/v1",
    plugin: "com.starlight.rig-helper",
    supportedVersions: ["5.3.02"],
  };

  return [
    { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\n\r\n" },
    { name: "META-INF/turboism/plugin.json", data: JSON.stringify(descriptor) },
    { name: "META-INF/turboism/cubism-versions.json", data: JSON.stringify(cubismSidecar) },
    { name: "com/starlight/rig/RigHelperPlugin.class", data: buildMinimalClassBytes() },
    {
      name: "assets/rig-helper/messages.properties",
      data: "plugin.name=Starlight Rig Helper\nplugin.description=One-click deformer symmetry and rigging helper.\n",
    },
    {
      name: "assets/rig-helper/messages_zh_Hans.properties",
      data: "plugin.name=星光绑骨助手\nplugin.description=一键变形器对称与绑骨辅助工具。\n",
    },
    {
      name: "assets/rig-helper/messages_ja.properties",
      data: "plugin.name=スターライトリグ補助\nplugin.description=ワンクリックデフォーマ対称ツール。\n",
    },
  ];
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

test("archive-normalizer: preserves clean JAR bytes, unwraps nested JAR inside ZIP, packs zipped folder tree, and rejects RAR/uncompiled Java", async () => {
  const entries = buildSamplePluginEntries();
  const cleanJar = buildDeterministicJarBytes(entries);
  const originalSha = sha256Hex(cleanJar);

  // 1. Clean .jar passthrough preserves exact bytes & SHA-256
  const directRes = await normalizeUploadedArchive({
    bytes: cleanJar,
    fileName: "rig-helper-1.0.0.jar",
  });
  assert.equal(directRes.ok, true);
  assert.equal(directRes.normalizationMode, "passthrough-jar");
  assert.equal(sha256Hex(directRes.jarBytes), originalSha);
  assert.equal(directRes.suggestedFileName, "rig-helper-1.0.0.jar");

  // 2. Outer .zip containing a wrapper folder + built .jar + auxiliary SDK jar + README_zh.md + .DS_Store
  const wrappedZip = makeZip([
    { name: "__MACOSX/._rig-helper-1.0.0.jar", data: "junk" },
    { name: "my-plugin-release/.DS_Store", data: "junk" },
    { name: "my-plugin-release/libs/turboism-sdk-0.67.0.jar", data: cleanJar },
    { name: "my-plugin-release/build/libs/rig-helper-1.0.0-sources.jar", data: cleanJar },
    { name: "my-plugin-release/build/libs/rig-helper-1.0.0.jar", data: cleanJar },
    {
      name: "my-plugin-release/README_zh.md",
      data: "# 星光绑骨助手使用说明\n\n支持拖拽文件夹直接上传。\n",
    },
  ]);
  const unwrappedRes = await normalizeUploadedArchive({
    bytes: wrappedZip,
    fileName: "my-plugin-release.zip",
  });
  assert.equal(unwrappedRes.ok, true);
  assert.equal(unwrappedRes.normalizationMode, "unwrapped-nested-jar");
  assert.equal(sha256Hex(unwrappedRes.jarBytes), originalSha);
  assert.equal(unwrappedRes.suggestedFileName, "rig-helper-1.0.0.jar");
  assert.match(unwrappedRes.extractedReadmes.zh, /星光绑骨助手使用说明/);

  // 3. Zipped unpacked plugin folder tree (no .jar file inside, just folder -> META-INF/... + classes)
  const unpackedFolderZip = makeZip([
    ...entries.map((e) => ({ name: `rig-helper-folder/${e.name}`, data: e.data })),
    { name: "rig-helper-folder/Thumbs.db", data: "junk" },
    { name: "rig-helper-folder/README.md", data: "# Starlight Rig Helper\n" },
  ]);
  const repackedRes = await normalizeUploadedArchive({
    bytes: unpackedFolderZip,
    fileName: "rig-helper-folder.zip",
  });
  assert.equal(repackedRes.ok, true);
  assert.equal(repackedRes.normalizationMode, "repacked-archive");
  assert.equal(repackedRes.descriptor.id, "com.starlight.rig-helper");

  // 4. Dropped directory entries (`webkitRelativePath`)
  const folderDropRes = await normalizeUploadedDirectoryEntries({
    folderName: "rig-helper-drop",
    entries: [
      ...entries.map((e) => ({
        path: `rig-helper-drop/${e.name}`,
        bytes: Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, "utf8"),
      })),
      { path: "rig-helper-drop/.DS_Store", bytes: Buffer.from("junk") },
    ],
  });
  assert.equal(folderDropRes.ok, true);
  assert.equal(folderDropRes.normalizationMode, "repacked-archive");

  // 5. RAR5 magic bytes produce clear actionable error code
  const rarBytes = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 0x00]);
  const rarRes = await normalizeUploadedArchive({ bytes: rarBytes, fileName: "plugin.rar" });
  assert.equal(rarRes.ok, false);
  assert.equal(rarRes.code, ARCHIVE_ERROR_CODES.UNSUPPORTED_RAR_ARCHIVE);

  // 6. Uncompiled .java source folder produces clear Gradle build guidance
  const rawSourceZip = makeZip([
    { name: "my-src/build.gradle.kts", data: "plugins { java }" },
    {
      name: "my-src/src/main/java/com/acme/Foo.java",
      data: "package com.acme; public class Foo {}",
    },
  ]);
  const rawSourceRes = await normalizeUploadedArchive({
    bytes: rawSourceZip,
    fileName: "my-src.zip",
  });
  assert.equal(rawSourceRes.ok, false);
  assert.equal(rawSourceRes.code, ARCHIVE_ERROR_CODES.MISSING_PLUGIN_DESCRIPTOR);
});

test("anti-impersonation & custom HTTPS URL validation enforce brand boundaries and public HTTPS rules", () => {
  assert.deepEqual(validateThirdPartyAuthorDisplayName("星海建模工坊 · Starlight"), {
    ok: true,
    name: "星海建模工坊 · Starlight",
  });
  for (const impersonation of [
    "Turboism Core Team",
    "Official Plugin Author",
    "Live2D Inc",
    "某某官方出品",
    "Ｔｕｒｂｏｉｓｍ公式",
    "공식 플러그인",
  ]) {
    const check = validateThirdPartyAuthorDisplayName(impersonation);
    assert.equal(check.ok, false, `must block impersonation nickname "${impersonation}"`);
  }

  assert.equal(
    normalizeCustomHttpsUrl("https://space.bilibili.com/123456"),
    "https://space.bilibili.com/123456",
  );
  assert.equal(
    normalizeCustomHttpsUrl("https://starlight.booth.pm/items/99999"),
    "https://starlight.booth.pm/items/99999",
  );
  assert.equal(normalizeCustomHttpsUrl("http://insecure.example.com"), null);
  assert.equal(normalizeCustomHttpsUrl("https://user:pass@example.com/"), null);
  assert.equal(normalizeCustomHttpsUrl("https://localhost:3000/test"), null);
  assert.equal(normalizeCustomHttpsUrl("https://127.0.0.1/test"), null);
});

test("custom nickname, homepageUrl, supportUrl, and summaryOverrides persist in SubmissionManifest and survive ingestSubmissionManifest", async () => {
  const workDir = mkdtempSync(path.join(tmpdir(), "turboism-overrides-ingest-"));
  try {
    const jarBytes = buildDeterministicJarBytes(buildSamplePluginEntries());
    const releaseTag = "third-party-rig-helper-v1.0.0";
    const assetName = "rig-helper-1.0.0.jar";
    const artifactUrl = `${DIRECTORY_HOSTED_REPO_URL}/releases/download/${releaseTag}/${assetName}`;
    const releaseUrl = `${DIRECTORY_HOSTED_REPO_URL}/releases/tag/${releaseTag}`;

    const preflight = runSubmissionPreflight({
      jarPathOrBytes: jarBytes,
      slug: "rig-helper",
      assetFileName: assetName,
      artifactUrl,
      releaseUrl,
      channel: "stable",
      publishedAt: "2026-10-12T10:00:00Z",
      sourceRevision: "a".repeat(40),
      submitter: {
        githubId: TEST_USER.githubId,
        login: TEST_USER.login,
        name: TEST_USER.name,
        verificationReason: "direct_package_upload",
      },
      repository: {
        id: DIRECTORY_HOSTED_REPO_ID,
        fullName: "turboism/turboism-plugin-directory",
        url: DIRECTORY_HOSTED_REPO_URL,
        defaultBranch: "main",
        releaseTag,
      },
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
      overrides: {
        author: "星光社团 (Starlight Circle)",
        homepageUrl: "https://starlight.booth.pm/items/88888",
        supportUrl: "https://space.bilibili.com/123456",
        summaryOverrides: {
          en: "Custom English summary persisted into signed catalog.",
          zh: "自定义中文一句话简介，持久化写入目录清单。",
          ko: "커스텀 한국어 한 줄 요약입니다.",
        },
      },
    });
    assert.equal(preflight.ok, true);
    assert.equal(preflight.manifest.plugin.author, "星光社团 (Starlight Circle)");
    assert.equal(preflight.manifest.plugin.repository, "https://starlight.booth.pm/items/88888");
    assert.equal(preflight.manifest.plugin.support, "https://space.bilibili.com/123456");
    assert.equal(
      preflight.manifest.plugin.summary,
      "Custom English summary persisted into signed catalog.",
    );
    assert.equal(
      preflight.manifest.plugin.localizations["zh-Hans"].summary,
      "自定义中文一句话简介，持久化写入目录清单。",
    );
    assert.equal(
      preflight.manifest.plugin.localizations.ko.summary,
      "커스텀 한국어 한 줄 요약입니다.",
    );

    const submissionsDir = path.join(workDir, "submissions");
    const manifestPath = path.join(submissionsDir, "rig-helper", "1.0.0.json");
    const catalogPath = path.join(workDir, "catalog.json");
    const ownershipPath = path.join(workDir, "ownership.json");

    mkdirSync(path.dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, `${JSON.stringify(preflight.manifest, null, 2)}\n`, "utf8");
    writeFileSync(catalogPath, `${JSON.stringify(makeBaseCatalog(), null, 2)}\n`, "utf8");
    writeFileSync(ownershipPath, `${JSON.stringify(makeBaseOwnership(), null, 2)}\n`, "utf8");

    const remoteFetch = async (url) => {
      assert.equal(url, artifactUrl);
      return new Response(jarBytes, {
        status: 200,
        headers: { "content-length": String(jarBytes.byteLength) },
      });
    };

    const dryRun = await runIngestSubmission({
      manifestPath,
      catalogPath,
      ownershipPath,
      dryRun: true,
      fetchImpl: remoteFetch,
    });
    assert.equal(dryRun.ok, true);

    const synced = await syncMergedSubmissions({
      submissionsDir,
      catalogPath,
      ownershipPath,
      fetchImpl: remoteFetch,
    });
    assert.equal(synced.changed, true);
    assert.equal(synced.ingested.length, 1);

    const mergedCatalog = validateCatalogBytes(readFileSync(catalogPath));
    assert.equal(mergedCatalog.ok, true);
    const catalogPlugin = mergedCatalog.catalog.plugins[0];
    assert.equal(catalogPlugin.author, "星光社团 (Starlight Circle)");
    assert.equal(catalogPlugin.repository, "https://starlight.booth.pm/items/88888");
    assert.equal(catalogPlugin.support, "https://space.bilibili.com/123456");
    assert.equal(catalogPlugin.summary, "Custom English summary persisted into signed catalog.");
    assert.equal(
      catalogPlugin.localizations["zh-Hans"].summary,
      "自定义中文一句话简介，持久化写入目录清单。",
    );

    const mergedOwnership = parseOwnershipRegistry(readFileSync(ownershipPath));
    assert.equal(mergedOwnership.ok, true);
    assert.equal(
      mergedOwnership.registry.claims["com.starlight.rig-helper"].ownerGithubId,
      TEST_USER.githubId,
    );
    assert.equal(
      mergedOwnership.registry.claims["com.starlight.rig-helper"].ownerLogin,
      TEST_USER.login,
    );

    // Same verified owner can later migrate from direct-upload hosted release to their own GitHub repo!
    const migrateCheck = validatePluginNamespaceAndOwnership({
      pluginId: "com.starlight.rig-helper",
      slug: "rig-helper",
      submitterGithubId: TEST_USER.githubId,
      repoId: 999123,
      repositoryUrl: "https://github.com/starlight-creator/rig-helper",
      catalog: mergedCatalog.catalog,
      ownership: mergedOwnership.registry,
      allowSameOwnerHostedSwitch: true,
    });
    assert.equal(migrateCheck.ok, true);

    // Different user attempting to hijack the direct-uploaded plugin is still blocked!
    const hijackCheck = validatePluginNamespaceAndOwnership({
      pluginId: "com.starlight.rig-helper",
      slug: "rig-helper",
      submitterGithubId: 666666,
      repoId: DIRECTORY_HOSTED_REPO_ID,
      repositoryUrl: DIRECTORY_HOSTED_REPO_URL,
      catalog: mergedCatalog.catalog,
      ownership: mergedOwnership.registry,
      allowSameOwnerHostedSwitch: true,
    });
    assert.equal(hijackCheck.ok, false);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("multipart Direct Package Upload preflight & submit stage immutable hosted GitHub Release and open review PR", async () => {
  const { privateKey } = makeRsaKeyPair();
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    GITHUB_OAUTH_CLIENT_ID: "Iv23liTestClient",
    GITHUB_OAUTH_CLIENT_SECRET: "secret",
    GITHUB_SUBMISSION_APP_ID: "98765",
    GITHUB_SUBMISSION_INSTALLATION_ID: "54321",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
    GITHUB_DIRECTORY_REPO: "turboism/turboism-plugin-directory",
    GITHUB_DIRECTORY_BASE_BRANCH: "main",
  };
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);

  // Build a .zip wrapping an unpacked folder tree + external README.md
  const entries = buildSamplePluginEntries("1.2.0");
  const folderZipBytes = makeZip([
    ...entries.map((e) => ({ name: `my-packaged-folder/${e.name}`, data: e.data })),
    {
      name: "my-packaged-folder/README.md",
      data: "# Starlight Rig Helper v1.2.0\n\nZero-Git direct upload!\n",
    },
  ]);

  const makeMultipartForm = () => {
    const form = new FormData();
    form.set(
      "payload",
      JSON.stringify({
        slug: "rig-helper",
        category: "workflow",
        tags: ["rigging", "auto-symmetry", "live2d-helper"],
        channel: "stable",
        authorOverride: "星光工坊",
        homepageUrl: "https://starlight.booth.pm/items/12000",
        supportUrl: "https://space.bilibili.com/123456",
        summaryOverrides: {
          zh: "零门槛直传包：一键对称绑骨插件",
        },
      }),
    );
    form.set(
      "packageFile",
      new Blob([folderZipBytes], { type: "application/zip" }),
      "my-packaged-folder.zip",
    );
    return form;
  };

  // Step 1: Multipart preflight (zero GitHub API calls needed!)
  const preflightRes = await handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
      },
      body: makeMultipartForm(),
    }),
    {
      env,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
      fetchImpl: () => {
        throw new Error(
          "Direct upload preflight must not depend on external GitHub repository calls",
        );
      },
    },
  );
  assert.equal(preflightRes.status, 200);
  const preflightJson = await preflightRes.json();
  assert.equal(preflightJson.ok, true);
  assert.equal(preflightJson.preview.packageNormalization.mode, "repacked-archive");
  assert.equal(preflightJson.preview.card.author, "星光工坊");
  assert.equal(preflightJson.preview.card.repository, "https://starlight.booth.pm/items/12000");
  assert.equal(preflightJson.preview.card.support, "https://space.bilibili.com/123456");
  assert.ok(preflightJson.preview.readmesHtml.en.includes("Zero-Git direct upload!"));

  // Step 2: Multipart submit stages hosted GitHub Release `third-party-starlight-creator-rig-helper-v1.2.0`, uploads JAR, and opens PR
  let createdReleaseBody = null;
  let uploadedAssetBytes = null;
  let committedManifest = null;
  let createdPr = null;
  let appliedLabels = null;

  const mockGitHubFetch = async (rawUrl, init = {}) => {
    const url = String(rawUrl);
    const method = (init.method ?? "GET").toUpperCase();

    if (
      url === "https://api.github.com/app/installations/54321/access_tokens" &&
      method === "POST"
    ) {
      return new Response(JSON.stringify({ token: "ghs_direct_tok" }), { status: 201 });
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
      return new Response(JSON.stringify({ object: { sha: "e".repeat(40) } }), { status: 200 });
    }
    if (
      url ===
        "https://api.github.com/repos/turboism/turboism-plugin-directory/releases/tags/third-party-starlight-creator-rig-helper-v1.2.0" &&
      method === "GET"
    ) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/releases" &&
      method === "POST"
    ) {
      createdReleaseBody = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          id: 901,
          tag_name: createdReleaseBody.tag_name,
          published_at: "2026-10-15T12:00:00Z",
          upload_url:
            "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/901/assets{?name,label}",
          assets: [],
        }),
        { status: 201 },
      );
    }
    if (
      url.startsWith(
        "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/901/assets?name=",
      )
    ) {
      const assetName = new URL(url).searchParams.get("name");
      uploadedAssetBytes = Buffer.from(init.body);
      return new Response(
        JSON.stringify({
          id: 902,
          name: assetName,
          size: uploadedAssetBytes.byteLength,
          browser_download_url: `${DIRECTORY_HOSTED_REPO_URL}/releases/download/third-party-starlight-creator-rig-helper-v1.2.0/${assetName}`,
        }),
        { status: 201 },
      );
    }
    if (
      url ===
      "https://api.github.com/repos/turboism/turboism-plugin-directory/git/ref/tags/third-party-starlight-creator-rig-helper-v1.2.0"
    ) {
      return new Response(JSON.stringify({ object: { type: "commit", sha: "e".repeat(40) } }), {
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
        JSON.stringify({ ref: "refs/heads/submission/starlight-creator-rig-helper-v1.2.0" }),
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
      createdPr = JSON.parse(init.body);
      return new Response(
        JSON.stringify({ number: 77, html_url: `${DIRECTORY_HOSTED_REPO_URL}/pull/77` }),
        { status: 201 },
      );
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/issues/77/labels" &&
      method === "POST"
    ) {
      appliedLabels = JSON.parse(init.body);
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls/77/merge" &&
      method === "PUT"
    ) {
      return new Response(JSON.stringify({ sha: "e".repeat(40), merged: true }), { status: 200 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/git/refs/heads/submission/",
      ) &&
      method === "DELETE"
    ) {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unhandled fetch ${method} ${url}`);
  };

  const submitRes = await handleSubmissionsSubmit(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/submit`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
      },
      body: makeMultipartForm(),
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
  assert.equal(submitJson.pr.prNumber, 77);
  assert.equal(submitJson.pr.action, "merged");
  assert.equal(submitJson.pr.autoMerged, true);
  assert.equal(committedManifest.plugin.slug, "starlight-creator-rig-helper");
  assert.equal(committedManifest.release.category, "workflow");
  assert.deepEqual(committedManifest.release.tags, ["rigging", "auto-symmetry", "live2d-helper"]);
  assert.equal(createdReleaseBody.tag_name, "third-party-starlight-creator-rig-helper-v1.2.0");
  assert.equal(createdReleaseBody.prerelease, true);
  assert.equal(createdReleaseBody.make_latest, "false");
  assert.ok(uploadedAssetBytes && uploadedAssetBytes.byteLength > 100);
  assert.equal(committedManifest.release.artifact.sha256, sha256Hex(uploadedAssetBytes));
  assert.equal(
    committedManifest.release.artifact.url,
    `${DIRECTORY_HOSTED_REPO_URL}/releases/download/third-party-starlight-creator-rig-helper-v1.2.0/my-packaged-folder.jar`,
  );
  assert.equal(committedManifest.plugin.author, "星光工坊");
  assert.equal(committedManifest.plugin.repository, "https://starlight.booth.pm/items/12000");
  assert.equal(committedManifest.plugin.support, "https://space.bilibili.com/123456");
  assert.equal(
    committedManifest.plugin.localizations["zh-Hans"].summary,
    "零门槛直传包：一键对称绑骨插件",
  );
  assert.ok(createdPr.body.includes("Direct Package Upload (Directory-Hosted Release)"));
  assert.deepEqual(appliedLabels.labels, [
    "plugin-submission",
    "direct-upload",
    `author-id:${TEST_USER.githubId}`,
    "slug:starlight-creator-rig-helper",
  ]);

  // Verify dashboard /api/submissions/mine flags direct-hosted plugins cleanly
  const catalogWithDirect = {
    ...makeBaseCatalog(),
    plugins: [committedManifest.plugin],
  };
  const ownershipWithDirect = {
    ...makeBaseOwnership(),
    claims: {
      "com.starlight.rig-helper": {
        slug: "rig-helper",
        ownerGithubId: TEST_USER.githubId,
        ownerLogin: TEST_USER.login,
        repoId: DIRECTORY_HOSTED_REPO_ID,
        repository: DIRECTORY_HOSTED_REPO_URL,
        claimedAt: "2026-10-15T12:00:00Z",
      },
    },
  };
  const mineRes = await handleSubmissionsMine(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    }),
    {
      env: { ...env, GITHUB_SUBMISSION_APP_ID: "" },
      catalog: catalogWithDirect,
      ownership: ownershipWithDirect,
    },
  );
  assert.equal(mineRes.status, 200);
  const mineJson = await mineRes.json();
  assert.equal(mineJson.catalogedPlugins.length, 1);
  assert.equal(mineJson.catalogedPlugins[0].isDirectHosted, true);
  assert.equal(mineJson.catalogedPlugins[0].repository, "https://starlight.booth.pm/items/12000");
});

test("author-namespaced slugs allow authorA/plugin-x and authorB/plugin-x to coexist without colliding", async () => {
  const { buildNamespacedThirdPartySlug, resolvePluginPublicRoutePath } =
    await import("../../lib/submissions/ownership.mjs");

  const slugA = buildNamespacedThirdPartySlug("authorA", "pluginX");
  const slugB = buildNamespacedThirdPartySlug("authorB", "pluginX");
  assert.equal(slugA, "authora-pluginx");
  assert.equal(slugB, "authorb-pluginx");
  assert.notEqual(slugA, slugB);

  // Idempotent if author already typed their prefix or slash
  assert.equal(buildNamespacedThirdPartySlug("authorA", "authorA/pluginX"), "authora-pluginx");
  assert.equal(buildNamespacedThirdPartySlug("authorA", "authora-pluginx"), "authora-pluginx");

  // Public web route resolves back to /<ownerLogin>/<localSlug>
  assert.equal(
    resolvePluginPublicRoutePath({ slug: slugA, trust: "reviewed-third-party" }, "authorA"),
    "/authorA/pluginx",
  );
  assert.equal(
    resolvePluginPublicRoutePath({ slug: slugB, trust: "reviewed-third-party" }, "authorB"),
    "/authorB/pluginx",
  );
  assert.equal(resolvePluginPublicRoutePath({ slug: "mcp", trust: "official" }, null), "/mcp");
});

test("handleSubmissionsPreflight sanitizes nested-tag HTML payloads in README preview HTML", async () => {
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    GITHUB_OAUTH_CLIENT_ID: "Iv23liTestClient",
    GITHUB_OAUTH_CLIENT_SECRET: "secret",
    GITHUB_DIRECTORY_REPO: "turboism/turboism-plugin-directory",
    GITHUB_DIRECTORY_BASE_BRANCH: "main",
  };
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);

  const entries = buildSamplePluginEntries("1.2.1");
  const maliciousReadme =
    '# Demo Plugin\n\n[<<a >span data-xss-marker="injected">click](https://example.com)\n\n[**Safe** `docs`](https://turboism.dev/docs)\n';
  const folderZipBytes = makeZip([
    ...entries.map((e) => ({ name: `my-packaged-folder/${e.name}`, data: e.data })),
    { name: "my-packaged-folder/README.md", data: maliciousReadme },
  ]);

  const form = new FormData();
  form.set(
    "payload",
    JSON.stringify({
      slug: "rig-helper",
      category: "workflow",
      tags: ["rigging"],
      channel: "stable",
    }),
  );
  form.set(
    "packageFile",
    new Blob([folderZipBytes], { type: "application/zip" }),
    "my-packaged-folder.zip",
  );

  const preflightRes = await handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
      },
      body: form,
    }),
    {
      env,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
      fetchImpl: () => {
        throw new Error(
          "Direct upload preflight must not depend on external GitHub repository calls",
        );
      },
    },
  );
  assert.equal(preflightRes.status, 200);
  const preflightJson = await preflightRes.json();
  assert.equal(preflightJson.ok, true);
  const renderedHtml = preflightJson.preview.readmesHtml.en;
  assert.equal(typeof renderedHtml, "string");
  assert.equal(renderedHtml.includes('<span data-xss-marker="injected">'), false);
  assert.match(renderedHtml, /<h2 id="readme-demo-plugin">Demo Plugin<\/h2>/);
  assert.match(renderedHtml, /<strong>Safe<\/strong> <code>docs<\/code>/);
});

test("finalizeDirectUploadManifest produces byte-for-byte identical manifest to runSubmissionPreflight without mutating input", () => {
  const jarBytes = buildDeterministicJarBytes(buildSamplePluginEntries("1.3.0"));
  const releaseTag = "third-party-starlight-creator-rig-helper-v1.3.0";
  const assetFileName = "rig-helper-1.3.0.jar";
  const artifactUrl = `${DIRECTORY_HOSTED_REPO_URL}/releases/download/${releaseTag}/${assetFileName}`;
  const releaseUrl = `${DIRECTORY_HOSTED_REPO_URL}/releases/tag/${releaseTag}`;
  const overrides = {
    author: "星光社团",
    homepageUrl: "https://starlight.booth.pm/items/99999",
    supportUrl: "https://space.bilibili.com/123456",
    summaryOverrides: { zh: "中文简介" },
  };
  const basePreflight = runSubmissionPreflight({
    jarPathOrBytes: jarBytes,
    slug: "starlight-creator-rig-helper",
    assetFileName,
    artifactUrl,
    releaseUrl,
    channel: "stable",
    publishedAt: "2026-10-12T10:00:00Z",
    sourceRevision: "a".repeat(40),
    submitter: {
      githubId: TEST_USER.githubId,
      login: TEST_USER.login,
      name: TEST_USER.name,
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: DIRECTORY_HOSTED_REPO_ID,
      fullName: "turboism/turboism-plugin-directory",
      url: DIRECTORY_HOSTED_REPO_URL,
      defaultBranch: "main",
      releaseTag,
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
    overrides,
    submittedAt: "2026-10-12T10:00:00Z",
  });
  assert.equal(basePreflight.ok, true);
  const originalSnapshot = JSON.stringify(basePreflight.manifest);

  const stagedPublishedAt = "2026-10-15T12:34:56Z";
  const stagedSourceRevision = "f".repeat(40);
  const stagedRepoId = 987654321;

  const finalized = finalizeDirectUploadManifest({
    manifest: basePreflight.manifest,
    artifactUrl,
    releaseUrl,
    publishedAt: stagedPublishedAt,
    sourceRevision: stagedSourceRevision,
    submittedAt: stagedPublishedAt,
    repository: {
      id: stagedRepoId,
      fullName: "turboism/turboism-plugin-directory",
      url: DIRECTORY_HOSTED_REPO_URL,
      defaultBranch: "main",
      releaseTag,
    },
  });
  assert.equal(finalized.ok, true);
  assert.equal(JSON.stringify(basePreflight.manifest), originalSnapshot);

  const reference = runSubmissionPreflight({
    jarPathOrBytes: jarBytes,
    slug: "starlight-creator-rig-helper",
    assetFileName,
    artifactUrl,
    releaseUrl,
    channel: "stable",
    publishedAt: stagedPublishedAt,
    sourceRevision: stagedSourceRevision,
    submitter: {
      githubId: TEST_USER.githubId,
      login: TEST_USER.login,
      name: TEST_USER.name,
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: stagedRepoId,
      fullName: "turboism/turboism-plugin-directory",
      url: DIRECTORY_HOSTED_REPO_URL,
      defaultBranch: "main",
      releaseTag,
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
    overrides,
    submittedAt: stagedPublishedAt,
  });
  assert.equal(reference.ok, true);
  assert.equal(
    JSON.stringify(finalized.manifest, null, 2),
    JSON.stringify(reference.manifest, null, 2),
  );

  // Invalid hosted release metadata is rejected without silently passing through.
  const badSha = finalizeDirectUploadManifest({
    manifest: basePreflight.manifest,
    artifactUrl,
    releaseUrl,
    publishedAt: stagedPublishedAt,
    sourceRevision: "not-a-sha",
    repository: {
      id: stagedRepoId,
      fullName: "turboism/turboism-plugin-directory",
      url: DIRECTORY_HOSTED_REPO_URL,
      defaultBranch: "main",
      releaseTag,
    },
  });
  assert.equal(badSha.ok, false);
  assert.ok(badSha.errors.some((e) => e.path === "release.sourceRevision"));

  // Multi-field invalid metadata preserves exact error order without release.channel.
  const badFileNameManifest = structuredClone(basePreflight.manifest);
  badFileNameManifest.release.artifact.fileName = "../bad.jar";
  const multiInvalid = finalizeDirectUploadManifest({
    manifest: badFileNameManifest,
    artifactUrl,
    releaseUrl,
    publishedAt: "not-a-timestamp",
    submittedAt: "also-not-a-timestamp",
    sourceRevision: "not-a-sha",
    repository: {
      id: 0,
      fullName: "turboism/turboism-plugin-directory",
      url: "http://example.com/not-github",
      defaultBranch: "main",
      releaseTag,
    },
  });
  assert.equal(multiInvalid.ok, false);
  assert.deepEqual(
    multiInvalid.errors.map((e) => e.path),
    [
      "artifact.fileName",
      "release.publishedAt",
      "submittedAt",
      "release.sourceRevision",
      "repository",
    ],
  );

  // Invalid releaseTag emits repository.releaseTag and skips URL checks.
  const badTag = finalizeDirectUploadManifest({
    manifest: basePreflight.manifest,
    artifactUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/download/wrong/${assetFileName}`,
    releaseUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/tag/wrong`,
    publishedAt: stagedPublishedAt,
    sourceRevision: stagedSourceRevision,
    submittedAt: stagedPublishedAt,
    repository: {
      id: stagedRepoId,
      fullName: "turboism/turboism-plugin-directory",
      url: DIRECTORY_HOSTED_REPO_URL,
      defaultBranch: "main",
      releaseTag: "bad/tag",
    },
  });
  assert.equal(badTag.ok, false);
  assert.deepEqual(
    badTag.errors.map((e) => e.path),
    ["repository.releaseTag"],
  );

  // Mismatched artifactUrl and releaseUrl emit errors in exact order.
  const badUrls = finalizeDirectUploadManifest({
    manifest: basePreflight.manifest,
    artifactUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/download/${releaseTag}/other.jar`,
    releaseUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/tag/wrong-tag`,
    publishedAt: stagedPublishedAt,
    sourceRevision: stagedSourceRevision,
    submittedAt: stagedPublishedAt,
    repository: {
      id: stagedRepoId,
      fullName: "turboism/turboism-plugin-directory",
      url: DIRECTORY_HOSTED_REPO_URL,
      defaultBranch: "main",
      releaseTag,
    },
  });
  assert.equal(badUrls.ok, false);
  assert.deepEqual(
    badUrls.errors.map((e) => e.path),
    ["artifact.url", "release.releaseUrl"],
  );
  assert.match(badUrls.errors[0].message, new RegExp(assetFileName.replaceAll(".", "\\.")));
  assert.match(badUrls.errors[1].message, new RegExp(`releases/tag/${releaseTag}`));

  // Non-string assetFileName skips artifact.url and release.releaseUrl checks in finalizeDirectUploadManifest.
  const nonStringFileNameManifest = structuredClone(basePreflight.manifest);
  nonStringFileNameManifest.release.artifact.fileName = 123;
  const nonStringFileName = finalizeDirectUploadManifest({
    manifest: nonStringFileNameManifest,
    artifactUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/download/${releaseTag}/wrong.jar`,
    releaseUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/tag/wrong-tag`,
    publishedAt: stagedPublishedAt,
    sourceRevision: stagedSourceRevision,
    submittedAt: stagedPublishedAt,
    repository: {
      id: stagedRepoId,
      fullName: "turboism/turboism-plugin-directory",
      url: DIRECTORY_HOSTED_REPO_URL,
      defaultBranch: "main",
      releaseTag,
    },
  });
  assert.equal(nonStringFileName.ok, false);
  assert.deepEqual(
    nonStringFileName.errors.map((e) => e.path),
    ["artifact.fileName"],
  );
});

test("direct-upload submit avoids duplicate GitHub pre-check GETs, runs pre-checks concurrently, and skips tag ref lookup on new releases", async () => {
  const { privateKey } = makeRsaKeyPair();
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    GITHUB_OAUTH_CLIENT_ID: "Iv23liTestClient",
    GITHUB_OAUTH_CLIENT_SECRET: "secret",
    GITHUB_SUBMISSION_APP_ID: "98765",
    GITHUB_SUBMISSION_INSTALLATION_ID: "54321",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
    GITHUB_DIRECTORY_REPO: "turboism/turboism-plugin-directory",
    GITHUB_DIRECTORY_BASE_BRANCH: "main",
  };
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const jarBytes = buildDeterministicJarBytes(buildSamplePluginEntries("1.4.0"));

  const form = new FormData();
  form.set(
    "payload",
    JSON.stringify({
      slug: "rig-helper",
      category: "workflow",
      tags: ["rigging", "symmetry"],
      channel: "stable",
    }),
  );
  form.set(
    "packageFile",
    new Blob([jarBytes], { type: "application/java-archive" }),
    "rig-helper-1.4.0.jar",
  );

  const requestedGetUrls = [];
  let inFlightGets = 0;
  let maxConcurrentGets = 0;

  const mockGitHubFetch = async (rawUrl, init = {}) => {
    const url = String(rawUrl);
    const method = (init.method ?? "GET").toUpperCase();
    if (method === "GET") {
      requestedGetUrls.push(url);
      inFlightGets += 1;
      maxConcurrentGets = Math.max(maxConcurrentGets, inFlightGets);
    }
    try {
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (
        url === "https://api.github.com/app/installations/54321/access_tokens" &&
        method === "POST"
      ) {
        return new Response(JSON.stringify({ token: "ghs_direct_tok" }), { status: 201 });
      }
      if (
        url.startsWith(
          "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls?state=open",
        ) ||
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
        return new Response(JSON.stringify({ object: { sha: "e".repeat(40) } }), { status: 200 });
      }
      if (
        url.startsWith(
          "https://api.github.com/repos/turboism/turboism-plugin-directory/releases/tags/",
        ) &&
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
            id: 901,
            tag_name: body.tag_name,
            published_at: "2026-10-15T12:00:00Z",
            upload_url:
              "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/901/assets{?name,label}",
            assets: [],
          }),
          { status: 201 },
        );
      }
      if (
        url.startsWith(
          "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/901/assets?name=",
        )
      ) {
        const assetName = new URL(url).searchParams.get("name");
        const uploadedBytes = Buffer.from(init.body);
        return new Response(
          JSON.stringify({
            id: 902,
            name: assetName,
            size: uploadedBytes.byteLength,
          }),
          { status: 201 },
        );
      }
      if (
        url.startsWith(
          "https://api.github.com/repos/turboism/turboism-plugin-directory/git/ref/tags/",
        )
      ) {
        throw new Error(`Unexpected tag ref lookup on newly created release: ${url}`);
      }
      if (
        url.startsWith(
          "https://api.github.com/repos/turboism/turboism-plugin-directory/git/ref/heads/submission/",
        ) &&
        method === "GET"
      ) {
        return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      }
      if (
        url === "https://api.github.com/repos/turboism/turboism-plugin-directory/git/refs" &&
        method === "POST"
      ) {
        return new Response(JSON.stringify({ ref: "refs/heads/submission/x" }), { status: 201 });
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
        return new Response(JSON.stringify({ content: { path: url } }), { status: 201 });
      }
      if (
        url === "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls" &&
        method === "POST"
      ) {
        return new Response(
          JSON.stringify({ number: 79, html_url: `${DIRECTORY_HOSTED_REPO_URL}/pull/79` }),
          { status: 201 },
        );
      }
      if (
        url ===
          "https://api.github.com/repos/turboism/turboism-plugin-directory/issues/79/labels" &&
        method === "POST"
      ) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (
        url === "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls/79/merge" &&
        method === "PUT"
      ) {
        return new Response(JSON.stringify({ sha: "e".repeat(40), merged: true }), { status: 200 });
      }
      if (
        url.startsWith(
          "https://api.github.com/repos/turboism/turboism-plugin-directory/git/refs/heads/submission/",
        ) &&
        method === "DELETE"
      ) {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unhandled fetch ${method} ${url}`);
    } finally {
      if (method === "GET") {
        inFlightGets -= 1;
      }
    }
  };

  const res = await handleSubmissionsSubmit(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/submit`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
      },
      body: form,
    }),
    {
      env,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
      fetchImpl: mockGitHubFetch,
    },
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.manifest.repository.sourceRevision, "e".repeat(40));

  // Verify independent read-only pre-checks executed concurrently and no GET URL was duplicated.
  assert.ok(
    maxConcurrentGets >= 4,
    `expected concurrent pre-check GETs (>=4), observed ${maxConcurrentGets}`,
  );
  const uniqueGetUrls = new Set(requestedGetUrls);
  assert.equal(
    requestedGetUrls.length,
    uniqueGetUrls.size,
    `expected zero duplicate GET URLs, got: ${JSON.stringify(requestedGetUrls)}`,
  );
});
