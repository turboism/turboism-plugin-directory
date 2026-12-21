import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import { normalizeUploadedArchive } from "../../lib/submissions/archive-normalizer.mjs";
import { handleSubmissionsPreflight, handleSubmissionsSubmit } from "../../lib/submissions/http.mjs";
import {
  DIRECTORY_HOSTED_REPO_ID,
  DIRECTORY_HOSTED_REPO_URL,
  OWNERSHIP_FORMAT,
  OWNERSHIP_SCHEMA_VERSION,
  parseOwnershipRegistry,
} from "../../lib/submissions/ownership.mjs";
import { runSubmissionPreflight } from "../../lib/submissions/preflight.mjs";
import { ingestSubmissionManifest } from "../../scripts/catalog-v2/ingest-submission.mjs";
import { validateCatalogBytes } from "../../lib/catalog-v2/catalog.mjs";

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
  const result = runSubmissionPreflight({
    jarPathOrBytes: normalizeUploadedArchive({ bytes: zipBytes, fileName: "py-quick-hello.zip" }).jarBytes,
    slug: "py-quick-hello-fixed",
    assetFileName: "py-quick-hello.zip",
    artifactUrl: `https://github.com/${DIRECTORY_REPO}/releases/download/third-party-py-quick-hello-fixed-v1.0.0/py-quick-hello.zip`,
    releaseUrl: `https://github.com/${DIRECTORY_REPO}/releases/tag/third-party-py-quick-hello-fixed-v1.0.0`,
    publishedAt: "2026-09-01T00:00:00Z",
    sourceRevision: "a".repeat(40),
    submitter: { githubId: 889002, login: "py-samples", verificationReason: "direct_package_upload" },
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

  // The L2 audit panel renders these fields directly, so a skipped Python audit must carry them.
  assert.deepEqual(body.preview.bytecodeAudit, {
    status: "skipped-python",
    scannedClassCount: 0,
    riskLevel: "none",
    undeclaredCapabilities: [],
    findings: [],
  });

  const normalized = normalizeUploadedArchive({ bytes: zipBytes, fileName: "py-quick-hello.zip" });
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
  assert.equal(registry.registry.claims["com.example.quick-hello"].ownerGithubId, TEST_USER.githubId);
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
    if (url === "https://api.github.com/app/installations/54321/access_tokens" && method === "POST") {
      return new Response(JSON.stringify({ token: "ghs_python" }), { status: 201 });
    }
    if (url === api && method === "GET") {
      return new Response(
        JSON.stringify({ id: DIRECTORY_HOSTED_REPO_ID, full_name: DIRECTORY_REPO, default_branch: "main" }),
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
    if (url.startsWith(`https://uploads.github.com/repos/${DIRECTORY_REPO}/releases/901/assets?name=`)) {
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
      return new Response(JSON.stringify({ object: { type: "commit", sha: "d".repeat(40) } }), { status: 200 });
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
  assert.equal(uploadedAssetBytes.byteLength, normalizeUploadedArchive({ bytes: zipBytes, fileName: "py-quick-hello.zip" }).jarBytes.byteLength);
  assert.equal(committedManifest.release.runtime, "python");
  assert.equal(committedManifest.release.artifact.mediaType, "application/zip");
  assert.match(committedManifest.release.artifact.fileName, /\.zip$/);
  assert.equal(committedManifest.repository.sourceRevision, "d".repeat(40));
  assert.equal(committedManifest.submittedAt, "2026-10-15T12:00:00Z");
});
