import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { neonConfig } from "@neondatabase/serverless";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import { OWNERSHIP_FORMAT, OWNERSHIP_SCHEMA_VERSION } from "../../lib/submissions/ownership.mjs";
import {
  loadAuthorDashboardData,
  recordPluginDownload,
  resetMemoryMediaForTest,
  resetMemoryMetricsForTest,
  resetMemoryReviewsForTest,
  togglePluginLike,
  upsertPluginReview,
  upsertPluginReviewReply,
} from "../../lib/storage/neon-store.mjs";
import {
  handleSubmissionsMine,
  resetSubmissionSourceCacheForTest,
} from "../../lib/submissions/http.mjs";
import {
  makeCatalog as makeV2Catalog,
  makePlugin as makeV2Plugin,
  makeRelease as makeV2Release,
} from "../catalog-v2/fixtures.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
const TEST_PUBLISHED_AT = "2026-12-20T00:00:00Z";
const TEST_USER = {
  githubId: 4242,
  login: "acme-dev",
  name: "Acme Dev",
  avatarUrl: "https://avatars.githubusercontent.com/u/4242",
  provider: "github",
};

function makeRsaKeyPair() {
  return generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
}

function makeNeonSelectResponse(rows, fields = []) {
  return new Response(
    JSON.stringify({
      command: "SELECT",
      rowCount: rows.length,
      rows,
      fields,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

const NEON_AUTHOR_DASHBOARD_FIELDS = [
  { name: "plugin_id", dataTypeID: 25 },
  { name: "slug", dataTypeID: 25 },
  { name: "owner_github_id", dataTypeID: 20 },
  { name: "owner_login", dataTypeID: 25 },
  { name: "repo_id", dataTypeID: 20 },
  { name: "repository", dataTypeID: 25 },
  { name: "claimed_at", dataTypeID: 25 },
  { name: "hidden", dataTypeID: 16 },
  { name: "downloads", dataTypeID: 20 },
  { name: "likes", dataTypeID: 20 },
  { name: "rating_count", dataTypeID: 20 },
  { name: "rating_sum", dataTypeID: 20 },
  { name: "media_items", dataTypeID: 114 },
  { name: "review_count", dataTypeID: 20 },
  { name: "unreplied_review_count", dataTypeID: 20 },
  { name: "latest_review_at", dataTypeID: 1184 },
];

test("migration 0005 and SCHEMA_STATEMENTS define idx_plugin_visibility_owner_github_id composite index", () => {
  const migrationSql = readFileSync(
    path.join(REPO_ROOT, "db/migrations/0005_plugin_visibility_owner_index.sql"),
    "utf8",
  );
  const neonStoreSrc = readFileSync(path.join(REPO_ROOT, "lib/storage/neon-store.mjs"), "utf8");
  const expectedPattern =
    /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_plugin_visibility_owner_github_id\s+ON\s+plugin_visibility\s*\(\s*owner_github_id\s*,\s*plugin_id\s+ASC\s*\)/i;

  assert.match(migrationSql, expectedPattern);
  assert.match(neonStoreSrc, expectedPattern);
});

test("loadAuthorDashboardData validates ownerGithubId, returns null without Neon, and avoids Cartesian product across media and reviews", async () => {
  await assert.rejects(() => loadAuthorDashboardData(0), /positive integer/);
  await assert.rejects(() => loadAuthorDashboardData(-5), /positive integer/);
  await assert.rejects(() => loadAuthorDashboardData("4242"), /positive integer/);

  const withoutNeon = await loadAuthorDashboardData(TEST_USER.githubId, { env: {} });
  assert.equal(withoutNeon, null);

  // Simulate a plugin with 1 cover + 3 screenshots and 4 reviews (1 replied, 3 unreplied).
  const executedStatements = [];
  const mockSql = {
    async query(statement, params = []) {
      executedStatements.push({ statement: statement.trim(), params });
      if (statement.includes("WITH author_plugins AS")) {
        assert.deepEqual(params, [TEST_USER.githubId]);
        // Verify pre-aggregation CTEs prevent Cartesian product between plugin_media and plugin_reviews.
        assert.match(statement, /author_media\s+AS\s*\(/i);
        assert.match(statement, /json_agg\s*\(/i);
        assert.match(statement, /author_reviews\s+AS\s*\(/i);
        assert.match(statement, /GROUP\s+BY\s+m\.plugin_id/i);
        assert.match(statement, /GROUP\s+BY\s+r\.plugin_id/i);
        assert.match(statement, /WHERE\s+owner_github_id\s*=\s*\$1/i);
        return [
          {
            plugin_id: "com.acme.multi",
            slug: "multi",
            owner_github_id: String(TEST_USER.githubId),
            owner_login: TEST_USER.login,
            repo_id: "9001",
            repository: "https://github.com/acme/multi",
            claimed_at: TEST_PUBLISHED_AT,
            hidden: false,
            downloads: "120",
            likes: "15",
            rating_count: "4",
            rating_sum: "18",
            media_items: [
              {
                media_id: "med_cover000000000000000001",
                plugin_id: "com.acme.multi",
                kind: "cover",
                content_type: "image/webp",
                width: 1200,
                height: 630,
                sha256: "a".repeat(64),
                alt_text: "Cover image",
                sort_order: 0,
              },
              {
                media_id: "med_shot000000000000000001",
                plugin_id: "com.acme.multi",
                kind: "screenshot",
                content_type: "image/png",
                width: 1280,
                height: 720,
                sha256: "b".repeat(64),
                alt_text: "Shot 1",
                sort_order: 0,
              },
              {
                media_id: "med_shot000000000000000002",
                plugin_id: "com.acme.multi",
                kind: "screenshot",
                content_type: "image/png",
                width: 1280,
                height: 720,
                sha256: "c".repeat(64),
                alt_text: "Shot 2",
                sort_order: 1,
              },
              {
                media_id: "med_shot000000000000000003",
                plugin_id: "com.acme.multi",
                kind: "screenshot",
                content_type: "image/png",
                width: 1280,
                height: 720,
                sha256: "d".repeat(64),
                alt_text: "Shot 3",
                sort_order: 2,
              },
            ],
            review_count: "4",
            unreplied_review_count: "3",
            latest_review_at: "2026-12-25T12:00:00.000Z",
          },
        ];
      }
      return [];
    },
  };

  const result = await loadAuthorDashboardData(TEST_USER.githubId, { sqlImpl: mockSql });
  assert.ok(result);

  // Confirm all required schemas were initialized before the CTE query ran.
  const cteIndex = executedStatements.findIndex((s) =>
    s.statement.startsWith("WITH author_plugins AS"),
  );
  assert.ok(cteIndex > 0, "Schema init must run before the CTE query");
  const priorStatements = executedStatements.slice(0, cteIndex).map((s) => s.statement);
  assert.ok(
    priorStatements.some((s) => s.includes("CREATE TABLE IF NOT EXISTS plugin_visibility")),
  );
  assert.ok(priorStatements.some((s) => s.includes("idx_plugin_visibility_owner_github_id")));
  assert.ok(priorStatements.some((s) => s.includes("CREATE TABLE IF NOT EXISTS plugin_metrics")));
  assert.ok(priorStatements.some((s) => s.includes("CREATE TABLE IF NOT EXISTS plugin_media")));
  assert.ok(priorStatements.some((s) => s.includes("CREATE TABLE IF NOT EXISTS plugin_reviews")));
  assert.ok(
    priorStatements.some((s) => s.includes("CREATE TABLE IF NOT EXISTS plugin_review_replies")),
  );

  // Confirm exact counts and media manifest without Cartesian multiplication.
  assert.equal(result.claims["com.acme.multi"].slug, "multi");
  assert.equal(result.metricsMap["com.acme.multi"].downloads, 120);
  assert.equal(result.metricsMap["com.acme.multi"].likes, 15);
  assert.equal(result.metricsMap["com.acme.multi"].ratingCount, 4);
  assert.equal(result.metricsMap["com.acme.multi"].ratingSum, 18);
  assert.equal(result.metricsMap["com.acme.multi"].ratingAverage, 4.5);
  assert.equal(result.mediaMap["com.acme.multi"].cover?.mediaId, "med_cover000000000000000001");
  assert.equal(result.mediaMap["com.acme.multi"].screenshots.length, 3);
  assert.equal(result.reviewStatsMap["com.acme.multi"].reviewCount, 4);
  assert.equal(result.reviewStatsMap["com.acme.multi"].unrepliedReviewCount, 3);
  assert.equal(result.reviewStatsMap["com.acme.multi"].latestReviewAt, "2026-12-25T12:00:00.000Z");
});

test("handleSubmissionsMine with K=0 author runs 1 author-scoped Neon CTE query and returns empty catalogedPlugins", async () => {
  const previousFetch = neonConfig.fetchFunction;
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    DATABASE_URL: `postgres://user:pass@ep-mine-k0-${Date.now()}.us-east-1.aws.neon.tech/neondb`,
  };
  const catalog = makeV2Catalog({ plugins: [] });
  const ownership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {},
  };

  try {
    neonConfig.fetchFunction = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      if (Array.isArray(body.queries)) {
        return new Response(
          JSON.stringify({
            results: body.queries.map(() => ({ command: "OK", rowCount: 0, rows: [], fields: [] })),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return makeNeonSelectResponse([]);
    };
    await loadAuthorDashboardData(TEST_USER.githubId, { env });

    const steadyQueries = [];
    neonConfig.fetchFunction = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      steadyQueries.push({ query: String(body.query ?? ""), params: body.params ?? [] });
      return makeNeonSelectResponse([], NEON_AUTHOR_DASHBOARD_FIELDS);
    };

    const res = await handleSubmissionsMine(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env, catalog, ownership },
    );
    assert.equal(res.status, 200);
    const json = await res.json();

    assert.equal(steadyQueries.length, 1);
    assert.match(steadyQueries[0].query, /WHERE\s+owner_github_id\s*=\s*\$1/i);
    assert.deepEqual(steadyQueries[0].params, [String(TEST_USER.githubId)]);
    assert.deepEqual(json.catalogedPlugins, []);
    assert.deepEqual(json.summary, {
      totalDownloads: 0,
      totalLikes: 0,
      totalRatingCount: 0,
      weightedRatingAverage: null,
      totalUnrepliedReviewCount: 0,
      hiddenUnrepliedReviewCount: 0,
      metricsAvailable: true,
      reviewStatsAvailable: true,
    });
  } finally {
    neonConfig.fetchFunction = previousFetch;
    resetSubmissionSourceCacheForTest();
  }
});

test("handleSubmissionsMine with Neon + GitHub App executes 1 Neon CTE wave (O(K) rows) and skips remote ownership.json for P=1000, K=3", async () => {
  const previousFetch = neonConfig.fetchFunction;
  const { privateKey } = makeRsaKeyPair();
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    DATABASE_URL: `postgres://user:pass@ep-mine-p1000-${Date.now()}.us-east-1.aws.neon.tech/neondb`,
    GITHUB_SUBMISSION_APP_ID: "12345",
    GITHUB_SUBMISSION_INSTALLATION_ID: "67890",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
  };

  const P = 1000;
  const K = 3;
  const catalogPlugins = [];
  const bundledClaims = {};
  for (let i = 0; i < P; i += 1) {
    const id = `com.dir.plugin-${String(i).padStart(4, "0")}`;
    const slug = `plugin-${String(i).padStart(4, "0")}`;
    const isAuthor = i < K;
    catalogPlugins.push(
      makeV2Plugin({
        id,
        slug,
        name: `Plugin ${i}`,
        trust: "reviewed-third-party",
        releases: [makeV2Release({ version: "1.0.0" })],
      }),
    );
    bundledClaims[id] = {
      slug,
      ownerGithubId: isAuthor ? TEST_USER.githubId : 900000 + i,
      ownerLogin: isAuthor ? TEST_USER.login : `other-${i}`,
      repoId: 10000 + i,
      repository: `https://github.com/dir/${slug}`,
      claimedAt: TEST_PUBLISHED_AT,
      hidden: false,
    };
  }
  const catalog = makeV2Catalog({ plugins: catalogPlugins });
  const ownership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: bundledClaims,
  };

  try {
    // Warm schema init caches.
    neonConfig.fetchFunction = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      if (Array.isArray(body.queries)) {
        return new Response(
          JSON.stringify({
            results: body.queries.map(() => ({ command: "OK", rowCount: 0, rows: [], fields: [] })),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return makeNeonSelectResponse([]);
    };
    await loadAuthorDashboardData(TEST_USER.githubId, { env });

    const neonCalls = [];
    let totalRowsTransferred = 0;
    const githubUrls = [];

    neonConfig.fetchFunction = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      const sql = String(body.query ?? "");
      neonCalls.push({ sql, params: body.params ?? [] });

      // Must never issue unfiltered full-table scans or separate review stats query.
      assert.doesNotMatch(sql, /^SELECT .* FROM plugin_visibility\s+ORDER BY/i);
      assert.doesNotMatch(sql, /^SELECT .* FROM plugin_metrics\s*$/i);
      assert.doesNotMatch(sql, /^SELECT .* FROM plugin_media\s+ORDER BY/i);
      assert.doesNotMatch(sql, /WHERE r\.plugin_id = ANY\(\$1::text\[\]\)/i);

      if (sql.includes("WITH author_plugins AS")) {
        const rows = [];
        for (let i = 0; i < K; i += 1) {
          const id = `com.dir.plugin-${String(i).padStart(4, "0")}`;
          const slug = `plugin-${String(i).padStart(4, "0")}`;
          rows.push([
            id,
            slug,
            String(TEST_USER.githubId),
            TEST_USER.login,
            String(10000 + i),
            `https://github.com/dir/${slug}`,
            TEST_PUBLISHED_AT,
            i === 1 ? "t" : "f",
            String((i + 1) * 10),
            String(i + 1),
            "2",
            "9",
            JSON.stringify([
              {
                media_id: `med_cover${String(i).padStart(16, "0")}`,
                plugin_id: id,
                kind: "cover",
                content_type: "image/webp",
                width: 800,
                height: 450,
                sha256: "e".repeat(64),
                alt_text: `Cover ${i}`,
                sort_order: 0,
              },
            ]),
            "2",
            "1",
            "2026-12-26T00:00:00.000Z",
          ]);
        }
        totalRowsTransferred += rows.length;
        return makeNeonSelectResponse(rows, NEON_AUTHOR_DASHBOARD_FIELDS);
      }
      throw new Error(`Unexpected Neon query: ${sql}`);
    };

    const fetchImpl = async (url) => {
      const urlStr = String(url);
      githubUrls.push(urlStr);
      if (urlStr.includes("/access_tokens")) {
        return new Response(
          JSON.stringify({ token: "ghs_p1000_token", expires_at: "2099-01-01T00:00:00Z" }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (urlStr.includes("/contents/catalog/v2/ownership.json")) {
        throw new Error("Must not fetch remote ownership.json when Neon is available");
      }
      if (urlStr.includes("/issues?")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected GitHub URL: ${urlStr}`);
    };

    const res = await handleSubmissionsMine(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env, catalog, ownership, fetchImpl },
    );
    assert.equal(res.status, 200);
    const json = await res.json();

    assert.equal(neonCalls.length, 1, "Expected exactly 1 Neon SQL call in 1 wave");
    assert.equal(totalRowsTransferred, K, "Expected O(K) rows transferred instead of O(P)");
    assert.equal(
      githubUrls.some((u) => u.includes("ownership.json")),
      false,
      "Expected 0 remote ownership.json fetches",
    );
    assert.equal(
      githubUrls.some((u) => u.includes("/issues?")),
      true,
      "Expected author issues fetch",
    );

    assert.equal(json.catalogedPlugins.length, K);
    assert.equal(json.catalogedPlugins[1].hidden, true);
    assert.equal(json.catalogedPlugins[0].media.cover?.altText, "Cover 0");
    assert.deepEqual(json.summary, {
      totalDownloads: 60,
      totalLikes: 6,
      totalRatingCount: 6,
      weightedRatingAverage: 4.5,
      totalUnrepliedReviewCount: 2,
      hiddenUnrepliedReviewCount: 1,
      metricsAvailable: true,
      reviewStatsAvailable: true,
    });
  } finally {
    neonConfig.fetchFunction = previousFetch;
    resetSubmissionSourceCacheForTest();
  }
});

test("handleSubmissionsMine falls back to remote ownership.json when Neon is unconfigured or when Neon CTE query fails", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();
  resetMemoryMediaForTest();
  const previousFetch = neonConfig.fetchFunction;
  const { privateKey } = makeRsaKeyPair();
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);

  const pluginId = "com.acme.remote-only";
  const catalog = makeV2Catalog({
    plugins: [
      makeV2Plugin({
        id: pluginId,
        slug: "remote-only",
        name: "Remote Only",
        trust: "reviewed-third-party",
        releases: [makeV2Release({ version: "1.0.0" })],
      }),
    ],
  });
  const emptyBundledOwnership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {},
  };
  const remoteOwnership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {
      [pluginId]: {
        slug: "remote-only",
        ownerGithubId: TEST_USER.githubId,
        ownerLogin: TEST_USER.login,
        repoId: 7777,
        repository: "https://github.com/acme/remote-only",
        claimedAt: TEST_PUBLISHED_AT,
        hidden: false,
      },
    },
  };

  let remoteOwnershipFetches = 0;
  const fetchImpl = async (url) => {
    const urlStr = String(url);
    if (urlStr.includes("/access_tokens")) {
      return new Response(
        JSON.stringify({ token: "ghs_fallback_test", expires_at: "2099-01-01T00:00:00Z" }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }
    if (urlStr.includes("/contents/catalog/v2/ownership.json")) {
      remoteOwnershipFetches += 1;
      return new Response(
        JSON.stringify({
          sha: "sha-remote",
          content: Buffer.from(JSON.stringify(remoteOwnership)).toString("base64"),
          encoding: "base64",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (urlStr.includes("/issues?")) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`Unexpected URL: ${urlStr}`);
  };

  try {
    // 1. Neon unconfigured -> fetches remote ownership.json and reads memory metrics/reviews.
    const noNeonEnv = {
      NODE_ENV: "production",
      PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
      AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
      GITHUB_SUBMISSION_APP_ID: "12345",
      GITHUB_SUBMISSION_INSTALLATION_ID: "67890",
      GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
    };
    await recordPluginDownload({ pluginId, env: noNeonEnv });
    await togglePluginLike({ pluginId, actorKey: "actor:fallback", env: noNeonEnv });
    const rev = await upsertPluginReview({
      pluginId,
      authorKey: "u:github:10",
      authorGithubId: 10,
      authorLogin: "reviewer",
      rating: 5,
      body: "Works!",
      pluginVersion: "1.0.0",
      env: noNeonEnv,
    });
    await upsertPluginReviewReply({
      pluginId,
      reviewId: rev.review.reviewId,
      authorGithubId: TEST_USER.githubId,
      authorLogin: TEST_USER.login,
      body: "Thank you!",
      env: noNeonEnv,
    });

    const resNoNeon = await handleSubmissionsMine(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env: noNeonEnv, catalog, ownership: emptyBundledOwnership, fetchImpl },
    );
    assert.equal(resNoNeon.status, 200);
    const jsonNoNeon = await resNoNeon.json();
    assert.equal(remoteOwnershipFetches, 1);
    assert.equal(jsonNoNeon.catalogedPlugins.length, 1);
    assert.equal(jsonNoNeon.catalogedPlugins[0].downloads, 1);
    assert.equal(jsonNoNeon.catalogedPlugins[0].likes, 1);
    assert.equal(jsonNoNeon.catalogedPlugins[0].unrepliedReviewCount, 0);
    assert.equal(jsonNoNeon.summary.metricsAvailable, true);
    assert.equal(jsonNoNeon.summary.reviewStatsAvailable, true);

    // 2. Neon configured but failing -> degrades metrics/reviewStats to unavailable and falls back to remote ownership.json.
    const failingNeonEnv = {
      ...noNeonEnv,
      DATABASE_URL: `postgres://user:pass@ep-mine-fail-${Date.now()}.us-east-1.aws.neon.tech/neondb`,
    };
    neonConfig.fetchFunction = async () => {
      throw new Error("Simulated Neon outage");
    };

    const resDegraded = await handleSubmissionsMine(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env: failingNeonEnv, catalog, ownership: emptyBundledOwnership, fetchImpl },
    );
    assert.equal(resDegraded.status, 200);
    const jsonDegraded = await resDegraded.json();
    assert.equal(remoteOwnershipFetches, 2);
    assert.equal(jsonDegraded.catalogedPlugins.length, 1);
    assert.equal(jsonDegraded.catalogedPlugins[0].pluginId, pluginId);
    assert.equal(jsonDegraded.summary.metricsAvailable, false);
    assert.equal(jsonDegraded.summary.reviewStatsAvailable, false);
  } finally {
    neonConfig.fetchFunction = previousFetch;
    resetSubmissionSourceCacheForTest();
  }
});
