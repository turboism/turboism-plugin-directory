import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import {
  clearInstallationAccessTokenCache,
  createInstallationAccessToken,
  withInstallationAccessToken,
} from "../../lib/submissions/github-client.mjs";

const { privateKey: TEST_PEM } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const CREDENTIALS = {
  appId: "12345",
  installationId: "54321",
  privateKeyPem: TEST_PEM,
};

function expiredToken(expiresInMs = 60 * 60 * 1000) {
  return new Date(Date.now() + expiresInMs).toISOString();
}

function githubHttpError(status) {
  const error = new Error(`GitHub API POST failed with HTTP ${status}.`);
  error.code = "github_api_error";
  error.details = { status, body: "" };
  error.status = status;
  return error;
}

test("withInstallationAccessToken retries once with a freshly minted token after HTTP 401", async () => {
  clearInstallationAccessTokenCache();
  let mintCount = 0;
  const mintFetch = async () => {
    mintCount += 1;
    return new Response(
      JSON.stringify({
        token: mintCount === 1 ? "ghs_stale" : "ghs_fresh",
        expires_at: expiredToken(),
        permissions: { contents: "write", pull_requests: "write" },
      }),
      { status: 201 },
    );
  };

  const usedTokens = [];
  const result = await withInstallationAccessToken({
    ...CREDENTIALS,
    fetchImpl: mintFetch,
    run: async (installationToken) => {
      usedTokens.push(installationToken);
      if (installationToken === "ghs_stale") {
        throw githubHttpError(401);
      }
      return `staged:${installationToken}`;
    },
  });

  assert.equal(result, "staged:ghs_fresh");
  assert.deepEqual(usedTokens, ["ghs_stale", "ghs_fresh"]);
  assert.equal(mintCount, 2, "expected exactly one re-mint after the 401");

  // The eviction is observable: the stale entry is gone and only the fresh token is cached,
  // so a later call reuses it without a third mint.
  const cached = await createInstallationAccessToken({ ...CREDENTIALS, fetchImpl: mintFetch });
  assert.equal(cached.token, "ghs_fresh");
  assert.equal(mintCount, 2, "stale token must not be served after recovery");
});

test("withInstallationAccessToken does not retry non-401 failures", async () => {
  clearInstallationAccessTokenCache();
  let mintCount = 0;
  let runCount = 0;
  const mintFetch = async () => {
    mintCount += 1;
    return new Response(
      JSON.stringify({ token: "ghs_cached", expires_at: expiredToken() }),
      { status: 201 },
    );
  };

  const failure = githubHttpError(403);
  await assert.rejects(
    () =>
      withInstallationAccessToken({
        ...CREDENTIALS,
        fetchImpl: mintFetch,
        run: async () => {
          runCount += 1;
          throw failure;
        },
      }),
    (error) => error === failure,
  );

  assert.equal(runCount, 1);
  assert.equal(mintCount, 1);
});

test("withInstallationAccessToken never loops when the retried call also returns HTTP 401", async () => {
  clearInstallationAccessTokenCache();
  let mintCount = 0;
  let runCount = 0;
  const mintFetch = async () => {
    mintCount += 1;
    return new Response(
      JSON.stringify({ token: `ghs_attempt_${mintCount}`, expires_at: expiredToken() }),
      { status: 201 },
    );
  };

  await assert.rejects(
    () =>
      withInstallationAccessToken({
        ...CREDENTIALS,
        fetchImpl: mintFetch,
        run: async () => {
          runCount += 1;
          throw githubHttpError(401);
        },
      }),
    { status: 401 },
  );

  assert.equal(runCount, 2, "the operation runs once, then retries once");
  assert.equal(mintCount, 2, "only one re-mint is attempted");
});
