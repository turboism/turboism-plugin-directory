import assert from "node:assert/strict";
import { test } from "node:test";
import { SESSION_COOKIE_NAME, sealSession } from "../lib/auth/session.mjs";
import { aggregatePublisherProfiles } from "../lib/directory.ts";
import {
  handleGetAuthorProfile,
  handleUpsertAuthorProfile,
  resolveAuthorDisplayName,
  validateAuthorProfileInput,
} from "../lib/profile/author-profile.mjs";
import {
  loadAuthorProfilesMap,
  resetAuthorProfilesMemoryForTest,
} from "../lib/storage/neon-store.mjs";

const TEST_SECRET = "test-author-profile-session-secret-0123456789";
const TEST_PUBLIC_ORIGIN = "https://turboism.dev";

function makeSessionCookie(overrides = {}) {
  const token = sealSession(
    {
      githubId: 778899,
      login: "RainTrap341",
      name: "RainTrap",
      avatarUrl: "https://avatars.githubusercontent.com/u/778899",
      provider: "github",
      ...overrides,
    },
    TEST_SECRET,
  );
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function makeRequest(method, body, cookie, extraHeaders = {}) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (method !== "GET" && method !== "HEAD") {
    headers.set("origin", TEST_PUBLIC_ORIGIN);
  }
  if (body !== undefined) headers.set("content-type", "application/json");
  for (const [key, value] of Object.entries(extraHeaders)) {
    if (value === null || value === undefined) {
      headers.delete(key);
    } else {
      headers.set(key, value);
    }
  }
  return new Request(`${TEST_PUBLIC_ORIGIN}/plugins/api/profile`, {
    method,
    headers,
    body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
}

test("validateAuthorProfileInput validates nickname, website protocol, and email format", () => {
  assert.deepEqual(
    validateAuthorProfileInput({
      nickname: "  Hoshimi  ",
      website: "https://example.com/creator",
      email: "creator@example.com",
    }),
    {
      ok: true,
      value: {
        nickname: "Hoshimi",
        website: "https://example.com/creator",
        email: "creator@example.com",
      },
    },
  );

  assert.equal(validateAuthorProfileInput({ website: "javascript:alert(1)" }).ok, false);
  assert.equal(validateAuthorProfileInput({ email: "not-an-email" }).ok, false);
  assert.equal(validateAuthorProfileInput({ nickname: "a".repeat(61) }).ok, false);
  assert.equal(validateAuthorProfileInput({ nickname: "", website: "", email: "" }).ok, true);
});

test("resolveAuthorDisplayName prefers nickname and falls back to login ID", () => {
  assert.equal(
    resolveAuthorDisplayName({
      nickname: "Custom Nick",
      ownerLogin: "github_user",
      fallbackAuthor: "Manifest Author",
    }),
    "Custom Nick",
  );
  assert.equal(
    resolveAuthorDisplayName({
      nickname: "   ",
      ownerLogin: "gmail_user",
      fallbackAuthor: "Manifest Author",
    }),
    "gmail_user",
  );
  assert.equal(
    resolveAuthorDisplayName({
      nickname: "",
      ownerLogin: null,
      fallbackAuthor: "Manifest Author",
    }),
    "Manifest Author",
  );
});

test("GET and PUT /api/profile require auth and persist author profile fields", async () => {
  resetAuthorProfilesMemoryForTest();
  const env = { AUTH_SESSION_SECRET: TEST_SECRET };

  const unauthRes = await handleGetAuthorProfile(makeRequest("GET"), { env });
  assert.equal(unauthRes.status, 401);

  const cookie = makeSessionCookie();
  const initialRes = await handleGetAuthorProfile(makeRequest("GET", undefined, cookie), { env });
  assert.equal(initialRes.status, 200);
  const initialJson = await initialRes.json();
  assert.equal(initialJson.ok, true);
  assert.equal(initialJson.profile.login, "RainTrap341");
  assert.equal(initialJson.profile.nickname, "");

  const badRes = await handleUpsertAuthorProfile(
    makeRequest("PUT", { nickname: "Rain", website: "ftp://bad.example" }, cookie),
    { env },
  );
  assert.equal(badRes.status, 400);

  const putRes = await handleUpsertAuthorProfile(
    makeRequest(
      "PUT",
      {
        nickname: "星见",
        website: "https://turboism.dev",
        email: "author@turboism.dev",
      },
      cookie,
    ),
    { env },
  );
  assert.equal(putRes.status, 200);
  const putJson = await putRes.json();
  assert.equal(putJson.profile.nickname, "星见");
  assert.equal(putJson.profile.website, "https://turboism.dev");
  assert.equal(putJson.profile.email, "author@turboism.dev");

  const map = await loadAuthorProfilesMap({ env });
  assert.equal(map["raintrap341"]?.nickname, "星见");
  assert.equal(map["raintrap341"]?.website, "https://turboism.dev");
  assert.equal(map["raintrap341"]?.email, "author@turboism.dev");
});

test("PUT and POST /api/profile reject cross-origin and non-JSON mutation requests without writing", async () => {
  resetAuthorProfilesMemoryForTest();
  const env = { AUTH_SESSION_SECRET: TEST_SECRET };
  const cookie = makeSessionCookie();
  const payload = {
    nickname: "csrf-test-marker",
    website: "https://example.invalid",
    email: "test@example.invalid",
  };

  const rejectedOriginCases = [
    {
      label: "missing Origin header",
      headers: { origin: null },
    },
    {
      label: "cross-origin Origin header",
      headers: { origin: "https://evil.example" },
    },
    {
      label: "Sec-Fetch-Site: cross-site with matching Origin",
      headers: { origin: TEST_PUBLIC_ORIGIN, "sec-fetch-site": "cross-site" },
    },
  ];

  for (const method of ["PUT", "POST"]) {
    for (const tc of rejectedOriginCases) {
      const res = await handleUpsertAuthorProfile(
        makeRequest(method, payload, cookie, tc.headers),
        { env },
      );
      assert.equal(res.status, 403, `${method} /api/profile should reject ${tc.label}`);
      const json = await res.json();
      assert.equal(json.error?.code, "cross_origin_rejected");
    }

    const nonJsonRes = await handleUpsertAuthorProfile(
      makeRequest(method, JSON.stringify(payload), cookie, { "content-type": "text/plain" }),
      { env },
    );
    assert.equal(nonJsonRes.status, 415, `${method} /api/profile should reject text/plain`);
    const nonJsonBody = await nonJsonRes.json();
    assert.equal(nonJsonBody.error?.code, "unsupported_media_type");
  }

  const mapAfterRejected = await loadAuthorProfilesMap({ env });
  assert.equal(mapAfterRejected["raintrap341"], undefined);

  const validPostRes = await handleUpsertAuthorProfile(
    makeRequest(
      "POST",
      {
        nickname: "Valid Author",
        website: "https://turboism.dev",
        email: "author@turboism.dev",
      },
      cookie,
      { "content-type": "application/json; charset=utf-8" },
    ),
    { env },
  );
  assert.equal(validPostRes.status, 200);
  const validPostJson = await validPostRes.json();
  assert.equal(validPostJson.profile.nickname, "Valid Author");
});

test("aggregatePublisherProfiles applies custom nickname, website, email, and default login fallback on cards", () => {
  const plugins = [
    {
      id: "com.example.with-nick",
      slug: "with-nick",
      name: "With Nick",
      summary: "Summary",
      localizations: {},
      trust: "reviewed-third-party",
      author: "Manifest Name A",
      license: "MIT",
      repository: "https://github.com/AliceDev/with-nick",
      support: "https://github.com/AliceDev/with-nick/issues",
      category: "workflow",
      tags: [],
      latestVersion: "1.0.0",
      channel: "stable",
      recommendedVersion: "1.0.0",
      recommendedChannel: "stable",
      recommendedDownloadUrl: "https://example.com/a.jar",
      recommendedReleaseUrl: "https://example.com/a",
      frameworkFloor: "0.70.0",
      publishedAt: "2026-12-20T00:00:00Z",
      turboismApi: "[0.70.0,)",
      requiresCubism: false,
      cubismVersions: [],
      platforms: ["windows"],
      dependencies: [],
      permissions: [],
      releaseUrl: "https://example.com/a",
      downloadUrl: "https://example.com/a.jar",
      fileName: "a.jar",
      sha256: "a".repeat(64),
      descriptorSha256: "b".repeat(64),
      size: 100,
      hotReload: true,
      runtime: "java",
      releases: [],
      verifiedRelease: "1.0.0",
      verifiedAgainst: "0.70.0",
      verifiedOn: "2026-12-20",
      checksum: "a".repeat(64),
      verification: "verified",
    },
    {
      id: "com.example.no-nick",
      slug: "no-nick",
      name: "No Nick",
      summary: "Summary",
      localizations: {},
      trust: "reviewed-third-party",
      author: "Manifest Name B",
      license: "MIT",
      repository: "https://github.com/BobGmailId/no-nick",
      support: "https://github.com/BobGmailId/no-nick/issues",
      category: "workflow",
      tags: [],
      latestVersion: "1.0.0",
      channel: "stable",
      recommendedVersion: "1.0.0",
      recommendedChannel: "stable",
      recommendedDownloadUrl: "https://example.com/b.jar",
      recommendedReleaseUrl: "https://example.com/b",
      frameworkFloor: "0.70.0",
      publishedAt: "2026-12-20T00:00:00Z",
      turboismApi: "[0.70.0,)",
      requiresCubism: false,
      cubismVersions: [],
      platforms: ["windows"],
      dependencies: [],
      permissions: [],
      releaseUrl: "https://example.com/b",
      downloadUrl: "https://example.com/b.jar",
      fileName: "b.jar",
      sha256: "c".repeat(64),
      descriptorSha256: "d".repeat(64),
      size: 100,
      hotReload: true,
      runtime: "java",
      releases: [],
      verifiedRelease: "1.0.0",
      verifiedAgainst: "0.70.0",
      verifiedOn: "2026-12-20",
      checksum: "c".repeat(64),
      verification: "verified",
    },
  ];

  const claims = {
    "com.example.with-nick": {
      slug: "with-nick",
      ownerGithubId: 1,
      ownerLogin: "AliceDev",
      repoId: 10,
      repository: "https://github.com/AliceDev/with-nick",
      claimedAt: "2026-12-20T00:00:00Z",
    },
    "com.example.no-nick": {
      slug: "no-nick",
      ownerGithubId: 2,
      ownerLogin: "BobGmailId",
      repoId: 20,
      repository: "https://github.com/BobGmailId/no-nick",
      claimedAt: "2026-12-20T00:00:00Z",
    },
  };

  const profiles = aggregatePublisherProfiles(plugins, claims, {}, undefined, {
    alicedev: {
      actorKey: "u:github:1",
      provider: "github",
      providerUserId: 1,
      login: "AliceDev",
      nickname: "Alice Studio",
      website: "https://alice.example",
      email: "alice@example.com",
      updatedAt: "2026-12-21T00:00:00Z",
    },
  });

  const alice = profiles.find((p) => p.slug === "AliceDev");
  assert.ok(alice);
  assert.equal(alice.displayName, "Alice Studio");
  assert.equal(alice.website, "https://alice.example");
  assert.equal(alice.email, "alice@example.com");
  assert.equal(alice.plugins[0]?.author, "Alice Studio");

  const bob = profiles.find((p) => p.slug === "BobGmailId");
  assert.ok(bob);
  assert.equal(bob.displayName, "BobGmailId");
  assert.equal(bob.plugins[0]?.author, "BobGmailId");
});
