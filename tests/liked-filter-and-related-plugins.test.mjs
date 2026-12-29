import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  buildDirectoryReturnHref,
  buildPluginDetailHref,
  filterPlugins,
  sanitizeDirectoryQueryString,
  selectRelatedPlugins,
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
