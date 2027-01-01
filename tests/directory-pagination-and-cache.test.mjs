import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  DIRECTORY_PAGE_SIZE,
  applyLocalVisibilityOverride,
  buildDirectoryPagePayload,
  collectAvailableCubismVersions,
  collectCategoryCounts,
  collectCubismMinorCounts,
  collectFacetTagCounts,
  filterPlugins,
  getLiveDirectoryListingPlugins,
  getLiveDirectoryPage,
  handleGetDirectoryPage,
  invalidateLiveDirectorySnapshotCache,
  invalidateLiveOwnershipCache,
  normalizeDirectoryPageQuery,
  paginateDirectoryItems,
  resetLiveDirectorySnapshotCacheForTest,
  resetLiveOwnershipStateForTest,
  resolvePluginPublisherSlug,
  sortPlugins,
} from "../lib/directory.ts";
import { SYSTEM_PERMISSION_NAMESPACES } from "../lib/permissions/taxonomy.mjs";
import { handleGetPluginMetrics, handleTogglePluginLike } from "../lib/metrics/http.mjs";
import {
  loadPluginMetricsMap,
  recordPluginDownload,
  resetMemoryMetricsForTest,
  resetNeonMetricsCacheForTest,
} from "../lib/storage/neon-store.mjs";
import { deployPair, makeCatalog, makePlugin, makeRelease } from "./catalog-v2/fixtures.mjs";

function makeTempDir() {
  return mkdtempSync(path.join(tmpdir(), "directory-pagination-cache-"));
}

function makeLargeTestCatalog(count) {
  const categories = ["workflow", "modeling", "integration", "development"];
  const tagsPool = ["automation", "live2d", "mcp", "backup", "python", "batch", "export"];
  const plugins = [];
  for (let i = 0; i < count; i += 1) {
    const idx = String(i + 1).padStart(3, "0");
    const isOfficial = i % 5 === 0;
    const category = categories[i % categories.length];
    const tags = [tagsPool[i % tagsPool.length], tagsPool[(i + 2) % tagsPool.length]];
    const day = String((i % 28) + 1).padStart(2, "0");
    const month = String((Math.floor(i / 28) % 12) + 1).padStart(2, "0");
    plugins.push(
      makePlugin({
        id: isOfficial ? `dev.turboism.plugin.p${idx}` : `dev.creator.plugin.p${idx}`,
        slug: `plugin-${idx}`,
        name: `Plugin ${idx}`,
        summary: `Summary for plugin ${idx} supporting Live2D workflow automation.`,
        localizations: {
          "zh-Hans": {
            name: `插件 ${idx}`,
            summary: `支持 Live2D 工作流自动化的插件 ${idx}`,
          },
          ko: {
            name: `플러그인 ${idx}`,
            summary: `Live2D 워크플로 자동화 플러그인 ${idx}`,
          },
        },
        trust: isOfficial ? "official" : "reviewed-third-party",
        author: isOfficial ? "Turboism" : `Creator ${(i % 4) + 1}`,
        license: i % 2 === 0 ? "MIT" : "Apache-2.0",
        releases: [
          makeRelease({
            version: "1.0.0",
            publishedAt: `2026-${month}-${day}T00:00:00Z`,
            category,
            tags,
            turboismApi: "[0.67.0,1.0.0)",
            requiresCubism: i % 4 !== 0,
            cubismVersions: i % 4 !== 0 ? ["5.3.00", "5.3.04"] : [],
          }),
        ],
      }),
    );
  }
  return makeCatalog({ catalogVersion: 10, plugins });
}

test("getLiveDirectoryListingPlugins hits projection cache on repeated calls and invalidates on snapshot, ownership, visibility, and test resets", async () => {
  const dir = makeTempDir();
  resetLiveOwnershipStateForTest();
  resetLiveDirectorySnapshotCacheForTest();
  resetMemoryMetricsForTest();
  try {
    const catalog = makeLargeTestCatalog(6);
    deployPair(dir, {
      catalog,
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const ownershipFile = path.join(dir, "ownership.json");
    writeFileSync(
      ownershipFile,
      JSON.stringify({
        format: "turboism.plugin.ownership",
        schemaVersion: 1,
        claims: {
          "dev.creator.plugin.p002": {
            slug: "plugin-002",
            ownerGithubId: 1002,
            ownerLogin: "alice-dev",
            repoId: 2002,
            repository: "https://github.com/alice-dev/plugin-002",
            claimedAt: "2026-01-01T00:00:00Z",
          },
        },
      }),
    );
    const storage = {
      dir,
      trustedKeysFile: path.join(dir, "trusted-keys.json"),
      ownershipFile,
      env: {},
    };

    const first = await getLiveDirectoryListingPlugins(storage);
    const second = await getLiveDirectoryListingPlugins(storage);
    assert.strictEqual(first, second, "Repeated calls with unchanged inputs must hit cache");
    assert.equal(first.length, 6);

    // Invalidating snapshot cache must recompute projection.
    invalidateLiveDirectorySnapshotCache();
    const afterSnapshotInvalidate = await getLiveDirectoryListingPlugins(storage);
    assert.notStrictEqual(afterSnapshotInvalidate, first);
    assert.equal(afterSnapshotInvalidate.length, 6);

    // Subsequent call hits cache again.
    assert.strictEqual(await getLiveDirectoryListingPlugins(storage), afterSnapshotInvalidate);

    // Invalidating ownership cache must recompute projection.
    invalidateLiveOwnershipCache();
    const afterOwnershipInvalidate = await getLiveDirectoryListingPlugins(storage);
    assert.notStrictEqual(afterOwnershipInvalidate, afterSnapshotInvalidate);

    // Local visibility override immediately invalidates and hides the target plugin.
    applyLocalVisibilityOverride("dev.creator.plugin.p002", true);
    const afterHide = await getLiveDirectoryListingPlugins(storage);
    assert.equal(afterHide.length, 5);
    assert.ok(!afterHide.some((plugin) => plugin.id === "dev.creator.plugin.p002"));

    // Subsequent call with active override still hits projection cache.
    assert.strictEqual(await getLiveDirectoryListingPlugins(storage), afterHide);

    // Resetting test ownership state restores hidden plugin and invalidates cache.
    resetLiveOwnershipStateForTest();
    const afterReset = await getLiveDirectoryListingPlugins(storage);
    assert.equal(afterReset.length, 6);
    assert.ok(afterReset.some((plugin) => plugin.id === "dev.creator.plugin.p002"));
  } finally {
    resetLiveOwnershipStateForTest();
    resetLiveDirectorySnapshotCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("app/page.tsx and lib/metrics/http.mjs use readonly metrics reads and preserve ISR revalidate=60", async () => {
  const pageSource = readFileSync(path.join(process.cwd(), "app", "page.tsx"), "utf8");
  assert.match(pageSource, /export const revalidate = 60;/);
  assert.match(pageSource, /\bgetLiveDirectoryPage\b/);
  assert.doesNotMatch(pageSource, /\bsearchParams\b/);
  assert.doesNotMatch(pageSource, /\bgetLiveDirectoryListingPlugins\b/);

  const metricsHttpSource = readFileSync(
    path.join(process.cwd(), "lib", "metrics", "http.mjs"),
    "utf8",
  );
  assert.match(
    metricsHttpSource,
    /loadPluginMetricsMap\(\{\s*env,\s*sqlImpl,\s*readonly:\s*true\s*\}\)/,
  );

  // Verify loadPluginMetricsMap({ readonly: true }) returns frozen cached map without cloning.
  resetMemoryMetricsForTest();
  resetNeonMetricsCacheForTest();
  await recordPluginDownload({ pluginId: "dev.turboism.plugin.alpha", env: {} });
  const readonlyMetrics = await loadPluginMetricsMap({ env: {}, readonly: true });
  assert.equal(Object.isFrozen(readonlyMetrics), true);
  assert.equal(Object.isFrozen(readonlyMetrics["dev.turboism.plugin.alpha"]), true);

  // Verify handleGetPluginMetrics returns the metrics cleanly with readonly read.
  const response = await handleGetPluginMetrics(
    new Request("https://plugin.turboism.dev/api/v2/metrics"),
    { env: {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.metrics["dev.turboism.plugin.alpha"].downloads, 1);
  resetMemoryMetricsForTest();
});

test("handleGetDirectoryPage supports pagination, full filter/sort parity, metrics slicing, facets, and safe Cache-Control headers", async () => {
  const dir = makeTempDir();
  resetLiveOwnershipStateForTest();
  resetLiveDirectorySnapshotCacheForTest();
  resetMemoryMetricsForTest();
  try {
    const catalog = makeLargeTestCatalog(30);
    deployPair(dir, {
      catalog,
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const storage = {
      dir,
      trustedKeysFile: path.join(dir, "trusted-keys.json"),
      ownershipFile: path.join(dir, "ownership.json"),
      env: {},
    };

    // Seed downloads and likes for a few plugins.
    await recordPluginDownload({ pluginId: "dev.creator.plugin.p002", env: {} });
    await recordPluginDownload({ pluginId: "dev.creator.plugin.p002", env: {} });
    await recordPluginDownload({ pluginId: "dev.creator.plugin.p003", env: {} });

    const clientId = "test-client-pagination-01";
    const likeRes = await handleTogglePluginLike(
      new Request("https://plugin.turboism.dev/api/v2/metrics/like", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Turboism-Client-Id": clientId,
        },
        body: JSON.stringify({ pluginId: "dev.creator.plugin.p002" }),
      }),
      { env: {} },
    );
    assert.equal(likeRes.status, 200);

    // 1. Default page 1 anonymous request
    const page1Res = await handleGetDirectoryPage(
      new Request("https://plugin.turboism.dev/api/directory"),
      storage,
    );
    assert.equal(page1Res.status, 200);
    assert.equal(
      page1Res.headers.get("cache-control"),
      "public, s-maxage=30, stale-while-revalidate=60",
    );
    const page1 = await page1Res.json();
    assert.equal(page1.items.length, DIRECTORY_PAGE_SIZE);
    assert.equal(page1.pagination.page, 1);
    assert.equal(page1.pagination.totalItems, 30);
    assert.equal(page1.pagination.totalPages, 3);
    assert.equal(page1.facets.allCategoriesCount, 30);
    assert.equal(page1.facets.totalCatalogCount, 30);
    // Metrics map must only contain keys belonging to the returned page items.
    const page1Ids = new Set(page1.items.map((p) => p.id));
    for (const metricId of Object.keys(page1.metrics)) {
      assert.ok(page1Ids.has(metricId), `Unexpected metric key ${metricId} outside current page`);
    }

    // 2. Page 2 and out-of-range page clamping
    const page2Res = await handleGetDirectoryPage(
      new Request("https://plugin.turboism.dev/api/directory?page=2"),
      storage,
    );
    const page2 = await page2Res.json();
    assert.equal(page2.pagination.page, 2);
    assert.equal(page2.items.length, DIRECTORY_PAGE_SIZE);
    assert.notEqual(page2.items[0].id, page1.items[0].id);

    const clampedRes = await handleGetDirectoryPage(
      new Request("https://plugin.turboism.dev/api/directory?page=999"),
      storage,
    );
    const clamped = await clampedRes.json();
    assert.equal(clamped.pagination.page, 3);
    assert.equal(clamped.items.length, 6);

    // 3. Combined filters + sort parity with lib/directory-view.mjs
    const allListings = await getLiveDirectoryListingPlugins(storage);
    const allMetrics = await loadPluginMetricsMap({ env: {}, readonly: true });
    const expectedFiltered = filterPlugins(
      allListings,
      "플러그인",
      ["automation"],
      "workflow",
      "ko",
      null,
      "MIT",
      null,
      "java",
      { selectedCubism: "5.3", turboismApi: "0.67.0" },
    );
    const expectedSorted = sortPlugins(expectedFiltered, "downloads-desc", {
      metricsById: allMetrics,
      locale: "ko",
    });
    const expectedPage = paginateDirectoryItems(expectedSorted, 1, DIRECTORY_PAGE_SIZE);

    const filteredRes = await handleGetDirectoryPage(
      new Request(
        "https://plugin.turboism.dev/api/directory?q=%ED%94%8C%EB%9F%AC%EA%B7%B8%EC%9D%B8&tag=automation&category=workflow&locale=ko&license=MIT&runtime=java&cubism=5.3&turboismApi=0.67.0&sort=downloads-desc",
      ),
      storage,
    );
    const filteredBody = await filteredRes.json();
    assert.deepEqual(
      filteredBody.items.map((p) => p.id),
      expectedPage.items.map((p) => p.id),
    );
    assert.equal(filteredBody.pagination.totalItems, expectedPage.totalItems);

    // 4. Sort by downloads-desc surfaces p002 first
    const downloadsRes = await handleGetDirectoryPage(
      new Request("https://plugin.turboism.dev/api/directory?sort=downloads-desc"),
      storage,
    );
    const downloadsBody = await downloadsRes.json();
    assert.equal(downloadsBody.items[0].id, "dev.creator.plugin.p002");
    assert.equal(downloadsBody.metrics["dev.creator.plugin.p002"].downloads, 2);

    // 5. liked=1 filters by caller identity and must NEVER be publicly cached
    const likedRes = await handleGetDirectoryPage(
      new Request("https://plugin.turboism.dev/api/directory?liked=1", {
        headers: { "X-Turboism-Client-Id": clientId },
      }),
      storage,
    );
    assert.equal(likedRes.status, 200);
    assert.equal(likedRes.headers.get("cache-control"), "private, no-store");
    assert.match(likedRes.headers.get("vary") ?? "", /Cookie/);
    const likedBody = await likedRes.json();
    assert.deepEqual(
      likedBody.items.map((p) => p.id),
      ["dev.creator.plugin.p002"],
    );
    assert.equal(likedBody.pagination.totalItems, 1);

    // 6. getLiveDirectoryPage default matches page 1
    const directPage = await getLiveDirectoryPage({}, storage);
    assert.deepEqual(
      directPage.items.map((p) => p.id),
      page1.items.map((p) => p.id),
    );
  } finally {
    resetLiveOwnershipStateForTest();
    resetLiveDirectorySnapshotCacheForTest();
    resetMemoryMetricsForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildDirectoryPagePayload keeps page-1 RSC payload constant across 47, 500, and 1,000 plugins", async () => {
  const realListings = await getLiveDirectoryListingPlugins({ env: {} });
  assert.ok(realListings.length > 0);

  const scaleListings = (targetCount) => {
    const out = [];
    for (let i = 0; i < targetCount; i += 1) {
      const base = realListings[i % realListings.length];
      out.push({
        ...base,
        id: i < realListings.length ? base.id : `${base.id}.scale${i}`,
        slug: i < realListings.length ? base.slug : `${base.slug}-scale-${i}`,
        publishedAt: i < realListings.length ? base.publishedAt : "2020-01-01T00:00:00.000Z",
      });
    }
    return out;
  };

  const list47 = scaleListings(47);
  const list500 = scaleListings(500);
  const list1000 = scaleListings(1000);
  const payload47 = buildDirectoryPagePayload(list47);
  const payload500 = buildDirectoryPagePayload(list500);
  const payload1000 = buildDirectoryPagePayload(list1000);

  const bytes47 = Buffer.byteLength(JSON.stringify(payload47), "utf8");
  const bytes500 = Buffer.byteLength(JSON.stringify(payload500), "utf8");
  const bytes1000 = Buffer.byteLength(JSON.stringify(payload1000), "utf8");
  const fullBytes1000 = Buffer.byteLength(JSON.stringify(list1000), "utf8");

  assert.equal(payload47.items.length, DIRECTORY_PAGE_SIZE);
  assert.equal(payload500.items.length, DIRECTORY_PAGE_SIZE);
  assert.equal(payload1000.items.length, DIRECTORY_PAGE_SIZE);
  assert.equal(payload1000.pagination.totalItems, 1000);
  // Payload size at N=1,000 must stay within 10% of N=47 (constant O(1) page size) and >20x smaller than full catalog.
  assert.ok(
    bytes1000 <= bytes47 * 1.1,
    `Expected constant payload size across scale (N=47: ${bytes47} B, N=500: ${bytes500} B, N=1000: ${bytes1000} B)`,
  );
  assert.ok(
    bytes1000 * 20 < fullBytes1000,
    `Expected >20x payload reduction at N=1000 (sliced=${bytes1000} B, full=${fullBytes1000} B)`,
  );
});

function buildReferenceDirectoryPagePayload(allPlugins, metricsMap, queryInput, options = {}) {
  const query = normalizeDirectoryPageQuery(queryInput);
  const pageSize = options.pageSize ?? DIRECTORY_PAGE_SIZE;

  const categoryBasePlugins = filterPlugins(
    allPlugins,
    query.q,
    query.tags,
    null,
    query.locale,
    query.author,
    query.license,
    query.trust,
    query.runtime,
    {
      cubismVersion: query.cubismVersion,
      selectedCubism: query.cubism,
      turboismApi: query.turboismApi,
      likedOnly: query.likedOnly,
      likedIds: options.likedIds ?? null,
      permissionAccess: query.access,
      permissionNamespaces: query.perms,
    },
  );
  const filteredPlugins = query.category
    ? categoryBasePlugins.filter((plugin) => plugin.category === query.category)
    : categoryBasePlugins;
  const permissionAccessBasePlugins = filterPlugins(
    allPlugins,
    query.q,
    query.tags,
    query.category,
    query.locale,
    query.author,
    query.license,
    query.trust,
    query.runtime,
    {
      cubismVersion: query.cubismVersion,
      selectedCubism: query.cubism,
      turboismApi: query.turboismApi,
      likedOnly: query.likedOnly,
      likedIds: options.likedIds ?? null,
    },
  );

  let editorOnly = 0;
  let system = 0;
  for (const plugin of permissionAccessBasePlugins) {
    if (plugin.permissionSummary?.hasSystemAccess) system += 1;
    else editorOnly += 1;
  }

  const permissionNamespaceBasePool =
    query.perms.length > 0
      ? filteredPlugins
      : query.access === "editor-only"
        ? []
        : permissionAccessBasePlugins;
  const permissionNamespaceCounts = SYSTEM_PERMISSION_NAMESPACES.map((namespace) => {
    let count = 0;
    for (const plugin of permissionNamespaceBasePool) {
      if (plugin.permissionSummary?.systemNamespaces?.includes(namespace)) {
        count += 1;
      }
    }
    return { namespace, count };
  });

  const sortedPlugins = sortPlugins(filteredPlugins, query.sort, {
    metricsById: metricsMap,
    locale: query.locale,
  });
  const { items, ...pagination } = paginateDirectoryItems(sortedPlugins, query.page, pageSize);

  let resolvedAuthorPublisherSlug = null;
  if (query.author) {
    const authorMatches = filterPlugins(allPlugins, "", null, null, query.locale, query.author);
    const slugs = new Set();
    for (const plugin of authorMatches) {
      const slug =
        plugin.publisherSlug ??
        resolvePluginPublisherSlug(plugin, plugin.verifiedOwnerLogin ?? null);
      if (slug) slugs.add(slug);
    }
    resolvedAuthorPublisherSlug = slugs.size === 1 ? ([...slugs][0] ?? null) : null;
  }

  return {
    items,
    pagination,
    facets: {
      allCategoriesCount: categoryBasePlugins.length,
      categoryCounts: collectCategoryCounts(categoryBasePlugins),
      tagCounts: collectFacetTagCounts(allPlugins, filteredPlugins, query.tags),
      cubismMinorCounts: collectCubismMinorCounts(allPlugins),
      availableCubismVersions: collectAvailableCubismVersions(allPlugins),
      permissionAccessCounts: {
        all: permissionAccessBasePlugins.length,
        editorOnly,
        system,
      },
      permissionNamespaceCounts,
      resolvedAuthorPublisherSlug,
      totalCatalogCount: allPlugins.length,
    },
  };
}

test("buildDirectoryPagePayload matches reference semantics across default, category, permission, author, liked, and edge-case queries", async () => {
  const baseListings = await getLiveDirectoryListingPlugins({ env: {} });
  assert.ok(baseListings.length >= 10);

  // Inject synthetic edge-case entries with duplicate and unregistered systemNamespaces
  // to verify per-plugin deduplication and unknown namespace filtering in single-pass aggregation.
  const customListings = [
    ...baseListings,
    {
      ...baseListings[0],
      id: "dev.creator.plugin.edge-perm-dup",
      slug: "edge-perm-dup",
      category: "workflow",
      author: "Edge Creator",
      publisherSlug: "edge-creator",
      permissionSummary: {
        total: 3,
        hasSystemAccess: true,
        systemCount: 3,
        systemNamespaces: ["file", "file", "unregistered-ns", "network"],
      },
      compatibility: [
        {
          turboismApi: "[0.67.0,1.0.0)",
          requiresCubism: true,
          cubismVersions: ["6.1.00"],
        },
      ],
    },
  ];

  const staticFacets = {
    cubismMinorCounts: collectCubismMinorCounts(customListings),
    availableCubismVersions: collectAvailableCubismVersions(customListings),
  };
  const likedIds = new Set([
    customListings[0].id,
    customListings[1].id,
    "dev.creator.plugin.edge-perm-dup",
  ]);

  const queryCases = [
    { name: "default unfiltered", query: {} },
    { name: "whitespace-only search", query: { q: "   " } },
    { name: "category only", query: { category: "workflow" } },
    { name: "access=editor-only", query: { access: "editor-only" } },
    { name: "access=system", query: { access: "system" } },
    { name: "perm single", query: { perm: ["file"] } },
    { name: "access+perm combined", query: { access: "system", perm: ["file", "network"] } },
    { name: "category+access combined", query: { category: "workflow", access: "system" } },
    { name: "author only (official)", query: { author: "Turboism" } },
    { name: "author only (custom)", query: { author: "Edge Creator" } },
    { name: "author+category combined", query: { author: "Turboism", category: "workflow" } },
    { name: "author+perm combined", query: { author: "Edge Creator", perm: ["file"] } },
    { name: "likedOnly", query: { liked: "1" } },
    {
      name: "likedOnly+category+access",
      query: { liked: "1", category: "workflow", access: "system" },
    },
  ];

  for (const { name, query } of queryCases) {
    const expected = buildReferenceDirectoryPagePayload(customListings, {}, query, { likedIds });
    const actualWithCache = buildDirectoryPagePayload(customListings, {}, query, {
      likedIds,
      staticFacets,
    });
    const actualWithoutCache = buildDirectoryPagePayload(customListings, {}, query, { likedIds });

    for (const [label, actual] of [
      ["with staticFacets", actualWithCache],
      ["without staticFacets fallback", actualWithoutCache],
    ]) {
      assert.deepEqual(
        actual.items.map((p) => p.id),
        expected.items.map((p) => p.id),
        `${name} (${label}): items mismatch`,
      );
      assert.deepEqual(
        actual.pagination,
        expected.pagination,
        `${name} (${label}): pagination mismatch`,
      );
      assert.deepEqual(actual.facets, expected.facets, `${name} (${label}): facets mismatch`);
    }
  }

  // Verify the edge-case plugin counted "file" once (despite duplicate) and ignored "unregistered-ns".
  const edgeOnlyPayload = buildDirectoryPagePayload(
    customListings,
    {},
    { author: "Edge Creator" },
    { staticFacets },
  );
  assert.deepEqual(edgeOnlyPayload.facets.permissionNamespaceCounts, [
    { namespace: "file", count: 1 },
    { namespace: "network", count: 1 },
    { namespace: "process", count: 0 },
    { namespace: "host", count: 0 },
  ]);
  assert.equal(edgeOnlyPayload.facets.resolvedAuthorPublisherSlug, "edge-creator");
  assert.ok(edgeOnlyPayload.facets.availableCubismVersions.includes("6.1.00"));
});

test("getLiveDirectoryPage caches static Cubism facets, prevents mutation pollution, and recomputes on invalidation", async () => {
  const dir = makeTempDir();
  resetLiveOwnershipStateForTest();
  resetLiveDirectorySnapshotCacheForTest();
  resetMemoryMetricsForTest();
  try {
    const makeVersionedCatalog = (extraVersion) =>
      makeCatalog({
        catalogVersion: 20,
        plugins: [
          makePlugin({
            id: "dev.turboism.plugin.alpha",
            slug: "alpha",
            name: "Alpha",
            trust: "official",
            author: "Turboism",
            releases: [
              makeRelease({
                version: "1.0.0",
                category: "workflow",
                requiresCubism: true,
                cubismVersions: ["5.3.00", "5.3.04"],
              }),
            ],
          }),
          makePlugin({
            id: "dev.creator.plugin.beta",
            slug: "beta",
            name: "Beta",
            trust: "reviewed-third-party",
            author: "Beta Creator",
            releases: [
              makeRelease({
                version: "1.0.0",
                category: "modeling",
                requiresCubism: true,
                cubismVersions: [extraVersion],
              }),
            ],
          }),
        ],
      });

    deployPair(dir, {
      catalog: makeVersionedCatalog("5.2.01"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const ownershipFile = path.join(dir, "ownership.json");
    const betaClaim = {
      slug: "beta",
      ownerGithubId: 2001,
      ownerLogin: "beta-creator",
      repoId: 3001,
      repository: "https://github.com/beta-creator/beta",
      claimedAt: "2026-01-01T00:00:00Z",
    };
    writeFileSync(
      ownershipFile,
      JSON.stringify({
        format: "turboism.plugin.ownership",
        schemaVersion: 1,
        claims: {
          "dev.creator.plugin.beta": betaClaim,
        },
      }),
    );
    const storage = {
      dir,
      trustedKeysFile: path.join(dir, "trusted-keys.json"),
      ownershipFile,
      env: {},
    };

    const first = await getLiveDirectoryPage({}, storage);
    assert.deepEqual(first.facets.availableCubismVersions, ["5.3.04", "5.3.00", "5.2.01"]);
    assert.deepEqual(first.facets.cubismMinorCounts, [
      { version: "5.3", count: 1 },
      { version: "5.2", count: 1 },
    ]);

    // Mutate returned facet arrays and objects; cached projection must remain unpolluted.
    first.facets.availableCubismVersions.push("9.9.99");
    first.facets.cubismMinorCounts[0].count = 999;
    first.facets.cubismMinorCounts.push({ version: "9.9", count: 42 });

    const second = await getLiveDirectoryPage({}, storage);
    assert.deepEqual(second.facets.availableCubismVersions, ["5.3.04", "5.3.00", "5.2.01"]);
    assert.deepEqual(second.facets.cubismMinorCounts, [
      { version: "5.3", count: 1 },
      { version: "5.2", count: 1 },
    ]);

    // Local visibility override hides beta -> static Cubism facets must drop 5.2.01 / 5.2.
    applyLocalVisibilityOverride("dev.creator.plugin.beta", true);
    const afterHide = await getLiveDirectoryPage({}, storage);
    assert.deepEqual(afterHide.facets.availableCubismVersions, ["5.3.04", "5.3.00"]);
    assert.deepEqual(afterHide.facets.cubismMinorCounts, [{ version: "5.3", count: 1 }]);

    // Resetting ownership state restores beta and recomputes facets.
    resetLiveOwnershipStateForTest();
    const afterReset = await getLiveDirectoryPage({}, storage);
    assert.deepEqual(afterReset.facets.availableCubismVersions, ["5.3.04", "5.3.00", "5.2.01"]);

    // Updating ownership.json to hide beta + invalidateLiveOwnershipCache recomputes facets.
    writeFileSync(
      ownershipFile,
      JSON.stringify({
        format: "turboism.plugin.ownership",
        schemaVersion: 1,
        claims: {
          "dev.creator.plugin.beta": {
            slug: "beta",
            ownerGithubId: 2001,
            ownerLogin: "beta-creator",
            repoId: 3001,
            repository: "https://github.com/beta-creator/beta",
            claimedAt: "2026-01-01T00:00:00Z",
            hidden: true,
          },
        },
      }),
    );
    invalidateLiveOwnershipCache();
    const afterOwnershipHide = await getLiveDirectoryPage({}, storage);
    assert.deepEqual(afterOwnershipHide.facets.availableCubismVersions, ["5.3.04", "5.3.00"]);

    // Restore ownership.json and deploy a new snapshot generation with 5.4.00 + invalidateLiveDirectorySnapshotCache.
    writeFileSync(
      ownershipFile,
      JSON.stringify({
        format: "turboism.plugin.ownership",
        schemaVersion: 1,
        claims: {},
      }),
    );
    invalidateLiveOwnershipCache();
    deployPair(dir, {
      catalog: makeVersionedCatalog("5.4.00"),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000002",
    });
    invalidateLiveDirectorySnapshotCache();
    const afterSnapshotUpdate = await getLiveDirectoryPage({}, storage);
    assert.deepEqual(afterSnapshotUpdate.facets.availableCubismVersions, [
      "5.4.00",
      "5.3.04",
      "5.3.00",
    ]);
    assert.deepEqual(afterSnapshotUpdate.facets.cubismMinorCounts, [
      { version: "5.4", count: 1 },
      { version: "5.3", count: 1 },
    ]);
  } finally {
    resetLiveOwnershipStateForTest();
    resetLiveDirectorySnapshotCacheForTest();
    resetMemoryMetricsForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});
