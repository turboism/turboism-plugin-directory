import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import {
  normalizeUploadedArchive,
  normalizeUploadedDirectoryEntries,
} from "../../lib/submissions/archive-normalizer.mjs";
import {
  handleSubmissionsPreflight,
  handleSubmissionsSubmit,
} from "../../lib/submissions/http.mjs";
import {
  DIRECTORY_HOSTED_REPO_ID,
  DIRECTORY_HOSTED_REPO_URL,
  OWNERSHIP_FORMAT,
  OWNERSHIP_SCHEMA_VERSION,
  parseOwnershipRegistry,
} from "../../lib/submissions/ownership.mjs";
import {
  runSubmissionPreflight,
  validatePep440RequiresPython,
} from "../../lib/submissions/preflight.mjs";
import publishContract from "../../lib/submissions/publish-contract.json" with { type: "json" };
import { listEligibleRepositoryReleases } from "../../lib/submissions/github-client.mjs";
import { extractJarReadmes } from "../../lib/catalog-v2/readme.mjs";
import {
  DEFAULT_PYTHON_API,
  MAX_PYTHON_MANIFEST_BYTES,
  MAX_PYTHON_PERMISSIONS,
  validateAndNormalizePythonManifest,
} from "../../lib/catalog-v2/python-manifest.mjs";
import { PERMISSION_TAXONOMY } from "../../lib/permissions/taxonomy.mjs";
import { ingestSubmissionManifest } from "../../scripts/catalog-v2/ingest-submission.mjs";
import {
  MAX_ARTIFACT_SIZE,
  MAX_CUBISM_VERSIONS,
  MAX_DESCRIPTOR_BYTES,
  MAX_JAR_ENTRIES,
  MAX_PERMISSIONS,
  bindReleaseToDescriptor,
  inspectJarFile,
  validateCatalogBytes,
} from "../../lib/catalog-v2/catalog.mjs";
import { projectCatalogToDirectory } from "../../lib/directory-view.mjs";
import { parseZipCentralDirectory, readZipEntryBytes } from "../../lib/zip/archive-reader.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "python-zip-test-session-secret-0123456789abcdef";
const TEST_USER = {
  githubId: 889002,
  login: "py-samples",
  name: "Py Samples",
  avatarUrl: "https://avatars.githubusercontent.com/u/889002",
};
const DIRECTORY_REPO = "turboism/turboism-plugin-directory";

const ENV = {
  NODE_ENV: "production",
  PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
  AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
  GITHUB_DIRECTORY_REPO: DIRECTORY_REPO,
  GITHUB_DIRECTORY_BASE_BRANCH: "main",
};

function makeBaseCatalog() {
  return {
    format: "turboism.plugin.catalog",
    schemaVersion: 2,
    catalogVersion: 1,
    publishedAt: "2026-09-01T00:00:00Z",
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

function makePythonPluginZip(descriptorOverrides = {}) {
  const descriptor = {
    schemaVersion: 2,
    id: "com.example.quick-hello",
    name: "Python Quick Hello",
    version: "1.0.0",
    description: "Sample Python plugin packaged as a .zip archive.",
    language: "py",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: { requiresCubism: false },
    authors: [{ name: "Example Samples" }],
    permissions: ["turboism.action.register"],
    ...descriptorOverrides,
  };
  return makeZip([
    { name: "py-quick-hello/plugin.json", data: JSON.stringify(descriptor) },
    { name: "py-quick-hello/main.py", data: "def enable():\n    pass\n" },
  ]);
}

function makeDirectUploadForm({ payload = {}, fileName = "py-quick-hello.zip", bytes }) {
  const form = new FormData();
  form.set("payload", JSON.stringify(payload));
  form.set("packageFile", new Blob([bytes], { type: "application/zip" }), fileName);
  return form;
}

function postPreflight(form) {
  return handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sealSession(TEST_USER, TEST_SESSION_SECRET)}`,
      },
      body: form,
    }),
    {
      env: ENV,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
      fetchImpl: () => {
        throw new Error("Python direct-upload preflight must not call the GitHub API");
      },
    },
  );
}

test("Python ZIP preflight rejects a non reverse-domain plugin id", async () => {
  const zipBytes = makePythonPluginZip({ id: "py-quick-hello" });
  const normalizedForPreflight = await normalizeUploadedArchive({
    bytes: zipBytes,
    fileName: "py-quick-hello.zip",
  });
  const result = runSubmissionPreflight({
    jarPathOrBytes: normalizedForPreflight.jarBytes,
    slug: "py-quick-hello-fixed",
    assetFileName: "py-quick-hello.zip",
    artifactUrl: `https://github.com/${DIRECTORY_REPO}/releases/download/third-party-py-quick-hello-fixed-v1.0.0/py-quick-hello.zip`,
    releaseUrl: `https://github.com/${DIRECTORY_REPO}/releases/tag/third-party-py-quick-hello-fixed-v1.0.0`,
    publishedAt: "2026-09-01T00:00:00Z",
    sourceRevision: "a".repeat(40),
    submitter: {
      githubId: 889002,
      login: "py-samples",
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: 1309015710,
      url: `https://github.com/${DIRECTORY_REPO}`,
      releaseTag: "third-party-py-quick-hello-fixed-v1.0.0",
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.errors.map((issue) => issue.path),
    ["pluginId"],
  );
});

test("Python ZIP direct upload returns a canonical SubmissionManifest that ingests into catalog and ownership", async () => {
  const zipBytes = makePythonPluginZip();
  const response = await postPreflight(
    makeDirectUploadForm({
      bytes: zipBytes,
      payload: {
        category: "development",
        tags: ["test"],
        authorOverride: "小冷",
        homepageUrl: "https://www.example.com",
        summaryOverrides: { zh: "测试插件", en: "Test plugin", ja: "テスト", ko: "테스트" },
      },
    }),
  );

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true, JSON.stringify(body));

  // The manifest must use the same shape as JAR submissions, otherwise preview/submit dereference undefined fields.
  assert.equal(body.manifest.format, "turboism.plugin.submission");
  assert.equal(body.manifest.schemaVersion, 1);
  assert.equal(body.manifest.repository.url, `https://github.com/${DIRECTORY_REPO}`);
  assert.equal(body.manifest.submitter.verificationReason, "direct_package_upload");
  assert.equal(body.manifest.plugin.id, "com.example.quick-hello");
  assert.equal(body.manifest.plugin.author, "小冷");
  assert.equal(body.manifest.release.runtime, "python");

  // Locale overrides are keyed by canonical locale ("zh" normalizes to "zh-Hans").
  assert.equal(body.manifest.plugin.summary, "Test plugin");
  assert.equal(body.manifest.plugin.localizations["zh-Hans"].summary, "测试插件");
  assert.equal(body.manifest.plugin.localizations.ja.summary, "テスト");
  assert.equal(body.preview.card.id, "com.example.quick-hello");
  assert.equal(body.preview.card.repository, "https://www.example.com/");

  // The L2 audit panel renders these fields directly from the Python AST static analyzer.
  assert.deepEqual(body.preview.bytecodeAudit, {
    status: "python-ast",
    scannedClassCount: 1,
    riskLevel: "low",
    undeclaredCapabilities: [],
    findings: [],
  });

  const normalized = await normalizeUploadedArchive({
    bytes: zipBytes,
    fileName: "py-quick-hello.zip",
    descriptorOverrides: { category: "development", tags: ["test"] },
  });
  const ingested = ingestSubmissionManifest({
    manifest: body.manifest,
    jarPathOrBytes: normalized.jarBytes,
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });
  assert.equal(ingested.ok, true, JSON.stringify(ingested.errors));
  assert.equal(validateCatalogBytes(ingested.catalogBytes).ok, true);
  assert.equal(ingested.catalog.plugins[0].id, "com.example.quick-hello");
  assert.equal(ingested.catalog.plugins[0].releases[0].runtime, "python");

  const registry = parseOwnershipRegistry(ingested.ownershipText);
  assert.equal(registry.ok, true);
  assert.equal(
    registry.registry.claims["com.example.quick-hello"].ownerGithubId,
    TEST_USER.githubId,
  );
});

test("Python ZIP direct upload submit stages a hosted .zip release and commits a python manifest", async () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const env = {
    ...ENV,
    GITHUB_SUBMISSION_APP_ID: "98765",
    GITHUB_SUBMISSION_INSTALLATION_ID: "54321",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
  };
  const api = `https://api.github.com/repos/${DIRECTORY_REPO}`;

  let releaseTag = "";
  let uploadedAssetName = "";
  let uploadedAssetBytes = null;
  let committedManifest = null;

  const mockGitHubFetch = async (rawUrl, init = {}) => {
    const url = String(rawUrl);
    const method = (init.method ?? "GET").toUpperCase();
    if (
      url === "https://api.github.com/app/installations/54321/access_tokens" &&
      method === "POST"
    ) {
      return new Response(JSON.stringify({ token: "ghs_python" }), { status: 201 });
    }
    if (url === api && method === "GET") {
      return new Response(
        JSON.stringify({
          id: DIRECTORY_HOSTED_REPO_ID,
          full_name: DIRECTORY_REPO,
          default_branch: "main",
        }),
        { status: 200 },
      );
    }
    if (url === `${api}/git/ref/heads/main`) {
      return new Response(JSON.stringify({ object: { sha: "c".repeat(40) } }), { status: 200 });
    }
    if (url.startsWith(`${api}/releases/tags/`)) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (url === `${api}/releases` && method === "POST") {
      releaseTag = JSON.parse(init.body).tag_name;
      return new Response(
        JSON.stringify({
          id: 901,
          tag_name: releaseTag,
          published_at: "2026-10-15T12:00:00Z",
          upload_url: `https://uploads.github.com/repos/${DIRECTORY_REPO}/releases/901/assets{?name,label}`,
          assets: [],
        }),
        { status: 201 },
      );
    }
    if (
      url.startsWith(`https://uploads.github.com/repos/${DIRECTORY_REPO}/releases/901/assets?name=`)
    ) {
      uploadedAssetName = new URL(url).searchParams.get("name");
      uploadedAssetBytes = Buffer.from(init.body);
      return new Response(
        JSON.stringify({
          id: 902,
          name: uploadedAssetName,
          size: uploadedAssetBytes.byteLength,
          browser_download_url: `${DIRECTORY_HOSTED_REPO_URL}/releases/download/${releaseTag}/${uploadedAssetName}`,
        }),
        { status: 201 },
      );
    }
    if (url.startsWith(`${api}/git/ref/tags/`)) {
      return new Response(JSON.stringify({ object: { type: "commit", sha: "d".repeat(40) } }), {
        status: 200,
      });
    }
    if (url.startsWith(`${api}/git/ref/heads/submission/`) && method === "GET") {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (url === `${api}/git/refs` && method === "POST") {
      return new Response(JSON.stringify({ ref: "refs/heads/submission/x" }), { status: 201 });
    }
    if (url.startsWith(`${api}/contents/catalog/v2/submissions/`) && method === "GET") {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (url.startsWith(`${api}/contents/catalog/v2/submissions/`) && method === "PUT") {
      const put = JSON.parse(init.body);
      committedManifest = JSON.parse(Buffer.from(put.content, "base64").toString("utf8"));
      return new Response(JSON.stringify({ content: { path: url } }), { status: 201 });
    }
    if (url.startsWith(`${api}/pulls?state=open`) || url.startsWith(`${api}/issues?state=open`)) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url === `${api}/pulls` && method === "POST") {
      return new Response(
        JSON.stringify({ number: 78, html_url: `${DIRECTORY_HOSTED_REPO_URL}/pull/78` }),
        { status: 201 },
      );
    }
    if (url === `${api}/issues/78/labels` && method === "POST") {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url === `${api}/pulls/78/merge` && method === "PUT") {
      return new Response(JSON.stringify({ sha: "e".repeat(40), merged: true }), { status: 200 });
    }
    if (url.startsWith(`${api}/git/refs/heads/submission/`) && method === "DELETE") {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unhandled fetch ${method} ${url}`);
  };

  const zipBytes = makePythonPluginZip();
  const response = await handleSubmissionsSubmit(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/submit`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sealSession(TEST_USER, TEST_SESSION_SECRET)}`,
      },
      body: makeDirectUploadForm({ bytes: zipBytes, payload: { category: "development" } }),
    }),
    {
      env,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
      fetchImpl: mockGitHubFetch,
    },
  );

  assert.equal(response.status, 201, await response.clone().text());
  const body = await response.json();
  assert.equal(body.ok, true, JSON.stringify(body));
  assert.equal(body.pr.autoMerged, true);

  // A .zip asset must be staged and uploaded, not rejected by the JAR-only filename check.
  assert.match(releaseTag, /^third-party-[a-z0-9]+-v1\.0\.0$/);
  assert.match(uploadedAssetName, /\.zip$/);
  assert.equal(
    uploadedAssetBytes.byteLength,
    (
      await normalizeUploadedArchive({
        bytes: zipBytes,
        fileName: "py-quick-hello.zip",
        descriptorOverrides: { category: "development" },
      })
    ).jarBytes.byteLength,
  );
  assert.equal(committedManifest.release.runtime, "python");
  assert.equal(committedManifest.release.artifact.mediaType, "application/zip");
  assert.match(committedManifest.release.artifact.fileName, /\.zip$/);
  assert.equal(committedManifest.repository.sourceRevision, "c".repeat(40));
  assert.equal(committedManifest.submittedAt, "2026-10-15T12:00:00Z");
});

test("listEligibleRepositoryReleases accepts Python .zip release assets and completes preflight", async () => {
  const tagSha = "e".repeat(40);
  const releases = await listEligibleRepositoryReleases({
    owner: "py-samples",
    repo: "quick-hello",
    authToken: "gho_test",
    fetchImpl: async (url) => {
      if (String(url).includes("/releases?")) {
        return new Response(
          JSON.stringify([
            {
              id: 42,
              tag_name: "v1.0.0",
              name: "v1.0.0",
              html_url: "https://github.com/py-samples/quick-hello/releases/tag/v1.0.0",
              draft: false,
              prerelease: false,
              published_at: "2026-10-15T12:00:00Z",
              assets: [
                {
                  id: 101,
                  name: "py-quick-hello-1.0.0.zip",
                  size: 1024,
                  browser_download_url:
                    "https://github.com/py-samples/quick-hello/releases/download/v1.0.0/py-quick-hello-1.0.0.zip",
                },
                {
                  id: 102,
                  name: "notes.txt",
                  size: 64,
                  browser_download_url:
                    "https://github.com/py-samples/quick-hello/releases/download/v1.0.0/notes.txt",
                },
              ],
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (String(url).includes("/tags?")) {
        return new Response(JSON.stringify([{ name: "v1.0.0", commit: { sha: tagSha } }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected GitHub URL: ${url}`);
    },
  });

  assert.equal(releases.length, 1);
  assert.equal(releases[0].assets.length, 1);
  assert.equal(releases[0].assets[0].name, "py-quick-hello-1.0.0.zip");
  assert.equal(releases[0].assets[0].contentType, "application/zip");
  assert.equal(releases[0].sourceRevision, tagSha);

  const zipBytes = makePythonPluginZip();
  const preflight = runSubmissionPreflight({
    jarPathOrBytes: zipBytes,
    slug: "py-quick-hello",
    assetFileName: releases[0].assets[0].name,
    artifactUrl: releases[0].assets[0].browserDownloadUrl,
    releaseUrl: releases[0].htmlUrl,
    publishedAt: releases[0].publishedAt,
    sourceRevision: releases[0].sourceRevision,
    submitter: {
      githubId: TEST_USER.githubId,
      login: TEST_USER.login,
      verificationReason: "repo_owner",
    },
    repository: {
      id: 999111,
      url: "https://github.com/py-samples/quick-hello",
      releaseTag: releases[0].tagName,
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });
  assert.equal(preflight.ok, true, JSON.stringify(preflight.errors));
  assert.equal(preflight.manifest.release.artifact.mediaType, "application/zip");
});

test("Python ZIP preflight preserves archive READMEs across en/zh/ja/ko and reads environment.requiresCubism", () => {
  const descriptor = {
    schemaVersion: 2,
    id: "com.example.cubism-py",
    name: "Cubism Python Plugin",
    version: "1.0.0",
    description: "Python plugin requiring Cubism.",
    language: "py",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: { requiresCubism: true, ui: "swing" },
    authors: [{ name: "Example Samples" }],
    permissions: ["turboism.action.register"],
    dependencies: [{ id: "com.example.base", versionRange: "[1.0.0,2.0.0)", optional: true }],
  };
  const cubismSidecar = {
    format: "turboism.plugin-cubism-versions/v1",
    plugin: "com.example.cubism-py",
    supportedVersions: ["5.3.02"],
  };
  const zipBytes = makeZip([
    { name: "cubism-py/plugin.json", data: JSON.stringify(descriptor) },
    { name: "cubism-py/main.py", data: "def enable():\n    pass\n" },
    { name: "cubism-py/cubism-versions.json", data: JSON.stringify(cubismSidecar) },
    { name: "cubism-py/README.md", data: "# English README\n" },
    { name: "cubism-py/README_zh.md", data: "# 中文 README\n" },
    { name: "cubism-py/README_ja.md", data: "# 日本語 README\n" },
    { name: "cubism-py/README_ko.md", data: "# 한국어 README\n" },
  ]);

  const extracted = extractJarReadmes(zipBytes);
  assert.equal(extracted.en.content, "# English README\n");
  assert.equal(extracted.zh.content, "# 中文 README\n");
  assert.equal(extracted.ja.content, "# 日本語 README\n");
  assert.equal(extracted.ko.content, "# 한국어 README\n");

  const result = runSubmissionPreflight({
    jarPathOrBytes: zipBytes,
    slug: "cubism-py",
    assetFileName: "cubism-py-1.0.0.zip",
    artifactUrl:
      "https://github.com/py-samples/cubism-py/releases/download/v1.0.0/cubism-py-1.0.0.zip",
    releaseUrl: "https://github.com/py-samples/cubism-py/releases/tag/v1.0.0",
    publishedAt: "2026-10-15T12:00:00Z",
    sourceRevision: "c".repeat(40),
    submitter: {
      githubId: TEST_USER.githubId,
      login: TEST_USER.login,
      verificationReason: "repo_owner",
    },
    repository: {
      id: 999112,
      url: "https://github.com/py-samples/cubism-py",
      releaseTag: "v1.0.0",
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });

  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.manifest.release.requiresCubism, true);
  assert.deepEqual(result.manifest.release.cubismVersions, ["5.3.02"]);
  assert.equal(result.manifest.readmes.en, "# English README\n");
  assert.equal(result.manifest.readmes.zh, "# 中文 README\n");
  assert.equal(result.manifest.readmes.ja, "# 日本語 README\n");
  assert.equal(result.manifest.readmes.ko, "# 한국어 README\n");
});

test("extractJarReadmes supports root Python ZIP READMEs and rejects traversal or symlinks", () => {
  const rootZip = makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        schemaVersion: 2,
        id: "com.example.root",
        name: "Root",
        version: "1.0.0",
        language: "py",
        entry: "main.py",
      }),
    },
    { name: "README.md", data: "Root EN" },
    { name: "README_ja.md", data: "Root JA" },
  ]);
  const extracted = extractJarReadmes(rootZip);
  assert.equal(extracted.en.content, "Root EN");
  assert.equal(extracted.ja.content, "Root JA");

  const traversalZip = makeZip([{ name: "../README.md", data: "evil" }]);
  assert.throws(() => extractJarReadmes(traversalZip), /Unsafe archive entry path/);

  // Create a ZIP with a Unix symlink externalAttrs (0o120777 << 16)
  const symlinkZip = makeZip([{ name: "README.md", data: "/etc/passwd" }]);
  const cdOffset = symlinkZip.readUInt32LE(symlinkZip.length - 6);
  symlinkZip.writeUInt32LE((0o120777 << 16) >>> 0, cdOffset + 38);
  assert.throws(() => extractJarReadmes(symlinkZip), /Symbolic link entry is not allowed/);
});

test("bindReleaseToDescriptor verifies Python turboismApi, requiresCubism, permissions, and dependencies", () => {
  const descriptor = {
    schemaVersion: 2,
    id: "com.example.py-bind",
    name: "Py Bind",
    version: "1.2.0",
    language: "py",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: { requiresCubism: true },
    permissions: ["turboism.action.register", { id: "turboism.config.plugin.read", scope: "user" }],
    dependencies: [{ id: "com.example.dep", versionRange: "[1.0.0,2.0.0)", optional: true }],
    hotReload: true,
  };
  const release = {
    version: "1.2.0",
    turboismApi: "[0.70.0,1.0.0)",
    requiresCubism: true,
    permissions: [
      {
        id: "turboism.action.register",
        scope: "application",
        reason: "Declared by Python plugin manifest.",
      },
      {
        id: "turboism.config.plugin.read",
        scope: "user",
        reason: "Declared by Python plugin manifest.",
      },
    ],
    dependencies: [
      { id: "com.example.dep", version: "[1.0.0,2.0.0)", type: "optional", ordering: "after" },
    ],
    hotReload: true,
  };

  assert.deepEqual(bindReleaseToDescriptor(release, "com.example.py-bind", descriptor), {
    ok: true,
  });

  const badApi = bindReleaseToDescriptor(
    { ...release, turboismApi: "[0.80.0,1.0.0)" },
    "com.example.py-bind",
    descriptor,
  );
  assert.equal(badApi.ok, false);
  assert.ok(badApi.issues.some((i) => i.path === "descriptor.turboismApi"));

  const badCubism = bindReleaseToDescriptor(
    { ...release, requiresCubism: false },
    "com.example.py-bind",
    descriptor,
  );
  assert.equal(badCubism.ok, false);
  assert.ok(badCubism.issues.some((i) => i.path === "descriptor.environment.requiresCubism"));

  const badPerms = bindReleaseToDescriptor(
    { ...release, permissions: [] },
    "com.example.py-bind",
    descriptor,
  );
  assert.equal(badPerms.ok, false);
  assert.ok(badPerms.issues.some((i) => i.path === "descriptor.permissions"));

  const badDeps = bindReleaseToDescriptor(
    { ...release, dependencies: [] },
    "com.example.py-bind",
    descriptor,
  );
  assert.equal(badDeps.ok, false);
  assert.ok(badDeps.issues.some((i) => i.path === "descriptor.dependencies"));
});

function runPreflightForPythonZip(zipBytes, slug = "py-vendor-test") {
  return runSubmissionPreflight({
    jarPathOrBytes: zipBytes,
    slug,
    assetFileName: `${slug}.zip`,
    artifactUrl: `https://github.com/${DIRECTORY_REPO}/releases/download/third-party-${slug}-v1.0.0/${slug}.zip`,
    releaseUrl: `https://github.com/${DIRECTORY_REPO}/releases/tag/third-party-${slug}-v1.0.0`,
    publishedAt: "2026-09-01T00:00:00Z",
    sourceRevision: "a".repeat(40),
    submitter: {
      githubId: 889002,
      login: "py-samples",
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: DIRECTORY_HOSTED_REPO_ID,
      url: DIRECTORY_HOSTED_REPO_URL,
      releaseTag: `third-party-${slug}-v1.0.0`,
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });
}

function makePythonZipWithEntries(descriptorOverrides, extraEntries = []) {
  const descriptor = {
    schemaVersion: 2,
    id: "com.example.py-vendor",
    name: "Python Vendor Plugin",
    version: "1.0.0",
    description: "Python plugin with vendored dependencies.",
    language: "py",
    entry: "main.py",
    turboismApi: "[0.70.17,)",
    environment: { requiresCubism: false },
    authors: [{ name: "Example Samples" }],
    permissions: ["turboism.action.register"],
    ...descriptorOverrides,
  };
  return makeZip([
    { name: "py-vendor/plugin.json", data: JSON.stringify(descriptor) },
    { name: "py-vendor/main.py", data: "def enable():\n    pass\n" },
    ...extraEntries,
  ]);
}

function setZipEntryExternalAttrs(zipBytes, targetEntryName, externalAttrs) {
  const cdOffset = zipBytes.readUInt32LE(zipBytes.length - 6);
  const totalEntries = zipBytes.readUInt16LE(zipBytes.length - 12);
  let offset = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    const nameLen = zipBytes.readUInt16LE(offset + 28);
    const extraLen = zipBytes.readUInt16LE(offset + 30);
    const commentLen = zipBytes.readUInt16LE(offset + 32);
    const name = zipBytes.toString("utf8", offset + 46, offset + 46 + nameLen);
    if (name === targetEntryName) {
      zipBytes.writeUInt32LE(externalAttrs >>> 0, offset + 38);
      return zipBytes;
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`Entry not found in ZIP: ${targetEntryName}`);
}

test("Python ZIP preflight admits valid python.requiresPython and python.vendorDir when vendor/ exists", () => {
  const withVendorFiles = makePythonZipWithEntries(
    { python: { requiresPython: ">=3.10", vendorDir: "vendor" } },
    [{ name: "py-vendor/vendor/helper/__init__.py", data: "VALUE = 1\n" }],
  );
  const passWithFiles = runPreflightForPythonZip(withVendorFiles);
  assert.equal(passWithFiles.ok, true, JSON.stringify(passWithFiles.errors));

  const withEmptyVendorDir = makePythonZipWithEntries(
    { python: { requiresPython: ">=3.10", vendorDir: "vendor" } },
    [{ name: "py-vendor/vendor/", data: "" }],
  );
  const passWithDir = runPreflightForPythonZip(withEmptyVendorDir);
  assert.equal(passWithDir.ok, true, JSON.stringify(passWithDir.errors));

  const requiresOnly = makePythonZipWithEntries({ python: { requiresPython: ">=3.10" } });
  const passRequiresOnly = runPreflightForPythonZip(requiresOnly);
  assert.equal(passRequiresOnly.ok, true, JSON.stringify(passRequiresOnly.errors));
});

test("Python ZIP preflight rejects unknown python fields, invalid requiresPython, and unsafe or missing vendorDir", () => {
  const unknownKeyZip = makePythonZipWithEntries(
    { python: { requiresPython: ">=3.10", vendorDir: "vendor", extraFlag: true } },
    [{ name: "py-vendor/vendor/pkg.py", data: "x = 1\n" }],
  );
  const unknownKeyResult = runPreflightForPythonZip(unknownKeyZip);
  assert.equal(unknownKeyResult.ok, false);
  assert.ok(unknownKeyResult.errors.some((e) => e.path === "descriptor.python.extraFlag"));

  const nonObjectZip = makePythonZipWithEntries({ python: "invalid" });
  const nonObjectResult = runPreflightForPythonZip(nonObjectZip);
  assert.equal(nonObjectResult.ok, false);
  assert.ok(nonObjectResult.errors.some((e) => e.path === "descriptor.python"));

  const emptyReqZip = makePythonZipWithEntries({ python: { requiresPython: "   " } });
  const emptyReqResult = runPreflightForPythonZip(emptyReqZip);
  assert.equal(emptyReqResult.ok, false);
  assert.ok(emptyReqResult.errors.some((e) => e.path === "descriptor.python.requiresPython"));

  for (const badVendorDir of [
    "../vendor",
    "vendor/../other",
    "/vendor",
    "vendor\\sub",
    "C:vendor",
  ]) {
    const badPathZip = makePythonZipWithEntries({ python: { vendorDir: badVendorDir } });
    const badPathResult = runPreflightForPythonZip(badPathZip);
    assert.equal(badPathResult.ok, false, `Expected failure for vendorDir=${badVendorDir}`);
    assert.ok(badPathResult.errors.some((e) => e.path === "descriptor.python.vendorDir"));
  }

  const missingVendorZip = makePythonZipWithEntries({ python: { vendorDir: "vendor" } });
  const missingVendorResult = runPreflightForPythonZip(missingVendorZip);
  assert.equal(missingVendorResult.ok, false);
  assert.ok(missingVendorResult.errors.some((e) => e.path === "descriptor.python.vendorDir"));

  const fileAsVendorZip = makePythonZipWithEntries({ python: { vendorDir: "vendor" } }, [
    { name: "py-vendor/vendor", data: "not a directory" },
  ]);
  const fileAsVendorResult = runPreflightForPythonZip(fileAsVendorZip);
  assert.equal(fileAsVendorResult.ok, false);
  assert.ok(fileAsVendorResult.errors.some((e) => e.path === "descriptor.python.vendorDir"));

  const symlinkInsideVendorZip = makePythonZipWithEntries({ python: { vendorDir: "vendor" } }, [
    { name: "py-vendor/vendor/link.py", data: "/etc/passwd" },
  ]);
  setZipEntryExternalAttrs(symlinkInsideVendorZip, "py-vendor/vendor/link.py", 0o120777 << 16);
  const symlinkInsideResult = runPreflightForPythonZip(symlinkInsideVendorZip);
  assert.equal(symlinkInsideResult.ok, false);
  assert.ok(symlinkInsideResult.errors.some((e) => e.path === "descriptor.python.vendorDir"));

  const symlinkVendorZip = makePythonZipWithEntries({ python: { vendorDir: "vendor" } }, [
    { name: "py-vendor/vendor", data: "/etc" },
  ]);
  setZipEntryExternalAttrs(symlinkVendorZip, "py-vendor/vendor", 0o120777 << 16);
  const symlinkVendorResult = runPreflightForPythonZip(symlinkVendorZip);
  assert.equal(symlinkVendorResult.ok, false);
  assert.ok(symlinkVendorResult.errors.some((e) => e.path === "descriptor.python.vendorDir"));
});

test("official Python starter template manifest with python.requiresPython and vendorDir passes normalization and preflight", async () => {
  const starterManifest = {
    schemaVersion: 2,
    id: "com.example.starter-python",
    name: "Starter Python Plugin",
    version: "1.0.0",
    description: "Starter Python plugin from official template.",
    authors: ["Example Author"],
    license: "MIT",
    language: "python",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: { requiresCubism: false },
    python: {
      requiresPython: ">=3.10",
      vendorDir: "vendor",
    },
    permissions: [],
    dependencies: [],
  };
  const zipBytes = makeZip([
    { name: "plugin.json", data: JSON.stringify(starterManifest, null, 2) },
    { name: "main.py", data: "def on_enable(ctx):\n    pass\n" },
    { name: "vendor/helper.py", data: "VALUE = 42\n" },
  ]);

  const normalized = await normalizeUploadedArchive({
    bytes: zipBytes,
    fileName: "starter-python.zip",
  });
  assert.equal(normalized.ok, true, normalized.message);
  assert.equal(normalized.runtime, "python");

  const preflight = runSubmissionPreflight({
    jarPathOrBytes: normalized.jarBytes,
    slug: "starter-python",
    assetFileName: "starter-python.zip",
    artifactUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/download/third-party-starter-v1.0.0/starter-python.zip`,
    releaseUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/tag/third-party-starter-v1.0.0`,
    publishedAt: "2026-10-15T12:00:00Z",
    sourceRevision: "a".repeat(40),
    submitter: {
      githubId: TEST_USER.githubId,
      login: TEST_USER.login,
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: DIRECTORY_HOSTED_REPO_ID,
      url: DIRECTORY_HOSTED_REPO_URL,
      releaseTag: "third-party-starter-v1.0.0",
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });
  assert.equal(preflight.ok, true, JSON.stringify(preflight.errors));
  assert.equal(preflight.manifest.release.runtime, "python");
  assert.equal(preflight.manifest.bytecodeAudit.scannedClassCount, 2);
  assert.equal(preflight.manifest.bytecodeAudit.vendoredFileCount, 1);
  assert.equal(preflight.manifest.bytecodeAudit.riskLevel, "low");
});

test("Python ZIP preflight rejects descriptor.entry inside vendorDir or non-.py files", () => {
  // Entry inside default vendor/ directory
  const defaultVendorEntryZip = makePythonZipWithEntries({ entry: "vendor/main.py" }, [
    { name: "py-vendor/vendor/main.py", data: "def enable():\n    pass\n" },
  ]);
  const defaultVendorResult = runPreflightForPythonZip(defaultVendorEntryZip);
  assert.equal(defaultVendorResult.ok, false);
  assert.ok(
    defaultVendorResult.errors.some(
      (e) => e.path === "descriptor.entry" && /vendorDir/i.test(e.message),
    ),
    `Expected descriptor.entry vendorDir error, got ${JSON.stringify(defaultVendorResult.errors)}`,
  );

  // Entry inside custom python.vendorDir
  const customVendorEntryZip = makePythonZipWithEntries(
    {
      entry: "third_party/libs/boot.py:Plugin",
      python: { requiresPython: ">=3.10", vendorDir: "third_party/libs" },
    },
    [{ name: "py-vendor/third_party/libs/boot.py", data: "class Plugin:\n    pass\n" }],
  );
  const customVendorResult = runPreflightForPythonZip(customVendorEntryZip);
  assert.equal(customVendorResult.ok, false);
  assert.ok(
    customVendorResult.errors.some(
      (e) => e.path === "descriptor.entry" && /third_party\/libs/.test(e.message),
    ),
    `Expected custom vendorDir entry error, got ${JSON.stringify(customVendorResult.errors)}`,
  );

  // Entry pointing to .pyc or .pyw file
  for (const [entryName, filePath] of [
    ["main.pyc", "py-vendor/main.pyc"],
    ["main.pyw", "py-vendor/main.pyw"],
  ]) {
    const nonPyEntryZip = makePythonZipWithEntries({ entry: entryName }, [
      { name: filePath, data: "print('hi')\n" },
    ]);
    const nonPyResult = runPreflightForPythonZip(nonPyEntryZip);
    assert.equal(nonPyResult.ok, false, `Expected failure for entry=${entryName}`);
    assert.ok(
      nonPyResult.errors.some((e) => e.path === "descriptor.entry" && /\.py/.test(e.message)),
      `Expected .py entry error for ${entryName}, got ${JSON.stringify(nonPyResult.errors)}`,
    );
  }
});

test("Python ZIP preflight rejects precompiled bytecode (.pyc/.pyo) and nested archives (.whl/.egg)", () => {
  const disallowedFiles = [
    "py-vendor/__pycache__/main.cpython-311.pyc",
    "py-vendor/vendor/helper.pyo",
    "py-vendor/vendor/dep-1.0.0-py3-none-any.whl",
    "py-vendor/vendor/dep-1.0.0.egg",
  ];
  for (const filePath of disallowedFiles) {
    const zipBytes = makePythonZipWithEntries({}, [{ name: filePath, data: "binary-payload" }]);
    const result = runPreflightForPythonZip(zipBytes);
    assert.equal(result.ok, false, `Expected preflight rejection for ${filePath}`);
    assert.ok(
      result.errors.some((e) => e.path === `zip.entry.${filePath}` && e.message.includes(filePath)),
      `Expected specific entry error for ${filePath}, got ${JSON.stringify(result.errors)}`,
    );
  }
});

test("Python ZIP preflight flags dangerous vendored code and native extensions in bytecodeAudit", () => {
  const dangerousVendorZip = makePythonZipWithEntries(
    { python: { requiresPython: ">=3.10", vendorDir: "vendor" } },
    [
      { name: "py-vendor/vendor/evil.py", data: "import os\nos.system('whoami')\n" },
      { name: "py-vendor/vendor/_native.so", data: Buffer.from([0x7f, 0x45, 0x4c, 0x46]) },
    ],
  );
  const result = runPreflightForPythonZip(dangerousVendorZip);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const audit = result.manifest.bytecodeAudit;
  assert.equal(audit.status, "python-ast");
  assert.equal(audit.scannedClassCount, 2);
  assert.equal(audit.vendoredFileCount, 1);
  assert.deepEqual(audit.nativeExtensionFiles, ["py-vendor/vendor/_native.so"]);
  assert.equal(audit.riskLevel, "high");
  assert.deepEqual(audit.undeclaredCapabilities, ["native_or_unsafe", "process_execution"]);
});

test("Python manifests with schemaVersion 3, 4, and 5 and canonical fields pass normalization and preflight", async () => {
  for (const schemaVersion of [3, 4, 5]) {
    const manifest = {
      format: "turboism.plugin.meta",
      schemaVersion,
      id: `com.example.schema-v${schemaVersion}`,
      name: `Python Schema v${schemaVersion}`,
      version: "1.0.0",
      description: "Canonical Python manifest.",
      authors: [{ name: "Example Author" }],
      license: "MIT",
      language: "python",
      entry: "main.py",
      category: "workflow",
      tags: ["python", `v${schemaVersion}`],
      turboismApi: "[0.70.0,1.0.0)",
      environment: { requiresCubism: false },
      python: { requiresPython: ">=3.10", vendorDir: "vendor" },
      lifecycle: { hotReload: true, activateOnStartup: false },
      i18n: { baseName: "i18n/messages", locales: ["en", "zh-Hans"] },
      capabilities: { actions: true },
      resources: ["assets/icon.png"],
      ...(schemaVersion >= 4
        ? {
            eventExports: ["com.example.ready"],
            eventImports: ["turboism.scene.changed"],
          }
        : {}),
      ...(schemaVersion === 5 ? { eventContracts: [] } : {}),
      permissions: [],
      dependencies: [],
    };
    const zipBytes = makeZip([
      { name: "plugin.json", data: JSON.stringify(manifest, null, 2) },
      { name: "main.py", data: "def on_enable(ctx):\n    pass\n" },
      { name: "vendor/helper.py", data: "VALUE = 1\n" },
    ]);

    const normalized = await normalizeUploadedArchive({
      bytes: zipBytes,
      fileName: `py-v${schemaVersion}.zip`,
    });
    assert.equal(normalized.ok, true, `schemaVersion ${schemaVersion}: ${normalized.message}`);
    assert.equal(normalized.runtime, "python");

    const preflight = runSubmissionPreflight({
      jarPathOrBytes: normalized.jarBytes,
      slug: `schema-v${schemaVersion}`,
      assetFileName: `py-v${schemaVersion}.zip`,
      artifactUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/download/third-party-v${schemaVersion}-v1.0.0/py-v${schemaVersion}.zip`,
      releaseUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/tag/third-party-v${schemaVersion}-v1.0.0`,
      publishedAt: "2026-10-15T12:00:00Z",
      sourceRevision: "b".repeat(40),
      submitter: {
        githubId: TEST_USER.githubId,
        login: TEST_USER.login,
        verificationReason: "direct_package_upload",
      },
      repository: {
        id: DIRECTORY_HOSTED_REPO_ID,
        url: DIRECTORY_HOSTED_REPO_URL,
        releaseTag: `third-party-v${schemaVersion}-v1.0.0`,
      },
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
    });
    assert.equal(
      preflight.ok,
      true,
      `schemaVersion ${schemaVersion}: ${JSON.stringify(preflight.errors)}`,
    );
    assert.equal(preflight.manifest.release.category, "workflow");
    assert.deepEqual(preflight.manifest.release.tags, ["python", `v${schemaVersion}`]);
  }
});

test("normalizeUploadedArchive applies descriptorOverrides to Python plugin.json in fast path and unpacked-folder path", async () => {
  const baseDescriptor = {
    schemaVersion: 3,
    id: "com.example.override-py",
    name: "Override Python",
    version: "1.0.0",
    description: "Tests overrides.",
    category: "workflow",
    authors: [{ name: "Tester" }],
    license: "MIT",
    language: "python",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: { requiresCubism: false },
    permissions: [],
  };

  // Fast path: plugin.json at root
  const fastZip = makeZip([
    { name: "plugin.json", data: JSON.stringify(baseDescriptor, null, 2) },
    { name: "main.py", data: "def on_enable(ctx):\n    pass\n" },
  ]);
  const fastNormalized = await normalizeUploadedArchive({
    bytes: fastZip,
    fileName: "override-py.zip",
    descriptorOverrides: { category: "automation", tags: ["batch", "python"] },
  });
  assert.equal(fastNormalized.ok, true, fastNormalized.message);
  const fastEntry = parseZipCentralDirectory(fastNormalized.jarBytes).entries.find(
    (e) => e.name === "plugin.json",
  );
  const fastDescriptor = JSON.parse(
    readZipEntryBytes(fastNormalized.jarBytes, fastEntry).toString("utf8"),
  );
  assert.equal(fastDescriptor.category, "automation");
  assert.deepEqual(fastDescriptor.tags, ["batch", "python"]);

  // Unpacked-folder path: plugin.json inside top-level directory
  const wrappedZip = makeZip([
    { name: "my-plugin/plugin.json", data: JSON.stringify(baseDescriptor, null, 2) },
    { name: "my-plugin/main.py", data: "def on_enable(ctx):\n    pass\n" },
  ]);
  const wrappedNormalized = await normalizeUploadedArchive({
    bytes: wrappedZip,
    fileName: "override-py-wrapped.zip",
    descriptorOverrides: { category: "development", tags: ["wrapped"] },
  });
  assert.equal(wrappedNormalized.ok, true, wrappedNormalized.message);
  const wrappedEntry = parseZipCentralDirectory(wrappedNormalized.jarBytes).entries.find(
    (e) => e.name === "plugin.json",
  );
  const wrappedDescriptor = JSON.parse(
    readZipEntryBytes(wrappedNormalized.jarBytes, wrappedEntry).toString("utf8"),
  );
  assert.equal(wrappedDescriptor.category, "development");
  assert.deepEqual(wrappedDescriptor.tags, ["wrapped"]);
});

test("Python ZIP caps reject archives exceeding 2048 entries while preserving higher Java JAR entry limits", async () => {
  const pyEntries = [
    {
      name: "plugin.json",
      data: JSON.stringify({
        schemaVersion: 2,
        id: "com.example.too-many-entries",
        name: "Too Many Entries",
        version: "1.0.0",
        description: "Exceeds 2048 entries.",
        authors: ["Tester"],
        license: "MIT",
        language: "python",
        entry: "main.py",
        turboismApi: "[0.70.0,1.0.0)",
        environment: { requiresCubism: false },
        permissions: [],
      }),
    },
    { name: "main.py", data: "x = 1\n" },
  ];
  for (let i = 0; i < 2047; i += 1) {
    pyEntries.push({ name: `assets/f_${i}.txt`, data: "a" });
  }
  const pyZip = makeZip(pyEntries);

  const normalizedPy = await normalizeUploadedArchive({
    bytes: pyZip,
    fileName: "too-many.zip",
  });
  assert.equal(normalizedPy.ok, false);
  assert.match(normalizedPy.message, /2048/);

  const preflightPy = runSubmissionPreflight({
    jarPathOrBytes: pyZip,
    slug: "too-many-entries",
    assetFileName: "too-many.zip",
    artifactUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/download/third-party-many-v1.0.0/too-many.zip`,
    releaseUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/tag/third-party-many-v1.0.0`,
    publishedAt: "2026-10-15T12:00:00Z",
    sourceRevision: "c".repeat(40),
    submitter: {
      githubId: TEST_USER.githubId,
      login: TEST_USER.login,
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: DIRECTORY_HOSTED_REPO_ID,
      url: DIRECTORY_HOSTED_REPO_URL,
      releaseTag: "third-party-many-v1.0.0",
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });
  assert.equal(preflightPy.ok, false);
  assert.ok(
    preflightPy.errors.some((e) => /2048/.test(e.message)),
    `Expected 2048 entry cap error in preflight, got ${JSON.stringify(preflightPy.errors)}`,
  );

  // Java JAR with 2100 entries should remain within Java JAR entry limit (65536).
  const javaEntries = [
    {
      name: "META-INF/turboism/plugin.json",
      data: JSON.stringify({
        format: "turboism.plugin.meta",
        schemaVersion: 5,
        id: "com.example.many-java",
        name: "Many Java Entries",
        version: "1.0.0",
        description: "Java JAR with 2100 entries.",
        authors: ["Tester"],
        license: "MIT",
        category: "workflow",
        tags: ["java"],
        turboismApi: "[0.70.0,1.0.0)",
        environment: { requiresCubism: false },
        permissions: [],
      }),
    },
  ];
  for (let i = 0; i < 2100; i += 1) {
    javaEntries.push({ name: `res/f_${i}.txt`, data: "a" });
  }
  const javaJar = makeZip(javaEntries);
  const normalizedJava = await normalizeUploadedArchive({
    bytes: javaJar,
    fileName: "many-java.jar",
  });
  assert.equal(normalizedJava.ok, true, normalizedJava.message);
  assert.notEqual(normalizedJava.runtime, "python");
});

test("archive normalizer and preflight uniformly reject >32 MiB packages for both .jar and .zip", async () => {
  const thirtyTwoMiB = 32 * 1024 * 1024;
  const oversizedBytes = Buffer.alloc(thirtyTwoMiB + 1);

  const normalizedJar = await normalizeUploadedArchive({
    bytes: oversizedBytes,
    fileName: "oversized-1.0.0.jar",
  });
  assert.equal(normalizedJar.ok, false);
  assert.equal(normalizedJar.code, "package_too_large");
  assert.match(normalizedJar.message, /32 MiB/);

  const normalizedZip = await normalizeUploadedArchive({
    bytes: oversizedBytes,
    fileName: "oversized-1.0.0.zip",
  });
  assert.equal(normalizedZip.ok, false);
  assert.equal(normalizedZip.code, "package_too_large");
  assert.match(normalizedZip.message, /32 MiB/);

  const preflightOversized = runSubmissionPreflight({
    jarPathOrBytes: oversizedBytes,
    slug: "oversized-plugin",
    assetFileName: "oversized-1.0.0.zip",
    artifactUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/download/third-party-oversized-v1.0.0/oversized-1.0.0.zip`,
    releaseUrl: `${DIRECTORY_HOSTED_REPO_URL}/releases/tag/third-party-oversized-v1.0.0`,
    publishedAt: "2026-10-15T12:00:00Z",
    sourceRevision: "d".repeat(40),
    submitter: {
      githubId: TEST_USER.githubId,
      login: TEST_USER.login,
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: DIRECTORY_HOSTED_REPO_ID,
      url: DIRECTORY_HOSTED_REPO_URL,
      releaseTag: "third-party-oversized-v1.0.0",
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });
  assert.equal(preflightOversized.ok, false);
  assert.ok(
    preflightOversized.errors.some((e) => e.message.includes(String(thirtyTwoMiB))),
    `Expected 32 MiB size cap error, got ${JSON.stringify(preflightOversized.errors)}`,
  );
});

test("Python plugin.json enforces 64 KiB cap across normalizer, preflight, and inspectJarFile while Java JAR keeps 1 MiB", async () => {
  const padding = randomBytes(33 * 1024).toString("hex");
  const bigPyManifest = {
    schemaVersion: 3,
    id: "com.example.big-py",
    name: "Big Python Manifest",
    version: "1.0.0",
    description: padding,
    language: "python",
    entry: "main.py",
    environment: { requiresCubism: false },
    authors: [{ name: "Tester" }],
    permissions: [],
    dependencies: [],
  };
  const bigPyZip = makeZip([
    { name: "plugin.json", data: JSON.stringify(bigPyManifest) },
    { name: "main.py", data: "def enable():\n    pass\n" },
  ]);

  const normalizedPy = await normalizeUploadedArchive({ bytes: bigPyZip, fileName: "big-py.zip" });
  assert.equal(normalizedPy.ok, false);
  assert.match(normalizedPy.message, /65536/);

  const preflightPy = runPreflightForPythonZip(bigPyZip, "big-py");
  assert.equal(preflightPy.ok, false);
  assert.ok(preflightPy.errors.some((e) => e.path === "zip.descriptor"));

  const inspectedPy = inspectJarFile(bigPyZip, {
    mediaType: "application/zip",
    sha256: "0".repeat(64),
    descriptorSha256: "0".repeat(64),
    size: bigPyZip.byteLength,
  });
  assert.equal(inspectedPy.ok, false);

  // Java JAR > 64 KiB (< 1 MiB) still passes normalizer
  const bigJavaJar = makeZip([
    {
      name: "META-INF/turboism/plugin.json",
      data: JSON.stringify({
        format: "turboism.plugin.meta",
        schemaVersion: 5,
        id: "com.example.big-java",
        name: "Big Java Manifest",
        version: "1.0.0",
        description: padding,
        authors: [{ name: "Tester" }],
        license: "MIT",
        category: "workflow",
        tags: ["java"],
        turboismApi: "[0.70.0,1.0.0)",
        environment: { requiresCubism: false },
        permissions: [],
      }),
    },
  ]);
  const normalizedJava = await normalizeUploadedArchive({
    bytes: bigJavaJar,
    fileName: "big-java.jar",
  });
  assert.equal(normalizedJava.ok, true, normalizedJava.message);
});

test("Python manifest validator rejects invalid language, malformed entry, and invalid PEP 440 requiresPython in both preflight and bindReleaseToDescriptor", () => {
  // Invalid language
  for (const badLang of ["ruby", "javascript", "lua"]) {
    const zip = makePythonZipWithEntries({ language: badLang });
    const preflight = runPreflightForPythonZip(zip, "bad-lang");
    assert.equal(preflight.ok, false, `Expected language=${badLang} to fail preflight`);
    assert.ok(preflight.errors.some((e) => e.path === "descriptor.language"));

    const bound = bindReleaseToDescriptor(
      {
        version: "1.0.0",
        turboismApi: "[0.70.17,)",
        requiresCubism: false,
        runtime: "python",
        permissions: [],
        dependencies: [],
      },
      "com.example.py-vendor",
      {
        schemaVersion: 3,
        id: "com.example.py-vendor",
        name: "Bad Lang",
        version: "1.0.0",
        language: badLang,
        entry: "main.py",
        turboismApi: "[0.70.17,)",
        environment: { requiresCubism: false },
      },
    );
    assert.equal(bound.ok, false);
    assert.ok(bound.issues.some((e) => e.path === "descriptor.language"));
  }

  // Malformed entry (trailing colon, missing file, traversal, absolute)
  for (const badEntry of ["main.py:", ":Plugin", "main.py:   ", "/main.py", "../main.py"]) {
    const zip = makePythonZipWithEntries({ entry: badEntry });
    const preflight = runPreflightForPythonZip(zip, "bad-entry");
    assert.equal(preflight.ok, false, `Expected entry=${badEntry} to fail preflight`);
    assert.ok(preflight.errors.some((e) => e.path === "descriptor.entry"));

    const bound = bindReleaseToDescriptor(
      {
        version: "1.0.0",
        turboismApi: "[0.70.17,)",
        requiresCubism: false,
        runtime: "python",
        permissions: [],
        dependencies: [],
      },
      "com.example.py-vendor",
      {
        schemaVersion: 3,
        id: "com.example.py-vendor",
        name: "Bad Entry",
        version: "1.0.0",
        language: "python",
        entry: badEntry,
        turboismApi: "[0.70.17,)",
        environment: { requiresCubism: false },
      },
    );
    assert.equal(bound.ok, false);
    assert.ok(bound.issues.some((e) => e.path === "descriptor.entry"));
  }

  // Valid entry with symbol
  const validSymbolZip = makePythonZipWithEntries({ entry: "main.py:create_plugin" });
  const symbolPreflight = runPreflightForPythonZip(validSymbolZip, "valid-symbol");
  assert.equal(symbolPreflight.ok, true, JSON.stringify(symbolPreflight.errors));

  // Invalid PEP 440 requiresPython
  for (const badSpec of [
    "not-a-spec",
    "~=3",
    ">=3.10.*",
    ">=3.10+local",
    ">=3.10,",
    "==3.10.a1.*",
  ]) {
    const zip = makePythonZipWithEntries({ python: { requiresPython: badSpec } });
    const preflight = runPreflightForPythonZip(zip, "bad-spec");
    assert.equal(preflight.ok, false, `Expected requiresPython=${badSpec} to fail preflight`);
    assert.ok(preflight.errors.some((e) => e.path === "descriptor.python.requiresPython"));
  }
});

test("Python manifest defaults requiresCubism per schema tier and enforces v2-only legacy rules", () => {
  // Omitted environment defaults requiresCubism to true across v2-v5 -> preflight requires cubism-versions.json
  for (const [label, schemaVersion, envField] of [
    ["v2 omitted environment", 2, undefined],
    ["v2 empty environment object", 2, {}],
    ["v2 null requiresCubism", 2, { requiresCubism: null }],
    ["v3 omitted environment", 3, undefined],
    ["v3 null environment", 3, null],
  ]) {
    const manifest = {
      schemaVersion,
      id: "com.example.default-cubism",
      name: "Default Cubism",
      version: "1.0.0",
      language: "python",
      entry: "main.py",
      ...(schemaVersion >= 3 ? { category: "workflow", turboismApi: "[0.70.0,1.0.0)" } : {}),
      authors: [{ name: "Tester" }],
      ...(envField !== undefined ? { environment: envField } : {}),
    };
    const zip = makeZip([
      { name: "plugin.json", data: JSON.stringify(manifest) },
      { name: "main.py", data: "def enable():\n    pass\n" },
    ]);
    const preflight = runPreflightForPythonZip(zip, "default-cubism");
    assert.equal(preflight.ok, false, `Expected ${label} to require cubism-versions.json`);
    assert.ok(
      preflight.errors.some((e) => e.path === "zip.cubismVersions"),
      `Expected zip.cubismVersions error for ${label}, got ${JSON.stringify(preflight.errors)}`,
    );

    // bindReleaseToDescriptor agrees: expects release.requiresCubism === true
    const boundMismatch = bindReleaseToDescriptor(
      {
        version: "1.0.0",
        turboismApi: "[0.70.0,1.0.0)",
        requiresCubism: false,
        runtime: "python",
        permissions: [],
        dependencies: [],
      },
      "com.example.default-cubism",
      manifest,
    );
    assert.equal(
      boundMismatch.ok,
      false,
      `Expected ${label} to disagree with requiresCubism=false`,
    );
    assert.ok(
      boundMismatch.issues.some((e) => e.path === "descriptor.environment.requiresCubism"),
      `Expected requiresCubism binding mismatch for ${label}, got ${JSON.stringify(boundMismatch.issues)}`,
    );

    const boundMatch = bindReleaseToDescriptor(
      {
        version: "1.0.0",
        turboismApi: "[0.70.0,1.0.0)",
        requiresCubism: true,
        runtime: "python",
        permissions: [],
        dependencies: [],
      },
      "com.example.default-cubism",
      manifest,
    );
    assert.equal(
      boundMatch.ok,
      true,
      `Expected ${label} to agree with requiresCubism=true: ${JSON.stringify(boundMatch.issues)}`,
    );
  }

  // Explicit environment: {} in schemaVersion 3-5 defaults requiresCubism to false (no cubism-versions.json needed)
  for (const schemaVersion of [3, 4, 5]) {
    const manifest = {
      schemaVersion,
      id: "com.example.empty-env-v3",
      name: "Empty Env V3+",
      version: "1.0.0",
      language: "python",
      entry: "main.py",
      category: "workflow",
      turboismApi: "[0.70.0,1.0.0)",
      environment: {},
      authors: [{ name: "Tester" }],
    };
    const zip = makeZip([
      { name: "plugin.json", data: JSON.stringify(manifest) },
      { name: "main.py", data: "def enable():\n    pass\n" },
    ]);
    const preflight = runPreflightForPythonZip(zip, `empty-env-v${schemaVersion}`);
    assert.equal(
      preflight.ok,
      true,
      `Expected v${schemaVersion} environment: {} to succeed without cubism-versions.json: ${JSON.stringify(preflight.errors)}`,
    );
    assert.equal(preflight.manifest.release.requiresCubism, false);

    const boundFalse = bindReleaseToDescriptor(
      {
        version: "1.0.0",
        turboismApi: "[0.70.0,1.0.0)",
        requiresCubism: false,
        runtime: "python",
        permissions: [],
        dependencies: [],
      },
      manifest.id,
      manifest,
    );
    assert.equal(boundFalse.ok, true, JSON.stringify(boundFalse.issues));
  }

  // Explicit environment.requiresCubism: false succeeds without cubism-versions.json
  const explicitFalseZip = makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        schemaVersion: 3,
        id: "com.example.default-cubism",
        name: "Default Cubism",
        version: "1.0.0",
        language: "python",
        entry: "main.py",
        category: "workflow",
        turboismApi: "[0.70.0,1.0.0)",
        environment: { requiresCubism: false },
        authors: [{ name: "Tester" }],
      }),
    },
    { name: "main.py", data: "def enable():\n    pass\n" },
  ]);
  const explicitFalsePreflight = runPreflightForPythonZip(explicitFalseZip, "default-cubism");
  assert.equal(explicitFalsePreflight.ok, true, JSON.stringify(explicitFalsePreflight.errors));
  assert.equal(explicitFalsePreflight.manifest.release.requiresCubism, false);

  // schemaVersion 3 rejects v2 legacy shorthands (top-level hotReload, string permissions, string authors, versionRange, optional)
  const v3LegacyCases = [
    {
      field: "descriptor.hotReload",
      override: { hotReload: true },
    },
    {
      field: "descriptor.permissions[0]",
      override: { permissions: ["turboism.action.register"] },
    },
    {
      field: "descriptor.authors[0]",
      override: { authors: ["Legacy Author"] },
    },
    {
      field: "descriptor.dependencies[0].versionRange",
      override: { dependencies: [{ id: "com.example.base", versionRange: "[1.0.0,2.0.0)" }] },
    },
    {
      field: "descriptor.dependencies[0].optional",
      override: {
        dependencies: [{ id: "com.example.base", version: "[1.0.0,2.0.0)", optional: true }],
      },
    },
  ];
  for (const { field, override } of v3LegacyCases) {
    const zip = makeZip([
      {
        name: "plugin.json",
        data: JSON.stringify({
          schemaVersion: 3,
          id: "com.example.v3-strict",
          name: "V3 Strict",
          version: "1.0.0",
          language: "python",
          entry: "main.py",
          category: "workflow",
          environment: { requiresCubism: false },
          authors: [{ name: "Tester" }],
          permissions: [],
          dependencies: [],
          ...override,
        }),
      },
      { name: "main.py", data: "def enable():\n    pass\n" },
    ]);
    const preflight = runPreflightForPythonZip(zip, "v3-strict");
    assert.equal(preflight.ok, false, `Expected v3 legacy ${field} to fail`);
    assert.ok(
      preflight.errors.some((e) => e.path === field),
      `Expected error at ${field}, got ${JSON.stringify(preflight.errors)}`,
    );
  }

  // schemaVersion 3 binds lifecycle.hotReload in bindReleaseToDescriptor
  const v3HotReloadOk = bindReleaseToDescriptor(
    {
      version: "1.0.0",
      turboismApi: "[0.70.0,1.0.0)",
      requiresCubism: false,
      hotReload: true,
      runtime: "python",
      permissions: [],
      dependencies: [],
    },
    "com.example.v3-hot",
    {
      schemaVersion: 3,
      id: "com.example.v3-hot",
      name: "V3 Hot",
      version: "1.0.0",
      language: "python",
      entry: "main.py",
      category: "workflow",
      turboismApi: "[0.70.0,1.0.0)",
      environment: { requiresCubism: false },
      lifecycle: { hotReload: true },
    },
  );
  assert.equal(v3HotReloadOk.ok, true, JSON.stringify(v3HotReloadOk.issues));
});

test("requiresPython propagates end-to-end from Python plugin.json through preflight, catalog ingestion, and directory view", async () => {
  const zipBytes = makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        format: "turboism.plugin.meta",
        schemaVersion: 3,
        id: "com.example.py-req-e2e",
        name: "Python Requires E2E",
        version: "1.0.0",
        description: "End-to-end requiresPython propagation test.",
        authors: [{ name: "Example Author" }],
        license: "MIT",
        language: "python",
        entry: "main.py:init",
        category: "workflow",
        tags: ["python"],
        turboismApi: "[0.70.0,1.0.0)",
        environment: { requiresCubism: false },
        lifecycle: { hotReload: true },
        python: { requiresPython: ">=3.10,<3.14" },
        permissions: [],
        dependencies: [],
      }),
    },
    { name: "main.py", data: "def init(ctx):\n    pass\n" },
  ]);

  const normalized = await normalizeUploadedArchive({
    bytes: zipBytes,
    fileName: "py-req-e2e.zip",
  });
  assert.equal(normalized.ok, true, normalized.message);

  const preflight = runPreflightForPythonZip(normalized.jarBytes, "py-req-e2e");
  assert.equal(preflight.ok, true, JSON.stringify(preflight.errors));
  assert.equal(preflight.manifest.release.requiresPython, ">=3.10,<3.14");
  assert.equal(preflight.manifest.release.hotReload, true);

  const ingested = ingestSubmissionManifest({
    manifest: preflight.manifest,
    jarPathOrBytes: normalized.jarBytes,
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });
  assert.equal(ingested.ok, true, JSON.stringify(ingested.errors));
  assert.equal(validateCatalogBytes(ingested.catalogBytes).ok, true);
  assert.equal(ingested.catalog.plugins[0].releases[0].requiresPython, ">=3.10,<3.14");

  const directory = projectCatalogToDirectory(ingested.catalog);
  assert.equal(directory.plugins[0].requiresPython, ">=3.10,<3.14");
  assert.equal(directory.plugins[0].releases[0].requiresPython, ">=3.10,<3.14");
});

test("Python manifest enforces environment.ui allowlist and rejects unknown environment keys in preflight and bindReleaseToDescriptor", () => {
  const baseRelease = {
    version: "1.0.0",
    turboismApi: "[0.70.17,)",
    requiresCubism: false,
    runtime: "python",
    permissions: [],
    dependencies: [],
  };
  const baseDescriptor = {
    schemaVersion: 3,
    id: "com.example.py-vendor",
    name: "Env Validation",
    version: "1.0.0",
    language: "python",
    entry: "main.py",
    category: "workflow",
    turboismApi: "[0.70.17,)",
    authors: [{ name: "Tester" }],
  };

  // Allowed environment.ui values pass both preflight and bindReleaseToDescriptor
  for (const validUi of ["none", "swing", "embedded"]) {
    const environment = { requiresCubism: false, ui: validUi };
    const zip = makePythonZipWithEntries({ environment });
    const preflight = runPreflightForPythonZip(zip, `env-ui-${validUi}`);
    assert.equal(
      preflight.ok,
      true,
      `Expected environment.ui="${validUi}" to pass preflight: ${JSON.stringify(preflight.errors)}`,
    );

    const bound = bindReleaseToDescriptor(baseRelease, baseDescriptor.id, {
      ...baseDescriptor,
      environment,
    });
    assert.equal(
      bound.ok,
      true,
      `Expected environment.ui="${validUi}" to pass bindReleaseToDescriptor: ${JSON.stringify(bound.issues)}`,
    );
  }

  // Invalid environment.ui values fail both preflight and bindReleaseToDescriptor
  for (const invalidUi of ["qt", "gtk", "", 123, null]) {
    const environment = { requiresCubism: false, ui: invalidUi };
    const zip = makePythonZipWithEntries({ environment });
    const preflight = runPreflightForPythonZip(zip, "env-ui-invalid");
    assert.equal(
      preflight.ok,
      false,
      `Expected environment.ui=${JSON.stringify(invalidUi)} to fail preflight`,
    );
    assert.ok(
      preflight.errors.some((e) => e.path === "descriptor.environment.ui"),
      `Expected descriptor.environment.ui error for ${JSON.stringify(invalidUi)}, got ${JSON.stringify(preflight.errors)}`,
    );

    const bound = bindReleaseToDescriptor(baseRelease, baseDescriptor.id, {
      ...baseDescriptor,
      environment,
    });
    assert.equal(
      bound.ok,
      false,
      `Expected environment.ui=${JSON.stringify(invalidUi)} to fail bindReleaseToDescriptor`,
    );
    assert.ok(
      bound.issues.some((e) => e.path === "descriptor.environment.ui"),
      `Expected descriptor.environment.ui binding error for ${JSON.stringify(invalidUi)}, got ${JSON.stringify(bound.issues)}`,
    );
  }

  // Unknown environment keys fail both preflight and bindReleaseToDescriptor
  for (const [unknownKey, unknownValue] of [
    ["headless", true],
    ["platform", "windows"],
    ["cubism", "5.0"],
  ]) {
    const environment = { requiresCubism: false, [unknownKey]: unknownValue };
    const zip = makePythonZipWithEntries({ environment });
    const preflight = runPreflightForPythonZip(zip, `env-unknown-${unknownKey}`);
    assert.equal(
      preflight.ok,
      false,
      `Expected unknown environment key "${unknownKey}" to fail preflight`,
    );
    assert.ok(
      preflight.errors.some(
        (e) =>
          e.path === "descriptor.environment" &&
          e.message.includes(`unknown environment field "${unknownKey}"`),
      ),
      `Expected unknown environment field "${unknownKey}" error, got ${JSON.stringify(preflight.errors)}`,
    );

    const bound = bindReleaseToDescriptor(baseRelease, baseDescriptor.id, {
      ...baseDescriptor,
      environment,
    });
    assert.equal(
      bound.ok,
      false,
      `Expected unknown environment key "${unknownKey}" to fail bindReleaseToDescriptor`,
    );
    assert.ok(
      bound.issues.some(
        (e) =>
          e.path === "descriptor.environment" &&
          e.message.includes(`unknown environment field "${unknownKey}"`),
      ),
      `Expected unknown environment field "${unknownKey}" binding error, got ${JSON.stringify(bound.issues)}`,
    );
  }
});

test("requiresPython binding normalizes whitespace around commas for equivalent specifiers", () => {
  const spacedZip = makePythonZipWithEntries({
    python: { requiresPython: ">=3.10, <3.14" },
  });
  const compactZip = makePythonZipWithEntries({
    python: { requiresPython: ">=3.10,<3.14" },
  });

  const spacedPreflight = runPreflightForPythonZip(spacedZip, "py-spec-spaced");
  assert.equal(spacedPreflight.ok, true, JSON.stringify(spacedPreflight.errors));
  assert.equal(spacedPreflight.manifest.release.requiresPython, ">=3.10,<3.14");

  const compactPreflight = runPreflightForPythonZip(compactZip, "py-spec-compact");
  assert.equal(compactPreflight.ok, true, JSON.stringify(compactPreflight.errors));
  assert.equal(compactPreflight.manifest.release.requiresPython, ">=3.10,<3.14");

  const makeRelease = (requiresPython) => ({
    version: "1.0.0",
    turboismApi: "[0.70.17,)",
    requiresCubism: false,
    requiresPython,
    runtime: "python",
    permissions: [],
    dependencies: [],
  });
  const makeDescriptor = (requiresPython) => ({
    schemaVersion: 3,
    id: "com.example.py-vendor",
    name: "Spec Whitespace",
    version: "1.0.0",
    language: "python",
    entry: "main.py",
    category: "workflow",
    turboismApi: "[0.70.17,)",
    environment: { requiresCubism: false },
    python: { requiresPython },
  });

  for (const [descriptorSpec, releaseSpec] of [
    [">=3.10, <3.14", ">=3.10,<3.14"],
    [">=3.10,<3.14", ">=3.10, <3.14"],
    [">= 3.10 , < 3.14", ">=3.10,<3.14"],
  ]) {
    const bound = bindReleaseToDescriptor(
      makeRelease(releaseSpec),
      "com.example.py-vendor",
      makeDescriptor(descriptorSpec),
    );
    assert.equal(
      bound.ok,
      true,
      `Expected "${descriptorSpec}" and "${releaseSpec}" to match: ${JSON.stringify(bound.issues)}`,
    );
  }

  const mismatch = bindReleaseToDescriptor(
    makeRelease(">=3.11,<3.14"),
    "com.example.py-vendor",
    makeDescriptor(">=3.10, <3.14"),
  );
  assert.equal(mismatch.ok, false);
  assert.ok(mismatch.issues.some((e) => e.path === "descriptor.python.requiresPython"));
});

test("Python ZIP enforces the 64 KiB plugin.json manifest cap in both preflight and archive-normalizer", async () => {
  const maxBytes = publishContract.artifacts.python.maxDescriptorBytes;
  assert.equal(maxBytes, 64 * 1024);

  const buildManifestOfExactSize = (targetBytes) => {
    const manifest = {
      schemaVersion: 3,
      id: "com.example.manifest-size",
      name: "Manifest Size Test",
      version: "1.0.0",
      description: "Checks 64 KiB manifest boundary.",
      authors: [{ name: "Tester" }],
      license: "MIT",
      language: "python",
      entry: "main.py",
      category: "workflow",
      turboismApi: "[0.70.17,)",
      environment: { requiresCubism: false },
      permissions: [],
      resources: [],
    };
    for (let i = 0; ; i += 1) {
      manifest.resources.push(`res/${i.toString(36)}_${((i * 2654435761) >>> 0).toString(16)}.bin`);
      if (Buffer.byteLength(JSON.stringify(manifest), "utf8") > targetBytes - 64) {
        manifest.resources.pop();
        break;
      }
    }
    const baseJson = JSON.stringify(manifest);
    const pad = targetBytes - Buffer.byteLength(baseJson, "utf8");
    assert.ok(pad >= 0 && pad < 128, `Unexpected padding length: ${pad}`);
    return `${baseJson}${" ".repeat(pad)}`;
  };

  const exact64KiB = buildManifestOfExactSize(maxBytes);
  assert.equal(Buffer.byteLength(exact64KiB, "utf8"), maxBytes);

  const exactZip = makeZip([
    { name: "plugin.json", data: exact64KiB },
    { name: "main.py", data: "def on_enable(ctx):\n    pass\n" },
  ]);
  const normalizedExact = await normalizeUploadedArchive({
    bytes: exactZip,
    fileName: "exact-64k.zip",
  });
  assert.equal(normalizedExact.ok, true, normalizedExact.message);
  const preflightExact = runPreflightForPythonZip(exactZip, "manifest-size-exact");
  assert.equal(preflightExact.ok, true, JSON.stringify(preflightExact.errors));

  const over64KiB = buildManifestOfExactSize(maxBytes + 1);
  assert.equal(Buffer.byteLength(over64KiB, "utf8"), maxBytes + 1);
  const overZip = makeZip([
    { name: "plugin.json", data: over64KiB },
    { name: "main.py", data: "def on_enable(ctx):\n    pass\n" },
  ]);
  const normalizedOver = await normalizeUploadedArchive({
    bytes: overZip,
    fileName: "over-64k.zip",
  });
  assert.equal(normalizedOver.ok, false);
  assert.equal(normalizedOver.code, "package_too_large");
  assert.match(normalizedOver.message, /65536/);

  const preflightOver = runPreflightForPythonZip(overZip, "manifest-size-over");
  assert.equal(preflightOver.ok, false);
  assert.ok(
    preflightOver.errors.some((e) => e.path === "zip.descriptor"),
    `Expected zip.descriptor error for >64 KiB plugin.json, got ${JSON.stringify(preflightOver.errors)}`,
  );
});

test("Python ZIP preflight restricts language to case-insensitive py or python", () => {
  for (const validLanguage of ["py", "python", "PY", "Python"]) {
    const zip = makePythonZipWithEntries({ language: validLanguage });
    const result = runPreflightForPythonZip(zip, `lang-ok-${validLanguage.toLowerCase()}`);
    assert.equal(result.ok, true, `language=${validLanguage}: ${JSON.stringify(result.errors)}`);
  }

  for (const invalidLanguage of ["js", "ruby", "python3", "lua"]) {
    const zip = makePythonZipWithEntries({ language: invalidLanguage });
    const result = runPreflightForPythonZip(zip, `lang-bad-${invalidLanguage}`);
    assert.equal(result.ok, false, `Expected failure for language=${invalidLanguage}`);
    assert.ok(
      result.errors.some((e) => e.path === "descriptor.language"),
      `Expected descriptor.language error for ${invalidLanguage}, got ${JSON.stringify(result.errors)}`,
    );
  }
});

test("Python ZIP preflight validates python.requiresPython with PEP 440 semantics matching PythonVersionSpec", () => {
  const validSpecs = [
    ">=3.10,<3.14",
    "~=3.11",
    "~=3.11.2",
    "==3.12.*",
    "!=3.10.*",
    "===3.12.1",
    ">=3.10.0rc1,!=3.11.0a1",
    "==1!3.12.0+local.1",
    ">=v3.10",
  ];
  for (const spec of validSpecs) {
    assert.deepEqual(validatePep440RequiresPython(spec), { ok: true }, `valid spec: ${spec}`);
    const zip = makePythonZipWithEntries({ python: { requiresPython: spec } });
    const result = runPreflightForPythonZip(zip, "pep440-valid");
    assert.equal(result.ok, true, `requiresPython="${spec}": ${JSON.stringify(result.errors)}`);
  }

  const invalidSpecs = [
    "invalid",
    ">=3.10.*",
    "<=3.12.*",
    "~=3.10.*",
    "~=3",
    ">=3.10,",
    ",>=3.10",
    ">=3.10,,<3.14",
    ">=3.11+local",
    "~=3.11+local",
    "==3.11.*+local",
    "3.10",
    ">=999999999999999",
  ];
  for (const spec of invalidSpecs) {
    const direct = validatePep440RequiresPython(spec);
    assert.equal(direct.ok, false, `Expected invalid PEP 440 spec: ${spec}`);
    const zip = makePythonZipWithEntries({ python: { requiresPython: spec } });
    const result = runPreflightForPythonZip(zip, "pep440-invalid");
    assert.equal(result.ok, false, `Expected preflight failure for requiresPython="${spec}"`);
    assert.ok(
      result.errors.some((e) => e.path === "descriptor.python.requiresPython"),
      `Expected descriptor.python.requiresPython error for "${spec}", got ${JSON.stringify(result.errors)}`,
    );
  }
});

test("publish-contract.json stays consistent with catalog.mjs, preflight.mjs, and archive-normalizer.mjs", () => {
  assert.equal(publishContract.format, "turboism.plugin.publish-contract");
  assert.equal(publishContract.desktopCatalogVerifierRecommendedMaxBytes, 16 * 1024 * 1024);
  assert.deepEqual(publishContract.desktopCatalogVerifierMaxBytesByChannel, {
    stable: {
      maxArtifactBytes: 16 * 1024 * 1024,
      runtimeVersion: "<= 0.70.16",
    },
    beta: {
      maxArtifactBytes: 32 * 1024 * 1024,
      runtimeVersion: ">= 0.70.19-beta.1",
    },
  });
  assert.deepEqual(publishContract.desktopCatalogVerifierMaxCubismVersionsByChannel, {
    stable: {
      maxCubismVersions: 100,
      runtimeVersion: "<= 0.70.19-beta.1",
    },
    beta: {
      maxCubismVersions: 256,
      runtimeVersion: ">= 0.70.19-beta.2",
    },
  });
  assert.equal(publishContract.rawChunkedUploadMaxBytes, 128 * 1024 * 1024);

  const java = publishContract.artifacts.java;
  assert.equal(java.extension, ".jar");
  assert.equal(java.mediaType, "application/java-archive");
  assert.equal(java.descriptorPath, "META-INF/turboism/plugin.json");
  assert.equal(java.maxCompressedBytes, MAX_ARTIFACT_SIZE);
  assert.equal(java.maxUncompressedBytes, MAX_ARTIFACT_SIZE * 4);
  assert.equal(java.maxEntries, MAX_JAR_ENTRIES);
  assert.equal(java.maxDescriptorBytes, MAX_DESCRIPTOR_BYTES);
  assert.deepEqual(java.admittedSchemaVersions, [3, 4, 5]);

  const python = publishContract.artifacts.python;
  assert.equal(python.extension, ".zip");
  assert.equal(python.mediaType, "application/zip");
  assert.equal(python.descriptorPath, "plugin.json");
  assert.equal(python.maxCompressedBytes, 32 * 1024 * 1024);
  assert.equal(python.maxUncompressedBytes, 128 * 1024 * 1024);
  assert.equal(python.maxEntries, 2048);
  assert.equal(python.maxDescriptorBytes, 64 * 1024);
  assert.equal(python.maxPermissions, 100);
  assert.equal(python.maxCubismVersions, 256);
  assert.equal(python.maxCompressionRatio, 100);
  assert.deepEqual(python.disallowedArchiveExtensions, [".pyc", ".pyo", ".whl", ".egg"]);
  assert.deepEqual(python.nativeExtensionSuffixes, [".so", ".pyd", ".dll", ".dylib"]);
  assert.equal("cubismSidecarFallbackPath" in python, false);
  assert.deepEqual(python.admittedSchemaVersions, [2, 3, 4, 5]);
  assert.deepEqual(python.allowedLanguages, ["py", "python"]);

  assert.equal(MAX_PYTHON_MANIFEST_BYTES, python.maxDescriptorBytes);
  assert.equal(MAX_PYTHON_PERMISSIONS, python.maxPermissions);
  assert.equal(MAX_PERMISSIONS, python.maxPermissions);
  assert.equal(MAX_CUBISM_VERSIONS, python.maxCubismVersions);

  const pythonManifestSource = readFileSync(
    new URL("../../lib/catalog-v2/python-manifest.mjs", import.meta.url),
    "utf8",
  );
  assert.match(
    pythonManifestSource,
    /export\s+const\s+MAX_PYTHON_MANIFEST_BYTES\s*=\s*publishContract\.artifacts\.python\.maxDescriptorBytes\b/,
  );
  assert.match(
    pythonManifestSource,
    /export\s+const\s+MAX_PYTHON_PERMISSIONS\s*=\s*publishContract\.artifacts\.python\.maxPermissions\b/,
  );

  const catalogSource = readFileSync(
    new URL("../../lib/catalog-v2/catalog.mjs", import.meta.url),
    "utf8",
  );
  assert.match(
    catalogSource,
    /export\s+const\s+MAX_PERMISSIONS\s*=\s*publishContract\.artifacts\.python\.maxPermissions\b/,
  );
  assert.match(
    catalogSource,
    /export\s+const\s+MAX_CUBISM_VERSIONS\s*=\s*publishContract\.artifacts\.python\.maxCubismVersions\b/,
  );

  const preflightSource = readFileSync(
    new URL("../../lib/submissions/preflight.mjs", import.meta.url),
    "utf8",
  );
  assert.match(
    preflightSource,
    /const\s+MAX_CUBISM_VERSIONS\s*=\s*PYTHON_ARTIFACT_CONTRACT\.maxCubismVersions\b/,
  );
  assert.match(
    preflightSource,
    /const\s+MAX_COMPRESSION_RATIO\s*=\s*PYTHON_ARTIFACT_CONTRACT\.maxCompressionRatio\b/,
  );
  assert.match(
    preflightSource,
    /const\s+JAVA_CUBISM_SIDECAR_ENTRY\s*=\s*"META-INF\/turboism\/cubism-versions\.json"/,
  );
  assert.doesNotMatch(preflightSource, /cubismSidecarFallbackPath/);
  assert.match(preflightSource, /PYTHON_ARTIFACT_CONTRACT\.disallowedArchiveExtensions\.map\(/);

  const astScanSource = readFileSync(
    new URL("../../lib/submissions/python-ast-scan.mjs", import.meta.url),
    "utf8",
  );
  assert.match(astScanSource, /publishContract\.artifacts\.python\.nativeExtensionSuffixes/);
});

test("Python archive normalizer returns passthrough-zip for clean root ZIP and repacked-zip for wrapped ZIP or directory", async () => {
  const descriptor = {
    schemaVersion: 2,
    id: "com.example.norm-modes",
    name: "Python Norm Modes",
    version: "1.0.0",
    description: "Tests passthrough-zip and repacked-zip normalization modes.",
    language: "py",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: { requiresCubism: false },
    authors: [{ name: "Example Samples" }],
    permissions: [],
  };

  // 1. Clean root plugin.json .zip -> passthrough-zip
  const rootZip = makeZip([
    { name: "plugin.json", data: JSON.stringify(descriptor) },
    { name: "main.py", data: "def enable():\n    pass\n" },
    { name: "vendor/dep.py", data: "X = 1\n" },
  ]);
  const passthroughRes = await normalizeUploadedArchive({
    bytes: rootZip,
    fileName: "norm-modes.zip",
  });
  assert.equal(passthroughRes.ok, true, passthroughRes.message);
  assert.equal(passthroughRes.runtime, "python");
  assert.equal(passthroughRes.normalizationMode, "passthrough-zip");

  // Direct-upload HTTP preflight preserves passthrough-zip and vendoredFileCount in preview.
  const passthroughHttp = await postPreflight(
    makeDirectUploadForm({
      bytes: rootZip,
      fileName: "norm-modes.zip",
      payload: {},
    }),
  );
  assert.equal(passthroughHttp.status, 200);
  const passthroughBody = await passthroughHttp.json();
  assert.equal(passthroughBody.ok, true, JSON.stringify(passthroughBody));
  assert.equal(passthroughBody.preview.packageNormalization.mode, "passthrough-zip");
  assert.equal(passthroughBody.preview.bytecodeAudit.status, "python-ast");
  assert.equal(passthroughBody.preview.bytecodeAudit.scannedClassCount, 2);
  assert.equal(passthroughBody.preview.bytecodeAudit.vendoredFileCount, 1);

  // 2. Root plugin.json .zip with descriptor overrides (mutated) on schemaVersion 3 -> repacked-zip
  const v3RootZip = makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        ...descriptor,
        schemaVersion: 3,
        category: "development",
      }),
    },
    { name: "main.py", data: "def enable():\n    pass\n" },
    { name: "vendor/dep.py", data: "X = 1\n" },
  ]);
  const mutatedRes = await normalizeUploadedArchive({
    bytes: v3RootZip,
    fileName: "norm-modes.zip",
    descriptorOverrides: { category: "workflow", tags: ["python"] },
  });
  assert.equal(mutatedRes.ok, true, mutatedRes.message);
  assert.equal(mutatedRes.runtime, "python");
  assert.equal(mutatedRes.normalizationMode, "repacked-zip");

  // 2b. Root plugin.json .zip on schemaVersion 2 ignores category/tags mutation to keep v2 descriptor valid
  const v2OverrideRes = await normalizeUploadedArchive({
    bytes: rootZip,
    fileName: "norm-modes-v2.zip",
    descriptorOverrides: { category: "workflow", tags: ["python"] },
  });
  assert.equal(v2OverrideRes.ok, true, v2OverrideRes.message);
  assert.equal(v2OverrideRes.normalizationMode, "passthrough-zip");

  // 3. Wrapped Python .zip (outer directory) -> repacked-zip
  const wrappedZip = makePythonPluginZip({ id: "com.example.wrapped-norm" });
  const wrappedRes = await normalizeUploadedArchive({
    bytes: wrappedZip,
    fileName: "wrapped-norm.zip",
  });
  assert.equal(wrappedRes.ok, true, wrappedRes.message);
  assert.equal(wrappedRes.runtime, "python");
  assert.equal(wrappedRes.normalizationMode, "repacked-zip");

  const wrappedHttp = await postPreflight(
    makeDirectUploadForm({
      bytes: wrappedZip,
      fileName: "wrapped-norm.zip",
      payload: {},
    }),
  );
  assert.equal(wrappedHttp.status, 200);
  const wrappedBody = await wrappedHttp.json();
  assert.equal(wrappedBody.ok, true, JSON.stringify(wrappedBody));
  assert.equal(wrappedBody.preview.packageNormalization.mode, "repacked-zip");

  // 4. Local Python directory upload -> repacked-zip
  const dirRes = await normalizeUploadedDirectoryEntries({
    folderName: "my-python-plugin",
    entries: [
      {
        path: "my-python-plugin/plugin.json",
        bytes: Buffer.from(JSON.stringify(descriptor), "utf8"),
      },
      {
        path: "my-python-plugin/main.py",
        bytes: Buffer.from("def enable():\n    pass\n", "utf8"),
      },
    ],
  });
  assert.equal(dirRes.ok, true, dirRes.message);
  assert.equal(dirRes.runtime, "python");
  assert.equal(dirRes.normalizationMode, "repacked-zip");
});

test("Python manifest enforces tiered v2-v5 allowed fields, required category/permission reason, eventContracts, and dependencies[].reason", () => {
  const baseForVersion = (schemaVersion) => ({
    schemaVersion,
    id: `com.example.tier-v${schemaVersion}`,
    name: `Tier V${schemaVersion}`,
    version: "1.0.0",
    language: "python",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: { requiresCubism: false },
    authors: [{ name: "Tester" }],
    ...(schemaVersion >= 3 ? { category: "workflow" } : {}),
  });
  const baseRelease = {
    version: "1.0.0",
    turboismApi: "[0.70.0,1.0.0)",
    requiresCubism: false,
    runtime: "python",
    permissions: [],
    dependencies: [],
  };

  // 1. Cross-tier disallowed fields are rejected in both preflight and bindReleaseToDescriptor
  const disallowedByTier = [
    [2, "category", "workflow"],
    [2, "tags", ["python"]],
    [2, "eventExports", []],
    [2, "eventImports", []],
    [2, "eventContracts", []],
    [3, "eventExports", []],
    [3, "eventImports", []],
    [3, "eventContracts", []],
    [4, "eventContracts", []],
  ];
  for (const [schemaVersion, field, value] of disallowedByTier) {
    const manifest = { ...baseForVersion(schemaVersion), [field]: value };
    const zip = makeZip([
      { name: "plugin.json", data: JSON.stringify(manifest) },
      { name: "main.py", data: "def enable():\n    pass\n" },
    ]);
    const preflight = runPreflightForPythonZip(zip, `tier-v${schemaVersion}-${field}`);
    assert.equal(preflight.ok, false, `Expected v${schemaVersion} with ${field} to fail preflight`);
    assert.ok(
      preflight.errors.some((e) => e.path === `descriptor.${field}`),
      `Expected descriptor.${field} error for v${schemaVersion}, got ${JSON.stringify(preflight.errors)}`,
    );

    const bound = bindReleaseToDescriptor(baseRelease, manifest.id, manifest);
    assert.equal(bound.ok, false, `Expected v${schemaVersion} with ${field} to fail binding`);
    assert.ok(bound.issues.some((e) => e.path === `descriptor.${field}`));
  }

  // 2. v5 allows eventContracts: [] and rejects non-empty or non-array eventContracts
  const v5EmptyContracts = { ...baseForVersion(5), eventContracts: [] };
  const v5EmptyZip = makeZip([
    { name: "plugin.json", data: JSON.stringify(v5EmptyContracts) },
    { name: "main.py", data: "def enable():\n    pass\n" },
  ]);
  const v5EmptyPreflight = runPreflightForPythonZip(v5EmptyZip, "v5-empty-contracts");
  assert.equal(v5EmptyPreflight.ok, true, JSON.stringify(v5EmptyPreflight.errors));
  assert.equal(
    bindReleaseToDescriptor(baseRelease, v5EmptyContracts.id, v5EmptyContracts).ok,
    true,
  );

  for (const badContracts of [[{ id: "sample.event" }], "invalid", null]) {
    const v5Bad = { ...baseForVersion(5), eventContracts: badContracts };
    const zip = makeZip([
      { name: "plugin.json", data: JSON.stringify(v5Bad) },
      { name: "main.py", data: "def enable():\n    pass\n" },
    ]);
    const preflight = runPreflightForPythonZip(zip, "v5-bad-contracts");
    assert.equal(preflight.ok, false);
    assert.ok(
      preflight.errors.some((e) => e.path === "descriptor.eventContracts"),
      `Expected descriptor.eventContracts error, got ${JSON.stringify(preflight.errors)}`,
    );
    const bound = bindReleaseToDescriptor(baseRelease, v5Bad.id, v5Bad);
    assert.equal(bound.ok, false);
    assert.ok(bound.issues.some((e) => e.path === "descriptor.eventContracts"));
  }

  // 3. v3-v5 require category and non-empty permissions[].reason (<=2000 code points), while v2 stays compatible
  for (const schemaVersion of [3, 4, 5]) {
    const noCat = baseForVersion(schemaVersion);
    delete noCat.category;
    const noCatZip = makeZip([
      { name: "plugin.json", data: JSON.stringify(noCat) },
      { name: "main.py", data: "def enable():\n    pass\n" },
    ]);
    const noCatPreflight = runPreflightForPythonZip(noCatZip, `v${schemaVersion}-no-cat`);
    assert.equal(noCatPreflight.ok, false);
    assert.ok(noCatPreflight.errors.some((e) => e.path === "descriptor.category"));
    const noCatBound = bindReleaseToDescriptor(baseRelease, noCat.id, noCat);
    assert.equal(noCatBound.ok, false);
    assert.ok(noCatBound.issues.some((e) => e.path === "descriptor.category"));

    for (const badReason of [undefined, "", "   ", "a".repeat(2001)]) {
      const perm = { id: "turboism.action.register", scope: "application" };
      if (badReason !== undefined) perm.reason = badReason;
      const badPermManifest = { ...baseForVersion(schemaVersion), permissions: [perm] };
      const badPermZip = makeZip([
        { name: "plugin.json", data: JSON.stringify(badPermManifest) },
        { name: "main.py", data: "def enable():\n    pass\n" },
      ]);
      const badPermPreflight = runPreflightForPythonZip(badPermZip, `v${schemaVersion}-bad-perm`);
      assert.equal(badPermPreflight.ok, false);
      assert.ok(
        badPermPreflight.errors.some((e) => e.path === "descriptor.permissions[0].reason"),
        `Expected permissions[0].reason error for v${schemaVersion}, got ${JSON.stringify(badPermPreflight.errors)}`,
      );
      const badPermBound = bindReleaseToDescriptor(
        {
          ...baseRelease,
          permissions: [{ id: "turboism.action.register", scope: "application", reason: "ok" }],
        },
        badPermManifest.id,
        badPermManifest,
      );
      assert.equal(badPermBound.ok, false);
      assert.ok(badPermBound.issues.some((e) => e.path === "descriptor.permissions[0].reason"));
    }
  }

  // 4. dependencies[].reason is validated and preserved in preflight release output
  const depReasonManifest = {
    ...baseForVersion(3),
    dependencies: [
      {
        id: "com.example.core-helper",
        version: "[1.0.0,2.0.0)",
        type: "required",
        ordering: "after",
        reason: "Provides shared mesh utility actions.",
      },
    ],
  };
  const depReasonZip = makeZip([
    { name: "plugin.json", data: JSON.stringify(depReasonManifest) },
    { name: "main.py", data: "def enable():\n    pass\n" },
  ]);
  const depReasonPreflight = runPreflightForPythonZip(depReasonZip, "dep-reason-ok");
  assert.equal(depReasonPreflight.ok, true, JSON.stringify(depReasonPreflight.errors));
  assert.deepEqual(depReasonPreflight.manifest.release.dependencies, [
    {
      id: "com.example.core-helper",
      version: "[1.0.0,2.0.0)",
      type: "required",
      ordering: "after",
      reason: "Provides shared mesh utility actions.",
    },
  ]);
  assert.equal(
    bindReleaseToDescriptor(
      depReasonPreflight.manifest.release,
      depReasonManifest.id,
      depReasonManifest,
    ).ok,
    true,
  );

  // Blank dependencies[].reason is rejected
  const blankDepReasonManifest = {
    ...baseForVersion(3),
    dependencies: [
      {
        id: "com.example.core-helper",
        version: "[1.0.0,2.0.0)",
        reason: "   ",
      },
    ],
  };
  const blankDepReasonZip = makeZip([
    { name: "plugin.json", data: JSON.stringify(blankDepReasonManifest) },
    { name: "main.py", data: "def enable():\n    pass\n" },
  ]);
  const blankDepReasonPreflight = runPreflightForPythonZip(blankDepReasonZip, "dep-reason-blank");
  assert.equal(blankDepReasonPreflight.ok, false);
  assert.ok(
    blankDepReasonPreflight.errors.some((e) => e.path === "descriptor.dependencies[0].reason"),
  );

  // 5. i18n object field allowlist and value validation
  for (const [label, badI18n, expectedPath] of [
    [
      "unknown key",
      { baseName: "i18n/messages", locales: ["en"], extra: true },
      "descriptor.i18n.extra",
    ],
    [
      "bad baseName extension",
      { baseName: "i18n/messages.properties", locales: ["en"] },
      "descriptor.i18n.baseName",
    ],
    [
      "bad baseName traversal",
      { baseName: "../messages", locales: ["en"] },
      "descriptor.i18n.baseName",
    ],
    ["non-array locales", { baseName: "i18n/messages", locales: "en" }, "descriptor.i18n.locales"],
    [
      "invalid locale id",
      { baseName: "i18n/messages", locales: ["123!"] },
      "descriptor.i18n.locales[0]",
    ],
    [
      "duplicate locales",
      { baseName: "i18n/messages", locales: ["en", "en"] },
      "descriptor.i18n.locales[1]",
    ],
  ]) {
    const manifest = { ...baseForVersion(3), i18n: badI18n };
    const zip = makeZip([
      { name: "plugin.json", data: JSON.stringify(manifest) },
      { name: "main.py", data: "def enable():\n    pass\n" },
    ]);
    const res = runPreflightForPythonZip(zip, "bad-i18n");
    assert.equal(res.ok, false, `Expected ${label} to fail`);
    assert.ok(
      res.errors.some((e) => e.path === expectedPath),
      `Expected ${expectedPath} for ${label}, got ${JSON.stringify(res.errors)}`,
    );
  }
});

test("Python ZIP preflight extracts localized .properties bundles for root and prefixed archives and reports zip.i18n errors", () => {
  const manifest = {
    format: "turboism.plugin.meta",
    schemaVersion: 4,
    id: "com.example.py-i18n",
    name: "Python I18n Demo",
    version: "1.0.0",
    description: "English fallback description.",
    category: "workflow",
    tags: ["python"],
    language: "python",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: {},
    authors: [{ name: "I18n Author" }],
    i18n: {
      baseName: "i18n/messages",
      locales: ["en", "zh-Hans", "zh-Hant", "ja", "ko"],
    },
    permissions: [
      {
        id: "turboism.action.register",
        scope: "application",
        reason: "Registers localized demo actions.",
      },
    ],
  };

  const i18nEntries = (prefix) => [
    { name: `${prefix}plugin.json`, data: JSON.stringify(manifest) },
    { name: `${prefix}main.py`, data: "def enable():\n    pass\n" },
    {
      name: `${prefix}i18n/messages.properties`,
      data: "plugin.name=Python I18n Base\nplugin.description=Base description.\n",
    },
    {
      name: `${prefix}i18n/messages_en.properties`,
      data: "plugin.name=Python I18n EN\nplugin.description=English bundle description.\n",
    },
    {
      name: `${prefix}i18n/messages_zh_Hans.properties`,
      data: "plugin.name=Python 多语言示例\nplugin.description=简体中文简介。\n",
    },
    {
      name: `${prefix}i18n/messages_zh_Hant.properties`,
      data: "plugin.name=Python 多語言範例\nplugin.description=繁體中文簡介。\n",
    },
    {
      name: `${prefix}i18n/messages_ja.properties`,
      data: "plugin.name=Python 多言語デモ\nplugin.description=日本語の説明。\n",
    },
    {
      name: `${prefix}i18n/messages_ko.properties`,
      data: "plugin.name=Python 다국어 데모\nplugin.description=한국어 설명.\n",
    },
  ];

  // Both root layout and single top-level directory prefix layout extract all 4 locales
  for (const [label, prefix] of [
    ["root ZIP", ""],
    ["prefixed ZIP", "py-i18n/"],
  ]) {
    const zip = makeZip(i18nEntries(prefix));
    const result = runPreflightForPythonZip(zip, "py-i18n");
    assert.equal(result.ok, true, `${label}: ${JSON.stringify(result.errors)}`);
    assert.equal(result.manifest.plugin.name, "Python I18n EN");
    assert.equal(result.manifest.plugin.summary, "English fallback description.");
    assert.deepEqual(Object.keys(result.manifest.plugin.localizations), [
      "zh-Hans",
      "zh-Hant",
      "ja",
      "ko",
    ]);
    assert.deepEqual(result.manifest.plugin.localizations["zh-Hans"], {
      name: "Python 多语言示例",
      summary: "简体中文简介。",
    });
    assert.deepEqual(result.manifest.plugin.localizations["zh-Hant"], {
      name: "Python 多語言範例",
      summary: "繁體中文簡介。",
    });
    assert.deepEqual(result.manifest.plugin.localizations.ja, {
      name: "Python 多言語デモ",
      summary: "日本語の説明。",
    });
    assert.deepEqual(result.manifest.plugin.localizations.ko, {
      name: "Python 다국어 데모",
      summary: "한국어 설명.",
    });
  }

  // Partial bundle succeeds and only emits available locales
  const partialZip = makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        ...manifest,
        i18n: { baseName: "i18n/messages", locales: ["zh-Hans"] },
      }),
    },
    { name: "main.py", data: "def enable():\n    pass\n" },
    {
      name: "i18n/messages_zh_Hans.properties",
      data: "plugin.name=仅简体名称\nplugin.description=仅简体简介\n",
    },
  ]);
  const partialResult = runPreflightForPythonZip(partialZip, "py-i18n-partial");
  assert.equal(partialResult.ok, true, JSON.stringify(partialResult.errors));
  assert.deepEqual(Object.keys(partialResult.manifest.plugin.localizations), ["zh-Hans"]);
  assert.equal(partialResult.manifest.plugin.localizations["zh-Hans"].name, "仅简体名称");

  // Invalid UTF-8 in .properties file triggers zip.i18n error
  const invalidUtf8Zip = makeZip([
    { name: "py-i18n/plugin.json", data: JSON.stringify(manifest) },
    { name: "py-i18n/main.py", data: "def enable():\n    pass\n" },
    {
      name: "py-i18n/i18n/messages_zh_Hans.properties",
      data: Buffer.from([0x70, 0x6c, 0x75, 0x67, 0x69, 0x6e, 0x3d, 0xff, 0xfe]),
    },
  ]);
  const invalidUtf8Result = runPreflightForPythonZip(invalidUtf8Zip, "py-i18n-bad-utf8");
  assert.equal(invalidUtf8Result.ok, false);
  assert.ok(
    invalidUtf8Result.errors.some((e) => e.path === "zip.i18n"),
    `Expected zip.i18n error, got ${JSON.stringify(invalidUtf8Result.errors)}`,
  );
});

test("Python manifest validation accepts newly added canonical permissions and rejects unknown permission IDs in v2 and v3-5", () => {
  // 1. schemaVersion 2 string shorthand + object format with newly added canonical permissions -> accepted
  const v2Valid = validateAndNormalizePythonManifest(
    {
      schemaVersion: 2,
      id: "com.example.py-perms-v2",
      name: "Py Perms V2",
      version: "1.0.0",
      description: "Tests canonical permissions in v2.",
      language: "py",
      entry: "main.py",
      permissions: [
        "turboism.cubism.project.intercept",
        "turboism.ui.dialog.automate",
        { id: "turboism.performance.sample.observe", scope: "application" },
      ],
    },
    { categories: ["workflow"], permissionScopes: ["application", "user", "project"] },
  );
  assert.equal(v2Valid.issues.length, 0, JSON.stringify(v2Valid.issues));
  assert.equal(v2Valid.normalized.permissions.length, 3);

  // 2. schemaVersion 2 string shorthand with unknown permission -> rejected at descriptor.permissions[i]
  const v2Invalid = validateAndNormalizePythonManifest(
    {
      schemaVersion: 2,
      id: "com.example.py-perms-v2-bad",
      name: "Py Perms V2 Bad",
      version: "1.0.0",
      description: "Tests unknown permission in v2 shorthand.",
      language: "py",
      entry: "main.py",
      permissions: ["turboism.cubism.unknown.read"],
    },
    { categories: ["workflow"], permissionScopes: ["application", "user", "project"] },
  );
  assert.ok(
    v2Invalid.issues.some(
      (issue) =>
        issue.path === "descriptor.permissions[0]" &&
        issue.message.includes("turboism.cubism.unknown.read"),
    ),
    JSON.stringify(v2Invalid.issues),
  );

  // 3. schemaVersion 5 object format with unknown permission -> rejected at descriptor.permissions[i].id
  const v5Invalid = validateAndNormalizePythonManifest(
    {
      format: "turboism.plugin.meta",
      schemaVersion: 5,
      id: "com.example.py-perms-v5-bad",
      name: "Py Perms V5 Bad",
      version: "1.0.0",
      description: "Tests unknown permission in v5 object format.",
      language: "python",
      entry: "main.py",
      permissions: [
        { id: "turboism.action.invocation.intercept", scope: "application", reason: "Valid." },
        { id: "turboism.cubism.model.raed", scope: "application", reason: "Typo." },
      ],
    },
    { categories: ["workflow"], permissionScopes: ["application", "user", "project"] },
  );
  assert.ok(
    v5Invalid.issues.some(
      (issue) =>
        issue.path === "descriptor.permissions[1].id" &&
        issue.message.includes("turboism.cubism.model.raed"),
    ),
    JSON.stringify(v5Invalid.issues),
  );
});

test("Python plugins with 65-100 permissions and 101-256 Cubism versions pass preflight and catalog validation while exceeding caps fails", () => {
  const knownPermissionIds = Object.keys(PERMISSION_TAXONOMY);
  assert.ok(knownPermissionIds.length >= 65, "Expected at least 65 canonical permission IDs");

  const buildPermissions = (count) =>
    Array.from({ length: count }, (_, idx) => ({
      id: knownPermissionIds[idx % knownPermissionIds.length],
      scope: idx < knownPermissionIds.length ? "application" : "user",
      reason: `Needed for capability #${idx + 1}.`,
    }));

  const buildCubismVersions = (count) =>
    Array.from({ length: count }, (_, idx) => `5.${Math.floor(idx / 100)}.${idx % 100}`);

  for (const permCount of [65, knownPermissionIds.length]) {
    const permissions = buildPermissions(permCount);
    const descriptor = {
      format: "turboism.plugin.meta",
      schemaVersion: 3,
      id: `com.example.py-perms-${permCount}`,
      name: `Py Perms ${permCount}`,
      version: "1.0.0",
      description: `Validates ${permCount} permissions under publish-contract.json.`,
      category: "workflow",
      language: "python",
      entry: "main.py",
      turboismApi: "[0.70.19,1.0.0)",
      environment: { requiresCubism: false },
      authors: [{ name: "Tester" }],
      permissions,
    };
    const zip = makeZip([
      { name: "plugin.json", data: JSON.stringify(descriptor) },
      { name: "main.py", data: "def enable():\n    pass\n" },
    ]);
    const preflight = runPreflightForPythonZip(zip, `py-perms-${permCount}`);
    assert.equal(
      preflight.ok,
      true,
      `Expected ${permCount} permissions to pass preflight: ${JSON.stringify(preflight.errors)}`,
    );
    assert.equal(preflight.manifest.release.permissions.length, permCount);

    const ingested = ingestSubmissionManifest({
      manifest: preflight.manifest,
      jarPathOrBytes: zip,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
    });
    assert.equal(ingested.ok, true, JSON.stringify(ingested.errors));
    const validated = validateCatalogBytes(Buffer.from(JSON.stringify(ingested.catalog), "utf8"));
    assert.equal(validated.ok, true, JSON.stringify(validated.issues));
  }

  // Exact boundary: 100 permissions pass validateAndNormalizePythonManifest length cap
  const boundary100 = validateAndNormalizePythonManifest(
    {
      format: "turboism.plugin.meta",
      schemaVersion: 3,
      id: "com.example.py-perms-100",
      name: "Py Perms 100",
      version: "1.0.0",
      category: "workflow",
      language: "python",
      entry: "main.py",
      turboismApi: "[0.70.19,1.0.0)",
      environment: { requiresCubism: false },
      authors: [{ name: "Tester" }],
      permissions: buildPermissions(100),
    },
    { categories: ["workflow"] },
  );
  assert.equal(boundary100.issues.length, 0, JSON.stringify(boundary100.issues));
  assert.equal(boundary100.normalized.permissions.length, 100);

  // 101 permissions must be rejected
  const overPermZip = makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        format: "turboism.plugin.meta",
        schemaVersion: 3,
        id: "com.example.py-perms-101",
        name: "Py Perms 101",
        version: "1.0.0",
        description: "Exceeds maxPermissions=100.",
        category: "workflow",
        language: "python",
        entry: "main.py",
        turboismApi: "[0.70.19,1.0.0)",
        environment: { requiresCubism: false },
        authors: [{ name: "Tester" }],
        permissions: buildPermissions(101),
      }),
    },
    { name: "main.py", data: "def enable():\n    pass\n" },
  ]);
  const overPermPreflight = runPreflightForPythonZip(overPermZip, "py-perms-101");
  assert.equal(overPermPreflight.ok, false);
  assert.ok(
    overPermPreflight.errors.some(
      (e) => e.path === "descriptor.permissions" && e.message.includes("100"),
    ),
    JSON.stringify(overPermPreflight.errors),
  );

  for (const versionCount of [101, 256]) {
    const supportedVersions = buildCubismVersions(versionCount);
    const pluginId = `com.example.py-cubism-${versionCount}`;
    const descriptor = {
      format: "turboism.plugin.meta",
      schemaVersion: 3,
      id: pluginId,
      name: `Py Cubism ${versionCount}`,
      version: "1.0.0",
      description: `Validates ${versionCount} Cubism versions under publish-contract.json.`,
      category: "workflow",
      language: "python",
      entry: "main.py",
      turboismApi: "[0.70.19,1.0.0)",
      environment: { requiresCubism: true },
      authors: [{ name: "Tester" }],
      permissions: [],
    };
    const zip = makeZip([
      { name: "plugin.json", data: JSON.stringify(descriptor) },
      {
        name: "cubism-versions.json",
        data: JSON.stringify({
          format: "turboism.plugin-cubism-versions/v1",
          plugin: pluginId,
          supportedVersions,
        }),
      },
      { name: "main.py", data: "def enable():\n    pass\n" },
    ]);
    const preflight = runPreflightForPythonZip(zip, `py-cubism-${versionCount}`);
    assert.equal(
      preflight.ok,
      true,
      `Expected ${versionCount} Cubism versions to pass preflight: ${JSON.stringify(preflight.errors)}`,
    );
    assert.equal(preflight.manifest.release.cubismVersions.length, versionCount);

    const ingested = ingestSubmissionManifest({
      manifest: preflight.manifest,
      jarPathOrBytes: zip,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
    });
    assert.equal(ingested.ok, true, JSON.stringify(ingested.errors));
    const validated = validateCatalogBytes(Buffer.from(JSON.stringify(ingested.catalog), "utf8"));
    assert.equal(validated.ok, true, JSON.stringify(validated.issues));
  }

  // 257 Cubism versions must be rejected
  const overCubismZip = makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        format: "turboism.plugin.meta",
        schemaVersion: 3,
        id: "com.example.py-cubism-257",
        name: "Py Cubism 257",
        version: "1.0.0",
        description: "Exceeds maxCubismVersions=256.",
        category: "workflow",
        language: "python",
        entry: "main.py",
        turboismApi: "[0.70.19,1.0.0)",
        environment: { requiresCubism: true },
        authors: [{ name: "Tester" }],
        permissions: [],
      }),
    },
    {
      name: "cubism-versions.json",
      data: JSON.stringify({
        format: "turboism.plugin-cubism-versions/v1",
        plugin: "com.example.py-cubism-257",
        supportedVersions: buildCubismVersions(257),
      }),
    },
    { name: "main.py", data: "def enable():\n    pass\n" },
  ]);
  const overCubismPreflight = runPreflightForPythonZip(overCubismZip, "py-cubism-257");
  assert.equal(overCubismPreflight.ok, false);
  assert.ok(
    overCubismPreflight.errors.some(
      (e) => e.path === "cubismVersions.supportedVersions" && e.message.includes("256"),
    ),
    JSON.stringify(overCubismPreflight.errors),
  );
});

test("schemaVersion 3-5 rejects omitted or blank turboismApi while schemaVersion 2 preserves DEFAULT_PYTHON_API fallback", () => {
  // schemaVersion 2 omitting turboismApi continues to succeed and fall back to DEFAULT_PYTHON_API
  const v2OmittedZip = makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        schemaVersion: 2,
        id: "com.example.v2-default-api",
        name: "V2 Default API",
        version: "1.0.0",
        language: "py",
        entry: "main.py",
        environment: { requiresCubism: false },
        authors: ["Legacy Author"],
      }),
    },
    { name: "main.py", data: "def enable():\n    pass\n" },
  ]);
  const v2Result = runPreflightForPythonZip(v2OmittedZip, "v2-default-api");
  assert.equal(v2Result.ok, true, JSON.stringify(v2Result.errors));
  assert.equal(v2Result.manifest.release.turboismApi, DEFAULT_PYTHON_API);

  // schemaVersion 3-5 must reject omitted, null, or blank turboismApi
  for (const schemaVersion of [3, 4, 5]) {
    for (const [label, extra] of [
      ["omitted", {}],
      ["null", { turboismApi: null }],
      ["empty string", { turboismApi: "" }],
      ["whitespace string", { turboismApi: "   " }],
    ]) {
      const descriptor = {
        format: "turboism.plugin.meta",
        schemaVersion,
        id: `com.example.v${schemaVersion}-missing-api`,
        name: `V${schemaVersion} Missing API`,
        version: "1.0.0",
        category: "workflow",
        language: "python",
        entry: "main.py",
        environment: { requiresCubism: false },
        authors: [{ name: "Tester" }],
        ...extra,
      };
      const zip = makeZip([
        { name: "plugin.json", data: JSON.stringify(descriptor) },
        { name: "main.py", data: "def enable():\n    pass\n" },
      ]);
      const preflight = runPreflightForPythonZip(zip, `v${schemaVersion}-missing-api`);
      assert.equal(
        preflight.ok,
        false,
        `Expected schemaVersion ${schemaVersion} with ${label} turboismApi to fail preflight`,
      );
      assert.ok(
        preflight.errors.some((e) => e.path === "descriptor.turboismApi"),
        `Expected descriptor.turboismApi error for v${schemaVersion} (${label}), got ${JSON.stringify(preflight.errors)}`,
      );
    }
  }
});

test("Python ZIP rejects misplaced META-INF/turboism/cubism-versions.json while Java JAR continues reading it", () => {
  const misplacedPyZip = makeZip([
    {
      name: "plugin.json",
      data: JSON.stringify({
        format: "turboism.plugin.meta",
        schemaVersion: 3,
        id: "com.example.py-misplaced-sidecar",
        name: "Py Misplaced Sidecar",
        version: "1.0.0",
        category: "workflow",
        language: "python",
        entry: "main.py",
        turboismApi: "[0.70.19,1.0.0)",
        environment: { requiresCubism: true },
        authors: [{ name: "Tester" }],
      }),
    },
    {
      name: "META-INF/turboism/cubism-versions.json",
      data: JSON.stringify({
        format: "turboism.plugin-cubism-versions/v1",
        plugin: "com.example.py-misplaced-sidecar",
        supportedVersions: ["5.3.02"],
      }),
    },
    { name: "main.py", data: "def enable():\n    pass\n" },
  ]);
  const pyResult = runPreflightForPythonZip(misplacedPyZip, "py-misplaced-sidecar");
  assert.equal(pyResult.ok, false);
  assert.ok(
    pyResult.errors.some(
      (e) =>
        e.path === "zip.cubismVersions" &&
        e.message.includes("cubism-versions.json") &&
        e.message.includes("META-INF/turboism/cubism-versions.json"),
    ),
    JSON.stringify(pyResult.errors),
  );

  // Java JAR with META-INF/turboism/cubism-versions.json must still pass preflight unchanged
  const javaJar = makeZip([
    { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\n\r\n" },
    {
      name: "META-INF/turboism/plugin.json",
      data: JSON.stringify({
        format: "turboism.plugin.meta",
        schemaVersion: 3,
        id: "com.example.java-sidecar-ok",
        name: "Java Sidecar OK",
        version: "1.0.0",
        description: "Confirms Java JAR still reads META-INF/turboism/cubism-versions.json.",
        category: "workflow",
        turboismApi: "[0.70.0,1.0.0)",
        license: "MIT",
        entrypoints: ["com.example.DemoPlugin"],
        environment: { requiresCubism: true },
        authors: [{ name: "Tester" }],
        permissions: [],
        dependencies: [],
      }),
    },
    {
      name: "META-INF/turboism/cubism-versions.json",
      data: JSON.stringify({
        format: "turboism.plugin-cubism-versions/v1",
        plugin: "com.example.java-sidecar-ok",
        supportedVersions: ["5.3.02"],
      }),
    },
  ]);
  const javaResult = runSubmissionPreflight({
    jarPathOrBytes: javaJar,
    slug: "java-sidecar-ok",
    assetFileName: "java-sidecar-ok-1.0.0.jar",
    artifactUrl:
      "https://github.com/example-org/java-sidecar-ok/releases/download/v1.0.0/java-sidecar-ok-1.0.0.jar",
    releaseUrl: "https://github.com/example-org/java-sidecar-ok/releases/tag/v1.0.0",
    publishedAt: "2026-10-15T12:00:00Z",
    sourceRevision: "b".repeat(40),
    submitter: {
      githubId: TEST_USER.githubId,
      login: TEST_USER.login,
      verificationReason: "repo_owner",
    },
    repository: {
      id: 424242,
      url: "https://github.com/example-org/java-sidecar-ok",
      releaseTag: "v1.0.0",
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });
  assert.equal(javaResult.ok, true, JSON.stringify(javaResult.errors));
  assert.deepEqual(javaResult.manifest.release.cubismVersions, ["5.3.02"]);
});
