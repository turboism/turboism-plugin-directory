import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { neonConfig } from "@neondatabase/serverless";
import { SESSION_COOKIE_NAME, sealSession } from "../lib/auth/session.mjs";
import { aggregatePublisherProfiles } from "../lib/directory.ts";
import {
  handleGetAuthorProfile,
  handleUpsertAuthorProfile,
  resolveAuthorDisplayName,
  validateAuthorProfileInput,
} from "../lib/profile/author-profile.mjs";
import {
  loadAuthorProfile,
  loadAuthorProfilesMap,
  resetAuthorProfilesMemoryForTest,
  upsertAuthorProfile,
} from "../lib/storage/neon-store.mjs";
import { handleAuthSession } from "../lib/submissions/http.mjs";

const TEST_SECRET = "test-author-profile-session-secret-0123456789";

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

function makeRequest(method, body, cookie) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (body !== undefined) headers.set("content-type", "application/json");
  return new Request("https://turboism.dev/plugins/api/profile", {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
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

let neonUrlSeq = 0;
function uniqueAuthorProfileDbUrl(tag) {
  neonUrlSeq += 1;
  return `postgres://mock:mock@ep-author-profile-${tag}-${neonUrlSeq}.neon.tech/neondb`;
}

function makeAuthorProfileSqlResult(rows) {
  return {
    command: "SELECT",
    rowCount: rows.length,
    fields: [
      { name: "actor_key", dataTypeID: 25 },
      { name: "provider", dataTypeID: 25 },
      { name: "provider_user_id", dataTypeID: 20 },
      { name: "login", dataTypeID: 25 },
      { name: "nickname", dataTypeID: 25 },
      { name: "website", dataTypeID: 25 },
      { name: "email", dataTypeID: 25 },
      { name: "updated_at", dataTypeID: 25 },
    ],
    rows: rows.map((row) => [
      row.actor_key,
      row.provider,
      String(row.provider_user_id),
      row.login,
      row.nickname,
      row.website,
      row.email,
      row.updated_at,
    ]),
  };
}

function createAuthorProfileNeonHarness(initialRows = [], options = {}) {
  const byActor = new Map(initialRows.map((row) => [row.actor_key, { ...row }]));
  const counts = {
    selectAll: 0,
    selectSingle: 0,
    upserts: 0,
  };
  let failReads = Boolean(options.failReads);
  let selectGate = null;

  const fetchFn = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const sql = String(body.query ?? "").trim();
    const params = Array.isArray(body.params) ? body.params : [];

    if (sql.startsWith("CREATE TABLE") || sql.startsWith("CREATE INDEX")) {
      return new Response(
        JSON.stringify({ command: "CREATE", rowCount: 0, fields: [], rows: [] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (sql.startsWith("INSERT INTO author_profiles")) {
      counts.upserts += 1;
      const row = {
        actor_key: String(params[0]),
        provider: String(params[1]),
        provider_user_id: Number(params[2]) || 0,
        login: String(params[3]),
        nickname: String(params[4]),
        website: String(params[5]),
        email: String(params[6]),
        updated_at: new Date().toISOString(),
      };
      byActor.set(row.actor_key, row);
      return new Response(JSON.stringify(makeAuthorProfileSqlResult([row])), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (sql.startsWith("SELECT actor_key") && sql.includes("FROM author_profiles")) {
      if (failReads) {
        return new Response(JSON.stringify({ message: "simulated neon outage" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
      if (sql.includes("WHERE actor_key = $1")) {
        counts.selectSingle += 1;
      } else {
        counts.selectAll += 1;
      }
      const snapshotRows = [...byActor.values()].map((r) => ({ ...r }));
      if (options.selectDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, options.selectDelayMs));
      }
      if (selectGate) {
        const gate = selectGate;
        selectGate = null;
        await gate;
      }
      const filtered = sql.includes("WHERE actor_key = $1")
        ? snapshotRows.filter((r) => r.actor_key === String(params[0]))
        : snapshotRows;
      return new Response(JSON.stringify(makeAuthorProfileSqlResult(filtered)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    throw new Error(`Unexpected SQL in author profile harness: ${sql}`);
  };

  return {
    fetchFn,
    counts,
    byActor,
    setFailReads(next) {
      failReads = Boolean(next);
    },
    pauseNextSelect() {
      let release;
      selectGate = new Promise((resolve) => {
        release = resolve;
      });
      return () => release();
    },
  };
}

test("GET /api/auth/session inlines author profile for authenticated users and returns profile: null when unauthenticated", async () => {
  resetAuthorProfilesMemoryForTest();
  const env = { AUTH_SESSION_SECRET: TEST_SECRET };

  const unauthRes = await handleAuthSession(
    new Request("https://turboism.dev/plugins/api/auth/session"),
    { env },
  );
  assert.equal(unauthRes.status, 200);
  assert.equal(unauthRes.headers.get("cache-control"), "private, no-store");
  const unauthJson = await unauthRes.json();
  assert.equal(unauthJson.authenticated, false);
  assert.equal(unauthJson.user, null);
  assert.equal(unauthJson.profile, null);

  const cookie = makeSessionCookie({ githubId: 4242, login: "SessionAuthor" });
  const putRes = await handleUpsertAuthorProfile(
    makeRequest(
      "PUT",
      {
        nickname: "Inline Nick",
        website: "https://inline.example",
        email: "inline@example.com",
      },
      cookie,
    ),
    { env },
  );
  assert.equal(putRes.status, 200);

  const authRes = await handleAuthSession(
    new Request("https://turboism.dev/plugins/api/auth/session", {
      headers: { cookie },
    }),
    { env },
  );
  assert.equal(authRes.status, 200);
  assert.equal(authRes.headers.get("cache-control"), "private, no-store");
  const authJson = await authRes.json();
  assert.equal(authJson.authenticated, true);
  assert.equal(authJson.user.login, "SessionAuthor");
  assert.equal(authJson.profile.login, "SessionAuthor");
  assert.equal(authJson.profile.provider, "github");
  assert.equal(authJson.profile.nickname, "Inline Nick");
  assert.equal(authJson.profile.website, "https://inline.example");
  assert.equal(authJson.profile.email, "inline@example.com");
  assert.ok(typeof authJson.profile.updatedAt === "string");
});

test("GET /api/auth/session degrades gracefully to profile: null when Neon Postgres is unavailable", async () => {
  resetAuthorProfilesMemoryForTest();
  const prevFetch = neonConfig.fetchFunction;
  try {
    const harness = createAuthorProfileNeonHarness([], { failReads: true });
    neonConfig.fetchFunction = harness.fetchFn;
    const env = {
      AUTH_SESSION_SECRET: TEST_SECRET,
      DATABASE_URL: uniqueAuthorProfileDbUrl("session-fallback"),
    };
    const cookie = makeSessionCookie({ githubId: 5150, login: "ResilientUser" });

    const res = await handleAuthSession(
      new Request("https://turboism.dev/plugins/api/auth/session", {
        headers: { cookie },
      }),
      { env },
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    const json = await res.json();
    assert.equal(json.authenticated, true);
    assert.equal(json.user.login, "ResilientUser");
    assert.equal(json.user.githubId, 5150);
    assert.equal(json.profile, null);
    assert.ok(json.capabilities);
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetAuthorProfilesMemoryForTest();
  }
});

test("20 concurrent cold-cache and TTL-expired author profile reads deduplicate into 1 Neon SELECT and warm cache serves session & profile with 0 SQL queries", async () => {
  resetAuthorProfilesMemoryForTest();
  const prevFetch = neonConfig.fetchFunction;
  const realDateNow = Date.now;
  let fakeNow = realDateNow();
  try {
    Date.now = () => fakeNow;
    const harness = createAuthorProfileNeonHarness(
      [
        {
          actor_key: "u:github:778899",
          provider: "github",
          provider_user_id: 778899,
          login: "RainTrap341",
          nickname: "Cached Nick",
          website: "https://cached.example",
          email: "cached@example.com",
          updated_at: "2026-12-25T00:00:00.000Z",
        },
      ],
      { selectDelayMs: 15 },
    );
    neonConfig.fetchFunction = harness.fetchFn;
    const env = {
      AUTH_SESSION_SECRET: TEST_SECRET,
      DATABASE_URL: uniqueAuthorProfileDbUrl("dedup-20"),
    };

    // 20 concurrent cold-cache calls (10 map + 10 single-actor) -> exactly 1 SQL SELECT.
    const coldResults = await Promise.all([
      ...Array.from({ length: 10 }, () => loadAuthorProfilesMap({ env })),
      ...Array.from({ length: 10 }, () => loadAuthorProfile({ actorKey: "u:github:778899", env })),
    ]);
    assert.equal(harness.counts.selectAll, 1);
    assert.equal(harness.counts.selectSingle, 0);
    for (let i = 0; i < 10; i += 1) {
      assert.equal(coldResults[i].raintrap341?.nickname, "Cached Nick");
    }
    for (let i = 10; i < 20; i += 1) {
      assert.equal(coldResults[i]?.nickname, "Cached Nick");
    }

    // Warm cache: GET /api/auth/session and GET /api/profile execute 0 additional SQL queries.
    const cookie = makeSessionCookie({ githubId: 778899, login: "RainTrap341" });
    const sessionRes = await handleAuthSession(
      new Request("https://turboism.dev/plugins/api/auth/session", { headers: { cookie } }),
      { env },
    );
    assert.equal(sessionRes.status, 200);
    assert.equal((await sessionRes.json()).profile.nickname, "Cached Nick");

    const profileRes = await handleGetAuthorProfile(makeRequest("GET", undefined, cookie), { env });
    assert.equal(profileRes.status, 200);
    assert.equal((await profileRes.json()).profile.nickname, "Cached Nick");
    assert.equal(harness.counts.selectAll, 1);
    assert.equal(harness.counts.selectSingle, 0);

    // Advance past 30s TTL and issue 20 concurrent loadAuthorProfilesMap calls -> 1 more SQL SELECT.
    fakeNow += 31_000;
    const refreshedMaps = await Promise.all(
      Array.from({ length: 20 }, () => loadAuthorProfilesMap({ env })),
    );
    assert.equal(harness.counts.selectAll, 2);
    for (const map of refreshedMaps) {
      assert.equal(map.raintrap341?.nickname, "Cached Nick");
    }
  } finally {
    Date.now = realDateNow;
    neonConfig.fetchFunction = prevFetch;
    resetAuthorProfilesMemoryForTest();
  }
});

test("upsertAuthorProfile increments cache epoch so stale in-flight reads never overwrite fresh writes", async () => {
  resetAuthorProfilesMemoryForTest();
  const prevFetch = neonConfig.fetchFunction;
  try {
    const harness = createAuthorProfileNeonHarness([
      {
        actor_key: "u:github:9001",
        provider: "github",
        provider_user_id: 9001,
        login: "EpochAuthor",
        nickname: "Stale Nick",
        website: "",
        email: "",
        updated_at: "2026-12-25T00:00:00.000Z",
      },
    ]);
    neonConfig.fetchFunction = harness.fetchFn;
    const env = { DATABASE_URL: uniqueAuthorProfileDbUrl("epoch-guard") };

    const releaseStaleSelect = harness.pauseNextSelect();
    const staleReadPromise = loadAuthorProfilesMap({ env });

    // Wait a tick so the SELECT is actively in flight before writing.
    await new Promise((resolve) => setTimeout(resolve, 10));

    await upsertAuthorProfile({
      actorKey: "u:github:9001",
      provider: "github",
      providerUserId: 9001,
      login: "EpochAuthor",
      nickname: "Fresh Nick",
      website: "https://fresh.example",
      email: "fresh@example.com",
      env,
    });

    // Now let the old in-flight read finish; it must NOT populate the cache with "Stale Nick".
    releaseStaleSelect();
    const staleResult = await staleReadPromise;
    assert.equal(staleResult.epochauthor?.nickname, "Stale Nick");

    // Subsequent reads must immediately reflect "Fresh Nick".
    const freshSingle = await loadAuthorProfile({ actorKey: "u:github:9001", env });
    assert.equal(freshSingle?.nickname, "Fresh Nick");
    assert.equal(freshSingle?.website, "https://fresh.example");

    const freshMap = await loadAuthorProfilesMap({ env });
    assert.equal(freshMap.epochauthor?.nickname, "Fresh Nick");
    assert.equal(harness.counts.selectAll, 2);
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetAuthorProfilesMemoryForTest();
  }
});

test("sqlImpl injection bypasses module-level author profile cache for unit test isolation", async () => {
  resetAuthorProfilesMemoryForTest();
  let selectCalls = 0;
  const sqlImpl = {
    async query(sql) {
      if (String(sql).trim().startsWith("SELECT")) {
        selectCalls += 1;
        return [
          {
            actor_key: "u:github:101",
            provider: "github",
            provider_user_id: 101,
            login: "InjectedUser",
            nickname: `Nick ${selectCalls}`,
            website: "",
            email: "",
            updated_at: "2026-12-25T00:00:00.000Z",
          },
        ];
      }
      return [];
    },
  };

  const first = await loadAuthorProfile({ actorKey: "u:github:101", sqlImpl });
  const second = await loadAuthorProfile({ actorKey: "u:github:101", sqlImpl });
  assert.equal(first?.nickname, "Nick 1");
  assert.equal(second?.nickname, "Nick 2");
  assert.equal(selectCalls, 2);
});

test("AuthorProfileProvider and PublisherAuthBar consume inline session.profile without serial GET /api/profile waterfall", () => {
  const providerSource = readFileSync(
    new URL("../components/author-profile-provider.tsx", import.meta.url),
    "utf8",
  );
  const authBarSource = readFileSync(
    new URL("../components/publisher-auth-bar.tsx", import.meta.url),
    "utf8",
  );
  assert.match(providerSource, /session\?\.profile/);
  assert.doesNotMatch(providerSource, /\/api\/profile/);
  assert.match(authBarSource, /useAuthorProfile\(\)/);
  assert.doesNotMatch(authBarSource, /\/api\/profile/);
});
