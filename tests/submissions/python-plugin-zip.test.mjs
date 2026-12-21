import test from "node:test";
import assert from "node:assert/strict";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import { normalizeUploadedArchive } from "../../lib/submissions/archive-normalizer.mjs";
import { handleSubmissionsPreflight } from "../../lib/submissions/http.mjs";
import {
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
