import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  LIKED_SYNC_STATUSES,
  buildDirectoryReturnHref,
  buildPluginDetailHref,
  filterPlugins,
  sanitizeDirectoryQueryString,
  selectRelatedPlugins,
  shouldAutoSyncLikedMetrics,
  transitionLikedSyncStatus,
} from "../lib/directory-view.mjs";
import { getLivePluginDetail, resetLiveOwnershipStateForTest } from "../lib/directory.ts";
import { deployPair, makeCatalog, makePlugin, makeRelease } from "./catalog-v2/fixtures.mjs";

function makeCandidate(overrides = {}) {
  const id = overrides.id ?? "dev.example.plugin.sample";
  const slug = overrides.slug ?? id.split(".").pop();
  return {
    id,
    slug,
    name: overrides.name ?? `Plugin ${slug}`,
    summary: overrides.summary ?? `Summary for ${slug}`,
    localizations: overrides.localizations ?? {},
    author: overrides.author ?? "Alice",
    license: overrides.license ?? "MIT",
    category: overrides.category ?? "workflow",
    tags: overrides.tags ?? ["automation"],
    latestVersion: overrides.latestVersion ?? "1.0.0",
    cubismVersions: overrides.cubismVersions ?? ["5.3.00"],
    requiresCubism: overrides.requiresCubism ?? true,
    turboismApi: overrides.turboismApi ?? ">=0.67.0",
    trust: overrides.trust ?? "reviewed-third-party",
    runtime: overrides.runtime ?? "java",
    publishedAt: overrides.publishedAt ?? "2026-01-10T00:00:00.000Z",
    ...overrides,
  };
}

test("sanitizeDirectoryQueryString preserves liked=1 and strips invalid liked values", () => {
  assert.equal(sanitizeDirectoryQueryString("?liked=1"), "liked=1");
  assert.equal(
    sanitizeDirectoryQueryString("?liked=1&q=live2d&category=workflow&tag=mcp&tag=mcp&unknown=1"),
    "liked=1&q=live2d&category=workflow&tag=mcp",
  );
  assert.equal(sanitizeDirectoryQueryString("?liked=0&q=mcp"), "q=mcp");
  assert.equal(sanitizeDirectoryQueryString("?liked=true"), "");
  assert.equal(sanitizeDirectoryQueryString("?liked=1&liked=0"), "");
  assert.equal(sanitizeDirectoryQueryString("?liked=0&liked=1"), "liked=1");

  const detailHref = buildPluginDetailHref("/mcp", "liked=1&runtime=python&category=integration");
  assert.equal(detailHref, "/mcp?from=liked%3D1%26runtime%3Dpython%26category%3Dintegration");
  assert.equal(
    buildDirectoryReturnHref("liked=1&runtime=python&category=integration"),
    "/?liked=1&runtime=python&category=integration",
  );
  assert.equal(buildDirectoryReturnHref("liked=0"), "/");
});

test("filterPlugins supports likedOnly with Set, Array, empty sets, and intersection with other filters", () => {
  const plugins = [
    makeCandidate({
      id: "p1",
      slug: "p1",
      name: "Live2D Rig Helper",
      category: "modeling",
      tags: ["live2d", "rigging"],
      runtime: "java",
      cubismVersions: ["5.3.00"],
    }),
    makeCandidate({
      id: "p2",
      slug: "p2",
      name: "Live2D Python Bridge",
      category: "integration",
      tags: ["live2d", "python"],
      runtime: "python",
      cubismVersions: ["5.3.00"],
    }),
    makeCandidate({
      id: "p3",
      slug: "p3",
      name: "Backup Utility",
      category: "workflow",
      tags: ["backup"],
      runtime: "java",
      cubismVersions: [],
      requiresCubism: false,
    }),
  ];

  // likedOnly=false returns all
  assert.deepEqual(
    filterPlugins(plugins, "", null, null, "en", null, null, null, null, {
      likedOnly: false,
      likedIds: new Set(),
    }).map((p) => p.id),
    ["p1", "p2", "p3"],
  );

  // likedOnly=true with empty or null likedIds returns empty
  assert.deepEqual(
    filterPlugins(plugins, "", null, null, "en", null, null, null, null, {
      likedOnly: true,
      likedIds: new Set(),
    }),
    [],
  );
  assert.deepEqual(
    filterPlugins(plugins, "", null, null, "en", null, null, null, null, {
      likedOnly: true,
      likedIds: null,
    }),
    [],
  );

  // likedOnly=true with Set
  assert.deepEqual(
    filterPlugins(plugins, "", null, null, "en", null, null, null, null, {
      likedOnly: true,
      likedIds: new Set(["p1", "p2"]),
    }).map((p) => p.id),
    ["p1", "p2"],
  );

  // likedOnly=true with Array intersected with query, tag, runtime, and cubism
  assert.deepEqual(
    filterPlugins(plugins, "live2d", ["live2d"], "integration", "en", null, null, null, "python", {
      likedOnly: true,
      likedIds: ["p1", "p2", "p3"],
      selectedCubism: "5.3",
    }).map((p) => p.id),
    ["p2"],
  );
});

test("selectRelatedPlugins excludes self and hidden plugins, deduplicates same-author picks, and ranks deterministically", () => {
  const current = makeCandidate({
    id: "dev.example.current",
    author: "Alice",
    verifiedOwnerLogin: "alice-dev",
    category: "integration",
    tags: ["mcp", "automation", "agent"],
    runtime: "java",
    publishedAt: "2026-03-01T00:00:00.000Z",
  });

  const candidates = [
    current, // self - must be excluded
    makeCandidate({
      id: "dev.example.hidden-flag",
      author: "Alice",
      category: "integration",
      tags: ["mcp", "automation"],
      hidden: true,
    }),
    makeCandidate({
      id: "dev.example.hidden-claim",
      author: "Bob",
      category: "integration",
      tags: ["mcp", "automation"],
    }),
    makeCandidate({
      id: "dev.example.same-author-1",
      author: "alice", // case-insensitive author match
      category: "workflow",
      tags: ["mcp"],
      publishedAt: "2026-02-01T00:00:00.000Z",
    }),
    makeCandidate({
      id: "dev.example.same-author-2",
      author: "Alice Studio",
      verifiedOwnerLogin: "ALICE-DEV", // verifiedOwnerLogin match
      category: "integration",
      tags: ["automation", "agent"],
      publishedAt: "2026-01-15T00:00:00.000Z",
    }),
    makeCandidate({
      id: "dev.example.rel-high",
      author: "Carol",
      category: "integration", // +4
      tags: ["mcp", "automation"], // +6
      runtime: "java", // +1 => 11
      publishedAt: "2026-01-01T00:00:00.000Z",
    }),
    makeCandidate({
      id: "dev.example.rel-tie-newer",
      author: "Dave",
      category: "integration", // +4
      tags: ["mcp"], // +3
      runtime: "java", // +1 => 8
      publishedAt: "2026-04-01T00:00:00.000Z",
    }),
    makeCandidate({
      id: "dev.example.rel-tie-older-a",
      author: "Eve",
      category: "integration", // +4
      tags: ["mcp"], // +3
      runtime: "java", // +1 => 8
      publishedAt: "2026-02-01T00:00:00.000Z",
    }),
    makeCandidate({
      id: "dev.example.rel-tie-older-b",
      author: "Frank",
      category: "integration", // +4
      tags: ["mcp"], // +3
      runtime: "java", // +1 => 8
      publishedAt: "2026-02-01T00:00:00.000Z",
    }),
    makeCandidate({
      id: "dev.example.unrelated-same-runtime",
      author: "Grace",
      category: "audio",
      tags: ["sound"],
      runtime: "java", // only runtime matches, no topical signal => excluded from related
    }),
  ];

  const result = selectRelatedPlugins(current, candidates, {
    claims: { "dev.example.hidden-claim": { hidden: true } },
    maxSameAuthor: 4,
    maxRelated: 4,
  });

  // Same author: same-author-2 scores higher (same category + 2 shared tags) than same-author-1 (1 shared tag)
  assert.deepEqual(
    result.sameAuthor.map((m) => m.plugin.id),
    ["dev.example.same-author-2", "dev.example.same-author-1"],
  );
  assert.ok(result.sameAuthor[0].reasons.includes("same-author"));
  assert.deepEqual(result.sameAuthor[0].sharedTags, ["agent", "automation"]);

  // Related: deduplicates same-author picks, excludes self/hidden/unrelated, deterministic tie-breaking
  assert.deepEqual(
    result.related.map((m) => m.plugin.id),
    [
      "dev.example.rel-high",
      "dev.example.rel-tie-newer",
      "dev.example.rel-tie-older-a",
      "dev.example.rel-tie-older-b",
    ],
  );
  assert.deepEqual(result.related[0].sharedTags, ["automation", "mcp"]);
  assert.ok(result.related[0].reasons.includes("same-category"));
  assert.ok(result.related[0].reasons.includes("shared-tags"));

  // Empty inputs return empty arrays cleanly
  assert.deepEqual(selectRelatedPlugins(null, candidates), { sameAuthor: [], related: [] });
  assert.deepEqual(selectRelatedPlugins(current, []), { sameAuthor: [], related: [] });
});

test("getLivePluginDetail computes compact sameAuthorPlugins and relatedPlugins without leaking hidden plugins", async () => {
  resetLiveOwnershipStateForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "related-plugins-detail-"));
  try {
    const catalog = makeCatalog({
      catalogVersion: 1,
      plugins: [
        makePlugin({
          id: "dev.turboism.plugin.alpha",
          slug: "alpha",
          trust: "official",
          author: "Turboism",
          releases: [
            makeRelease({ version: "1.0.0", category: "integration", tags: ["mcp", "automation"] }),
          ],
        }),
        makePlugin({
          id: "dev.turboism.plugin.beta",
          slug: "beta",
          trust: "official",
          author: "Turboism",
          releases: [makeRelease({ version: "1.0.0", category: "workflow", tags: ["automation"] })],
        }),
        makePlugin({
          id: "dev.community.gamma",
          slug: "gamma",
          trust: "reviewed-third-party",
          author: "CommunityDev",
          releases: [
            makeRelease({ version: "1.0.0", category: "integration", tags: ["mcp", "bridge"] }),
          ],
        }),
        makePlugin({
          id: "dev.community.hidden",
          slug: "hidden-plugin",
          trust: "reviewed-third-party",
          author: "CommunityDev",
          releases: [
            makeRelease({ version: "1.0.0", category: "integration", tags: ["mcp", "automation"] }),
          ],
        }),
      ],
    });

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
          "dev.community.gamma": {
            slug: "gamma",
            ownerGithubId: 101,
            ownerLogin: "communitydev",
            repoId: 2001,
            repository: "https://github.com/communitydev/gamma",
            claimedAt: "2026-01-01T00:00:00Z",
            hidden: false,
          },
          "dev.community.hidden": {
            slug: "hidden-plugin",
            ownerGithubId: 101,
            ownerLogin: "communitydev",
            repoId: 2002,
            repository: "https://github.com/communitydev/hidden-plugin",
            claimedAt: "2026-01-01T00:00:00Z",
            hidden: true,
          },
        },
      }),
      "utf8",
    );

    const detail = await getLivePluginDetail("alpha", {
      dir,
      trustedKeysFile: path.join(dir, "trusted-keys.json"),
      ownershipFile,
      env: {},
    });

    assert.ok(detail);
    assert.deepEqual(
      detail.sameAuthorPlugins.map((item) => item.id),
      ["dev.turboism.plugin.beta"],
    );
    assert.deepEqual(
      detail.relatedPlugins.map((item) => item.id),
      ["dev.community.gamma"],
    );

    // Payload compactness guardrail: no heavy release/doc fields
    for (const item of [...detail.sameAuthorPlugins, ...detail.relatedPlugins]) {
      assert.equal("releases" in item, false);
      assert.equal("sha256" in item, false);
      assert.equal("dependencies" in item, false);
      assert.equal("permissions" in item, false);
      assert.equal(typeof item.routePath, "string");
      assert.ok(item.reasons.length > 0);
    }
  } finally {
    resetLiveOwnershipStateForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("selectRelatedPlugins supports claims-based owner matching, >4 same-author deduplication, duplicate candidate tags, and exact tie-breaking", () => {
  const current = makeCandidate({
    id: "dev.creator.current",
    author: "Studio Current",
    category: "integration",
    tags: ["MCP", "Automation", "Agent"],
    runtime: "java",
    publishedAt: "2026-03-01T00:00:00.000Z",
  });

  const claims = {
    "dev.creator.current": { ownerLogin: "CreatorHub", hidden: false },
  };

  // 6 same-author plugins that also match topically (same category + tags).
  // Top 4 should go into sameAuthor and be excluded from related; 5th & 6th remain eligible for related.
  const sameAuthorCandidates = Array.from({ length: 6 }, (_, idx) => {
    const id = `dev.creator.sa-${idx + 1}`;
    claims[id] = { ownerLogin: "creatorhub", hidden: false };
    return makeCandidate({
      id,
      author: `Different Display Name ${idx}`,
      category: "integration", // +4, same-author +2, same-runtime +1 => 7 + tags
      tags: idx < 4 ? ["mcp", "MCP", "  automation "] : ["mcp"], // duplicate/case-variant tags
      runtime: "java",
      publishedAt: `2026-03-0${idx + 1}T00:00:00.000Z`,
    });
  });

  // Tie-breaking candidates with identical total score (5):
  // - tie-more-tags: sharedTags=1 (+3) + sameAuthor=0 + sameCategory=0 + sameRuntime=1? No, score=4 vs 4:
  //   Let's make score=7 for both:
  //   A: sameCategory (+4) + 1 shared tag (+3) + python (0) => score 7, sharedTags.length = 1
  //   B: diffCategory (0) + 2 shared tags (+6) + java (+1) => score 7, sharedTags.length = 2 (wins tie-break!)
  const tieCandidates = [
    makeCandidate({
      id: "dev.other.tie-cat-1tag",
      author: "Other1",
      category: "integration", // +4
      tags: ["mcp"], // +3
      runtime: "python", // +0 => score 7, 1 shared tag
      publishedAt: "2026-05-01T00:00:00.000Z",
    }),
    makeCandidate({
      id: "dev.other.tie-2tags",
      author: "Other2",
      category: "audio", // +0
      tags: ["automation", "agent"], // +6
      runtime: "java", // +1 => score 7, 2 shared tags (must beat tie-cat-1tag despite older date!)
      publishedAt: "2026-01-01T00:00:00.000Z",
    }),
    makeCandidate({
      id: "dev.other.tie-date-a",
      author: "Other3",
      category: "integration", // +4
      tags: ["mcp"], // +3
      runtime: "python", // +0 => score 7, 1 shared tag
      publishedAt: "2026-05-01T00:00:00.000Z",
    }),
  ];

  const result = selectRelatedPlugins(current, [...sameAuthorCandidates, ...tieCandidates], {
    claims,
    maxSameAuthor: 4,
    maxRelated: 4,
  });

  // Top 4 same-author are sa-4, sa-3, sa-2, sa-1 (score 13, 2 shared tags, newest first)
  assert.deepEqual(
    result.sameAuthor.map((m) => m.plugin.id),
    ["dev.creator.sa-4", "dev.creator.sa-3", "dev.creator.sa-2", "dev.creator.sa-1"],
  );
  // Duplicate tags on candidate must be deduplicated and preserve currentPlugin casing
  assert.deepEqual(result.sameAuthor[0].sharedTags, ["Automation", "MCP"]);
  // Internal helper fields must not leak onto returned match objects
  assert.equal("publishedMs" in result.sameAuthor[0], false);

  // Related must exclude sa-1..sa-4, include sa-6 & sa-5 (score 10), then tie-2tags (score 7, 2 tags),
  // then tie-cat-1tag vs tie-date-a (both score 7, 1 tag, same date -> id ASC: tie-cat-1tag wins).
  assert.deepEqual(
    result.related.map((m) => m.plugin.id),
    ["dev.creator.sa-6", "dev.creator.sa-5", "dev.other.tie-2tags", "dev.other.tie-cat-1tag"],
  );

  // maxSameAuthor: 0 & maxRelated: 0 return empty cleanly
  assert.deepEqual(
    selectRelatedPlugins(current, sameAuthorCandidates, {
      claims,
      maxSameAuthor: 0,
      maxRelated: 0,
    }),
    { sameAuthor: [], related: [] },
  );
});

test("getLivePluginDetail handles zero-dependency and multi-release dependency plugins accurately", async () => {
  resetLiveOwnershipStateForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "detail-deps-"));
  try {
    const catalog = makeCatalog({
      catalogVersion: 1,
      plugins: [
        makePlugin({
          id: "dev.turboism.plugin.core",
          slug: "core",
          trust: "official",
          author: "Turboism",
          releases: [makeRelease({ version: "1.0.0", dependencies: [] })],
        }),
        makePlugin({
          id: "dev.turboism.plugin.legacy-dep",
          slug: "legacy-dep",
          trust: "official",
          author: "Turboism",
          releases: [makeRelease({ version: "1.0.0", dependencies: [] })],
        }),
        makePlugin({
          id: "dev.turboism.plugin.app",
          slug: "app",
          trust: "official",
          author: "Turboism",
          releases: [
            makeRelease({
              version: "1.0.0",
              publishedAt: "2026-01-01T00:00:00Z",
              dependencies: [
                {
                  id: "dev.turboism.plugin.legacy-dep",
                  version: "[1.0.0,)",
                  type: "required",
                  ordering: "after",
                },
              ],
            }),
            makeRelease({
              version: "2.0.0",
              publishedAt: "2026-02-01T00:00:00Z",
              dependencies: [
                {
                  id: "dev.turboism.plugin.core",
                  version: "[1.0.0,)",
                  type: "required",
                  ordering: "after",
                },
                {
                  id: "dev.turboism.plugin.missing",
                  version: "[1.0.0,)",
                  type: "optional",
                  ordering: "none",
                },
              ],
            }),
          ],
        }),
      ],
    });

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

    const zeroDepDetail = await getLivePluginDetail("core", storage);
    assert.ok(zeroDepDetail);
    assert.deepEqual(zeroDepDetail.dependencyPlugins, {});

    const multiReleaseDetail = await getLivePluginDetail("app", storage);
    assert.ok(multiReleaseDetail);
    assert.deepEqual(Object.keys(multiReleaseDetail.dependencyPlugins).sort(), [
      "dev.turboism.plugin.core",
      "dev.turboism.plugin.legacy-dep",
    ]);
    assert.equal(multiReleaseDetail.dependencyPlugins["dev.turboism.plugin.core"].slug, "core");
    assert.equal(
      multiReleaseDetail.dependencyPlugins["dev.turboism.plugin.legacy-dep"].slug,
      "legacy-dep",
    );
  } finally {
    resetLiveOwnershipStateForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("liked sync state machine transitions through loading, error, manual retry, auth resync, sign-out, and ignores aborted callbacks", () => {
  assert.deepEqual(LIKED_SYNC_STATUSES, ["idle", "loading", "synced", "error"]);

  // Initial fetch failure transitions idle -> loading -> error (never falsely synced)
  let status = "idle";
  status = transitionLikedSyncStatus(status, "start");
  assert.equal(status, "loading");
  status = transitionLikedSyncStatus(status, "error");
  assert.equal(status, "error");

  // Manual retry transitions error -> loading -> synced
  status = transitionLikedSyncStatus(status, "start");
  assert.equal(status, "loading");
  status = transitionLikedSyncStatus(status, "success");
  assert.equal(status, "synced");

  // Auth session change re-sync enters loading before response arrives so empty state does not flash
  status = transitionLikedSyncStatus(status, "start");
  assert.equal(status, "loading");

  // Aborted stale error or stale success must not overwrite newer state
  assert.equal(transitionLikedSyncStatus("loading", "error", { aborted: true }), "loading");
  assert.equal(transitionLikedSyncStatus("synced", "error", { aborted: true }), "synced");
  assert.equal(transitionLikedSyncStatus("error", "success", { aborted: true }), "error");

  // Sign-out from an error state clears error and resolves to synced (normal empty state)
  assert.equal(transitionLikedSyncStatus("error", "signed-out"), "synced");
  assert.equal(transitionLikedSyncStatus("loading", "signed-out"), "synced");
});

test("shouldAutoSyncLikedMetrics retries when entering likedOnly after initial failure and avoids duplicate fetches", () => {
  // Idle on default directory without initial metrics or with identity/auth triggers sync
  assert.equal(
    shouldAutoSyncLikedMetrics({
      status: "idle",
      hasInitialMetrics: false,
      hasClientLikeIdentity: false,
      isAuthenticated: false,
      likedOnly: false,
    }),
    true,
  );
  assert.equal(
    shouldAutoSyncLikedMetrics({
      status: "idle",
      hasInitialMetrics: true,
      hasClientLikeIdentity: false,
      isAuthenticated: false,
      likedOnly: false,
    }),
    false,
  );
  assert.equal(
    shouldAutoSyncLikedMetrics({
      status: "idle",
      hasInitialMetrics: true,
      hasClientLikeIdentity: false,
      isAuthenticated: false,
      likedOnly: true,
    }),
    true,
  );

  // After initial load fails on default view, staying on default view does not auto-retry,
  // while switching into ?liked=1 allows an automatic re-fetch.
  assert.equal(
    shouldAutoSyncLikedMetrics({
      status: "error",
      hasInitialMetrics: true,
      hasClientLikeIdentity: true,
      isAuthenticated: true,
      likedOnly: false,
    }),
    false,
  );
  assert.equal(
    shouldAutoSyncLikedMetrics({
      status: "error",
      hasInitialMetrics: true,
      hasClientLikeIdentity: false,
      isAuthenticated: false,
      likedOnly: true,
    }),
    true,
  );

  // In-flight or already synced states never trigger redundant auto-fetches
  assert.equal(
    shouldAutoSyncLikedMetrics({
      status: "loading",
      hasInitialMetrics: false,
      hasClientLikeIdentity: true,
      isAuthenticated: true,
      likedOnly: true,
    }),
    false,
  );
  assert.equal(
    shouldAutoSyncLikedMetrics({
      status: "synced",
      hasInitialMetrics: false,
      hasClientLikeIdentity: true,
      isAuthenticated: true,
      likedOnly: true,
    }),
    false,
  );
});

test("PluginDetailView unifies maintainer & same-author publisher links, uses context-aware back label, and preserves publisher return context across related plugin hops", () => {
  const detailSource = readFileSync(
    path.resolve(import.meta.dirname, "..", "components", "plugin-detail-view.tsx"),
    "utf8",
  );

  // BackToDirectoryLink parses return context and switches between directory and publisher labels
  assert.match(
    detailSource,
    /const returnContext = parseDirectoryReturnContext\(searchParams\.get\("from"\)\);/,
  );
  assert.match(
    detailSource,
    /const label = returnContext\.kind === "publisher" \? publisherLabel : directoryLabel;/,
  );
  assert.match(detailSource, /publisherLabel=\{publisherCopy\.backToPublisherProfile\}/);

  // RelatedPluginsContent uses publisherSlug -> buildPublisherProfilePath(publisherSlug) with /?author= fallback
  const relatedContentMatch = detailSource.match(
    /function RelatedPluginsContent\([\s\S]*?const categoryFilterHref =/,
  );
  assert.ok(relatedContentMatch, "Expected RelatedPluginsContent in plugin-detail-view.tsx");
  assert.match(
    relatedContentMatch[0],
    /const authorFilterHref = publisherSlug\s*\?\s*buildPublisherProfilePath\(publisherSlug\)\s*:\s*`\/\?author=\$\{encodeURIComponent\(plugin\.author\)\}`;/,
  );

  // PluginDetailView passes computed publisherSlug into both Suspense fallback and RelatedPluginsWithSearchParams
  assert.equal(
    [...detailSource.matchAll(/publisherSlug=\{publisherSlug\}/g)].length,
    3,
    "Expected publisherSlug prop forwarding in RelatedPluginsWithSearchParams, Suspense fallback, and RelatedPluginsWithSearchParams usage",
  );

  // Multi-hop round trip from /publishers/<slug>?category=integration&liked=1 -> plugin A -> related plugin B -> back link
  const firstHop = buildPluginDetailHref(
    "/Murasamesamauwu/plugin-a",
    "category=integration&liked=1&sort=likes",
    "/publishers/Murasamesamauwu",
  );
  const firstFrom = new URL(`https://example.com${firstHop}`).searchParams.get("from");
  const secondHop = buildPluginDetailHref("/Murasamesamauwu/plugin-b", firstFrom ?? "");
  const secondFrom = new URL(`https://example.com${secondHop}`).searchParams.get("from");
  assert.equal(
    buildDirectoryReturnHref(secondFrom),
    "/publishers/Murasamesamauwu?category=integration&liked=1&sort=likes",
  );
});
