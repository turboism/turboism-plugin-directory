import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MAX_ARTIFACT_SIZE } from "../../lib/catalog-v2/catalog.mjs";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import {
  DEV_MOCK_RELEASE_TAG,
  DEV_MOCK_REPO_FULL_NAME,
  buildDevMockJarBytes,
} from "../../lib/submissions/dev-mock-fixtures.mjs";
import {
  ERROR_CODES,
  MAX_RELEASE_REDIRECTS,
  downloadGitHubReleaseJarBytes,
} from "../../lib/submissions/github-client.mjs";
import {
  handleAuthGitHubLogin,
  handleSubmissionsPreflight,
  handleSubmissionsSubmit,
} from "../../lib/submissions/http.mjs";
import { OWNERSHIP_FORMAT, OWNERSHIP_SCHEMA_VERSION } from "../../lib/submissions/ownership.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "in-memory-download-test-session-secret-0123456789";
const TEST_REPO_OWNER = "acme";
const TEST_REPO_NAME = "turboism-mesh-helper";
const TEST_REPO_FULL_NAME = `${TEST_REPO_OWNER}/${TEST_REPO_NAME}`;
const TEST_REPO_ID = 551001;
const TEST_REPO_URL = `https://github.com/${TEST_REPO_FULL_NAME}`;
const TEST_TAG = "v1.0.0";
const TEST_ASSET_NAME = "mesh-helper-1.0.0.jar";
const TEST_DOWNLOAD_URL = `${TEST_REPO_URL}/releases/download/${TEST_TAG}/${TEST_ASSET_NAME}`;
const TEST_SOURCE_SHA = "c".repeat(40);
const TEST_PUBLISHED_AT = "2026-10-05T08:30:00Z";
const TEST_USER = {
  githubId: 777001,
  login: "acme-maintainer",
  name: "Acme Maintainer",
  avatarUrl: "https://avatars.githubusercontent.com/u/777001",
};

function makeBaseCatalog() {
  return {
    schemaVersion: 2,
    catalogVersion: 1,
    generatedAt: "2026-10-01T00:00:00Z",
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

function makeRsaKeyPair() {
  return generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

function extractCookiePairs(response) {
  const out = {};
  for (const header of response.headers.getSetCookie()) {
    const first = header.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) {
      out[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
    }
  }
  return out;
}

function listSubmissionTempDirs() {
  return readdirSync(tmpdir()).filter((name) => name.startsWith("turboism-submission-"));
}

test("downloadGitHubReleaseJarBytes streams multi-chunk payload across allowlisted redirects and computes exact sha256", async () => {
  const jarBytes = buildDevMockJarBytes();
  const splitA = Math.floor(jarBytes.byteLength / 3);
  const splitB = Math.floor((jarBytes.byteLength * 2) / 3);

  const result = await downloadGitHubReleaseJarBytes({
    url: TEST_DOWNLOAD_URL,
    expectedSize: jarBytes.byteLength,
    fetchImpl: async (url, init) => {
      assert.equal(init.redirect, "manual");
      assert.ok(init.signal instanceof AbortSignal);
      if (url === TEST_DOWNLOAD_URL) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://objects.githubusercontent.com/assets/mesh-helper.jar" },
        });
      }
      assert.equal(url, "https://objects.githubusercontent.com/assets/mesh-helper.jar");
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(jarBytes.subarray(0, splitA));
            controller.enqueue(new Uint8Array(0));
            controller.enqueue(jarBytes.subarray(splitA, splitB));
            controller.enqueue(jarBytes.subarray(splitB));
            controller.close();
          },
        }),
        {
          status: 200,
          headers: { "content-length": String(jarBytes.byteLength) },
        },
      );
    },
  });

  assert.equal(Buffer.isBuffer(result.bytes), true);
  assert.equal(result.size, jarBytes.byteLength);
  assert.equal(result.bytes.byteLength, jarBytes.byteLength);
  assert.equal(Buffer.compare(result.bytes, jarBytes), 0);
  assert.equal(result.sha256, createHash("sha256").update(jarBytes).digest("hex"));
});

test("downloadGitHubReleaseJarBytes supports non-streaming arrayBuffer fallback and validates bounds", async () => {
  const payload = Buffer.from("PK\x03\x04test-jar-payload", "utf8");
  const expectedHash = createHash("sha256").update(payload).digest("hex");

  const ok = await downloadGitHubReleaseJarBytes({
    url: TEST_DOWNLOAD_URL,
    expectedSize: payload.byteLength,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-length": String(payload.byteLength) }),
      body: null,
      async arrayBuffer() {
        return payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength);
      },
    }),
  });
  assert.equal(Buffer.isBuffer(ok.bytes), true);
  assert.equal(ok.size, payload.byteLength);
  assert.equal(Buffer.compare(ok.bytes, payload), 0);
  assert.equal(ok.sha256, expectedHash);

  await assert.rejects(
    () =>
      downloadGitHubReleaseJarBytes({
        url: TEST_DOWNLOAD_URL,
        expectedSize: payload.byteLength + 5,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          headers: new Headers(),
          body: null,
          async arrayBuffer() {
            return payload.buffer.slice(
              payload.byteOffset,
              payload.byteOffset + payload.byteLength,
            );
          },
        }),
      }),
    (error) => error.code === ERROR_CODES.ARTIFACT_SIZE_INVALID,
  );
});

test("downloadGitHubReleaseJarBytes rejects untrusted hosts, non-HTTPS URLs, and excessive redirects", async () => {
  await assert.rejects(
    () =>
      downloadGitHubReleaseJarBytes({
        url: "https://evil.example/plugin.jar",
        fetchImpl: async () => {
          throw new Error("fetchImpl must not be called for untrusted initial host");
        },
      }),
    (error) => error.code === ERROR_CODES.UNTRUSTED_DOWNLOAD_HOST,
  );

  await assert.rejects(
    () =>
      downloadGitHubReleaseJarBytes({
        url: `http://github.com/${TEST_REPO_FULL_NAME}/releases/download/${TEST_TAG}/${TEST_ASSET_NAME}`,
        fetchImpl: async () => {
          throw new Error("fetchImpl must not be called for non-HTTPS URL");
        },
      }),
    (error) => error.code === ERROR_CODES.UNTRUSTED_DOWNLOAD_HOST,
  );

  await assert.rejects(
    () =>
      downloadGitHubReleaseJarBytes({
        url: TEST_DOWNLOAD_URL,
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: "https://evil.example/redirected.jar" },
          }),
      }),
    (error) => error.code === ERROR_CODES.UNTRUSTED_DOWNLOAD_HOST,
  );

  let hopCount = 0;
  await assert.rejects(
    () =>
      downloadGitHubReleaseJarBytes({
        url: TEST_DOWNLOAD_URL,
        fetchImpl: async () => {
          hopCount += 1;
          return new Response(null, {
            status: 302,
            headers: {
              location: `https://release-assets.githubusercontent.com/hop-${hopCount}.jar`,
            },
          });
        },
      }),
    (error) => error.code === ERROR_CODES.REDIRECT_LIMIT_EXCEEDED,
  );
  assert.equal(hopCount, MAX_RELEASE_REDIRECTS + 1);
});

test("downloadGitHubReleaseJarBytes enforces Content-Length limits, stream overflow cancellation, and expectedSize match", async () => {
  // Invalid Content-Length > MAX_ARTIFACT_SIZE cancels response body
  let oversizeHeaderCancelled = false;
  await assert.rejects(
    () =>
      downloadGitHubReleaseJarBytes({
        url: TEST_DOWNLOAD_URL,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          headers: new Headers({ "content-length": String(MAX_ARTIFACT_SIZE + 1) }),
          body: {
            async cancel() {
              oversizeHeaderCancelled = true;
            },
          },
        }),
      }),
    (error) => error.code === ERROR_CODES.ARTIFACT_SIZE_INVALID,
  );
  assert.equal(oversizeHeaderCancelled, true);

  // Content-Length mismatch against expectedSize
  await assert.rejects(
    () =>
      downloadGitHubReleaseJarBytes({
        url: TEST_DOWNLOAD_URL,
        expectedSize: 100,
        fetchImpl: async () =>
          new Response(new Uint8Array(50), {
            status: 200,
            headers: { "content-length": "50" },
          }),
      }),
    (error) => error.code === ERROR_CODES.ARTIFACT_SIZE_INVALID,
  );

  // Mid-stream overflow cancels reader immediately before concatenating
  let streamCancelled = false;
  let pulledChunks = 0;
  await assert.rejects(
    () =>
      downloadGitHubReleaseJarBytes({
        url: TEST_DOWNLOAD_URL,
        expectedSize: 16,
        fetchImpl: async () =>
          new Response(
            new ReadableStream({
              pull(controller) {
                pulledChunks += 1;
                if (pulledChunks === 1) {
                  controller.enqueue(new Uint8Array(10));
                } else if (pulledChunks === 2) {
                  controller.enqueue(new Uint8Array(10));
                } else {
                  controller.enqueue(new Uint8Array(10));
                  controller.close();
                }
              },
              cancel() {
                streamCancelled = true;
              },
            }),
            { status: 200 },
          ),
      }),
    (error) => error.code === ERROR_CODES.ARTIFACT_SIZE_INVALID,
  );
  assert.equal(streamCancelled, true);

  // Truncated stream (actual bytes < expectedSize)
  await assert.rejects(
    () =>
      downloadGitHubReleaseJarBytes({
        url: TEST_DOWNLOAD_URL,
        expectedSize: 32,
        fetchImpl: async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(12));
                controller.close();
              },
            }),
            { status: 200 },
          ),
      }),
    (error) => error.code === ERROR_CODES.ARTIFACT_SIZE_INVALID,
  );

  // Non-OK HTTP status
  await assert.rejects(
    () =>
      downloadGitHubReleaseJarBytes({
        url: TEST_DOWNLOAD_URL,
        fetchImpl: async () => new Response("Not Found", { status: 404 }),
      }),
    (error) => error.code === ERROR_CODES.GITHUB_API_ERROR,
  );
});

test("handleSubmissionsPreflight and handleSubmissionsSubmit complete in-memory without temp directories on real and mock release paths", async () => {
  const { privateKey } = makeRsaKeyPair();
  const jarBytes = buildDevMockJarBytes();
  const expectedSha256 = createHash("sha256").update(jarBytes).digest("hex");
  const env = {
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    GITHUB_OAUTH_CLIENT_ID: "Iv1.testclient",
    GITHUB_OAUTH_CLIENT_SECRET: "test-oauth-secret",
    GITHUB_SUBMISSION_APP_ID: "9001",
    GITHUB_SUBMISSION_INSTALLATION_ID: "42001",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
    GITHUB_DIRECTORY_REPO: "turboism/turboism-plugin-directory",
  };
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);

  const mockGitHubFetch = async (url, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    if (url === `https://api.github.com/repos/${TEST_REPO_FULL_NAME}`) {
      return new Response(
        JSON.stringify({
          id: TEST_REPO_ID,
          full_name: TEST_REPO_FULL_NAME,
          html_url: TEST_REPO_URL,
          default_branch: "main",
          private: false,
          archived: false,
          disabled: false,
          owner: { id: TEST_USER.githubId, login: TEST_USER.login, type: "User" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (
      url ===
      `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/releases/tags/${encodeURIComponent(TEST_TAG)}`
    ) {
      return new Response(
        JSON.stringify({
          id: 901,
          tag_name: TEST_TAG,
          draft: false,
          prerelease: false,
          published_at: TEST_PUBLISHED_AT,
          html_url: `${TEST_REPO_URL}/releases/tag/${TEST_TAG}`,
          assets: [
            {
              id: 3001,
              name: TEST_ASSET_NAME,
              size: jarBytes.byteLength,
              browser_download_url: TEST_DOWNLOAD_URL,
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (
      url ===
      `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/git/ref/tags/${encodeURIComponent(TEST_TAG)}`
    ) {
      return new Response(JSON.stringify({ object: { type: "commit", sha: TEST_SOURCE_SHA } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === TEST_DOWNLOAD_URL) {
      const mid = Math.floor(jarBytes.byteLength / 2);
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(jarBytes.subarray(0, mid));
            controller.enqueue(jarBytes.subarray(mid));
            controller.close();
          },
        }),
        { status: 200, headers: { "content-length": String(jarBytes.byteLength) } },
      );
    }
    if (url === "https://api.github.com/app/installations/42001/access_tokens") {
      return new Response(
        JSON.stringify({
          token: "ghs_in_memory_test_token",
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
          permissions: { contents: "write", pull_requests: "write", issues: "write" },
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/issues?state=open")) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/contents/catalog/v2/ownership.json")) {
      return new Response(JSON.stringify({ message: "Not Found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/git/ref/heads/main")) {
      return new Response(JSON.stringify({ object: { sha: "e".repeat(40) } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/git/ref/heads/submission/") && method === "GET") {
      return new Response(JSON.stringify({ message: "Not Found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/git/refs") && method === "POST") {
      return new Response(JSON.stringify({ ref: JSON.parse(init.body).ref }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/contents/catalog/v2/submissions/") && method === "GET") {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (url.includes("/contents/catalog/v2/submissions/") && method === "PUT") {
      return new Response(JSON.stringify({ content: { sha: "d".repeat(40) } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/pulls?state=open")) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/pulls") && method === "POST") {
      return new Response(
        JSON.stringify({
          number: 77,
          html_url: "https://github.com/turboism/turboism-plugin-directory/pull/77",
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/issues/77/labels") && method === "POST") {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/pulls/77/merge") && method === "PUT") {
      return new Response(JSON.stringify({ merged: true, sha: "f".repeat(40) }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/git/refs/heads/submission/") && method === "DELETE") {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected fetch URL: ${method} ${url}`);
  };

  const beforeTempDirs = listSubmissionTempDirs();
  const catalog = makeBaseCatalog();
  const ownership = makeBaseOwnership();

  // 1. Real GitHub Release preflight
  const preflightRes = await handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ repository: TEST_REPO_FULL_NAME, tag: TEST_TAG }),
    }),
    { env, fetchImpl: mockGitHubFetch, catalog, ownership },
  );
  assert.equal(preflightRes.status, 200);
  const preflightJson = await preflightRes.json();
  assert.equal(preflightJson.ok, true);
  assert.equal(preflightJson.manifest.release.artifact.size, jarBytes.byteLength);
  assert.equal(preflightJson.manifest.release.artifact.sha256, expectedSha256);
  assert.ok(preflightJson.preview.readmesHtml.en.length > 0);
  assert.deepEqual(listSubmissionTempDirs(), beforeTempDirs);

  // 2. Real GitHub Release submit
  const submitRes = await handleSubmissionsSubmit(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/submit`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ repository: TEST_REPO_FULL_NAME, tag: TEST_TAG }),
    }),
    { env, fetchImpl: mockGitHubFetch, catalog, ownership },
  );
  const submitJson = await submitRes.json();
  assert.equal(submitRes.status, 201, JSON.stringify(submitJson));
  assert.equal(submitJson.ok, true);
  assert.equal(submitJson.pr.prNumber, 77);
  assert.equal(submitJson.manifest.release.artifact.sha256, expectedSha256);
  assert.deepEqual(listSubmissionTempDirs(), beforeTempDirs);

  // 3. Dev mock preflight and submit
  const devEnv = {
    NODE_ENV: "development",
    ALLOW_DEV_MOCK_AUTH: "1",
    PUBLIC_APP_ORIGIN: "http://localhost:3000",
  };
  const loginRes = await handleAuthGitHubLogin(
    new Request("http://localhost:3000/plugins/api/auth/github/login?returnTo=/plugins/submit"),
    { env: devEnv },
  );
  const devCookie = extractCookiePairs(loginRes)[SESSION_COOKIE_NAME];

  const mockPreflightRes = await handleSubmissionsPreflight(
    new Request("http://localhost:3000/plugins/api/submissions/preflight", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        cookie: `${SESSION_COOKIE_NAME}=${devCookie}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        repository: DEV_MOCK_REPO_FULL_NAME,
        tag: DEV_MOCK_RELEASE_TAG,
      }),
    }),
    { env: devEnv, catalog, ownership },
  );
  assert.equal(mockPreflightRes.status, 200);
  const mockPreflightJson = await mockPreflightRes.json();
  assert.equal(mockPreflightJson.ok, true);
  assert.equal(mockPreflightJson.manifest.release.artifact.sha256, expectedSha256);
  assert.ok(mockPreflightJson.preview.readmesHtml.en.length > 0);
  assert.deepEqual(listSubmissionTempDirs(), beforeTempDirs);

  const mockSubmitRes = await handleSubmissionsSubmit(
    new Request("http://localhost:3000/plugins/api/submissions/submit", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        cookie: `${SESSION_COOKIE_NAME}=${devCookie}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        repository: DEV_MOCK_REPO_FULL_NAME,
        tag: DEV_MOCK_RELEASE_TAG,
      }),
    }),
    { env: devEnv, catalog, ownership },
  );
  assert.equal(mockSubmitRes.status, 200);
  const mockSubmitJson = await mockSubmitRes.json();
  assert.equal(mockSubmitJson.simulated, true);
  assert.deepEqual(listSubmissionTempDirs(), beforeTempDirs);
});

test("lib/submissions/http.mjs does not use temporary directories or disk-writing release downloads", () => {
  const httpSource = readFileSync(
    path.join(process.cwd(), "lib", "submissions", "http.mjs"),
    "utf8",
  );
  assert.equal(httpSource.includes("mkdtempSync"), false);
  assert.equal(httpSource.includes("rmSync"), false);
  assert.equal(httpSource.includes("downloadGitHubReleaseJar("), false);
  assert.equal(httpSource.includes("downloadGitHubReleaseJarBytes("), true);
});
