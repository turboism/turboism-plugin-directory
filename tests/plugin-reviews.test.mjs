import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { neonConfig } from "@neondatabase/serverless";
import { SESSION_COOKIE_NAME, sealSession } from "../lib/auth/session.mjs";
import { sortPlugins } from "../lib/directory-view.mjs";
import { handleGetPluginMetrics, handleRecordPluginDownload } from "../lib/metrics/http.mjs";
import {
  MAX_REVIEW_BODY_LENGTH,
  handleDeletePluginReview,
  handleDeletePluginReviewReply,
  handleGetPluginReviews,
  handleReviewsOptions,
  handleUpsertPluginReview,
  handleUpsertPluginReviewReply,
  resetReviewRateLimitForTest,
} from "../lib/reviews/http.mjs";
import {
  extractReviewErrorDescriptor,
  formatReviewsLiveStatus,
  getViewerIdentityKey,
  resolveNextStarFromKey,
  resolveReviewErrorMessage,
  truncatePreviewText,
} from "../lib/reviews/ui-helpers.mjs";
import {
  deletePluginReview,
  deletePluginReviewReply,
  loadPluginMetrics,
  loadPluginMetricsMap,
  loadPluginOwnerGithubId,
  loadPluginReviewStatsMap,
  loadPluginReviewsPage,
  resetMemoryMetricsForTest,
  resetMemoryReviewsForTest,
  resetNeonSnapshotCacheForTest,
  upsertPluginReview,
  upsertPluginReviewReply,
} from "../lib/storage/neon-store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const TEST_SESSION_SECRET = "test-reviews-session-secret-0123456789abcdef";

function buildSessionCookie(payload, secret = TEST_SESSION_SECRET) {
  const token = sealSession(
    {
      githubId: payload.githubId,
      login: payload.login,
      name: payload.name ?? payload.login,
      avatarUrl: payload.avatarUrl ?? "",
      provider: payload.provider ?? "github",
    },
    secret,
  );
  return `${SESSION_COOKIE_NAME}=${token}`;
}

const TEST_PUBLIC_ORIGIN = "https://turboism.dev";

function makeRequest(
  url,
  { method = "GET", cookie = "", headers = {}, body, origin = undefined } = {},
) {
  const reqHeaders = new Headers(headers);
  if (cookie) reqHeaders.set("cookie", cookie);
  const isMutation = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
  if (origin === null) {
    reqHeaders.delete("origin");
  } else if (typeof origin === "string") {
    reqHeaders.set("origin", origin);
  } else if (isMutation && !reqHeaders.has("origin")) {
    reqHeaders.set("origin", TEST_PUBLIC_ORIGIN);
  }
  if (body !== undefined && !reqHeaders.has("content-type")) {
    reqHeaders.set("content-type", "application/json");
  }
  return new Request(url, {
    method,
    headers: reqHeaders,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("memory store supports review CRUD, filtering, histogram, maintainer replies, and atomic metric aggregates", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();

  const pluginId = "com.example.mesh-tools";

  // Initial empty state
  const emptyPage = await loadPluginReviewsPage({ pluginId, env: {} });
  assert.equal(emptyPage.summary.ratingCount, 0);
  assert.equal(emptyPage.summary.ratingSum, 0);
  assert.equal(emptyPage.summary.ratingAverage, null);
  assert.deepEqual(emptyPage.summary.histogram, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
  assert.deepEqual(emptyPage.reviews, []);

  // Insert first review (5 stars)
  const first = await upsertPluginReview({
    pluginId,
    authorKey: "u:github:101",
    authorGithubId: 101,
    authorProvider: "github",
    authorLogin: "alice",
    authorName: "Alice",
    authorAvatarUrl: "https://avatars.example/alice.png",
    rating: 5,
    body: "Works great on Cubism 5.3!",
    pluginVersion: "1.2.0",
    cubismVersion: "5.3.0",
    env: {},
  });
  assert.equal(first.review.edited, false);
  assert.equal(first.review.rating, 5);
  assert.equal(first.summary.ratingCount, 1);
  assert.equal(first.summary.ratingSum, 5);
  assert.equal(first.summary.ratingAverage, 5);

  // Update same user's review (5 -> 3 stars) keeps ratingCount=1 and updates ratingSum=3
  const updated = await upsertPluginReview({
    pluginId,
    authorKey: "u:github:101",
    authorGithubId: 101,
    authorProvider: "github",
    authorLogin: "alice",
    authorName: "Alice",
    rating: 3,
    body: "Adjusted after more testing.",
    pluginVersion: "1.2.1",
    cubismVersion: "5.3.0",
    env: {},
  });
  assert.equal(updated.review.reviewId, first.review.reviewId);
  assert.equal(updated.review.rating, 3);
  assert.equal(updated.summary.ratingCount, 1);
  assert.equal(updated.summary.ratingSum, 3);
  assert.equal(updated.summary.ratingAverage, 3);

  // Second user adds 4-star review on different version
  const second = await upsertPluginReview({
    pluginId,
    authorKey: "u:discord:101",
    authorGithubId: 101,
    authorProvider: "discord",
    authorLogin: "bob_dc",
    authorName: "Bob",
    rating: 4,
    body: "Solid helper.",
    pluginVersion: "1.1.0",
    cubismVersion: "5.2.0",
    env: {},
  });
  assert.equal(second.review.edited, false);
  assert.equal(second.summary.ratingCount, 2);
  assert.equal(second.summary.ratingSum, 7);
  assert.equal(second.summary.ratingAverage, 3.5);

  // Verify plugin_metrics reflects the aggregated ratings
  const metric = await loadPluginMetrics(pluginId, { env: {} });
  assert.equal(metric.ratingCount, 2);
  assert.equal(metric.ratingSum, 7);
  assert.equal(metric.ratingAverage, 3.5);

  // Maintainer reply upsert & update
  const replyResult = await upsertPluginReviewReply({
    pluginId,
    reviewId: second.review.reviewId,
    authorGithubId: 9001,
    authorLogin: "maintainer",
    authorName: "Plugin Maintainer",
    body: "Thanks for trying 1.1.0!",
    env: {},
  });
  assert.equal(replyResult.body, "Thanks for trying 1.1.0!");

  const replyUpdate = await upsertPluginReviewReply({
    pluginId,
    reviewId: second.review.reviewId,
    authorGithubId: 9001,
    authorLogin: "maintainer",
    authorName: "Plugin Maintainer",
    body: "Updated reply: 1.2.1 fixes the minor lag.",
    env: {},
  });
  assert.equal(replyUpdate.body, "Updated reply: 1.2.1 fixes the minor lag.");

  // Filtering, sorting, pagination, ownReview
  const pageAll = await loadPluginReviewsPage({
    pluginId,
    sort: "rating-desc",
    viewerAuthorKey: "u:github:101",
    env: {},
  });
  assert.equal(pageAll.pagination.totalItems, 2);
  assert.equal(pageAll.reviews[0].rating, 4);
  assert.equal(pageAll.reviews[0].reply?.body, "Updated reply: 1.2.1 fixes the minor lag.");
  assert.equal(pageAll.reviews[1].rating, 3);
  assert.equal(pageAll.ownReview?.reviewId, first.review.reviewId);
  assert.deepEqual(pageAll.summary.histogram, { 1: 0, 2: 0, 3: 1, 4: 1, 5: 0 });
  assert.deepEqual(pageAll.summary.availablePluginVersions, ["1.2.1", "1.1.0"]);
  assert.deepEqual(pageAll.summary.availableCubismVersions, ["5.3.0", "5.2.0"]);

  const filteredByVersion = await loadPluginReviewsPage({
    pluginId,
    pluginVersion: "1.1.0",
    cubismVersion: "5.2.0",
    rating: 4,
    env: {},
  });
  assert.equal(filteredByVersion.pagination.totalItems, 1);
  assert.equal(filteredByVersion.reviews[0].reviewId, second.review.reviewId);

  // Pagination
  const paged1 = await loadPluginReviewsPage({
    pluginId,
    page: 1,
    pageSize: 1,
    sort: "rating-asc",
    env: {},
  });
  assert.equal(paged1.pagination.totalItems, 2);
  assert.equal(paged1.pagination.totalPages, 2);
  assert.equal(paged1.reviews.length, 1);
  assert.equal(paged1.reviews[0].rating, 3);

  // Delete reply
  const delReply = await deletePluginReviewReply({
    pluginId,
    reviewId: second.review.reviewId,
    env: {},
  });
  assert.equal(delReply.deleted, true);

  // Delete reviews and verify metrics return to 0 / null
  const del1 = await deletePluginReview({ pluginId, authorKey: "u:github:101", env: {} });
  assert.equal(del1.deleted, true);
  assert.equal(del1.summary.ratingCount, 1);
  assert.equal(del1.summary.ratingSum, 4);
  assert.equal(del1.summary.ratingAverage, 4);

  const del2 = await deletePluginReview({ pluginId, authorKey: "u:discord:101", env: {} });
  assert.equal(del2.deleted, true);
  assert.equal(del2.summary.ratingCount, 0);
  assert.equal(del2.summary.ratingSum, 0);
  assert.equal(del2.summary.ratingAverage, null);

  const finalMetric = await loadPluginMetrics(pluginId, { env: {} });
  assert.equal(finalMetric.ratingCount, 0);
  assert.equal(finalMetric.ratingAverage, null);
});

test("Neon SQL path auto-recovers from 42703 missing rating columns and queries owner github id", async () => {
  resetNeonSnapshotCacheForTest();
  let metricsSelectAttempts = 0;
  let alterCount = 0;
  const mockSql = {
    async query(statement, params = []) {
      const sql = String(statement).trim();
      if (sql.startsWith("ALTER TABLE plugin_metrics")) {
        alterCount += 1;
        return [];
      }
      if (
        sql.startsWith(
          "SELECT plugin_id, downloads, likes, rating_count, rating_sum FROM plugin_metrics",
        )
      ) {
        metricsSelectAttempts += 1;
        if (metricsSelectAttempts === 1) {
          const err = new Error('column "rating_count" does not exist');
          err.code = "42703";
          throw err;
        }
        return [
          {
            plugin_id: "com.acme.alpha",
            downloads: "12",
            likes: "3",
            rating_count: "2",
            rating_sum: "9",
          },
        ];
      }
      if (sql.startsWith("SELECT owner_github_id FROM plugin_visibility WHERE plugin_id = $1")) {
        if (params[0] === "com.acme.alpha") {
          return [{ owner_github_id: "777" }];
        }
        return [];
      }
      return [];
    },
  };

  const env = { DATABASE_URL: "postgres://user:pass@ep-reviews-42703.neon.tech/neondb" };
  const map = await loadPluginMetricsMap({ env, sqlImpl: mockSql });
  assert.equal(metricsSelectAttempts, 2);
  assert.equal(alterCount, 2);
  assert.deepEqual(map["com.acme.alpha"], {
    downloads: 12,
    likes: 3,
    ratingCount: 2,
    ratingSum: 9,
    ratingAverage: 4.5,
  });

  const ownerId = await loadPluginOwnerGithubId("com.acme.alpha", { env, sqlImpl: mockSql });
  assert.equal(ownerId, 777);
  const missingOwner = await loadPluginOwnerGithubId("com.acme.unknown", { env, sqlImpl: mockSql });
  assert.equal(missingOwner, null);
});

test("HTTP review endpoints enforce OAuth auth, validation, rate limits, maintainer authorization, and metrics compatibility", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();
  resetReviewRateLimitForTest();

  const env = { AUTH_SESSION_SECRET: TEST_SESSION_SECRET };
  const thirdPartyPlugin = { id: "com.acme.third-party", trust: "reviewed-third-party" };
  const officialPlugin = { id: "com.turboism.official", trust: "official" };
  const lookupPlugin = async (id) => {
    if (id === thirdPartyPlugin.id) return thirdPartyPlugin;
    if (id === officialPlugin.id) return officialPlugin;
    return null;
  };

  // OPTIONS preflight
  const optRes = handleReviewsOptions();
  assert.equal(optRes.status, 204);

  // Unauthenticated POST is rejected with 401 even if X-Turboism-Client-Id is passed
  const unauthRes = await handleUpsertPluginReview(
    makeRequest("https://plugins.turboism.org/api/v2/reviews", {
      method: "POST",
      headers: { "X-Turboism-Client-Id": "desktop-anon-client-1234567890" },
      body: { pluginId: thirdPartyPlugin.id, rating: 5, pluginVersion: "1.0.0", body: "Great!" },
    }),
    { env, lookupPlugin },
  );
  assert.equal(unauthRes.status, 401);

  // Invalid rating & oversized body return 400
  const aliceCookie = buildSessionCookie({
    githubId: 501,
    login: "alice",
    name: "Alice",
    provider: "github",
  });
  const badRatingRes = await handleUpsertPluginReview(
    makeRequest("https://plugins.turboism.org/api/v2/reviews", {
      method: "POST",
      cookie: aliceCookie,
      body: { pluginId: thirdPartyPlugin.id, rating: 6, pluginVersion: "1.0.0" },
    }),
    { env, lookupPlugin },
  );
  assert.equal(badRatingRes.status, 400);

  const longBodyRes = await handleUpsertPluginReview(
    makeRequest("https://plugins.turboism.org/api/v2/reviews", {
      method: "POST",
      cookie: aliceCookie,
      body: {
        pluginId: thirdPartyPlugin.id,
        rating: 4,
        pluginVersion: "1.0.0",
        body: "a".repeat(MAX_REVIEW_BODY_LENGTH + 1),
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(longBodyRes.status, 400);

  // Oversized JSON payload (> 16 KiB) returns 413
  const hugePayloadRes = await handleUpsertPluginReview(
    makeRequest("https://plugins.turboism.org/api/v2/reviews", {
      method: "POST",
      cookie: aliceCookie,
      body: JSON.stringify({
        pluginId: thirdPartyPlugin.id,
        rating: 5,
        pluginVersion: "1.0.0",
        body: "x".repeat(20 * 1024),
      }),
    }),
    { env, lookupPlugin },
  );
  assert.equal(hugePayloadRes.status, 413);

  // GitHub user creates a 5-star review
  const createRes = await handleUpsertPluginReview(
    makeRequest("https://plugins.turboism.org/api/v2/reviews", {
      method: "POST",
      cookie: aliceCookie,
      body: {
        pluginId: thirdPartyPlugin.id,
        rating: 5,
        pluginVersion: "1.0.0",
        cubismVersion: "5.3.0",
        body: "Clean UI & fast!",
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(createRes.status, 200);
  const createdJson = await createRes.json();
  assert.equal(createdJson.review.rating, 5);
  assert.equal(createdJson.summary.ratingCount, 1);
  assert.equal(createdJson.summary.ratingAverage, 5);

  // Discord user with same numeric ID (501) gets distinct authorKey and does NOT overwrite GitHub user's review
  const discordCookie = buildSessionCookie({
    githubId: 501,
    login: "bob_dc",
    name: "Bob",
    provider: "discord",
  });
  const discordRes = await handleUpsertPluginReview(
    makeRequest("https://plugins.turboism.org/api/v2/reviews", {
      method: "POST",
      cookie: discordCookie,
      body: {
        pluginId: thirdPartyPlugin.id,
        rating: 3,
        pluginVersion: "1.0.0",
        body: "Good, needs undo support.",
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(discordRes.status, 200);
  const discordJson = await discordRes.json();
  assert.equal(discordJson.summary.ratingCount, 2);
  assert.equal(discordJson.summary.ratingAverage, 4);

  // GET /api/v2/metrics preserves downloads/likes and exposes rating aggregates
  await handleRecordPluginDownload(
    makeRequest("https://plugins.turboism.org/api/v2/metrics/download", {
      method: "POST",
      body: { pluginId: thirdPartyPlugin.id },
    }),
    { env },
  );
  const metricsRes = await handleGetPluginMetrics(
    makeRequest(`https://plugins.turboism.org/api/v2/metrics?pluginId=${thirdPartyPlugin.id}`),
    { env },
  );
  assert.equal(metricsRes.status, 200);
  const metricsJson = await metricsRes.json();
  assert.deepEqual(metricsJson.metrics[thirdPartyPlugin.id], {
    downloads: 1,
    likes: 0,
    ratingCount: 2,
    ratingSum: 8,
    ratingAverage: 4,
  });

  // Maintainer reply: non-maintainer gets 403
  const forbiddenReplyRes = await handleUpsertPluginReviewReply(
    makeRequest("https://plugins.turboism.org/api/v2/reviews/reply", {
      method: "POST",
      cookie: aliceCookie,
      body: {
        pluginId: thirdPartyPlugin.id,
        reviewId: createdJson.review.reviewId,
        body: "Not the owner",
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(forbiddenReplyRes.status, 403);

  // Maintainer reply: Discord user cannot reply even if numeric ID matches
  const discordReplyRes = await handleUpsertPluginReviewReply(
    makeRequest("https://plugins.turboism.org/api/v2/reviews/reply", {
      method: "POST",
      cookie: discordCookie,
      body: {
        pluginId: officialPlugin.id,
        reviewId: createdJson.review.reviewId,
        body: "Discord spoof attempt",
      },
    }),
    {
      env: { ...env, OFFICIAL_PLUGIN_MAINTAINER_GITHUB_IDS: "501" },
      lookupPlugin,
    },
  );
  assert.equal(discordReplyRes.status, 403);

  // Official plugin maintainer allowlist (by login & ID) succeeds
  const officialReviewRes = await handleUpsertPluginReview(
    makeRequest("https://plugins.turboism.org/api/v2/reviews", {
      method: "POST",
      cookie: aliceCookie,
      body: {
        pluginId: officialPlugin.id,
        rating: 4,
        pluginVersion: "2.0.0",
        body: "Official plugin review",
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(officialReviewRes.status, 200);
  const officialReviewJson = await officialReviewRes.json();

  const officialMaintainerCookie = buildSessionCookie({
    githubId: 9001,
    login: "turboism-core",
    name: "Turboism Core",
    provider: "github",
  });
  const officialEnv = { ...env, OFFICIAL_PLUGIN_MAINTAINER_LOGINS: "turboism-core" };

  // GET /api/v2/reviews reports viewer.canReply: true for official maintainer and false for regular user
  const getAsMaintainer = await handleGetPluginReviews(
    makeRequest(`https://plugins.turboism.org/api/v2/reviews?pluginId=${officialPlugin.id}`, {
      cookie: officialMaintainerCookie,
    }),
    { env: officialEnv, lookupPlugin },
  );
  assert.equal(getAsMaintainer.status, 200);
  assert.equal((await getAsMaintainer.json()).viewer.canReply, true);

  const getAsRegular = await handleGetPluginReviews(
    makeRequest(`https://plugins.turboism.org/api/v2/reviews?pluginId=${officialPlugin.id}`, {
      cookie: aliceCookie,
    }),
    { env: officialEnv, lookupPlugin },
  );
  assert.equal(getAsRegular.status, 200);
  const regularJson = await getAsRegular.json();
  assert.equal(regularJson.viewer.canReply, false);
  assert.equal(regularJson.viewer.ownReview?.reviewId, officialReviewJson.review.reviewId);

  // Official maintainer posts reply (200) and deletes reply (200)
  const replyOk = await handleUpsertPluginReviewReply(
    makeRequest("https://plugins.turboism.org/api/v2/reviews/reply", {
      method: "POST",
      cookie: officialMaintainerCookie,
      body: {
        pluginId: officialPlugin.id,
        reviewId: officialReviewJson.review.reviewId,
        body: "Thanks for the feedback! Undo support is planned.",
      },
    }),
    { env: officialEnv, lookupPlugin },
  );
  assert.equal(replyOk.status, 200);
  const replyOkJson = await replyOk.json();
  assert.equal(replyOkJson.reply.authorLogin, "turboism-core");

  const delReplyOk = await handleDeletePluginReviewReply(
    makeRequest(
      `https://plugins.turboism.org/api/v2/reviews/reply?pluginId=${officialPlugin.id}&reviewId=${officialReviewJson.review.reviewId}`,
      { method: "DELETE", cookie: officialMaintainerCookie },
    ),
    { env: officialEnv, lookupPlugin },
  );
  assert.equal(delReplyOk.status, 200);
  assert.equal((await delReplyOk.json()).deleted, true);

  // Rate limit triggers 429 with Retry-After header
  resetReviewRateLimitForTest();
  const rlOpts = {
    env,
    lookupPlugin,
    rateLimitMaxWrites: 2,
    rateLimitWindowMs: 60_000,
    nowMs: 1_000_000,
  };
  const r1 = await handleUpsertPluginReview(
    makeRequest("https://plugins.turboism.org/api/v2/reviews", {
      method: "POST",
      cookie: aliceCookie,
      body: { pluginId: thirdPartyPlugin.id, rating: 5, pluginVersion: "1.0.0" },
    }),
    rlOpts,
  );
  const r2 = await handleUpsertPluginReview(
    makeRequest("https://plugins.turboism.org/api/v2/reviews", {
      method: "POST",
      cookie: aliceCookie,
      body: { pluginId: thirdPartyPlugin.id, rating: 4, pluginVersion: "1.0.0" },
    }),
    rlOpts,
  );
  const r3 = await handleUpsertPluginReview(
    makeRequest("https://plugins.turboism.org/api/v2/reviews", {
      method: "POST",
      cookie: aliceCookie,
      body: { pluginId: thirdPartyPlugin.id, rating: 3, pluginVersion: "1.0.0" },
    }),
    rlOpts,
  );
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 429);
  assert.ok(Number(r3.headers.get("Retry-After")) >= 1);

  // Delete own review succeeds after rate limit reset
  resetReviewRateLimitForTest();
  const delOwn = await handleDeletePluginReview(
    makeRequest(`https://plugins.turboism.org/api/v2/reviews?pluginId=${thirdPartyPlugin.id}`, {
      method: "DELETE",
      cookie: aliceCookie,
    }),
    { env, lookupPlugin },
  );
  assert.equal(delOwn.status, 200);
  const delOwnJson = await delOwn.json();
  assert.equal(delOwnJson.deleted, true);
  assert.equal(delOwnJson.summary.ratingCount, 1);
});

test("HTTP review and reply write endpoints enforce same-origin, application/json Content-Type, and split CORS headers", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();
  resetReviewRateLimitForTest();

  const env = {
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    PUBLIC_APP_ORIGIN: TEST_PUBLIC_ORIGIN,
    OFFICIAL_PLUGIN_MAINTAINER_LOGINS: "turboism-core",
  };
  const officialPlugin = { id: "dev.turboism.plugin.acp", trust: "official" };
  const lookupPlugin = async (id) => (id === officialPlugin.id ? officialPlugin : null);

  const userCookie = buildSessionCookie({
    githubId: 701,
    login: "reviewer",
    name: "Reviewer",
    provider: "github",
  });
  const maintainerCookie = buildSessionCookie({
    githubId: 9001,
    login: "turboism-core",
    name: "Turboism Core",
    provider: "github",
  });

  // 1. OPTIONS and GET expose read-only wildcard CORS headers (GET, OPTIONS only; no write methods)
  const optRes = handleReviewsOptions();
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get("access-control-allow-origin"), "*");
  assert.equal(optRes.headers.get("access-control-allow-methods"), "GET, OPTIONS");
  assert.equal(optRes.headers.get("x-content-type-options"), "nosniff");

  // Public GET without Origin succeeds with wildcard read CORS headers
  const initialGet = await handleGetPluginReviews(
    makeRequest(`https://turboism.dev/plugins/api/v2/reviews?pluginId=${officialPlugin.id}`),
    { env, lookupPlugin },
  );
  assert.equal(initialGet.status, 200);
  assert.equal(initialGet.headers.get("access-control-allow-origin"), "*");
  assert.equal(initialGet.headers.get("access-control-allow-methods"), "GET, OPTIONS");
  assert.equal((await initialGet.json()).reviews.length, 0);

  // 2. Reject cross-origin, missing Origin, Origin: null, and Sec-Fetch-Site: cross-site on POST/PUT review
  const reviewPayload = {
    pluginId: officialPlugin.id,
    rating: 5,
    pluginVersion: "0.67.0",
    body: "csrf-probe-marker",
  };
  const rejectedOriginCases = [
    {
      label: "cross-origin subdomain with same-site and text/plain",
      headers: {
        Origin: "https://sub.turboism.dev",
        "Sec-Fetch-Site": "same-site",
        "Content-Type": "text/plain",
      },
      origin: "https://sub.turboism.dev",
    },
    {
      label: "missing Origin",
      headers: { "Content-Type": "application/json" },
      origin: null,
    },
    {
      label: "Origin: null",
      headers: { Origin: "null", "Content-Type": "application/json" },
      origin: "null",
    },
    {
      label: "Sec-Fetch-Site: cross-site with matching Origin",
      headers: {
        Origin: TEST_PUBLIC_ORIGIN,
        "Sec-Fetch-Site": "cross-site",
        "Content-Type": "application/json",
      },
      origin: TEST_PUBLIC_ORIGIN,
    },
  ];

  for (const method of ["POST", "PUT"]) {
    for (const tc of rejectedOriginCases) {
      const res = await handleUpsertPluginReview(
        makeRequest("https://turboism.dev/plugins/api/v2/reviews", {
          method,
          cookie: userCookie,
          headers: tc.headers,
          origin: tc.origin,
          body: JSON.stringify(reviewPayload),
        }),
        { env, lookupPlugin },
      );
      assert.equal(res.status, 403, `${method} review should reject ${tc.label}`);
      assert.equal((await res.json()).error.code, "cross_origin_rejected");
      assert.equal(res.headers.get("access-control-allow-origin"), null);
      assert.equal(res.headers.get("access-control-allow-methods"), null);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    }
  }

  // 3. Reject same-origin POST/PUT with Content-Type: text/plain (415 unsupported_media_type)
  for (const method of ["POST", "PUT"]) {
    const res = await handleUpsertPluginReview(
      makeRequest("https://turboism.dev/plugins/api/v2/reviews", {
        method,
        cookie: userCookie,
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify(reviewPayload),
      }),
      { env, lookupPlugin },
    );
    assert.equal(res.status, 415);
    assert.equal((await res.json()).error.code, "unsupported_media_type");
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  }

  // Confirm none of the rejected requests persisted any review
  const afterRejectedWrites = await handleGetPluginReviews(
    makeRequest(`https://turboism.dev/plugins/api/v2/reviews?pluginId=${officialPlugin.id}`),
    { env, lookupPlugin },
  );
  assert.equal((await afterRejectedWrites.json()).reviews.length, 0);

  // 4. Same-origin POST with application/json; charset=utf-8 succeeds without wildcard CORS headers
  const createdRes = await handleUpsertPluginReview(
    makeRequest("https://turboism.dev/plugins/api/v2/reviews", {
      method: "POST",
      cookie: userCookie,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(reviewPayload),
    }),
    { env, lookupPlugin },
  );
  assert.equal(createdRes.status, 200);
  assert.equal(createdRes.headers.get("access-control-allow-origin"), null);
  assert.equal(createdRes.headers.get("access-control-allow-methods"), null);
  assert.equal(createdRes.headers.get("x-content-type-options"), "nosniff");
  const { review } = await createdRes.json();

  // 5. Maintainer reply POST/PUT rejects cross-origin, missing/null Origin, and text/plain
  const replyPayload = {
    pluginId: officialPlugin.id,
    reviewId: review.reviewId,
    body: "Official response",
  };
  for (const tc of rejectedOriginCases) {
    const res = await handleUpsertPluginReviewReply(
      makeRequest("https://turboism.dev/plugins/api/v2/reviews/reply", {
        method: "POST",
        cookie: maintainerCookie,
        headers: tc.headers,
        origin: tc.origin,
        body: JSON.stringify(replyPayload),
      }),
      { env, lookupPlugin },
    );
    assert.equal(res.status, 403, `POST reply should reject ${tc.label}`);
    assert.equal((await res.json()).error.code, "cross_origin_rejected");
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  }

  const replyTextPlain = await handleUpsertPluginReviewReply(
    makeRequest("https://turboism.dev/plugins/api/v2/reviews/reply", {
      method: "PUT",
      cookie: maintainerCookie,
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify(replyPayload),
    }),
    { env, lookupPlugin },
  );
  assert.equal(replyTextPlain.status, 415);
  assert.equal((await replyTextPlain.json()).error.code, "unsupported_media_type");

  // Same-origin maintainer reply with application/json succeeds
  const replyCreated = await handleUpsertPluginReviewReply(
    makeRequest("https://turboism.dev/plugins/api/v2/reviews/reply", {
      method: "POST",
      cookie: maintainerCookie,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(replyPayload),
    }),
    { env, lookupPlugin },
  );
  assert.equal(replyCreated.status, 200);
  assert.equal(replyCreated.headers.get("access-control-allow-origin"), null);

  // 6. DELETE reply rejects cross-origin/missing Origin (403) and text/plain body (415)
  for (const tc of rejectedOriginCases) {
    const res = await handleDeletePluginReviewReply(
      makeRequest(
        `https://turboism.dev/plugins/api/v2/reviews/reply?pluginId=${officialPlugin.id}&reviewId=${review.reviewId}`,
        {
          method: "DELETE",
          cookie: maintainerCookie,
          headers: tc.headers,
          origin: tc.origin,
        },
      ),
      { env, lookupPlugin },
    );
    assert.equal(res.status, 403, `DELETE reply should reject ${tc.label}`);
    assert.equal((await res.json()).error.code, "cross_origin_rejected");
  }

  const delReplyTextPlain = await handleDeletePluginReviewReply(
    makeRequest("https://turboism.dev/plugins/api/v2/reviews/reply", {
      method: "DELETE",
      cookie: maintainerCookie,
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ pluginId: officialPlugin.id, reviewId: review.reviewId }),
    }),
    { env, lookupPlugin },
  );
  assert.equal(delReplyTextPlain.status, 415);
  assert.equal((await delReplyTextPlain.json()).error.code, "unsupported_media_type");

  // Same-origin DELETE reply via query params (no Content-Type, no body) succeeds
  const delReplyQuery = await handleDeletePluginReviewReply(
    makeRequest(
      `https://turboism.dev/plugins/api/v2/reviews/reply?pluginId=${officialPlugin.id}&reviewId=${review.reviewId}`,
      { method: "DELETE", cookie: maintainerCookie },
    ),
    { env, lookupPlugin },
  );
  assert.equal(delReplyQuery.status, 200);
  assert.equal(delReplyQuery.headers.get("access-control-allow-origin"), null);
  assert.equal((await delReplyQuery.json()).deleted, true);

  // 7. DELETE review rejects cross-origin/missing Origin (403) and text/plain body (415)
  for (const tc of rejectedOriginCases) {
    const res = await handleDeletePluginReview(
      makeRequest(`https://turboism.dev/plugins/api/v2/reviews?pluginId=${officialPlugin.id}`, {
        method: "DELETE",
        cookie: userCookie,
        headers: tc.headers,
        origin: tc.origin,
      }),
      { env, lookupPlugin },
    );
    assert.equal(res.status, 403, `DELETE review should reject ${tc.label}`);
    assert.equal((await res.json()).error.code, "cross_origin_rejected");
  }

  const delReviewTextPlain = await handleDeletePluginReview(
    makeRequest("https://turboism.dev/plugins/api/v2/reviews", {
      method: "DELETE",
      cookie: userCookie,
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ pluginId: officialPlugin.id }),
    }),
    { env, lookupPlugin },
  );
  assert.equal(delReviewTextPlain.status, 415);
  assert.equal((await delReviewTextPlain.json()).error.code, "unsupported_media_type");

  // Same-origin DELETE review via JSON body succeeds
  const delReviewBody = await handleDeletePluginReview(
    makeRequest("https://turboism.dev/plugins/api/v2/reviews", {
      method: "DELETE",
      cookie: userCookie,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pluginId: officialPlugin.id }),
    }),
    { env, lookupPlugin },
  );
  assert.equal(delReviewBody.status, 200);
  assert.equal(delReviewBody.headers.get("access-control-allow-origin"), null);
  assert.equal((await delReviewBody.json()).deleted, true);
});

test("sortPlugins supports rating-desc and rating-asc with unrated plugins stably placed last", () => {
  const plugins = [
    {
      id: "p.unrated-a",
      name: "Unrated Alpha",
      latestVersion: { publishedAt: "2026-01-01T00:00:00Z" },
    },
    { id: "p.low", name: "Low Rated", latestVersion: { publishedAt: "2026-01-02T00:00:00Z" } },
    { id: "p.high-few", name: "High Few", latestVersion: { publishedAt: "2026-01-03T00:00:00Z" } },
    {
      id: "p.high-many",
      name: "High Many",
      latestVersion: { publishedAt: "2026-01-04T00:00:00Z" },
    },
    {
      id: "p.unrated-b",
      name: "Unrated Beta",
      latestVersion: { publishedAt: "2026-01-05T00:00:00Z" },
    },
  ];
  const metricsMap = {
    "p.low": { downloads: 50, likes: 1, ratingCount: 2, ratingSum: 5, ratingAverage: 2.5 },
    "p.high-few": { downloads: 10, likes: 2, ratingCount: 1, ratingSum: 5, ratingAverage: 5 },
    "p.high-many": { downloads: 20, likes: 3, ratingCount: 4, ratingSum: 20, ratingAverage: 5 },
    "p.unrated-a": { downloads: 100, likes: 10, ratingCount: 0, ratingSum: 0, ratingAverage: null },
  };

  const desc = sortPlugins(plugins, "rating-desc", { metricsById: metricsMap }).map((p) => p.id);
  assert.deepEqual(desc, ["p.high-many", "p.high-few", "p.low", "p.unrated-a", "p.unrated-b"]);

  const asc = sortPlugins(plugins, "rating-asc", { metricsById: metricsMap }).map((p) => p.id);
  assert.deepEqual(asc, ["p.low", "p.high-many", "p.high-few", "p.unrated-a", "p.unrated-b"]);
});

test("reviews i18n defines all four locales with complete key parity and reviews component renders plain text only", () => {
  const i18nSource = readFileSync(path.join(REPO_ROOT, "lib/i18n/plugin-reviews.ts"), "utf8");
  for (const locale of ["en:", "zh:", "ja:", "ko:"]) {
    assert.ok(
      i18nSource.includes(locale),
      `Expected locale ${locale} in lib/i18n/plugin-reviews.ts`,
    );
  }

  const interfaceMatch = i18nSource.match(/export interface PluginReviewsCopy \{([\s\S]*?)\n\}/);
  assert.ok(interfaceMatch, "Expected PluginReviewsCopy interface definition");
  const expectedKeys = [...interfaceMatch[1].matchAll(/^\s+([a-zA-Z0-9_]+):\s*string;/gm)]
    .map((m) => m[1])
    .sort();
  assert.ok(expectedKeys.length > 60, "Expected full set of PluginReviewsCopy keys");

  const dictMatch = i18nSource.match(
    /const PLUGIN_REVIEWS_COPY: Record<Language, PluginReviewsCopy> = (\{[\s\S]*?\n\});/,
  );
  assert.ok(dictMatch, "Expected PLUGIN_REVIEWS_COPY dictionary literal");
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`);

  for (const locale of ["en", "zh", "ja", "ko"]) {
    assert.ok(dictionaries[locale], `Expected dictionary for locale ${locale}`);
    const localeKeys = Object.keys(dictionaries[locale]).sort();
    assert.deepEqual(localeKeys, expectedKeys, `Key mismatch in locale ${locale}`);
    for (const key of expectedKeys) {
      assert.equal(typeof dictionaries[locale][key], "string");
      assert.ok(
        dictionaries[locale][key].trim().length > 0,
        `Expected non-empty translation for ${locale}.${key}`,
      );
    }
  }

  const componentSource = readFileSync(
    path.join(REPO_ROOT, "components/plugin-reviews-section.tsx"),
    "utf8",
  );
  assert.equal(componentSource.includes("dangerouslySetInnerHTML"), false);
  assert.equal(componentSource.includes("sanitize-html"), false);
  assert.equal(componentSource.includes("marked"), false);
  assert.equal(componentSource.includes("@/components/ui/dialog"), true);
  assert.equal(componentSource.includes("loading: authLoading"), true);
  assert.equal(componentSource.includes("formInitializedFromOwn"), false);
  assert.equal(componentSource.includes("err.message"), false);
  assert.equal(componentSource.includes("tabIndex={star === tabbableStar ? 0 : -1}"), true);
});

test("resolveReviewErrorMessage maps all structured error codes and HTTP fallbacks across en/zh/ja/ko without leaking raw English errors", () => {
  const i18nSource = readFileSync(path.join(REPO_ROOT, "lib/i18n/plugin-reviews.ts"), "utf8");
  const dictMatch = i18nSource.match(
    /const PLUGIN_REVIEWS_COPY: Record<Language, PluginReviewsCopy> = (\{[\s\S]*?\n\});/,
  );
  assert.ok(dictMatch);
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`);

  const codeToCopyKey = {
    auth_required: "authRequiredError",
    rate_limited: "rateLimitedError",
    not_plugin_maintainer: "notMaintainerError",
    plugin_not_found: "pluginNotFoundError",
    review_not_found: "reviewNotFoundError",
    reviews_unavailable: "reviewsUnavailableError",
    invalid_rating: "ratingRequiredError",
    invalid_plugin_version: "invalidPluginVersionError",
    invalid_cubism_version: "invalidCubismVersionError",
    invalid_review_body: "invalidReviewBodyError",
    invalid_reply_body: "invalidReplyBodyError",
    invalid_review_request: "invalidRequestError",
    invalid_reply_request: "invalidRequestError",
    invalid_plugin_id: "invalidRequestError",
    invalid_review_id: "invalidRequestError",
    invalid_rating_filter: "invalidRequestError",
  };

  for (const locale of ["en", "zh", "ja", "ko"]) {
    const copy = dictionaries[locale];
    for (const [code, copyKey] of Object.entries(codeToCopyKey)) {
      const err = Object.assign(new Error("Raw backend English message"), { code, status: 400 });
      const resolved = resolveReviewErrorMessage(err, "submit", copy);
      assert.equal(resolved, copy[copyKey], `Expected ${locale} mapping for ${code}`);
      assert.equal(resolved.includes("Raw backend English message"), false);
    }

    // HTTP 500 without a structured code must fall back to the action's localized default
    const http500 = Object.assign(new Error("HTTP 500"), { status: 500 });
    assert.equal(resolveReviewErrorMessage(http500, "load", copy), copy.loadFailedError);
    assert.equal(resolveReviewErrorMessage(http500, "submit", copy), copy.submitFailedError);
    assert.equal(resolveReviewErrorMessage(http500, "delete", copy), copy.deleteFailedError);
    assert.equal(resolveReviewErrorMessage(http500, "replySave", copy), copy.replyFailedError);
    assert.equal(
      resolveReviewErrorMessage(http500, "replyDelete", copy),
      copy.deleteReplyFailedError,
    );

    // Status-based fallbacks when response body lacks JSON error.code
    assert.equal(
      resolveReviewErrorMessage({ status: 401 }, "submit", copy),
      copy.authRequiredError,
    );
    assert.equal(
      resolveReviewErrorMessage({ status: 403 }, "replyDelete", copy),
      copy.notMaintainerError,
    );
    assert.equal(resolveReviewErrorMessage({ status: 429 }, "submit", copy), copy.rateLimitedError);
    assert.equal(
      resolveReviewErrorMessage({ status: 503 }, "load", copy),
      copy.reviewsUnavailableError,
    );

    // Non-English locales must never surface raw English fallback strings
    if (locale !== "en") {
      const rawEnglish = new Error("Failed to load reviews.");
      const resolvedLoad = resolveReviewErrorMessage(rawEnglish, "load", copy);
      assert.equal(resolvedLoad, copy.loadFailedError);
      assert.equal(resolvedLoad.includes("Failed to load reviews."), false);
      assert.equal(resolvedLoad.includes("HTTP 500"), false);
    }
  }

  assert.deepEqual(extractReviewErrorDescriptor(new Error("plain")), {
    code: undefined,
    status: undefined,
  });
  assert.deepEqual(extractReviewErrorDescriptor({ code: " rate_limited ", status: 429 }), {
    code: "rate_limited",
    status: 429,
  });
});

test("review UI helpers support star keyboard navigation, viewer identity keys, and preview truncation", () => {
  assert.equal(resolveNextStarFromKey(1, "ArrowRight"), 2);
  assert.equal(resolveNextStarFromKey(4, "ArrowUp"), 5);
  assert.equal(resolveNextStarFromKey(5, "ArrowRight"), 5);
  assert.equal(resolveNextStarFromKey(3, "ArrowLeft"), 2);
  assert.equal(resolveNextStarFromKey(1, "ArrowDown"), 1);
  assert.equal(resolveNextStarFromKey(4, "Home"), 1);
  assert.equal(resolveNextStarFromKey(2, "End"), 5);
  assert.equal(resolveNextStarFromKey(3, "Tab"), null);
  assert.equal(resolveNextStarFromKey(3, "Enter"), null);

  assert.equal(getViewerIdentityKey(null), null);
  assert.equal(getViewerIdentityKey({ authenticated: false, user: null }), null);
  assert.equal(
    getViewerIdentityKey({
      authenticated: true,
      user: { githubId: 501, login: "alice", provider: "github" },
    }),
    "github:501:alice",
  );
  assert.equal(
    getViewerIdentityKey({
      authenticated: true,
      user: { githubId: 501, login: "bob", provider: "discord" },
    }),
    "discord:501:bob",
  );

  assert.equal(truncatePreviewText("  Hello   world  ", 20), "Hello world");
  assert.equal(truncatePreviewText("abcdefghij", 6), "abcde…");
  assert.equal(truncatePreviewText(null), "");
});

test("plugin-reviews-section.tsx satisfies star radiogroup keyboard navigation, validation ARIA, summary sr-only context, and contrast contracts", () => {
  const source = readFileSync(
    path.join(REPO_ROOT, "components/plugin-reviews-section.tsx"),
    "utf8",
  );

  // Roving tabIndex, button refs, and keyboard navigation on star radiogroup
  assert.match(source, /starButtonRefs\s*=\s*useRef<Array<HTMLButtonElement \| null>>\(\[\]\)/);
  assert.match(source, /tabbableStar\s*=\s*formRating >= 1 && formRating <= 5 \? formRating : 1/);
  assert.match(source, /tabIndex=\{star === tabbableStar \? 0 : -1\}/);
  assert.match(source, /resolveNextStarFromKey\(star, event\.key\)/);
  assert.match(source, /event\.preventDefault\(\)/);
  assert.match(source, /handleSelectRating\(nextStar\)/);
  assert.match(source, /starButtonRefs\.current\[nextStar - 1\]\?\.focus\(\)/);

  // Required validation ARIA and error banner association on radiogroup
  assert.match(source, /isRatingRequiredError\s*=\s*formError\?\.code === "invalid_rating"/);
  assert.match(
    source,
    /role="radiogroup"[\s\S]*?aria-required="true"[\s\S]*?aria-invalid=\{isRatingRequiredError \? "true" : undefined\}[\s\S]*?aria-describedby=\{isRatingRequiredError \? "review-form-error" : undefined\}/,
  );
  assert.match(source, /<StatusBanner id="review-form-error" tone="error" density="compact">/);
  assert.match(source, /starButtonRefs\.current\[tabbableStar - 1\]\?\.focus\(\)/);

  // Interactive star SVG is hidden from assistive technology
  assert.match(source, /<Star\s+size=\{24\}\s+aria-hidden="true"/);

  // Average rating summary exposes sr-only out-of-five text when rated and hides duplicate visual number
  assert.match(
    source,
    /aria-hidden=\{formattedAverage !== null \? "true" : undefined\}[\s\S]*?\{formattedAverage !== null && \([\s\S]*?<span className="sr-only">[\s\S]*?reviewsCopy\.averageOutOfFive\.replace\("\{rating\}", formattedAverage\)/,
  );

  // Contrast contracts: gold stars, selected histogram count, rating-only composer, and reply textarea placeholder
  const goldStarMatches =
    source.match(/fill-\[var\(--tb-star-gold\)\] text-\[var\(--tb-star-gold-stroke\)\]/g) ?? [];
  assert.equal(
    goldStarMatches.length,
    2,
    "Expected StaticStars and interactive star buttons to use gold star tokens",
  );
  assert.equal(
    source.includes("review-body-input"),
    false,
    "Expected review comment textarea to be removed from rating composer",
  );
  const mutedUnselectedStarMatches =
    source.match(/fill-transparent text-\[var\(--tb-muted\)\]/g) ?? [];
  assert.equal(
    mutedUnselectedStarMatches.length,
    2,
    "Expected StaticStars and interactive star buttons to use fill-transparent text-[var(--tb-muted)]",
  );
  assert.match(
    source,
    /isSelected \? "text-\[var\(--tb-muted-on-soft\)\]" : "text-\[var\(--tb-muted\)\]"/,
  );
  const accessiblePlaceholderMatches =
    source.match(/placeholder:text-\[var\(--tb-muted\)\](?!\/)/g) ?? [];
  assert.equal(
    accessiblePlaceholderMatches.length,
    1,
    "Expected maintainer reply textarea to use placeholder:text-[var(--tb-muted)]",
  );

  // Guard against low-contrast regressions
  assert.doesNotMatch(source, /fill-amber-400 text-amber-500/);
  assert.doesNotMatch(source, /text-slate-300/);
  assert.doesNotMatch(source, /placeholder:text-\[var\(--tb-muted\)\]\/70/);
});

function parseHexToRgb(hex) {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  assert.ok(match, `Expected 6-digit hex color, got: ${hex}`);
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function relativeLuminance(hex) {
  const [r, g, b] = parseHexToRgb(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function readCssCustomPropertyHex(cssSource, tokenName) {
  const escaped = tokenName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`${escaped}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*[;}]`).exec(cssSource);
  assert.ok(match, `Expected ${tokenName} to be defined as a 6-digit hex color`);
  return match[1];
}

test("app/globals.css star gold design tokens satisfy WCAG 2.2 AA contrast thresholds across all surfaces", () => {
  const globalsCss = readFileSync(path.join(REPO_ROOT, "app/globals.css"), "utf8");
  const brandCss = readFileSync(path.join(REPO_ROOT, "brand/brand.css"), "utf8");

  const starGold = readCssCustomPropertyHex(globalsCss, "--tb-star-gold");
  const starGoldStroke = readCssCustomPropertyHex(globalsCss, "--tb-star-gold-stroke");
  const starGoldText = readCssCustomPropertyHex(globalsCss, "--tb-star-gold-text");

  const paperSurface = readCssCustomPropertyHex(brandCss, "--tb-paper");
  const softSurface = readCssCustomPropertyHex(brandCss, "--tb-soft");

  const surfaces = [
    { name: "white (#ffffff)", hex: "#ffffff" },
    { name: `--tb-paper (${paperSurface})`, hex: paperSurface },
    { name: `--tb-soft (${softSurface})`, hex: softSurface },
    { name: "hover:bg-yellow-50/70 on white (#fefdef)", hex: "#fefdef" },
  ];

  // Ensure surface tokens remain anchored to expected values
  assert.equal(paperSurface.toUpperCase(), "#FCFBF7");
  assert.equal(softSurface.toUpperCase(), "#F1EEF9");

  // WCAG 2.2 SC 1.4.11 Non-text Contrast (>= 3.0:1) for filled stars, strokes, and histogram bars
  for (const [tokenName, tokenHex] of [
    ["--tb-star-gold", starGold],
    ["--tb-star-gold-stroke", starGoldStroke],
  ]) {
    for (const surface of surfaces) {
      const ratio = contrastRatio(tokenHex, surface.hex);
      assert.ok(
        ratio >= 3.0,
        `Expected ${tokenName} (${tokenHex}) on ${surface.name} to have >= 3.0:1 contrast, got ${ratio.toFixed(2)}:1`,
      );
    }
  }

  // WCAG 2.2 SC 1.4.3 Contrast (Minimum) (>= 4.5:1) for normal-size rating text and hover links
  for (const surface of surfaces) {
    const ratio = contrastRatio(starGoldText, surface.hex);
    assert.ok(
      ratio >= 4.5,
      `Expected --tb-star-gold-text (${starGoldText}) on ${surface.name} to have >= 4.5:1 contrast, got ${ratio.toFixed(2)}:1`,
    );
  }
});

test("plugin-reviews-section.tsx satisfies maintainer reply label, 24px target size, reply focus restoration, and delete dialog finalFocus fallback contracts", () => {
  const source = readFileSync(
    path.join(REPO_ROOT, "components/plugin-reviews-section.tsx"),
    "utf8",
  );

  // 1. Maintainer reply textarea has explicit <label htmlFor> and aria-describedby counter association
  assert.match(
    source,
    /<label\s+htmlFor=\{`review-reply-input-\$\{review\.reviewId\}`\}[\s\S]*?reviewsCopy\.replyHeading[\s\S]*?<\/label>/,
  );
  assert.match(
    source,
    /<span\s+id=\{`review-reply-counter-\$\{review\.reviewId\}`\}[\s\S]*?reviewsCopy\.charCounter/,
  );
  assert.match(
    source,
    /<textarea[\s\S]*?ref=\{replyTextareaRef\}[\s\S]*?id=\{`review-reply-input-\$\{review\.reviewId\}`\}[\s\S]*?aria-describedby=\{`review-reply-counter-\$\{review\.reviewId\}`\}/,
  );

  // 2. Edit & delete reply buttons meet WCAG 2.2 SC 2.5.8 (>= 24x24 CSS px target size)
  assert.match(
    source,
    /className="tb-focus-ring inline-flex items-center justify-center min-h-6 min-w-6 px-2 py-1 rounded-sm text-xs font-semibold text-\[var\(--tb-violet\)\] hover:underline cursor-pointer"[\s\S]*?\{reviewsCopy\.editReplyAction\}/,
  );
  assert.match(
    source,
    /className="tb-focus-ring inline-flex items-center justify-center min-h-6 min-w-6 px-2 py-1 rounded-sm text-xs font-semibold text-rose-700 hover:underline cursor-pointer disabled:opacity-60"[\s\S]*?\{reviewsCopy\.deleteReplyAction\}/,
  );

  // 3. Reply editor open, save, and cancel focus restoration refs
  assert.match(source, /replyTextareaRef\s*=\s*useRef<HTMLTextAreaElement \| null>\(null\)/);
  assert.match(
    source,
    /replyButtonRefs\s*=\s*useRef<Record<string, HTMLButtonElement \| null>>\(\{\}\)/,
  );
  assert.match(
    source,
    /editReplyButtonRefs\s*=\s*useRef<Record<string, HTMLButtonElement \| null>>\(\{\}\)/,
  );
  assert.match(source, /replyTextareaRef\.current\?\.focus\(\)/);
  assert.match(source, /editReplyButtonRefs\.current\[review\.reviewId\]\s*=\s*el/);
  assert.match(source, /replyButtonRefs\.current\[review\.reviewId\]\s*=\s*el/);
  assert.match(source, /type:\s*"editReplyButton",\s*reviewId/);
  assert.match(source, /type:\s*review\.reply \? "editReplyButton" : "replyButton"/);

  // 4. Both delete confirmation dialogs use callback finalFocus with isConnected checks and safe fallbacks
  assert.match(
    source,
    /resolveDeleteReviewFinalFocus\s*=\s*useCallback\(\(\)\s*=>\s*\{[\s\S]*?deleteReviewTriggerRef\.current\?\.isConnected[\s\S]*?starButtonRefs\.current\[0\]\s*\?\?\s*reviewsListTopRef\.current/,
  );
  assert.match(
    source,
    /resolveDeleteReplyFinalFocus\s*=\s*useCallback\(\(\)\s*=>\s*\{[\s\S]*?deleteReplyTriggerRef\.current\?\.isConnected[\s\S]*?replyButtonRefs\.current\[targetReviewId\][\s\S]*?reviewsListTopRef\.current/,
  );
  assert.match(source, /finalFocus=\{resolveDeleteReviewFinalFocus\}/);
  assert.match(source, /finalFocus=\{resolveDeleteReplyFinalFocus\}/);
  assert.doesNotMatch(source, /finalFocus=\{deleteReviewTriggerRef\}/);
  assert.doesNotMatch(source, /finalFocus=\{deleteReplyTriggerRef\}/);
});

function createDelayedMockSql(handler, delayMs = 20, { onQueryStart } = {}) {
  let inFlight = 0;
  let maxConcurrency = 0;
  let rounds = 0;
  const queries = [];

  const mockSql = {
    async transaction(callback) {
      // Schema initialization runs in a transaction; skip counting DDL statements as business queries.
      if (typeof callback === "function") {
        await callback({
          query: async () => [],
        });
      }
      return [];
    },
    async query(statement, params = []) {
      const sql = String(statement).trim();
      onQueryStart?.(sql, params);
      if (inFlight === 0) {
        rounds += 1;
      }
      inFlight += 1;
      if (inFlight > maxConcurrency) {
        maxConcurrency = inFlight;
      }
      queries.push({ sql, params });
      try {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        return await handler(sql, params);
      } finally {
        inFlight -= 1;
      }
    },
  };

  return {
    mockSql,
    getStats: () => ({
      queryCount: queries.length,
      maxConcurrency,
      rounds,
      queries,
    }),
    resetStats: () => {
      inFlight = 0;
      maxConcurrency = 0;
      rounds = 0;
      queries.length = 0;
    },
  };
}

function makeReviewRow(overrides = {}) {
  return {
    review_id: "rev_1",
    plugin_id: "com.acme.parallel",
    author_provider: "github",
    author_login: "alice",
    author_name: "Alice",
    author_avatar_url: "https://avatars.example/alice.png",
    rating: 5,
    body: "Fast and reliable.",
    plugin_version: "1.2.0",
    cubism_version: "5.3.0",
    created_at: "2026-04-01T00:00:00.000Z",
    updated_at: "2026-04-01T00:00:00.000Z",
    reply_author_github_id: null,
    reply_author_login: null,
    reply_author_name: null,
    reply_author_avatar_url: null,
    reply_body: null,
    reply_created_at: null,
    reply_updated_at: null,
    ...overrides,
  };
}

test("Neon review queries parallelize loadPluginReviewsPage and minimize write/reply round trips", async () => {
  resetNeonSnapshotCacheForTest();
  const env = { DATABASE_URL: "postgres://user:pass@ep-reviews-parallel.neon.tech/neondb" };
  const pluginId = "com.acme.parallel";
  const allRows = [
    makeReviewRow({
      review_id: "rev_2",
      rating: 5,
      plugin_version: "1.2.0",
      cubism_version: "5.3.0",
    }),
    makeReviewRow({
      review_id: "rev_1",
      author_login: "bob",
      author_name: "Bob",
      rating: 4,
      plugin_version: "1.1.0",
      cubism_version: "5.2.0",
    }),
  ];

  let emptySummaryMode = false;
  let replyTargetExists = true;

  const { mockSql, getStats, resetStats } = createDelayedMockSql((sql, params) => {
    if (sql.includes("ARRAY_AGG(DISTINCT BTRIM(plugin_version))")) {
      if (emptySummaryMode) {
        return [
          {
            rating_count: "0",
            rating_sum: "0",
            star_1: "0",
            star_2: "0",
            star_3: "0",
            star_4: "0",
            star_5: "0",
            plugin_versions: [],
            cubism_versions: [],
          },
        ];
      }
      return [
        {
          rating_count: "2",
          rating_sum: "9",
          star_1: "0",
          star_2: "0",
          star_3: "0",
          star_4: "1",
          star_5: "1",
          plugin_versions: ["1.1.0", "1.2.0"],
          cubism_versions: ["5.2.0", "5.3.0"],
        },
      ];
    }
    if (sql.startsWith("SELECT COUNT(*)::bigint AS total FROM plugin_reviews")) {
      return [{ total: "1" }];
    }
    if (sql.includes("WHERE r.plugin_id = $1 AND r.author_key = $2 AND r.hidden = FALSE")) {
      return [allRows[0]];
    }
    if (sql.includes("FROM plugin_reviews r") && sql.includes("LIMIT $")) {
      if (emptySummaryMode) return [];
      const limit = Number(params[params.length - 2]);
      const offset = Number(params[params.length - 1]);
      if (sql.includes("COUNT(*) OVER()::bigint AS total_count")) {
        return allRows
          .slice(0, 1)
          .slice(offset, offset + limit)
          .map((row) => ({
            ...row,
            total_count: "1",
          }));
      }
      return allRows.slice(offset, offset + limit);
    }
    if (sql.startsWith("WITH existing AS")) {
      return [
        {
          ...allRows[0],
          downloads: "10",
          likes: "4",
          rating_count: "2",
          rating_sum: "9",
        },
      ];
    }
    if (sql.startsWith("WITH deleted AS")) {
      return [
        {
          was_deleted: true,
          downloads: "10",
          likes: "4",
          rating_count: "1",
          rating_sum: "4",
        },
      ];
    }
    if (sql.startsWith("WITH target_review AS")) {
      if (!replyTargetExists) return [];
      return [
        {
          review_id: params[0],
          plugin_id: params[1],
          reply_author_github_id: params[2],
          reply_author_login: params[3],
          reply_author_name: params[4],
          reply_author_avatar_url: params[5],
          reply_body: params[6],
          reply_created_at: "2026-04-02T00:00:00.000Z",
          reply_updated_at: "2026-04-02T00:00:00.000Z",
        },
      ];
    }
    return [];
  });

  // 1. Unfiltered anonymous loadPluginReviewsPage: 1 parallel round, concurrency 2, no COUNT(*)
  const anonPage = await loadPluginReviewsPage({ pluginId, env, sqlImpl: mockSql });
  const anonStats = getStats();
  assert.equal(anonStats.rounds, 1);
  assert.equal(anonStats.queryCount, 2);
  assert.equal(anonStats.maxConcurrency, 2);
  assert.equal(anonPage.summary.ratingCount, 2);
  assert.equal(anonPage.summary.ratingAverage, 4.5);
  assert.deepEqual(anonPage.summary.histogram, { 1: 0, 2: 0, 3: 0, 4: 1, 5: 1 });
  assert.deepEqual(anonPage.summary.availablePluginVersions, ["1.2.0", "1.1.0"]);
  assert.deepEqual(anonPage.summary.availableCubismVersions, ["5.3.0", "5.2.0"]);
  assert.equal(anonPage.pagination.totalItems, 2);
  assert.equal(anonPage.reviews.length, 2);
  assert.equal(anonPage.ownReview, null);

  // 2. Unfiltered authenticated loadPluginReviewsPage: 1 parallel round, concurrency 3
  resetStats();
  const authPage = await loadPluginReviewsPage({
    pluginId,
    viewerAuthorKey: "u:github:101",
    env,
    sqlImpl: mockSql,
  });
  const authStats = getStats();
  assert.equal(authStats.rounds, 1);
  assert.equal(authStats.queryCount, 3);
  assert.equal(authStats.maxConcurrency, 3);
  assert.equal(authPage.ownReview?.reviewId, "rev_2");

  // 3. Filtered loadPluginReviewsPage merges COUNT(*) OVER() into the page query (no separate COUNT(*))
  resetStats();
  const filteredPage = await loadPluginReviewsPage({
    pluginId,
    rating: 5,
    env,
    sqlImpl: mockSql,
  });
  const filteredStats = getStats();
  assert.equal(filteredStats.rounds, 1);
  assert.equal(filteredStats.queryCount, 2);
  assert.equal(filteredStats.maxConcurrency, 2);
  assert.equal(filteredPage.pagination.totalItems, 1);
  assert.equal(
    filteredStats.queries.some((entry) => entry.sql.startsWith("SELECT COUNT(*)::bigint AS total")),
    false,
  );
  assert.equal(
    filteredStats.queries.some((entry) =>
      entry.sql.includes("COUNT(*) OVER()::bigint AS total_count"),
    ),
    true,
  );

  // 4. Out-of-bounds page clamps to totalPages and refetches the last page
  resetStats();
  const clampedPage = await loadPluginReviewsPage({
    pluginId,
    page: 5,
    pageSize: 1,
    env,
    sqlImpl: mockSql,
  });
  const clampedStats = getStats();
  assert.equal(clampedStats.rounds, 2);
  assert.equal(clampedStats.queryCount, 3);
  assert.equal(clampedPage.pagination.page, 2);
  assert.equal(clampedPage.pagination.totalPages, 2);
  assert.equal(clampedPage.reviews.length, 1);
  assert.equal(clampedPage.reviews[0].reviewId, "rev_1");

  // 5. Empty plugin returns null ratingAverage and zeroed histogram without extra refetch
  emptySummaryMode = true;
  resetStats();
  const emptyPage = await loadPluginReviewsPage({
    pluginId,
    page: 3,
    env,
    sqlImpl: mockSql,
  });
  const emptyStats = getStats();
  assert.equal(emptyStats.rounds, 1);
  assert.equal(emptyStats.queryCount, 2);
  assert.equal(emptyPage.summary.ratingCount, 0);
  assert.equal(emptyPage.summary.ratingSum, 0);
  assert.equal(emptyPage.summary.ratingAverage, null);
  assert.deepEqual(emptyPage.summary.histogram, { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 });
  assert.deepEqual(emptyPage.summary.availablePluginVersions, []);
  assert.deepEqual(emptyPage.summary.availableCubismVersions, []);
  assert.equal(emptyPage.pagination.page, 1);
  emptySummaryMode = false;

  // 6. upsertPluginReview runs exactly 2 SQL queries (write CTE + summary)
  resetStats();
  const upserted = await upsertPluginReview({
    pluginId,
    authorKey: "u:github:101",
    authorGithubId: 101,
    authorProvider: "github",
    authorLogin: "alice",
    authorName: "Alice",
    rating: 5,
    body: "Fast and reliable.",
    pluginVersion: "1.2.0",
    cubismVersion: "5.3.0",
    env,
    sqlImpl: mockSql,
  });
  assert.equal(getStats().queryCount, 2);
  assert.equal(upserted.summary.ratingCount, 2);

  // 7. deletePluginReview runs exactly 2 SQL queries (delete CTE + summary)
  resetStats();
  const deleted = await deletePluginReview({
    pluginId,
    authorKey: "u:github:101",
    env,
    sqlImpl: mockSql,
  });
  assert.equal(getStats().queryCount, 2);
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.summary.ratingCount, 2);

  // 8. upsertPluginReviewReply runs 1 SQL query on success and 1 SQL query on review_not_found
  resetStats();
  const reply = await upsertPluginReviewReply({
    pluginId,
    reviewId: "rev_2",
    authorGithubId: 9001,
    authorLogin: "maintainer",
    authorName: "Maintainer",
    body: "Thanks!",
    env,
    sqlImpl: mockSql,
  });
  assert.equal(getStats().queryCount, 1);
  assert.equal(reply.body, "Thanks!");

  replyTargetExists = false;
  resetStats();
  await assert.rejects(
    () =>
      upsertPluginReviewReply({
        pluginId,
        reviewId: "rev_missing",
        authorGithubId: 9001,
        authorLogin: "maintainer",
        body: "Missing target",
        env,
        sqlImpl: mockSql,
      }),
    (err) => err?.code === "review_not_found",
  );
  assert.equal(getStats().queryCount, 1);
});

test("handleGetPluginReviews sets anonymous edge cache headers and runs lookupPlugin in parallel with reviews query", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();
  resetNeonSnapshotCacheForTest();

  const pluginId = "com.turboism.official";
  const env = {
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    OFFICIAL_PLUGIN_MAINTAINER_LOGINS: "turboism-core",
  };

  // Anonymous request gets public edge cache and Vary: Cookie
  const anonRes = await handleGetPluginReviews(
    makeRequest(`https://plugins.turboism.org/api/v2/reviews?pluginId=${pluginId}`),
    { env },
  );
  assert.equal(anonRes.status, 200);
  assert.equal(
    anonRes.headers.get("Cache-Control"),
    "public, s-maxage=30, stale-while-revalidate=60",
  );
  assert.equal(anonRes.headers.get("Vary"), "Cookie");

  // Request carrying invalid/expired session cookie stays private, no-store
  const staleCookieRes = await handleGetPluginReviews(
    makeRequest(`https://plugins.turboism.org/api/v2/reviews?pluginId=${pluginId}`, {
      cookie: `${SESSION_COOKIE_NAME}=v1.invalid.tampered`,
    }),
    { env },
  );
  assert.equal(staleCookieRes.status, 200);
  assert.equal(staleCookieRes.headers.get("Cache-Control"), "private, no-store");

  // Authenticated official maintainer request stays private, no-store and triggers lookupPlugin in parallel with SQL
  const maintainerCookie = buildSessionCookie({
    githubId: 9001,
    login: "turboism-core",
    name: "Turboism Core",
    provider: "github",
  });
  let lookupStarted = false;
  let lookupResolved = false;
  let sqlStartedBeforeLookupResolved = false;

  const { mockSql } = createDelayedMockSql(
    (sql) => {
      if (sql.includes("ARRAY_AGG(DISTINCT BTRIM(plugin_version))")) {
        return [
          {
            rating_count: "0",
            rating_sum: "0",
            star_1: "0",
            star_2: "0",
            star_3: "0",
            star_4: "0",
            star_5: "0",
            plugin_versions: [],
            cubism_versions: [],
          },
        ];
      }
      return [];
    },
    25,
    {
      onQueryStart(sql) {
        if (sql.includes("plugin_reviews") && lookupStarted && !lookupResolved) {
          sqlStartedBeforeLookupResolved = true;
        }
      },
    },
  );

  const lookupPlugin = async (id) => {
    lookupStarted = true;
    await new Promise((resolve) => setTimeout(resolve, 25));
    lookupResolved = true;
    return { id, trust: "official" };
  };

  const authRes = await handleGetPluginReviews(
    makeRequest(`https://plugins.turboism.org/api/v2/reviews?pluginId=${pluginId}`, {
      cookie: maintainerCookie,
    }),
    {
      env: {
        ...env,
        DATABASE_URL: "postgres://user:pass@ep-reviews-http-parallel.neon.tech/neondb",
      },
      sqlImpl: mockSql,
      lookupPlugin,
    },
  );
  assert.equal(authRes.status, 200);
  assert.equal(authRes.headers.get("Cache-Control"), "private, no-store");
  assert.equal(lookupStarted, true);
  assert.equal(sqlStartedBeforeLookupResolved, true);
  const authJson = await authRes.json();
  assert.equal(authJson.viewer.authenticated, true);
  assert.equal(authJson.viewer.canReply, true);
});

test("loadPluginReviewStatsMap aggregates visible review counts, unreplied counts, and latestReviewAt in memory and SQL modes", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();

  assert.deepEqual(await loadPluginReviewStatsMap([], { env: {} }), {});

  const p1 = "com.example.stats-one";
  const p2 = "com.example.stats-two";
  const other = "com.example.stats-other";

  const r1 = await upsertPluginReview({
    pluginId: p1,
    authorKey: "u:github:11",
    authorGithubId: 11,
    authorLogin: "user1",
    rating: 5,
    body: "Great plugin",
    pluginVersion: "1.0.0",
    env: {},
  });
  await upsertPluginReview({
    pluginId: p1,
    authorKey: "u:github:12",
    authorGithubId: 12,
    authorLogin: "user2",
    rating: 4,
    body: "Needs dark mode",
    pluginVersion: "1.0.0",
    env: {},
  });
  await upsertPluginReviewReply({
    pluginId: p1,
    reviewId: r1.review.reviewId,
    authorGithubId: 900,
    authorLogin: "maintainer",
    body: "Thanks!",
    env: {},
  });
  await upsertPluginReview({
    pluginId: p2,
    authorKey: "u:github:13",
    authorGithubId: 13,
    authorLogin: "user3",
    rating: 3,
    body: "Okay",
    pluginVersion: "1.0.0",
    env: {},
  });
  await upsertPluginReview({
    pluginId: other,
    authorKey: "u:github:14",
    authorGithubId: 14,
    authorLogin: "user4",
    rating: 1,
    body: "Unrelated plugin review",
    pluginVersion: "1.0.0",
    env: {},
  });

  const memStats = await loadPluginReviewStatsMap([p1, p2, p1, "  "], { env: {} });
  assert.deepEqual(Object.keys(memStats).sort(), [p1, p2]);
  assert.equal(memStats[p1].reviewCount, 2);
  assert.equal(memStats[p1].unrepliedReviewCount, 1);
  assert.equal(typeof memStats[p1].latestReviewAt, "string");
  assert.equal(memStats[p2].reviewCount, 1);
  assert.equal(memStats[p2].unrepliedReviewCount, 1);
  assert.equal(Object.hasOwn(memStats, other), false);

  // SQL mode verifies scoped ANY($1::text[]) query and row normalization.
  const executed = [];
  const mockSql = {
    async query(statement, params = []) {
      executed.push({ statement, params });
      if (statement.includes("FROM plugin_reviews r")) {
        return [
          {
            plugin_id: p1,
            review_count: "4",
            unreplied_review_count: "2",
            latest_review_at: new Date("2026-11-01T12:00:00.000Z"),
          },
        ];
      }
      return [];
    },
  };

  const sqlStats = await loadPluginReviewStatsMap([p1, p2], { sqlImpl: mockSql });
  const selectCall = executed.find((entry) => entry.statement.includes("FROM plugin_reviews r"));
  assert.ok(selectCall, "Expected batch review stats SELECT query");
  assert.match(selectCall.statement, /WHERE r\.plugin_id = ANY\(\$1::text\[\]\)/);
  assert.match(selectCall.statement, /r\.hidden = FALSE/);
  assert.match(selectCall.statement, /LEFT JOIN plugin_review_replies rr/);
  assert.deepEqual(selectCall.params, [[p1, p2]]);
  assert.deepEqual(sqlStats, {
    [p1]: {
      reviewCount: 4,
      unrepliedReviewCount: 2,
      latestReviewAt: "2026-11-01T12:00:00.000Z",
    },
  });
});

test("handleGetPluginReviews and loadPluginReviewsPage support unreplied=true/false filtering, SQL join count, validation, and anonymous caching", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();

  const pluginId = "com.example.unreplied-filter";
  const env = {
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    PUBLIC_APP_ORIGIN: TEST_PUBLIC_ORIGIN,
  };

  const r1 = await upsertPluginReview({
    pluginId,
    authorKey: "u:github:201",
    authorGithubId: 201,
    authorLogin: "alice",
    rating: 5,
    body: "Replied review",
    pluginVersion: "1.0.0",
    env,
  });
  const r2 = await upsertPluginReview({
    pluginId,
    authorKey: "u:github:202",
    authorGithubId: 202,
    authorLogin: "bob",
    rating: 3,
    body: "Unreplied review 1",
    pluginVersion: "1.0.0",
    env,
  });
  const r3 = await upsertPluginReview({
    pluginId,
    authorKey: "u:github:203",
    authorGithubId: 203,
    authorLogin: "carol",
    rating: 2,
    body: "Unreplied review 2",
    pluginVersion: "1.1.0",
    env,
  });
  await upsertPluginReviewReply({
    pluginId,
    reviewId: r1.review.reviewId,
    authorGithubId: 9001,
    authorLogin: "maintainer",
    body: "Thanks Alice!",
    env,
  });

  // unreplied=true returns only reviews where reply === null and accurate pagination.totalItems
  const unrepliedRes = await handleGetPluginReviews(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews?pluginId=${pluginId}&unreplied=true`),
    { env },
  );
  assert.equal(unrepliedRes.status, 200);
  assert.equal(
    unrepliedRes.headers.get("cache-control"),
    "public, s-maxage=30, stale-while-revalidate=60",
  );
  assert.equal(unrepliedRes.headers.get("vary"), "Cookie");
  const unrepliedJson = await unrepliedRes.json();
  assert.equal(unrepliedJson.filters.unreplied, true);
  assert.equal(unrepliedJson.pagination.totalItems, 2);
  assert.equal(unrepliedJson.reviews.length, 2);
  assert.ok(unrepliedJson.reviews.every((item) => item.reply === null));
  assert.deepEqual(
    unrepliedJson.reviews.map((item) => item.reviewId).sort(),
    [r2.review.reviewId, r3.review.reviewId].sort(),
  );
  assert.equal(unrepliedJson.viewer.authenticated, false);
  assert.equal(unrepliedJson.viewer.canReply, false);
  assert.equal(unrepliedJson.viewer.ownReview, null);

  // unreplied=false returns all 3 reviews with filters.unreplied: false
  const allRes = await handleGetPluginReviews(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews?pluginId=${pluginId}&unreplied=false`),
    { env },
  );
  assert.equal(allRes.status, 200);
  const allJson = await allRes.json();
  assert.equal(allJson.filters.unreplied, false);
  assert.equal(allJson.pagination.totalItems, 3);
  assert.equal(allJson.reviews.length, 3);

  // Invalid unreplied value returns 400 invalid_unreplied_filter
  const badRes = await handleGetPluginReviews(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews?pluginId=${pluginId}&unreplied=yes`),
    { env },
  );
  assert.equal(badRes.status, 400);
  const badJson = await badRes.json();
  assert.equal(badJson.error.code, "invalid_unreplied_filter");

  // SQL path uses NOT EXISTS anti-join and COUNT(*) OVER()::bigint AS total_count without a separate COUNT(*)
  resetNeonSnapshotCacheForTest();
  const sqlCalls = [];
  const mockSql = {
    async query(statement, params = []) {
      sqlCalls.push({ statement: String(statement), params });
      if (statement.includes("ARRAY_AGG(DISTINCT BTRIM(plugin_version))")) {
        return [
          {
            rating_count: "2",
            rating_sum: "8",
            star_1: "0",
            star_2: "0",
            star_3: "0",
            star_4: "2",
            star_5: "0",
            plugin_versions: ["1.0.0"],
            cubism_versions: [],
          },
        ];
      }
      if (statement.includes("ORDER BY")) {
        return [
          {
            review_id: "rev_sql_unreplied",
            plugin_id: pluginId,
            author_provider: "github",
            author_login: "bob",
            author_name: "Bob",
            author_avatar_url: "",
            rating: 4,
            body: "Pending reply",
            plugin_version: "1.0.0",
            cubism_version: null,
            created_at: "2026-12-01T00:00:00.000Z",
            updated_at: "2026-12-01T00:00:00.000Z",
            reply_author_github_id: null,
            total_count: "1",
          },
        ];
      }
      return [];
    },
  };
  const sqlPage = await loadPluginReviewsPage({
    pluginId,
    unreplied: true,
    env: { DATABASE_URL: "postgres://user:pass@ep-unreplied-sql.neon.tech/neondb" },
    sqlImpl: mockSql,
  });
  assert.equal(sqlPage.pagination.totalItems, 1);
  assert.equal(sqlPage.reviews.length, 1);
  assert.equal(sqlPage.reviews[0].reply, null);

  const separateCountCall = sqlCalls.find((c) =>
    c.statement.trim().startsWith("SELECT COUNT(*)::bigint AS total"),
  );
  assert.equal(
    separateCountCall,
    undefined,
    "Expected no separate COUNT(*) when page returns rows",
  );

  const pageCall = sqlCalls.find((c) => c.statement.includes("ORDER BY"));
  assert.ok(pageCall, "Expected paginated SELECT query when unreplied=true");
  assert.match(pageCall.statement, /COUNT\(\*\) OVER\(\)::bigint AS total_count/);
  assert.match(
    pageCall.statement,
    /NOT EXISTS \(SELECT 1 FROM plugin_review_replies rr WHERE rr\.review_id = r\.review_id\)/,
  );
  assert.doesNotMatch(pageCall.statement, /rr\.review_id IS NULL/);
});

test("migration 0006 and ensureNeonReviewsSchemaInitialized define partial filter indexes for plugin_version and cubism_version", async () => {
  const migrationSql = readFileSync(
    path.join(REPO_ROOT, "db/migrations/0006_plugin_reviews_filter_indexes.sql"),
    "utf8",
  );
  const neonStoreSrc = readFileSync(path.join(REPO_ROOT, "lib/storage/neon-store.mjs"), "utf8");

  const pluginVersionIndexPattern =
    /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_plugin_reviews_plugin_version\s+ON\s+plugin_reviews\s*\(\s*plugin_id\s*,\s*plugin_version\s*,\s*updated_at\s+DESC\s*\)\s+WHERE\s+hidden\s*=\s*FALSE/i;
  const cubismVersionIndexPattern =
    /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_plugin_reviews_plugin_cubism_version\s+ON\s+plugin_reviews\s*\(\s*plugin_id\s*,\s*cubism_version\s*,\s*updated_at\s+DESC\s*\)\s+WHERE\s+hidden\s*=\s*FALSE/i;

  assert.match(migrationSql, pluginVersionIndexPattern);
  assert.match(migrationSql, cubismVersionIndexPattern);
  assert.match(neonStoreSrc, pluginVersionIndexPattern);
  assert.match(neonStoreSrc, cubismVersionIndexPattern);

  const ddlStatements = [];
  const mockSql = {
    async transaction(callback) {
      await callback({
        query: async (stmt) => {
          ddlStatements.push(String(stmt));
          return [];
        },
      });
      return [];
    },
    async query(statement) {
      if (String(statement).includes("ARRAY_AGG(DISTINCT BTRIM(plugin_version))")) {
        return [
          {
            rating_count: "0",
            rating_sum: "0",
            star_1: "0",
            star_2: "0",
            star_3: "0",
            star_4: "0",
            star_5: "0",
            plugin_versions: [],
            cubism_versions: [],
          },
        ];
      }
      return [];
    },
  };

  await loadPluginReviewsPage({
    pluginId: "com.acme.index-check",
    env: { DATABASE_URL: "postgres://user:pass@ep-index-check.neon.tech/neondb" },
    sqlImpl: mockSql,
  });

  assert.ok(
    ddlStatements.some((stmt) => pluginVersionIndexPattern.test(stmt)),
    "Expected ensureNeonReviewsSchemaInitialized to create idx_plugin_reviews_plugin_version",
  );
  assert.ok(
    ddlStatements.some((stmt) => cubismVersionIndexPattern.test(stmt)),
    "Expected ensureNeonReviewsSchemaInitialized to create idx_plugin_reviews_plugin_cubism_version",
  );
});

test("loadPluginReviewsPage window COUNT(*) OVER() handles first page, middle page, empty results, and out-of-bounds clamping", async () => {
  const pluginId = "com.acme.window-count";
  const env = { DATABASE_URL: "postgres://user:pass@ep-window-count.neon.tech/neondb" };

  const dataset = [
    makeReviewRow({
      review_id: "rev_5",
      plugin_id: pluginId,
      plugin_version: "2.0.0",
      cubism_version: "5.3.0",
      rating: 5,
      updated_at: "2026-05-05T00:00:00.000Z",
    }),
    makeReviewRow({
      review_id: "rev_4",
      plugin_id: pluginId,
      plugin_version: "2.0.0",
      cubism_version: "5.3.0",
      rating: 4,
      updated_at: "2026-05-04T00:00:00.000Z",
    }),
    makeReviewRow({
      review_id: "rev_3",
      plugin_id: pluginId,
      plugin_version: "2.0.0",
      cubism_version: "5.3.0",
      rating: 3,
      updated_at: "2026-05-03T00:00:00.000Z",
    }),
    makeReviewRow({
      review_id: "rev_2",
      plugin_id: pluginId,
      plugin_version: "2.0.0",
      cubism_version: "5.2.0",
      rating: 5,
      updated_at: "2026-05-02T00:00:00.000Z",
    }),
    makeReviewRow({
      review_id: "rev_1",
      plugin_id: pluginId,
      plugin_version: "1.0.0",
      cubism_version: "5.2.0",
      rating: 2,
      updated_at: "2026-05-01T00:00:00.000Z",
      reply_body: "Fixed in 2.0.0",
      reply_author_github_id: 9001,
      reply_author_login: "maintainer",
    }),
  ];

  let emptyPluginMode = false;
  const { mockSql, getStats, resetStats } = createDelayedMockSql((sql, params) => {
    const filterDataset = () => {
      if (emptyPluginMode) return [];
      let rows = [...dataset];
      let paramIdx = 1;
      if (sql.includes("r.rating = $")) {
        const expectedRating = Number(params[paramIdx]);
        paramIdx += 1;
        rows = rows.filter((row) => row.rating === expectedRating);
      }
      if (sql.includes("r.plugin_version = $")) {
        const expectedVersion = String(params[paramIdx]);
        paramIdx += 1;
        rows = rows.filter((row) => row.plugin_version === expectedVersion);
      }
      if (sql.includes("r.cubism_version = $")) {
        const expectedCubism = String(params[paramIdx]);
        paramIdx += 1;
        rows = rows.filter((row) => row.cubism_version === expectedCubism);
      }
      if (sql.includes("NOT EXISTS (SELECT 1 FROM plugin_review_replies rr")) {
        rows = rows.filter((row) => !row.reply_body);
      }
      return rows;
    };

    if (sql.includes("ARRAY_AGG(DISTINCT BTRIM(plugin_version))")) {
      if (emptyPluginMode) {
        return [
          {
            rating_count: "0",
            rating_sum: "0",
            star_1: "0",
            star_2: "0",
            star_3: "0",
            star_4: "0",
            star_5: "0",
            plugin_versions: [],
            cubism_versions: [],
          },
        ];
      }
      return [
        {
          rating_count: String(dataset.length),
          rating_sum: String(dataset.reduce((acc, row) => acc + row.rating, 0)),
          star_1: "0",
          star_2: "1",
          star_3: "1",
          star_4: "1",
          star_5: "2",
          plugin_versions: ["1.0.0", "2.0.0"],
          cubism_versions: ["5.2.0", "5.3.0"],
        },
      ];
    }
    if (sql.startsWith("SELECT COUNT(*)::bigint AS total FROM plugin_reviews r")) {
      return [{ total: String(filterDataset().length) }];
    }
    if (sql.includes("FROM plugin_reviews r") && sql.includes("LIMIT $")) {
      const matched = filterDataset();
      const limit = Number(params[params.length - 2]);
      const offset = Number(params[params.length - 1]);
      const slice = matched.slice(offset, offset + limit);
      if (sql.includes("COUNT(*) OVER()::bigint AS total_count")) {
        return slice.map((row) => ({ ...row, total_count: String(matched.length) }));
      }
      return slice;
    }
    return [];
  }, 5);

  // 1. First page filtered by pluginVersion="2.0.0" (4 matches, pageSize=2 -> 2 pages, 0 fallback COUNT)
  const firstPage = await loadPluginReviewsPage({
    pluginId,
    pluginVersion: "2.0.0",
    page: 1,
    pageSize: 2,
    env,
    sqlImpl: mockSql,
  });
  assert.deepEqual(firstPage.pagination, { page: 1, pageSize: 2, totalItems: 4, totalPages: 2 });
  assert.deepEqual(
    firstPage.reviews.map((r) => r.reviewId),
    ["rev_5", "rev_4"],
  );
  assert.equal("total_count" in firstPage.reviews[0], false);
  assert.equal(getStats().queryCount, 2);

  // 2. Middle page (page=2 of 3 for cubismVersion="5.3.0" with pageSize=1)
  resetStats();
  const middlePage = await loadPluginReviewsPage({
    pluginId,
    cubismVersion: "5.3.0",
    page: 2,
    pageSize: 1,
    env,
    sqlImpl: mockSql,
  });
  assert.deepEqual(middlePage.pagination, { page: 2, pageSize: 1, totalItems: 3, totalPages: 3 });
  assert.deepEqual(
    middlePage.reviews.map((r) => r.reviewId),
    ["rev_4"],
  );
  assert.equal(getStats().queryCount, 2);

  // 3. Empty result on page 1 does NOT run fallback COUNT(*)
  resetStats();
  const emptyFilteredPage1 = await loadPluginReviewsPage({
    pluginId,
    pluginVersion: "9.9.9",
    page: 1,
    pageSize: 2,
    env,
    sqlImpl: mockSql,
  });
  assert.deepEqual(emptyFilteredPage1.pagination, {
    page: 1,
    pageSize: 2,
    totalItems: 0,
    totalPages: 1,
  });
  assert.deepEqual(emptyFilteredPage1.reviews, []);
  assert.equal(getStats().queryCount, 2);

  // 4. Out-of-bounds page with matching filtered rows runs exact fallback COUNT(*) with NOT EXISTS and clamps to last page
  resetStats();
  const outOfBoundsMatched = await loadPluginReviewsPage({
    pluginId,
    pluginVersion: "2.0.0",
    unreplied: true,
    page: 5,
    pageSize: 2,
    env,
    sqlImpl: mockSql,
  });
  assert.deepEqual(outOfBoundsMatched.pagination, {
    page: 2,
    pageSize: 2,
    totalItems: 4,
    totalPages: 2,
  });
  assert.deepEqual(
    outOfBoundsMatched.reviews.map((r) => r.reviewId),
    ["rev_3", "rev_2"],
  );
  const fallbackCountQuery = getStats().queries.find((entry) =>
    entry.sql.startsWith("SELECT COUNT(*)::bigint AS total FROM plugin_reviews r"),
  );
  assert.ok(fallbackCountQuery, "Expected exact fallback COUNT(*) query on out-of-bounds page");
  assert.match(
    fallbackCountQuery.sql,
    /NOT EXISTS \(SELECT 1 FROM plugin_review_replies rr WHERE rr\.review_id = r\.review_id\)/,
  );
  assert.equal(getStats().queryCount, 4);

  // 5. Out-of-bounds page with 0 matching filtered rows runs fallback COUNT(*) returning 0 and skips refetch
  resetStats();
  const outOfBoundsZero = await loadPluginReviewsPage({
    pluginId,
    pluginVersion: "9.9.9",
    page: 4,
    pageSize: 2,
    env,
    sqlImpl: mockSql,
  });
  assert.deepEqual(outOfBoundsZero.pagination, {
    page: 1,
    pageSize: 2,
    totalItems: 0,
    totalPages: 1,
  });
  assert.deepEqual(outOfBoundsZero.reviews, []);
  assert.equal(getStats().queryCount, 3);

  // 6. Out-of-bounds page on empty plugin skips fallback COUNT(*) because summary.ratingCount === 0
  emptyPluginMode = true;
  resetStats();
  const outOfBoundsEmptyPlugin = await loadPluginReviewsPage({
    pluginId,
    pluginVersion: "2.0.0",
    page: 4,
    pageSize: 2,
    env,
    sqlImpl: mockSql,
  });
  assert.deepEqual(outOfBoundsEmptyPlugin.pagination, {
    page: 1,
    pageSize: 2,
    totalItems: 0,
    totalPages: 1,
  });
  assert.equal(getStats().queryCount, 2);
});

function createReviewsNeonHttpHarness(state, { delayMs = 10 } = {}) {
  const counts = {
    summarySelects: 0,
    pageSelects: 0,
    fallbackCountSelects: 0,
    ownerSelects: 0,
    upserts: 0,
    deletes: 0,
  };

  const sqlResult = (fields, rows) => ({
    command: "SELECT",
    rowCount: rows.length,
    fields,
    rows,
  });

  const executeSingleQuery = (rawSql, params = []) => {
    const sql = String(rawSql).trim();
    if (
      sql.startsWith("ALTER TABLE") ||
      sql.startsWith("CREATE TABLE") ||
      sql.startsWith("CREATE INDEX") ||
      sql.startsWith("CREATE UNIQUE INDEX")
    ) {
      return sqlResult([], []);
    }
    if (sql.startsWith("SELECT generation_id, catalog_version")) {
      return sqlResult([], []);
    }
    if (
      sql.startsWith("INSERT INTO plugin_visibility") ||
      sql.startsWith("INSERT INTO catalog_snapshots")
    ) {
      return sqlResult([], []);
    }
    if (sql.startsWith("SELECT owner_github_id FROM plugin_visibility WHERE plugin_id = $1")) {
      counts.ownerSelects += 1;
      const ownerId = state.owners.get(String(params[0]));
      if (ownerId === undefined || ownerId === null) {
        return sqlResult([{ name: "owner_github_id", dataTypeID: 20 }], []);
      }
      return sqlResult([{ name: "owner_github_id", dataTypeID: 20 }], [[String(ownerId)]]);
    }
    if (sql.includes("ARRAY_AGG(DISTINCT BTRIM(plugin_version))")) {
      counts.summarySelects += 1;
      const pluginId = String(params[0]);
      const summary = state.summaries.get(pluginId) ?? {
        ratingCount: 0,
        ratingSum: 0,
        histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        pluginVersions: [],
        cubismVersions: [],
      };
      return sqlResult(
        [
          { name: "rating_count", dataTypeID: 20 },
          { name: "rating_sum", dataTypeID: 20 },
          { name: "star_1", dataTypeID: 20 },
          { name: "star_2", dataTypeID: 20 },
          { name: "star_3", dataTypeID: 20 },
          { name: "star_4", dataTypeID: 20 },
          { name: "star_5", dataTypeID: 20 },
          { name: "plugin_versions", dataTypeID: 1009 },
          { name: "cubism_versions", dataTypeID: 1009 },
        ],
        [
          [
            String(summary.ratingCount),
            String(summary.ratingSum),
            String(summary.histogram[1] ?? 0),
            String(summary.histogram[2] ?? 0),
            String(summary.histogram[3] ?? 0),
            String(summary.histogram[4] ?? 0),
            String(summary.histogram[5] ?? 0),
            `{${summary.pluginVersions.join(",")}}`,
            `{${summary.cubismVersions.join(",")}}`,
          ],
        ],
      );
    }
    if (sql.startsWith("SELECT COUNT(*)::bigint AS total FROM plugin_reviews r")) {
      counts.fallbackCountSelects += 1;
      return sqlResult([{ name: "total", dataTypeID: 20 }], [["0"]]);
    }
    if (sql.includes("FROM plugin_reviews r") && sql.includes("LIMIT $")) {
      counts.pageSelects += 1;
      return sqlResult([], []);
    }
    if (sql.includes("WHERE r.plugin_id = $1 AND r.author_key = $2 AND r.hidden = FALSE")) {
      return sqlResult([], []);
    }
    if (sql.startsWith("WITH existing AS")) {
      counts.upserts += 1;
      const pluginId = String(params[1]);
      const rating = Number(params[8]);
      const pluginVersion = String(params[10]);
      state.summaries.set(pluginId, {
        ratingCount: 3,
        ratingSum: 10 + rating,
        histogram: { 1: 0, 2: 0, 3: 0, 4: 2, 5: 1 },
        pluginVersions: ["1.0.0", pluginVersion],
        cubismVersions: ["5.3.0"],
      });
      return sqlResult(
        [
          { name: "review_id", dataTypeID: 25 },
          { name: "plugin_id", dataTypeID: 25 },
          { name: "author_provider", dataTypeID: 25 },
          { name: "author_login", dataTypeID: 25 },
          { name: "author_name", dataTypeID: 25 },
          { name: "author_avatar_url", dataTypeID: 25 },
          { name: "rating", dataTypeID: 23 },
          { name: "body", dataTypeID: 25 },
          { name: "plugin_version", dataTypeID: 25 },
          { name: "cubism_version", dataTypeID: 25 },
          { name: "created_at", dataTypeID: 25 },
          { name: "updated_at", dataTypeID: 25 },
          { name: "reply_author_github_id", dataTypeID: 20 },
          { name: "reply_author_login", dataTypeID: 25 },
          { name: "reply_author_name", dataTypeID: 25 },
          { name: "reply_author_avatar_url", dataTypeID: 25 },
          { name: "reply_body", dataTypeID: 25 },
          { name: "reply_created_at", dataTypeID: 25 },
          { name: "reply_updated_at", dataTypeID: 25 },
          { name: "downloads", dataTypeID: 20 },
          { name: "likes", dataTypeID: 20 },
          { name: "rating_count", dataTypeID: 20 },
          { name: "rating_sum", dataTypeID: 20 },
        ],
        [
          [
            String(params[0]),
            pluginId,
            String(params[4]),
            String(params[5]),
            String(params[6]),
            String(params[7]),
            String(rating),
            String(params[9]),
            pluginVersion,
            params[11] === null ? null : String(params[11]),
            "2026-05-01T00:00:00.000Z",
            "2026-05-01T00:00:00.000Z",
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            "0",
            "0",
            "3",
            String(10 + rating),
          ],
        ],
      );
    }
    if (sql.startsWith("WITH deleted AS")) {
      counts.deletes += 1;
      const pluginId = String(params[0]);
      state.summaries.set(pluginId, {
        ratingCount: 2,
        ratingSum: 8,
        histogram: { 1: 0, 2: 0, 3: 0, 4: 2, 5: 0 },
        pluginVersions: ["1.0.0"],
        cubismVersions: ["5.3.0"],
      });
      return sqlResult(
        [
          { name: "was_deleted", dataTypeID: 16 },
          { name: "downloads", dataTypeID: 20 },
          { name: "likes", dataTypeID: 20 },
          { name: "rating_count", dataTypeID: 20 },
          { name: "rating_sum", dataTypeID: 20 },
        ],
        [["t", "0", "0", "2", "8"]],
      );
    }
    return sqlResult([], []);
  };

  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    if (Array.isArray(body.queries)) {
      const results = body.queries.map((entry) =>
        executeSingleQuery(entry.query, entry.params ?? []),
      );
      return new Response(JSON.stringify({ results }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    const result = executeSingleQuery(body.query, body.params ?? []);
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  return { fetchFn, counts };
}

test("loadPluginReviewSummary caches within TTL, deduplicates concurrent reads, invalidates on upsert/delete, and clears on resetMemoryReviewsForTest", async () => {
  resetMemoryReviewsForTest();
  resetNeonSnapshotCacheForTest();
  const prevFetch = neonConfig.fetchFunction;
  try {
    const pluginId = "com.acme.summary-cache";
    const state = {
      owners: new Map([[pluginId, 9001]]),
      summaries: new Map([
        [
          pluginId,
          {
            ratingCount: 2,
            ratingSum: 9,
            histogram: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 1 },
            pluginVersions: ["1.0.0"],
            cubismVersions: ["5.3.0"],
          },
        ],
      ]),
    };
    const harness = createReviewsNeonHttpHarness(state, { delayMs: 15 });
    neonConfig.fetchFunction = harness.fetchFn;

    const envA = {
      DATABASE_URL: `postgres://user:pass@ep-review-cache-a-${Date.now()}.neon.tech/neondb`,
    };
    const envB = {
      DATABASE_URL: `postgres://user:pass@ep-review-cache-b-${Date.now()}.neon.tech/neondb`,
    };

    // 1. Concurrent reads deduplicate into 1 summary SQL query
    const [first, second] = await Promise.all([
      loadPluginReviewsPage({ pluginId, page: 1, env: envA }),
      loadPluginReviewsPage({ pluginId, page: 2, env: envA }),
    ]);
    assert.equal(harness.counts.summarySelects, 1);
    assert.equal(first.summary.ratingCount, 2);
    assert.equal(second.summary.ratingCount, 2);

    // Defensive clone prevents caller mutation from corrupting cached summary
    first.summary.histogram[5] = 999;
    first.summary.availablePluginVersions.push("mutated");

    // 2. Subsequent sequential read within TTL hits cache (still 1 summary query)
    const third = await loadPluginReviewsPage({
      pluginId,
      pluginVersion: "1.0.0",
      env: envA,
    });
    assert.equal(harness.counts.summarySelects, 1);
    assert.equal(third.summary.histogram[5], 1);
    assert.deepEqual(third.summary.availablePluginVersions, ["1.0.0"]);

    // 3. Different connectionKey is isolated and queries independently
    await loadPluginReviewsPage({ pluginId, env: envB });
    assert.equal(harness.counts.summarySelects, 2);

    // 4. upsertPluginReview invalidates cache immediately and repopulates with fresh summary
    const upserted = await upsertPluginReview({
      pluginId,
      authorKey: "u:github:101",
      authorGithubId: 101,
      authorProvider: "github",
      authorLogin: "alice",
      rating: 5,
      body: "Fresh review",
      pluginVersion: "2.0.0",
      cubismVersion: "5.3.0",
      env: envA,
    });
    assert.equal(harness.counts.summarySelects, 3);
    assert.equal(upserted.summary.ratingCount, 3);
    assert.deepEqual(upserted.summary.availablePluginVersions, ["2.0.0", "1.0.0"]);

    // Next read sees fresh cached summary without extra summary query
    const afterUpsert = await loadPluginReviewsPage({ pluginId, env: envA });
    assert.equal(harness.counts.summarySelects, 3);
    assert.equal(afterUpsert.summary.ratingCount, 3);

    // 5. deletePluginReview invalidates cache immediately and repopulates with updated summary
    const deleted = await deletePluginReview({
      pluginId,
      authorKey: "u:github:101",
      env: envA,
    });
    assert.equal(harness.counts.summarySelects, 4);
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.summary.ratingCount, 2);

    const afterDelete = await loadPluginReviewsPage({ pluginId, env: envA });
    assert.equal(harness.counts.summarySelects, 4);
    assert.equal(afterDelete.summary.ratingCount, 2);

    // 6. resetMemoryReviewsForTest clears summary cache so next read refetches
    resetMemoryReviewsForTest();
    await loadPluginReviewsPage({ pluginId, env: envA, summaryCacheTtlMs: 25 });
    assert.equal(harness.counts.summarySelects, 5);

    // 7. After short TTL expires, next read refetches summary
    await new Promise((resolve) => setTimeout(resolve, 40));
    await loadPluginReviewsPage({ pluginId, env: envA, summaryCacheTtlMs: 25 });
    assert.equal(harness.counts.summarySelects, 6);
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetMemoryReviewsForTest();
    resetNeonSnapshotCacheForTest();
  }
});

test("handleGetPluginReviews skips owner query for anonymous/non-GitHub sessions and caches owner lookup for GitHub sessions", async () => {
  resetMemoryReviewsForTest();
  resetNeonSnapshotCacheForTest();
  const prevFetch = neonConfig.fetchFunction;
  try {
    const pluginId = "com.acme.owner-cache";
    const state = {
      owners: new Map([[pluginId, 9001]]),
      summaries: new Map([
        [
          pluginId,
          {
            ratingCount: 1,
            ratingSum: 5,
            histogram: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 },
            pluginVersions: ["1.0.0"],
            cubismVersions: [],
          },
        ],
      ]),
    };
    const harness = createReviewsNeonHttpHarness(state, { delayMs: 5 });
    neonConfig.fetchFunction = harness.fetchFn;

    const env = {
      AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
      DATABASE_URL: `postgres://user:pass@ep-owner-cache-${Date.now()}.neon.tech/neondb`,
    };

    // 1. Anonymous request triggers 0 plugin_visibility owner queries
    const anonRes = await handleGetPluginReviews(
      makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews?pluginId=${pluginId}`),
      { env },
    );
    assert.equal(anonRes.status, 200);
    assert.equal((await anonRes.json()).viewer.canReply, false);
    assert.equal(harness.counts.ownerSelects, 0);

    // 2. Discord session triggers 0 plugin_visibility owner queries
    const discordCookie = buildSessionCookie({
      githubId: 9001,
      login: "discord_user",
      provider: "discord",
    });
    const discordRes = await handleGetPluginReviews(
      makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews?pluginId=${pluginId}`, {
        cookie: discordCookie,
      }),
      { env },
    );
    assert.equal(discordRes.status, 200);
    assert.equal((await discordRes.json()).viewer.canReply, false);
    assert.equal(harness.counts.ownerSelects, 0);

    // 3. GitHub owner session queries plugin_visibility once and reuses cached owner across subsequent requests
    const githubOwnerCookie = buildSessionCookie({
      githubId: 9001,
      login: "plugin-owner",
      provider: "github",
    });
    const firstGhRes = await handleGetPluginReviews(
      makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews?pluginId=${pluginId}`, {
        cookie: githubOwnerCookie,
      }),
      { env },
    );
    assert.equal(firstGhRes.status, 200);
    assert.equal((await firstGhRes.json()).viewer.canReply, true);
    assert.equal(harness.counts.ownerSelects, 1);

    const secondGhRes = await handleGetPluginReviews(
      makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews?pluginId=${pluginId}&page=2`, {
        cookie: githubOwnerCookie,
      }),
      { env },
    );
    assert.equal(secondGhRes.status, 200);
    assert.equal((await secondGhRes.json()).viewer.canReply, true);
    assert.equal(harness.counts.ownerSelects, 1);
  } finally {
    neonConfig.fetchFunction = prevFetch;
    resetMemoryReviewsForTest();
    resetNeonSnapshotCacheForTest();
  }
});

test("PluginReviewsSection and i18n implement unreplied filter toggle, URL sync, empty reset, and 4-locale keys", () => {
  const section = readFileSync(
    path.join(REPO_ROOT, "components/plugin-reviews-section.tsx"),
    "utf8",
  );
  const reviewsClient = readFileSync(path.join(REPO_ROOT, "lib/reviews/client.ts"), "utf8");
  const reviewsI18n = readFileSync(path.join(REPO_ROOT, "lib/i18n/plugin-reviews.ts"), "utf8");

  assert.match(section, /useSearchParams/);
  assert.match(section, /searchParams\.get\("unreplied"\) === "true"/);
  assert.match(section, /window\.history\.replaceState/);
  assert.match(section, /aria-pressed=\{unrepliedOnly\}/);
  assert.match(section, /reviewsCopy\.filterUnrepliedOnly/);
  assert.match(section, /reviewsCopy\.noUnrepliedReviews/);
  assert.match(section, /unreplied:\s*unrepliedOnly/);
  assert.match(reviewsClient, /if \(params\.unreplied\) search\.set\("unreplied", "true"\);/);

  for (const key of ["filterUnrepliedOnly", "noUnrepliedReviews", "liveStatusWithSort"]) {
    const matches = reviewsI18n.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in PluginReviewsCopy interface plus all 4 locales (en, zh, ja, ko), found ${matches.length}`,
    );
  }
});

test("omitting body preserves legacy review body in memory fallback and HTTP handler while explicit body overwrites or clears", async () => {
  resetMemoryReviewsForTest();
  resetReviewRateLimitForTest();

  const pluginId = "com.acme.preserve-body-mem";
  const env = { AUTH_SESSION_SECRET: TEST_SESSION_SECRET };
  const lookupPlugin = async (id) =>
    id === pluginId ? { id: pluginId, trust: "reviewed-third-party" } : null;
  const userCookie = buildSessionCookie({
    githubId: 777,
    login: "legacy-author",
    name: "Legacy Author",
  });

  // 1. New rating with omitted body inserts empty string ""
  const newRatingOnly = await upsertPluginReview({
    pluginId,
    authorKey: "u:github:778",
    authorGithubId: 778,
    authorProvider: "github",
    authorLogin: "new-rater",
    rating: 4,
    pluginVersion: "1.0.0",
    cubismVersion: "5.3",
  });
  assert.equal(newRatingOnly.review.body, "");

  // 2. Seed existing review with legacy written text via HTTP POST
  const legacyText = "Works smoothly with Cubism 5.3 physics groups.";
  const createdRes = await handleUpsertPluginReview(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews`, {
      method: "POST",
      cookie: userCookie,
      body: {
        pluginId,
        rating: 4,
        body: legacyText,
        pluginVersion: "1.0.0",
        cubismVersion: "5.3",
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(createdRes.status, 200);
  const createdJson = await createdRes.json();
  assert.equal(createdJson.review.body, legacyText);
  const initialUpdatedAt = createdJson.review.updatedAt;

  // 3. Updating rating/versions via HTTP with body omitted preserves legacyText
  const preservedRes = await handleUpsertPluginReview(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews`, {
      method: "POST",
      cookie: userCookie,
      body: {
        pluginId,
        rating: 5,
        pluginVersion: "1.1.0",
        cubismVersion: "5.3.04",
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(preservedRes.status, 200);
  const preservedJson = await preservedRes.json();
  assert.equal(preservedJson.review.body, legacyText);
  assert.equal(preservedJson.review.rating, 5);
  assert.equal(preservedJson.review.pluginVersion, "1.1.0");
  assert.equal(preservedJson.review.cubismVersion, "5.3.04");
  assert.notEqual(preservedJson.review.updatedAt, initialUpdatedAt);

  // 4. Direct upsertPluginReview with body omitted also preserves legacyText
  const directPreserved = await upsertPluginReview({
    pluginId,
    authorKey: "u:github:777",
    authorGithubId: 777,
    authorProvider: "github",
    authorLogin: "legacy-author",
    authorName: "Legacy Author",
    rating: 3,
    pluginVersion: "1.2.0",
    cubismVersion: null,
  });
  assert.equal(directPreserved.review.body, legacyText);
  assert.equal(directPreserved.review.rating, 3);
  assert.equal(directPreserved.review.pluginVersion, "1.2.0");
  assert.equal(directPreserved.review.cubismVersion, null);

  // 5. Explicit non-empty body overwrites existing text
  const overwrittenRes = await handleUpsertPluginReview(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews`, {
      method: "POST",
      cookie: userCookie,
      body: {
        pluginId,
        rating: 5,
        body: "Updated explicit review text.",
        pluginVersion: "1.2.0",
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(overwrittenRes.status, 200);
  assert.equal((await overwrittenRes.json()).review.body, "Updated explicit review text.");

  // 6. Explicit empty string "" clears existing text
  const clearedRes = await handleUpsertPluginReview(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews`, {
      method: "POST",
      cookie: userCookie,
      body: {
        pluginId,
        rating: 4,
        body: "",
        pluginVersion: "1.2.0",
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(clearedRes.status, 200);
  assert.equal((await clearedRes.json()).review.body, "");

  // 7. Disallowed control characters and >2000 char body still return invalid_review_body
  const badControlRes = await handleUpsertPluginReview(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews`, {
      method: "POST",
      cookie: userCookie,
      body: {
        pluginId,
        rating: 4,
        body: "bad\u0007control",
        pluginVersion: "1.2.0",
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(badControlRes.status, 400);
  assert.equal((await badControlRes.json()).error.code, "invalid_review_body");

  const tooLongRes = await handleUpsertPluginReview(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews`, {
      method: "POST",
      cookie: userCookie,
      body: {
        pluginId,
        rating: 4,
        body: "x".repeat(2001),
        pluginVersion: "1.2.0",
      },
    }),
    { env, lookupPlugin },
  );
  assert.equal(tooLongRes.status, 400);
  assert.equal((await tooLongRes.json()).error.code, "invalid_review_body");

  resetMemoryReviewsForTest();
  resetReviewRateLimitForTest();
});

test("Neon Postgres SQL upsert CTE preserves existing review body when body is omitted and overwrites when explicit", async () => {
  resetMemoryReviewsForTest();
  resetReviewRateLimitForTest();

  const pluginId = "com.acme.preserve-body-neon";
  const env = {
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    DATABASE_URL: `postgres://user:pass@ep-preserve-body-${Date.now()}.neon.tech/neondb`,
  };
  const lookupPlugin = async (id) => (id === pluginId ? { id: pluginId, trust: "official" } : null);
  const userCookie = buildSessionCookie({
    githubId: 888,
    login: "neon-user",
    name: "Neon User",
  });

  const storedRows = new Map();
  const capturedUpserts = [];
  let tick = 0;

  const mockSql = {
    async query(sqlText, params = []) {
      const normalized = sqlText.trim();
      if (normalized.startsWith("WITH existing AS")) {
        capturedUpserts.push({ sql: normalized, params: [...params] });
        const key = `${params[1]}::${params[2]}`;
        const existing = storedRows.get(key);
        const insertBody = String(params[9]);
        const hasExplicitBody = Boolean(params[12]);
        tick += 1;
        const ts = `2026-06-01T00:00:0${tick}.000Z`;
        const nextRow = existing
          ? {
              ...existing,
              rating: Number(params[8]),
              body: hasExplicitBody ? insertBody : existing.body,
              plugin_version: String(params[10]),
              cubism_version: params[11] === null ? null : String(params[11]),
              updated_at: ts,
            }
          : {
              review_id: String(params[0]),
              plugin_id: String(params[1]),
              author_provider: String(params[4]),
              author_login: String(params[5]),
              author_name: String(params[6]),
              author_avatar_url: String(params[7]),
              rating: Number(params[8]),
              body: insertBody,
              plugin_version: String(params[10]),
              cubism_version: params[11] === null ? null : String(params[11]),
              created_at: ts,
              updated_at: ts,
            };
        storedRows.set(key, nextRow);
        return [
          {
            ...nextRow,
            reply_author_github_id: null,
            reply_author_login: null,
            reply_author_name: null,
            reply_author_avatar_url: null,
            reply_body: null,
            reply_created_at: null,
            reply_updated_at: null,
            downloads: 0,
            likes: 0,
            rating_count: storedRows.size,
            rating_sum: nextRow.rating,
          },
        ];
      }
      if (normalized.includes("FILTER (WHERE rating = 1)")) {
        const rows = [...storedRows.values()];
        const ratingSum = rows.reduce((acc, r) => acc + r.rating, 0);
        return [
          {
            rating_count: rows.length,
            rating_sum: ratingSum,
            star_1: rows.filter((r) => r.rating === 1).length,
            star_2: rows.filter((r) => r.rating === 2).length,
            star_3: rows.filter((r) => r.rating === 3).length,
            star_4: rows.filter((r) => r.rating === 4).length,
            star_5: rows.filter((r) => r.rating === 5).length,
            plugin_versions: [...new Set(rows.map((r) => r.plugin_version))],
            cubism_versions: rows.map((r) => r.cubism_version).filter(Boolean),
          },
        ];
      }
      return [];
    },
  };

  // 1. Initial insert with legacy body
  const first = await upsertPluginReview({
    pluginId,
    authorKey: "u:github:888",
    authorGithubId: 888,
    authorProvider: "github",
    authorLogin: "neon-user",
    authorName: "Neon User",
    rating: 4,
    body: "Detailed Neon review body.",
    pluginVersion: "1.0.0",
    cubismVersion: "5.3",
    env,
    sqlImpl: mockSql,
  });
  assert.equal(first.review.body, "Detailed Neon review body.");
  assert.match(
    capturedUpserts[0].sql,
    /body = CASE WHEN \$13::boolean THEN EXCLUDED\.body ELSE plugin_reviews\.body END/,
  );
  assert.equal(capturedUpserts[0].params[9], "Detailed Neon review body.");
  assert.equal(capturedUpserts[0].params[12], true);

  // 2. HTTP update omitting body sends $10="" and $13=false, preserving existing body
  const updatedRes = await handleUpsertPluginReview(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews`, {
      method: "POST",
      cookie: userCookie,
      body: {
        pluginId,
        rating: 5,
        pluginVersion: "2.0.0",
        cubismVersion: "5.3.04",
      },
    }),
    { env, lookupPlugin, sqlImpl: mockSql },
  );
  assert.equal(updatedRes.status, 200);
  const updatedJson = await updatedRes.json();
  assert.equal(updatedJson.review.body, "Detailed Neon review body.");
  assert.equal(updatedJson.review.rating, 5);
  assert.equal(updatedJson.review.pluginVersion, "2.0.0");
  assert.equal(updatedJson.review.cubismVersion, "5.3.04");
  assert.notEqual(updatedJson.review.updatedAt, first.review.updatedAt);
  assert.equal(capturedUpserts[1].params[9], "");
  assert.equal(capturedUpserts[1].params[12], false);

  // 3. Explicit empty string "" sends $10="" and $13=true, clearing stored body
  const clearedRes = await handleUpsertPluginReview(
    makeRequest(`${TEST_PUBLIC_ORIGIN}/api/v2/reviews`, {
      method: "POST",
      cookie: userCookie,
      body: {
        pluginId,
        rating: 5,
        body: "",
        pluginVersion: "2.0.0",
      },
    }),
    { env, lookupPlugin, sqlImpl: mockSql },
  );
  assert.equal(clearedRes.status, 200);
  assert.equal((await clearedRes.json()).review.body, "");
  assert.equal(capturedUpserts[2].params[9], "");
  assert.equal(capturedUpserts[2].params[12], true);

  resetMemoryReviewsForTest();
  resetReviewRateLimitForTest();
});

test("PluginReviewsSection omits body on submit, shows read-only legacy body notice, and differentiates delete dialog copy across 4 locales", () => {
  const clientSource = readFileSync(path.join(REPO_ROOT, "lib/reviews/client.ts"), "utf8");
  const sectionSource = readFileSync(
    path.join(REPO_ROOT, "components/plugin-reviews-section.tsx"),
    "utf8",
  );
  const i18nSource = readFileSync(path.join(REPO_ROOT, "lib/i18n/plugin-reviews.ts"), "utf8");

  // Client contract allows optional body
  assert.match(clientSource, /submitPluginReview\(input:\s*\{[\s\S]*?body\?:\s*string;/);

  // Rating-only form submission omits hardcoded body: ""
  const submitCallMatch = sectionSource.match(/submitPluginReview\(\{[\s\S]*?\}\)/);
  assert.ok(submitCallMatch, "Expected submitPluginReview call in PluginReviewsSection");
  assert.equal(
    submitCallMatch[0].includes("body:"),
    false,
    "submitPluginReview call in rating-only form must omit body",
  );

  // Read-only preservation notice + collapsible preview, no editable body input
  assert.match(sectionSource, /hasLegacyReviewBody\s*=\s*Boolean\(ownReview\?\.body\.trim\(\)\)/);
  assert.match(sectionSource, /reviewsCopy\.legacyReviewBodyPreservedNotice/);
  assert.match(sectionSource, /reviewsCopy\.legacyReviewBodySummaryLabel/);
  assert.equal(sectionSource.includes("review-body-input"), false);

  // Conditional delete confirmation copy based on hasLegacyReviewBody
  assert.match(
    sectionSource,
    /hasLegacyReviewBody\s*\?\s*reviewsCopy\.deleteReviewWithBodyConfirmTitle\s*:\s*reviewsCopy\.deleteReviewConfirmTitle/,
  );
  assert.match(
    sectionSource,
    /hasLegacyReviewBody\s*\?\s*reviewsCopy\.deleteReviewWithBodyConfirmDescription\s*:\s*reviewsCopy\.deleteReviewConfirmDescription/,
  );
  assert.match(
    sectionSource,
    /hasLegacyReviewBody\s*\?\s*reviewsCopy\.deleteReviewWithBodyConfirmButton\s*:\s*reviewsCopy\.deleteReviewConfirmButton/,
  );

  // All 4 locales define the new keys and distinguish rating-only vs with-body delete descriptions
  const dictMatch = i18nSource.match(
    /const PLUGIN_REVIEWS_COPY: Record<Language, PluginReviewsCopy> = (\{[\s\S]*?\n\});/,
  );
  assert.ok(dictMatch);
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`);
  for (const locale of ["en", "zh", "ja", "ko"]) {
    const copy = dictionaries[locale];
    assert.notEqual(
      copy.deleteReviewConfirmDescription,
      copy.deleteReviewWithBodyConfirmDescription,
      `Expected distinct rating-only and legacy-body delete descriptions for ${locale}`,
    );
    assert.notEqual(
      copy.deleteReviewConfirmTitle,
      copy.deleteReviewWithBodyConfirmTitle,
      `Expected distinct rating-only and legacy-body delete titles for ${locale}`,
    );
    assert.ok(copy.legacyReviewBodyPreservedNotice.trim().length > 0);
    assert.ok(copy.legacyReviewBodySummaryLabel.trim().length > 0);
  }
});

test("formatReviewsLiveStatus formats loading, error suppression, empty, sort-only, and paginated status messages across en/zh/ja/ko", () => {
  const i18nSource = readFileSync(path.join(REPO_ROOT, "lib/i18n/plugin-reviews.ts"), "utf8");
  const dictMatch = i18nSource.match(
    /const PLUGIN_REVIEWS_COPY: Record<Language, PluginReviewsCopy> = (\{[\s\S]*?\n\});/,
  );
  assert.ok(dictMatch);
  const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`);

  for (const locale of ["en", "zh", "ja", "ko"]) {
    const copy = dictionaries[locale];
    assert.match(copy.liveStatusWithSort, /\{summary\}/);
    assert.match(copy.liveStatusWithSort, /\{sort\}/);

    // 1. Suppresses initial-load chatter before user interaction
    assert.equal(
      formatReviewsLiveStatus(
        {
          hasInteracted: false,
          loading: true,
          reviewsCount: 0,
          pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 1 },
          sort: "newest",
        },
        copy,
      ),
      "",
    );
    assert.equal(
      formatReviewsLiveStatus(
        {
          hasInteracted: false,
          loading: false,
          reviewsCount: 5,
          pagination: { page: 1, pageSize: 10, totalItems: 5, totalPages: 1 },
          sort: "newest",
        },
        copy,
      ),
      "",
    );

    // 2. Loading after interaction announces loadingReviews
    assert.equal(
      formatReviewsLiveStatus(
        {
          hasInteracted: true,
          loading: true,
          reviewsCount: 0,
          pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 1 },
          sort: "newest",
        },
        copy,
      ),
      copy.loadingReviews,
    );

    // 3. Error state returns empty string so StatusBanner (tone="error") announces without duplication
    assert.equal(
      formatReviewsLiveStatus(
        {
          hasInteracted: true,
          loading: false,
          loadError: { status: 500 },
          reviewsCount: 0,
          pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 1 },
          sort: "newest",
        },
        copy,
      ),
      "",
    );

    // 4. Empty states distinguish unreplied-only, active filters, and no reviews yet
    assert.equal(
      formatReviewsLiveStatus(
        {
          hasInteracted: true,
          loading: false,
          reviewsCount: 0,
          hasActiveFilters: true,
          unrepliedOnly: true,
          hasOtherFilters: false,
        },
        copy,
      ),
      copy.noUnrepliedReviews,
    );
    assert.equal(
      formatReviewsLiveStatus(
        {
          hasInteracted: true,
          loading: false,
          reviewsCount: 0,
          hasActiveFilters: true,
          unrepliedOnly: true,
          hasOtherFilters: true,
        },
        copy,
      ),
      copy.noFilteredReviews,
    );
    assert.equal(
      formatReviewsLiveStatus(
        {
          hasInteracted: true,
          loading: false,
          reviewsCount: 0,
          hasActiveFilters: false,
          unrepliedOnly: false,
          hasOtherFilters: false,
        },
        copy,
      ),
      copy.noReviewsYet,
    );

    // 5. Single-page results include count and sort label; changing only sort produces distinct text
    const newestMsg = formatReviewsLiveStatus(
      {
        hasInteracted: true,
        loading: false,
        reviewsCount: 4,
        pagination: { page: 1, pageSize: 10, totalItems: 4, totalPages: 1 },
        sort: "newest",
      },
      copy,
    );
    const highestMsg = formatReviewsLiveStatus(
      {
        hasInteracted: true,
        loading: false,
        reviewsCount: 4,
        pagination: { page: 1, pageSize: 10, totalItems: 4, totalPages: 1 },
        sort: "rating-desc",
      },
      copy,
    );
    const lowestMsg = formatReviewsLiveStatus(
      {
        hasInteracted: true,
        loading: false,
        reviewsCount: 4,
        pagination: { page: 1, pageSize: 10, totalItems: 4, totalPages: 1 },
        sort: "rating-asc",
      },
      copy,
    );

    assert.notEqual(newestMsg, highestMsg);
    assert.notEqual(highestMsg, lowestMsg);
    assert.ok(newestMsg.includes(copy.sortNewest));
    assert.ok(highestMsg.includes(copy.sortHighest));
    assert.ok(lowestMsg.includes(copy.sortLowest));
    assert.doesNotMatch(newestMsg, /\{[a-zA-Z]+\}/);
    assert.doesNotMatch(highestMsg, /\{[a-zA-Z]+\}/);
    assert.doesNotMatch(lowestMsg, /\{[a-zA-Z]+\}/);

    // 6. Multi-page results include range summary, page status, and sort label
    const pagedMsg = formatReviewsLiveStatus(
      {
        hasInteracted: true,
        loading: false,
        reviewsCount: 10,
        pagination: { page: 2, pageSize: 10, totalItems: 25, totalPages: 3 },
        sort: "rating-desc",
      },
      copy,
    );
    const expectedRange = copy.paginationRangeSummary
      .replace("{start}", "11")
      .replace("{end}", "20")
      .replace("{total}", "25");
    const expectedPage = copy.paginationStatus.replace("{page}", "2").replace("{total}", "3");
    assert.ok(pagedMsg.includes(expectedRange));
    assert.ok(pagedMsg.includes(expectedPage));
    assert.ok(pagedMsg.includes(copy.sortHighest));
    assert.doesNotMatch(pagedMsg, /\{[a-zA-Z]+\}/);
  }
});
