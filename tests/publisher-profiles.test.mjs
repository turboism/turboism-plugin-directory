import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  OFFICIAL_PUBLISHER_SLUG,
  aggregatePublisherProfileBySlug,
  aggregatePublisherProfiles,
  buildPublisherProfilePath,
  computePublisherMetrics,
  filterPlugins,
  getDirectoryPublishers,
  getLiveDirectoryListingPlugins,
  getLivePublisherProfile,
  resolvePluginPublisherSlug,
} from "../lib/directory.ts";
import {
  computePublisherMetrics as computePublisherMetricsShared,
  resolvePublisherMetrics,
} from "../lib/publisher-metrics.mjs";
import { buildPublisherJsonLd, serializeJsonLd } from "../lib/seo.ts";
import {
  OWNERSHIP_FORMAT,
  OWNERSHIP_SCHEMA_VERSION,
  RESERVED_ROUTE_SLUGS,
  validatePluginNamespaceAndOwnership,
} from "../lib/submissions/ownership.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function readRepoFile(relPath) {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function makeListingPlugin(overrides = {}) {
  return {
    id: "com.example.demo",
    slug: "demo-plugin",
    name: "Demo Plugin",
    summary: "Demo summary",
    localizations: {},
    trust: "reviewed-third-party",
    author: "Demo Creator",
    license: "MIT",
    repository: "https://github.com/DemoUser/demo-plugin",
    support: "https://github.com/DemoUser/demo-plugin/issues",
    category: "workflow",
    tags: ["automation"],
    latestVersion: "1.0.0",
    channel: "stable",
    recommendedVersion: "1.0.0",
    recommendedChannel: "stable",
    recommendedDownloadUrl: "https://example.com/demo.jar",
    recommendedReleaseUrl: "https://example.com/release",
    frameworkFloor: "0.70.0",
    publishedAt: "2026-12-01T00:00:00Z",
    turboismApi: "[0.70.0,)",
    requiresCubism: false,
    cubismVersions: [],
    platforms: ["windows", "macos"],
    dependencies: [],
    permissions: [],
    releaseUrl: "https://example.com/release",
    downloadUrl: "https://example.com/demo.jar",
    fileName: "demo.jar",
    sha256: "a".repeat(64),
    descriptorSha256: "b".repeat(64),
    size: 1024,
    hotReload: true,
    runtime: "java",
    releases: [],
    verifiedRelease: "1.0.0",
    verifiedAgainst: "0.70.0",
    verifiedOn: "2026-12-01",
    checksum: "a".repeat(64),
    verification: "verified",
    ...overrides,
  };
}

test("RESERVED_ROUTE_SLUGS includes publishers and blocks third-party submission with slug publishers", () => {
  assert.ok(RESERVED_ROUTE_SLUGS.includes("publishers"));

  const result = validatePluginNamespaceAndOwnership({
    pluginId: "com.example.publishers",
    slug: "publishers",
    submitterGithubId: 4242,
    repoId: 9001,
    repositoryUrl: "https://github.com/someone/publishers",
    catalog: { plugins: [] },
    ownership: {
      format: OWNERSHIP_FORMAT,
      schemaVersion: OWNERSHIP_SCHEMA_VERSION,
      claims: {},
    },
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.errors.some((err) => /reserved/i.test(err.message) && err.path === "slug"),
    `Expected reserved route slug error, got: ${JSON.stringify(result.errors)}`,
  );
});

test("aggregatePublisherProfiles groups official and third-party plugins, tracks aliases, excludes hidden plugins, and computes weighted metrics", () => {
  const plugins = [
    makeListingPlugin({
      id: "dev.turboism.plugin.alpha",
      slug: "alpha",
      trust: "official",
      author: "Turboism",
      publishedAt: "2026-12-10T00:00:00Z",
    }),
    makeListingPlugin({
      id: "dev.turboism.plugin.beta",
      slug: "beta",
      trust: "official",
      author: "Turboism",
      publishedAt: "2026-12-05T00:00:00Z",
    }),
    makeListingPlugin({
      id: "local.creator.old",
      slug: "creator-old",
      trust: "reviewed-third-party",
      author: "Old Nickname",
      publishedAt: "2026-11-01T00:00:00Z",
    }),
    makeListingPlugin({
      id: "local.creator.new",
      slug: "creator-new",
      trust: "reviewed-third-party",
      author: "New Display Name",
      publishedAt: "2026-12-20T00:00:00Z",
    }),
    makeListingPlugin({
      id: "local.creator.hidden",
      slug: "creator-hidden",
      trust: "reviewed-third-party",
      author: "Hidden Alias",
      publishedAt: "2026-12-25T00:00:00Z",
    }),
    makeListingPlugin({
      id: "local.ghost.only",
      slug: "ghost-only",
      trust: "reviewed-third-party",
      author: "Ghost Author",
      publishedAt: "2026-12-15T00:00:00Z",
    }),
  ];

  const claims = {
    "local.creator.old": {
      slug: "old",
      ownerGithubId: 100,
      ownerLogin: "aliceCreator",
      repoId: 1,
      repository: "https://github.com/AliceCreator/old",
      claimedAt: "2026-11-01T00:00:00Z",
    },
    "local.creator.new": {
      slug: "new",
      ownerGithubId: 100,
      ownerLogin: "AliceCreator",
      repoId: 2,
      repository: "https://github.com/AliceCreator/new",
      claimedAt: "2026-12-20T00:00:00Z",
    },
    "local.creator.hidden": {
      slug: "hidden",
      ownerGithubId: 100,
      ownerLogin: "AliceCreator",
      repoId: 3,
      repository: "https://github.com/AliceCreator/hidden",
      claimedAt: "2026-12-25T00:00:00Z",
      hidden: true,
    },
    "local.ghost.only": {
      slug: "ghost",
      ownerGithubId: 200,
      ownerLogin: "GhostDev",
      repoId: 4,
      repository: "https://github.com/GhostDev/ghost",
      claimedAt: "2026-12-15T00:00:00Z",
      hidden: true,
    },
  };

  const metricsMap = {
    "dev.turboism.plugin.alpha": { downloads: 120, likes: 15, ratingCount: 0, ratingSum: 0 },
    "dev.turboism.plugin.beta": { downloads: 80, likes: 5, ratingCount: 0, ratingSum: 0 },
    "local.creator.old": { downloads: 100, likes: 10, ratingCount: 1, ratingSum: 4 },
    "local.creator.new": { downloads: 250, likes: 30, ratingCount: 3, ratingSum: 15 },
    "local.creator.hidden": { downloads: 9999, likes: 999, ratingCount: 10, ratingSum: 50 },
  };

  const profiles = aggregatePublisherProfiles(plugins, claims, metricsMap);
  assert.equal(profiles.length, 2, "Hidden-only GhostDev must be excluded");

  const official = profiles.find((p) => p.slug === OFFICIAL_PUBLISHER_SLUG);
  assert.ok(official);
  assert.equal(official.kind, "official");
  assert.equal(official.displayName, "Turboism");
  assert.equal(official.verifiedOwnerLogin, null);
  assert.equal(official.githubUrl, "https://github.com/turboism");
  assert.equal(official.plugins.length, 2);
  assert.equal(official.metrics.totalDownloads, 200);
  assert.equal(official.metrics.totalLikes, 20);
  assert.equal(official.metrics.ratingCount, 0);
  assert.equal(official.metrics.weightedRatingAverage, null);

  const creator = profiles.find((p) => p.slug === "AliceCreator");
  assert.ok(creator, "Case-insensitive ownerLogin should normalize to most recent plugin casing");
  assert.equal(creator.kind, "verified-creator");
  assert.equal(creator.displayName, "New Display Name");
  assert.deepEqual(creator.aliases, ["Old Nickname"]);
  assert.equal(creator.verifiedOwnerLogin, "AliceCreator");
  assert.equal(creator.githubUrl, "https://github.com/AliceCreator");
  assert.deepEqual(
    creator.plugins.map((p) => p.id),
    ["local.creator.new", "local.creator.old"],
  );
  assert.equal(creator.metrics.pluginCount, 2);
  assert.equal(creator.metrics.totalDownloads, 350);
  assert.equal(creator.metrics.totalLikes, 40);
  assert.equal(creator.metrics.ratingCount, 4);
  assert.equal(creator.metrics.weightedRatingAverage, 4.8);
});

test("computePublisherMetrics handles empty/zero metrics safely", () => {
  const zero = computePublisherMetrics([{ id: "a" }, { id: "b" }], {});
  assert.deepEqual(zero, {
    pluginCount: 2,
    totalDownloads: 0,
    totalLikes: 0,
    ratingCount: 0,
    ratingSum: 0,
    weightedRatingAverage: null,
  });
});

test("computePublisherMetrics is re-exported from browser-safe lib/publisher-metrics.mjs and handles fallback, flooring, invalid numbers, and rounding", () => {
  assert.equal(computePublisherMetrics, computePublisherMetricsShared);

  const plugins = [{ id: "p1" }, { id: "p2" }, { id: "p3" }, { id: "p4" }, { id: "p5" }];
  const metricsMap = {
    // Fractional values are floored; valid ratingSum takes precedence over ratingAverage
    p1: { downloads: 12.9, likes: 3.7, ratingCount: 2.8, ratingSum: 9, ratingAverage: 1 },
    // Missing ratingSum falls back to ratingAverage * floored ratingCount (4.25 * 3 = 12.75)
    p2: { downloads: 5.1, likes: 2.2, ratingCount: 3.4, ratingAverage: 4.25 },
    // Non-positive or non-finite ratingSum falls back to ratingAverage * count (4.5 * 2 = 9)
    p3: { downloads: 0, likes: -4, ratingCount: 2, ratingSum: 0, ratingAverage: 4.5 },
    // Non-finite and negative values are ignored safely
    p4: {
      downloads: Number.NaN,
      likes: Number.POSITIVE_INFINITY,
      ratingCount: Number.NEGATIVE_INFINITY,
      ratingSum: Number.POSITIVE_INFINITY,
      ratingAverage: Number.NaN,
    },
    // Positive ratingCount with invalid ratingSum & invalid ratingAverage adds count with 0 sum
    p5: { downloads: -10, likes: 0, ratingCount: 1, ratingSum: -5, ratingAverage: Number.NaN },
  };

  // totalDownloads = 12 + 5 = 17
  // totalLikes = 3 + 2 = 5
  // ratingCount = 2 + 3 + 2 + 1 = 8
  // ratingSum = 9 + 12.75 + 9 + 0 = 30.75
  // weightedRatingAverage = Math.round((30.75 / 8) * 10) / 10 = Math.round(38.4375) / 10 = 3.8
  const expected = {
    pluginCount: 5,
    totalDownloads: 17,
    totalLikes: 5,
    ratingCount: 8,
    ratingSum: 30.75,
    weightedRatingAverage: 3.8,
  };

  assert.deepEqual(computePublisherMetrics(plugins, metricsMap), expected);
  assert.deepEqual(computePublisherMetricsShared(plugins, metricsMap), expected);

  // Verify rounding up on multi-decimal average (14 / 3 = 4.6666... -> 4.7)
  const roundedUp = computePublisherMetricsShared([{ id: "r1" }], {
    r1: { downloads: 1, likes: 1, ratingCount: 3, ratingSum: 14 },
  });
  assert.equal(roundedUp.weightedRatingAverage, 4.7);
});

test("resolvePublisherMetrics falls back to precomputed metrics when no live plugin metrics match and recomputes when any match", () => {
  const plugins = [{ id: "p1" }, { id: "p2" }];
  const fallback = {
    pluginCount: 2,
    totalDownloads: 420,
    totalLikes: 35,
    ratingCount: 4,
    ratingSum: 19,
    weightedRatingAverage: 4.8,
  };

  // Empty, null, or undefined live metrics map returns fallback directly
  assert.strictEqual(resolvePublisherMetrics(plugins, {}, fallback), fallback);
  assert.strictEqual(resolvePublisherMetrics(plugins, null, fallback), fallback);
  assert.strictEqual(resolvePublisherMetrics(plugins, undefined, fallback), fallback);

  // Live metrics only containing unrelated plugin IDs returns fallback directly
  assert.strictEqual(
    resolvePublisherMetrics(
      plugins,
      { "unrelated.plugin": { downloads: 999, likes: 99, ratingCount: 10, ratingSum: 50 } },
      fallback,
    ),
    fallback,
  );

  // Empty plugin list returns fallback directly
  assert.strictEqual(
    resolvePublisherMetrics(
      [],
      { p1: { downloads: 10, likes: 1, ratingCount: 1, ratingSum: 5 } },
      fallback,
    ),
    fallback,
  );

  // When at least one plugin matches in liveMetricsById, recomputes via computePublisherMetrics
  assert.deepEqual(
    resolvePublisherMetrics(
      plugins,
      { p1: { downloads: 10, likes: 3, ratingCount: 2, ratingSum: 9 } },
      fallback,
    ),
    {
      pluginCount: 2,
      totalDownloads: 10,
      totalLikes: 3,
      ratingCount: 2,
      ratingSum: 9,
      weightedRatingAverage: 4.5,
    },
  );

  // Matching entry with zero counts still activates live metrics rather than stale fallback
  assert.deepEqual(
    resolvePublisherMetrics(
      plugins,
      { p2: { downloads: 0, likes: 0, ratingCount: 0, ratingSum: 0 } },
      fallback,
    ),
    {
      pluginCount: 2,
      totalDownloads: 0,
      totalLikes: 0,
      ratingCount: 0,
      ratingSum: 0,
      weightedRatingAverage: null,
    },
  );
});

test("bundled directory exposes publisherSlug/verifiedOwnerLogin, live lookup is case-insensitive, and sitemap includes active publishers", async () => {
  const listings = await getLiveDirectoryListingPlugins();
  assert.ok(listings.length > 0);

  const officialListing = listings.find((p) => p.trust === "official");
  assert.ok(officialListing);
  assert.equal(officialListing.publisherSlug, OFFICIAL_PUBLISHER_SLUG);
  assert.equal(officialListing.verifiedOwnerLogin, undefined);
  assert.equal(Object.hasOwn(officialListing, "releases"), false);

  const thirdPartyListing = listings.find((p) => p.trust !== "official");
  assert.ok(thirdPartyListing);
  assert.equal(thirdPartyListing.publisherSlug, "Murasamesamauwu");
  assert.equal(thirdPartyListing.verifiedOwnerLogin, "Murasamesamauwu");
  assert.equal(resolvePluginPublisherSlug(thirdPartyListing, "Murasamesamauwu"), "Murasamesamauwu");
  assert.equal(buildPublisherProfilePath("Murasamesamauwu"), "/publishers/Murasamesamauwu");

  const bundledPublishers = getDirectoryPublishers();
  assert.ok(bundledPublishers.some((p) => p.slug === "turboism"));
  assert.ok(bundledPublishers.some((p) => p.slug === "Murasamesamauwu"));

  const officialLive = await getLivePublisherProfile("TURBOISM");
  assert.ok(officialLive);
  assert.equal(officialLive.profile.slug, "turboism");

  const creatorLive = await getLivePublisherProfile("murasamesamauwu");
  assert.ok(creatorLive);
  assert.equal(creatorLive.profile.slug, "Murasamesamauwu");
  assert.ok(creatorLive.profile.plugins.length >= 2);

  const missing = await getLivePublisherProfile("nonexistent-publisher-slug-xyz");
  assert.equal(missing, null);

  const sitemapSource = readRepoFile("app/sitemap.ts");
  assert.match(sitemapSource, /getDirectoryPublishers/);
  assert.match(
    sitemapSource,
    /\$\{BASE_URL\}\/publishers\/\$\{encodeURIComponent\(publisher\.slug\)\}/,
  );
});

test("filterPlugins supports legacy ?author= display names as well as canonical publisher slugs", async () => {
  const listings = await getLiveDirectoryListingPlugins();

  const byDisplayName = filterPlugins(listings, "", null, null, "en", "HoshimiMuyu（星见Muyu）");
  const byOwnerSlug = filterPlugins(listings, "", null, null, "en", "murasamesamauwu");
  assert.ok(byDisplayName.length >= 2);
  assert.deepEqual(
    byOwnerSlug.map((p) => p.id),
    byDisplayName.map((p) => p.id),
  );

  const byOfficialSlug = filterPlugins(listings, "", null, null, "en", "turboism");
  assert.ok(byOfficialSlug.length > 0);
  assert.ok(byOfficialSlug.every((p) => p.trust === "official"));
});

test("buildPublisherJsonLd produces ProfilePage + Organization/Person JSON-LD and page route uses serializeJsonLd", () => {
  const officialLd = buildPublisherJsonLd({
    displayName: "Turboism",
    description: "Official plugins",
    canonicalPath: "/plugins/publishers/turboism",
    kind: "official",
    githubUrl: "https://github.com/turboism",
  });
  assert.equal(officialLd["@type"], "ProfilePage");
  assert.equal(officialLd.mainEntity["@type"], "Organization");
  assert.deepEqual(officialLd.mainEntity.sameAs, ["https://github.com/turboism"]);

  const creatorLd = buildPublisherJsonLd({
    displayName: "Creator </script>",
    description: "Verified creator",
    canonicalPath: "/plugins/publishers/AliceCreator",
    kind: "verified-creator",
    githubUrl: "https://github.com/AliceCreator",
    verifiedOwnerLogin: "AliceCreator",
    aliases: ["Old Name"],
  });
  assert.equal(creatorLd["@type"], "ProfilePage");
  assert.equal(creatorLd.mainEntity["@type"], "Person");
  assert.deepEqual(creatorLd.mainEntity.alternateName, ["@AliceCreator", "Old Name"]);

  const serialized = serializeJsonLd(creatorLd);
  assert.equal(serialized.includes("<"), false);
  assert.deepEqual(JSON.parse(serialized), creatorLd);

  const routeSource = readRepoFile("app/publishers/[slug]/page.tsx");
  assert.match(routeSource, /serializeJsonLd\(\s*buildPublisherJsonLd\(/);
  assert.doesNotMatch(routeSource, /JSON\.stringify\(\s*buildPublisherJsonLd/);
});

test("publisher-profile i18n defines all 4 locales and PublisherProfileView respects landmark rules", () => {
  const i18nSource = readRepoFile("lib/i18n/publisher-profile.ts");
  for (const locale of ["ko", "en", "zh", "ja"]) {
    assert.match(i18nSource, new RegExp(`^\\s*${locale}:\\s*\\{`, "m"));
  }
  assert.equal(
    [...i18nSource.matchAll(/backToPublisherProfile:\s*"[^"]+"/g)].length,
    4,
    "Expected backToPublisherProfile copy for all 4 locales",
  );

  const viewSource = readRepoFile("components/publisher-profile-view.tsx");
  assert.equal([...viewSource.matchAll(/<main\b/g)].length, 0);
  assert.equal([...viewSource.matchAll(/<h1\b/g)].length, 1);
  assert.match(
    viewSource,
    /currentPublisherSlug=\{profile\.slug\}/,
    "PublisherProfileView must pass currentPublisherSlug={profile.slug} to DirectoryBrowser",
  );

  const browserSource = readRepoFile("components/directory-browser.tsx");
  assert.match(
    browserSource,
    /buildPluginDetailHref\(\s*plugin\.routePath \?\? `\/\$\{plugin\.slug\}`,\s*currentDirectoryQuery,\s*returnBasePath,\s*\)/,
    "DirectoryBrowser must pass returnBasePath to buildPluginDetailHref",
  );
  assert.match(
    browserSource,
    /currentPublisherSlug=\{normalizedCurrentPublisherSlug\}/,
    "DirectoryBrowser must pass normalizedCurrentPublisherSlug to PluginCard",
  );
});

test("aggregatePublisherProfileBySlug matches aggregatePublisherProfiles exactly and only parses target publisher timestamps", () => {
  const plugins = [
    makeListingPlugin({
      id: "dev.turboism.plugin.b",
      slug: "official-b",
      trust: "official",
      author: "Turboism",
      publishedAt: "2026-12-10T00:00:00Z",
    }),
    makeListingPlugin({
      id: "dev.turboism.plugin.a",
      slug: "official-a",
      trust: "official",
      author: "Turboism",
      publishedAt: "2026-12-10T00:00:00Z",
    }),
    makeListingPlugin({
      id: "local.alice.old",
      slug: "alice-old",
      trust: "reviewed-third-party",
      author: "Alice Legacy",
      publishedAt: "2026-11-01T00:00:00Z",
    }),
    makeListingPlugin({
      id: "local.alice.new",
      slug: "alice-new",
      trust: "reviewed-third-party",
      author: "Alice Studio",
      publishedAt: "2026-12-20T00:00:00Z",
    }),
    makeListingPlugin({
      id: "local.alice.hidden",
      slug: "alice-hidden",
      trust: "reviewed-third-party",
      author: "Hidden Alias",
      publishedAt: "2026-12-25T00:00:00Z",
    }),
    makeListingPlugin({
      id: "local.ghost.only",
      slug: "ghost-only",
      trust: "reviewed-third-party",
      author: "Ghost",
      publishedAt: "2026-12-15T00:00:00Z",
    }),
    ...Array.from({ length: 40 }, (_, i) =>
      makeListingPlugin({
        id: `local.other.p${i}`,
        slug: `other-p${i}`,
        trust: "reviewed-third-party",
        author: `Other ${i % 10}`,
        publishedAt: `2026-10-${String((i % 28) + 1).padStart(2, "0")}T00:00:00Z`,
      }),
    ),
  ];

  const claims = {
    "local.alice.old": {
      slug: "old",
      ownerGithubId: 100,
      ownerLogin: "alicecreator",
      repoId: 1,
      repository: "https://github.com/AliceCreator/old",
      claimedAt: "2026-11-01T00:00:00Z",
    },
    "local.alice.new": {
      slug: "new",
      ownerGithubId: 100,
      ownerLogin: "AliceCreator",
      repoId: 2,
      repository: "https://github.com/AliceCreator/new",
      claimedAt: "2026-12-20T00:00:00Z",
    },
    "local.alice.hidden": {
      slug: "hidden",
      ownerGithubId: 100,
      ownerLogin: "AliceCreator",
      repoId: 3,
      repository: "https://github.com/AliceCreator/hidden",
      claimedAt: "2026-12-25T00:00:00Z",
      hidden: true,
    },
    "local.ghost.only": {
      slug: "ghost",
      ownerGithubId: 200,
      ownerLogin: "GhostDev",
      repoId: 4,
      repository: "https://github.com/GhostDev/ghost",
      claimedAt: "2026-12-15T00:00:00Z",
      hidden: true,
    },
  };
  for (let i = 0; i < 40; i += 1) {
    claims[`local.other.p${i}`] = {
      slug: `p${i}`,
      ownerGithubId: 300 + (i % 10),
      ownerLogin: `OtherOwner${i % 10}`,
      repoId: 100 + i,
      repository: `https://github.com/OtherOwner${i % 10}/p${i}`,
      claimedAt: "2026-10-01T00:00:00Z",
    };
  }

  const metricsMap = {
    "dev.turboism.plugin.a": { downloads: 10, likes: 2, ratingCount: 1, ratingSum: 5 },
    "dev.turboism.plugin.b": { downloads: 20, likes: 4, ratingCount: 1, ratingSum: 4 },
    "local.alice.old": { downloads: 50, likes: 5, ratingCount: 2, ratingSum: 8 },
    "local.alice.new": { downloads: 150, likes: 15, ratingCount: 2, ratingSum: 10 },
  };

  const allProfiles = aggregatePublisherProfiles(plugins, claims, metricsMap);
  const expectedOfficial = allProfiles.find((p) => p.slug === OFFICIAL_PUBLISHER_SLUG);
  const expectedAlice = allProfiles.find((p) => p.slug === "AliceCreator");
  assert.ok(expectedOfficial);
  assert.ok(expectedAlice);

  // Case-insensitive lookup and exact equivalence for official + multi-alias creator + hidden-only
  assert.deepEqual(
    aggregatePublisherProfileBySlug("TURBOISM", plugins, claims, metricsMap),
    expectedOfficial,
  );
  assert.deepEqual(
    aggregatePublisherProfileBySlug("  alicecreator ", plugins, claims, metricsMap),
    expectedAlice,
  );
  assert.equal(aggregatePublisherProfileBySlug("ghostdev", plugins, claims, metricsMap), null);
  assert.equal(aggregatePublisherProfileBySlug("   ", plugins, claims, metricsMap), null);

  // Tie-break by id ASC when publishedAt matches
  assert.deepEqual(
    expectedOfficial.plugins.map((p) => p.id),
    ["dev.turboism.plugin.a", "dev.turboism.plugin.b"],
  );

  // Date.parse must be called once per matched target plugin (2 for AliceCreator), not for all 46 plugins.
  const originalDateParse = Date.parse;
  let parseCalls = 0;
  Date.parse = (...args) => {
    parseCalls += 1;
    return originalDateParse(...args);
  };
  try {
    const targeted = aggregatePublisherProfileBySlug("alicecreator", plugins, claims, metricsMap);
    assert.deepEqual(targeted, expectedAlice);
    assert.equal(parseCalls, 2);
  } finally {
    Date.parse = originalDateParse;
  }
});
