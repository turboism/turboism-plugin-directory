import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import { sha256Hex } from "../../lib/catalog-v2/catalog.mjs";
import {
  clearInstallationAccessTokenCache,
  createGitHubAppJwt,
  createInstallationAccessToken,
  getPrivateKeyParseCount,
  invalidateInstallationAccessToken,
} from "../../lib/submissions/github-client.mjs";
import { handleSubmissionsUploadChunk } from "../../lib/submissions/http.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "token-cache-test-session-secret-0123456789";
const TEST_USER = {
  githubId: 777001,
  login: "cache-tester",
  name: "Cache Tester",
  avatarUrl: "https://avatars.githubusercontent.com/u/777001",
};

function makeRsaPrivateKeyPem() {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  return privateKey;
}

const SHARED_PEM_A = makeRsaPrivateKeyPem();
const SHARED_PEM_B = makeRsaPrivateKeyPem();

test("createInstallationAccessToken caches valid tokens until 5-minute refresh window begins", async (t) => {
  clearInstallationAccessTokenCache();
  let fakeNowMs = Date.parse("2026-12-23T10:00:00.000Z");
  t.mock.method(Date, "now", () => fakeNowMs);

  let postCount = 0;
  const fetchImpl = async (url, init) => {
    assert.equal(String(url), "https://api.github.com/app/installations/54321/access_tokens");
    assert.equal(init.method, "POST");
    postCount += 1;
    const expiresAt = new Date(fakeNowMs + 60 * 60 * 1000).toISOString();
    return new Response(
      JSON.stringify({
        token: `ghs_cached_${postCount}`,
        expires_at: expiresAt,
        permissions: { contents: "write", pull_requests: "write" },
      }),
      { status: 201 },
    );
  };

  const creds = {
    appId: "12345",
    installationId: "54321",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl,
  };

  const first = await createInstallationAccessToken(creds);
  assert.equal(first.token, "ghs_cached_1");
  assert.equal(postCount, 1);

  // Mutating returned permissions must not corrupt the cached entry.
  first.permissions.contents = "read";

  // 54 minutes and 59 seconds later: still outside the 5-minute refresh margin.
  fakeNowMs += (55 * 60 - 1) * 1000;
  const second = await createInstallationAccessToken(creds);
  assert.equal(second.token, "ghs_cached_1");
  assert.equal(second.permissions.contents, "write");
  assert.equal(postCount, 1);

  // Exactly 5 minutes before expiry: enters refresh window and mints a fresh token.
  fakeNowMs += 1000;
  const third = await createInstallationAccessToken(creds);
  assert.equal(third.token, "ghs_cached_2");
  assert.equal(postCount, 2);
});

test("createInstallationAccessToken skips caching when expires_at is missing or unparseable", async () => {
  clearInstallationAccessTokenCache();
  let postCount = 0;
  const responses = [
    { token: "ghs_no_expiry_1" },
    { token: "ghs_bad_expiry_2", expires_at: "not-a-timestamp" },
    { token: "ghs_no_expiry_3", expires_at: "" },
  ];

  const fetchImpl = async () => {
    const body = responses[postCount];
    postCount += 1;
    return new Response(JSON.stringify(body), { status: 201 });
  };

  const creds = {
    appId: "12345",
    installationId: "54321",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl,
  };

  const r1 = await createInstallationAccessToken(creds);
  const r2 = await createInstallationAccessToken(creds);
  const r3 = await createInstallationAccessToken(creds);

  assert.equal(r1.token, "ghs_no_expiry_1");
  assert.equal(r2.token, "ghs_bad_expiry_2");
  assert.equal(r3.token, "ghs_no_expiry_3");
  assert.equal(postCount, 3);
});

test("createInstallationAccessToken deduplicates concurrent cold-cache misses via single-flight", async () => {
  clearInstallationAccessTokenCache();
  let postCount = 0;
  let releaseResponse;
  const responseGate = new Promise((resolve) => {
    releaseResponse = resolve;
  });

  const fetchImpl = async () => {
    postCount += 1;
    await responseGate;
    return new Response(
      JSON.stringify({
        token: "ghs_singleflight_1",
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        permissions: { contents: "write", pull_requests: "write" },
      }),
      { status: 201 },
    );
  };

  const creds = {
    appId: "12345",
    installationId: "54321",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl,
  };

  const p1 = createInstallationAccessToken(creds);
  const p2 = createInstallationAccessToken(creds);
  const p3 = createInstallationAccessToken(creds);

  assert.equal(postCount, 1);
  releaseResponse();

  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(postCount, 1);
  assert.equal(r1.token, "ghs_singleflight_1");
  assert.equal(r2.token, "ghs_singleflight_1");
  assert.equal(r3.token, "ghs_singleflight_1");
});

test("createInstallationAccessToken clears failed in-flight promise so next call retries normally", async () => {
  clearInstallationAccessTokenCache();
  let postCount = 0;

  const fetchImpl = async () => {
    postCount += 1;
    if (postCount === 1) {
      return new Response(JSON.stringify({ message: "Service Unavailable" }), { status: 503 });
    }
    return new Response(
      JSON.stringify({
        token: "ghs_recovered_2",
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }),
      { status: 201 },
    );
  };

  const creds = {
    appId: "12345",
    installationId: "54321",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl,
  };

  await assert.rejects(
    () => Promise.all([createInstallationAccessToken(creds), createInstallationAccessToken(creds)]),
    {
      code: "github_api_error",
    },
  );
  assert.equal(postCount, 1);

  const recovered = await createInstallationAccessToken(creds);
  assert.equal(recovered.token, "ghs_recovered_2");
  assert.equal(postCount, 2);
});

test("invalidateInstallationAccessToken evicts stale token so caller can recover from HTTP 401", async () => {
  clearInstallationAccessTokenCache();
  let postCount = 0;

  const fetchImpl = async () => {
    postCount += 1;
    return new Response(
      JSON.stringify({
        token: `ghs_fresh_${postCount}`,
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }),
      { status: 201 },
    );
  };

  const creds = {
    appId: "12345",
    installationId: "54321",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl,
  };

  const first = await createInstallationAccessToken(creds);
  assert.equal(first.token, "ghs_fresh_1");
  assert.equal(postCount, 1);

  const evicted = invalidateInstallationAccessToken(creds);
  assert.equal(evicted, true);
  assert.equal(invalidateInstallationAccessToken(creds), false);

  const second = await createInstallationAccessToken(creds);
  assert.equal(second.token, "ghs_fresh_2");
  assert.equal(postCount, 2);
});

test("cache isolates fetchImpl instances, bypasses when nowSeconds is set, and keys by appId/installationId/PEM fingerprint", async () => {
  clearInstallationAccessTokenCache();
  let callsA = 0;
  let callsB = 0;
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

  const fetchA = async () => {
    callsA += 1;
    return new Response(JSON.stringify({ token: `ghs_a_${callsA}`, expires_at: expiresAt }), {
      status: 201,
    });
  };
  const fetchB = async () => {
    callsB += 1;
    return new Response(JSON.stringify({ token: `ghs_b_${callsB}`, expires_at: expiresAt }), {
      status: 201,
    });
  };

  const r1 = await createInstallationAccessToken({
    appId: "12345",
    installationId: "54321",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl: fetchA,
  });
  // Equivalent PEM with literal \n escapes should normalize to the same fingerprint and hit cache.
  const escapedPemA = SHARED_PEM_A.replace(/\n/g, "\\n");
  const r2 = await createInstallationAccessToken({
    appId: "12345",
    installationId: "54321",
    privateKeyPem: escapedPemA,
    fetchImpl: fetchA,
  });
  assert.equal(r1.token, r2.token);
  assert.equal(callsA, 1);

  // Different fetchImpl has its own WeakMap scope.
  const rOtherFetch = await createInstallationAccessToken({
    appId: "12345",
    installationId: "54321",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl: fetchB,
  });
  assert.equal(rOtherFetch.token, "ghs_b_1");
  assert.equal(callsB, 1);

  // nowSeconds bypasses cache read and write.
  const rNowSeconds = await createInstallationAccessToken({
    appId: "12345",
    installationId: "54321",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl: fetchA,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
  assert.equal(rNowSeconds.token, "ghs_a_2");
  assert.equal(callsA, 2);

  // Different PEM key does not collide.
  const rOtherPem = await createInstallationAccessToken({
    appId: "12345",
    installationId: "54321",
    privateKeyPem: SHARED_PEM_B,
    fetchImpl: fetchA,
  });
  assert.equal(rOtherPem.token, "ghs_a_3");
  assert.equal(callsA, 3);

  // Different installationId does not collide.
  const rOtherInstall = await createInstallationAccessToken({
    appId: "12345",
    installationId: "99999",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl: fetchA,
  });
  assert.equal(rOtherInstall.token, "ghs_a_4");
  assert.equal(callsA, 4);

  // clearInstallationAccessTokenCache resets all scopes.
  clearInstallationAccessTokenCache();
  const rAfterClear = await createInstallationAccessToken({
    appId: "12345",
    installationId: "54321",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl: fetchA,
  });
  assert.equal(rAfterClear.token, "ghs_a_5");
  assert.equal(callsA, 5);
});

test("in-process token cache enforces bounded entry count when credentials rotate", async () => {
  clearInstallationAccessTokenCache();
  let postCount = 0;
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

  const fetchImpl = async () => {
    postCount += 1;
    return new Response(JSON.stringify({ token: `ghs_rot_${postCount}`, expires_at: expiresAt }), {
      status: 201,
    });
  };

  // Fill past the 16-entry bound (20 distinct installation IDs).
  for (let i = 1; i <= 20; i += 1) {
    await createInstallationAccessToken({
      appId: "12345",
      installationId: String(i),
      privateKeyPem: SHARED_PEM_A,
      fetchImpl,
    });
  }
  assert.equal(postCount, 20);

  // Most recent entry (20) is still cached.
  await createInstallationAccessToken({
    appId: "12345",
    installationId: "20",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl,
  });
  assert.equal(postCount, 20);

  // Oldest entry (1) was evicted and triggers a fresh mint.
  await createInstallationAccessToken({
    appId: "12345",
    installationId: "1",
    privateKeyPem: SHARED_PEM_A,
    fetchImpl,
  });
  assert.equal(postCount, 21);
});

test("createGitHubAppJwt caches parsed KeyObject across repeated signings", () => {
  clearInstallationAccessTokenCache();
  assert.equal(getPrivateKeyParseCount(), 0);
  const nowSec = 1_760_000_000;
  const jwt1 = createGitHubAppJwt({
    appId: "12345",
    privateKeyPem: SHARED_PEM_A,
    nowSeconds: nowSec,
  });
  assert.equal(jwt1.split(".").length, 3);
  assert.equal(getPrivateKeyParseCount(), 1);

  // Second signing reuses the cached KeyObject: the JWT differs but the PEM is not re-parsed.
  const jwt2 = createGitHubAppJwt({
    appId: "12345",
    privateKeyPem: SHARED_PEM_A,
    nowSeconds: nowSec + 10,
  });
  assert.equal(jwt2.split(".").length, 3);
  assert.notEqual(jwt1, jwt2);
  assert.equal(getPrivateKeyParseCount(), 1);

  // A different PEM (inline-escaped spelling of the second key) misses the cache.
  createGitHubAppJwt({
    appId: "12345",
    privateKeyPem: SHARED_PEM_B.replace(/\n/g, "\\n"),
    nowSeconds: nowSec,
  });
  assert.equal(getPrivateKeyParseCount(), 2);

  clearInstallationAccessTokenCache();
  assert.equal(getPrivateKeyParseCount(), 0);
  createGitHubAppJwt({ appId: "12345", privateKeyPem: SHARED_PEM_A, nowSeconds: nowSec });
  assert.equal(getPrivateKeyParseCount(), 1);
});

test("chunked upload regression: uploading multiple chunks mints only 1 installation access token", async () => {
  clearInstallationAccessTokenCache();
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    GITHUB_OAUTH_CLIENT_ID: "Iv23cacheclientid",
    GITHUB_OAUTH_CLIENT_SECRET: "oauth-secret",
    GITHUB_SUBMISSION_APP_ID: "98765",
    GITHUB_SUBMISSION_INSTALLATION_ID: "54321",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: SHARED_PEM_A,
    GITHUB_DIRECTORY_REPO: "turboism/turboism-plugin-directory",
    GITHUB_DIRECTORY_BASE_BRANCH: "main",
  };
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

  let tokenMintCalls = 0;
  let blobStageCalls = 0;

  const mockFetch = async (rawUrl, init = {}) => {
    const url = String(rawUrl);
    const method = (init.method ?? "GET").toUpperCase();
    if (
      url === "https://api.github.com/app/installations/54321/access_tokens" &&
      method === "POST"
    ) {
      tokenMintCalls += 1;
      return new Response(
        JSON.stringify({
          token: "ghs_chunk_cached_tok",
          expires_at: expiresAt,
          permissions: { contents: "write", pull_requests: "write" },
        }),
        { status: 201 },
      );
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/git/blobs" &&
      method === "POST"
    ) {
      blobStageCalls += 1;
      const parsed = JSON.parse(init.body);
      const rawBuf = Buffer.from(parsed.content, "base64");
      const blobSha = createHash("sha1").update(rawBuf).digest("hex");
      return new Response(JSON.stringify({ sha: blobSha }), { status: 201 });
    }
    throw new Error(`Unexpected fetch ${method} ${url}`);
  };

  const totalChunks = 5;
  const uploadId = "up_cache_regression_01";
  for (let i = 0; i < totalChunks; i += 1) {
    const chunkBuf = Buffer.from(`chunk-payload-${i}`);
    const chunkSha = sha256Hex(chunkBuf);
    const res = await handleSubmissionsUploadChunk(
      new Request(
        `${PUBLIC_ORIGIN}/plugins/api/submissions/upload-chunk?uploadId=${uploadId}&chunkIndex=${i}&totalChunks=${totalChunks}&sha256=${chunkSha}`,
        {
          method: "POST",
          headers: {
            origin: PUBLIC_ORIGIN,
            cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
            "content-type": "application/octet-stream",
          },
          body: chunkBuf,
        },
      ),
      { env, fetchImpl: mockFetch },
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
  }

  assert.equal(blobStageCalls, totalChunks);
  assert.equal(
    tokenMintCalls,
    1,
    `Expected 1 /access_tokens POST across ${totalChunks} chunks, got ${tokenMintCalls}`,
  );
});
