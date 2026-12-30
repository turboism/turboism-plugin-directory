import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  applyLocalVisibilityOverride,
  collectAvailableCategories,
  collectAvailableCubismVersions,
  collectAvailableTags,
  collectCategoryCounts,
  collectTagCounts,
  comparePluginReleases,
  filterPlugins,
  formatFrameworkRequirement,
  formatPluginVersionLabel,
  frameworkFloorOf,
  getDirectoryPlugins,
  getLiveDirectoryListingPlugins,
  getLivePluginDetail,
  getPluginReadmes,
  loadDirectorySnapshot,
  normalizeCatalogLocale,
  projectCatalogToDirectory,
  resetLiveOwnershipStateForTest,
  resolveLocalizedPlugin,
  serveLiveLegacyPlugins,
  sortPlugins,
} from "../../lib/directory.ts";
import { withBasePath } from "../../lib/base-path.mjs";
import { MAX_POINTER_BYTES, POINTER_FILE } from "../../lib/catalog-v2/storage.mjs";
import { normalizeTurboismApiParam, resolveExternalPluginLink } from "../../lib/directory-view.mjs";
import {
  deployPair,
  makeCatalog,
  makePlugin,
  makePopulatedDirectoryCatalog,
  makeRelease,
} from "./fixtures.mjs";

function tempDir() {
  return mkdtempSync(path.join(tmpdir(), "catalog-v2-directory-"));
}

test("lib/directory.json is retired and current committed generation loads cleanly", async () => {
  assert.equal(existsSync(path.join(process.cwd(), "lib", "directory.json")), false);
  const snapshot = loadDirectorySnapshot();
  const generationId = readFileSync(
    path.join(process.cwd(), "public", "api", "v2", "current"),
    "utf8",
  );
  const catalog = JSON.parse(
    readFileSync(
      path.join(process.cwd(), "public", "api", "v2", "generations", generationId, "catalog.json"),
      "utf8",
    ),
  );
  assert.equal(snapshot.generationId, generationId);
  assert.equal(snapshot.catalogVersion, catalog.catalogVersion);
  assert.ok(snapshot.plugins.length > 0);

  const response = await serveLiveLegacyPlugins({ env: {} });
  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get("cache-control"),
    "public, max-age=60, stale-while-revalidate=86400",
  );
  const data = await response.json();
  assert.equal(data.length, snapshot.plugins.length);
});

test("populated signed generation projects latest active releases, 5 locales with fallbacks, Cubism versions, SHA-256, and download URLs", async () => {
  const dir = tempDir();
  try {
    deployPair(dir, {
      catalog: makePopulatedDirectoryCatalog(),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const storage = { dir, trustedKeysFile: path.join(dir, "trusted-keys.json"), env: {} };
    const snapshot = loadDirectorySnapshot(storage);
    assert.equal(snapshot.generationId, "00000001");
    assert.equal(snapshot.catalogVersion, 3);
    assert.equal(snapshot.plugins.length, 2);
    assert.deepEqual(snapshot.availableCategories, ["integration", "workflow"]);
    assert.deepEqual(snapshot.availableTags, ["agent", "automation", "backup", "mcp", "webdav"]);

    const mcp = (await getLivePluginDetail("mcp", storage))?.plugin;
    assert.ok(mcp);
    assert.equal(mcp.id, "dev.turboism.plugin.mcp");
    assert.equal(mcp.latestVersion, "0.2.0");
    assert.equal(mcp.channel, "stable");
    assert.equal(mcp.category, "integration");
    assert.deepEqual(mcp.tags, ["mcp", "automation", "agent"]);
    assert.equal(mcp.requiresCubism, true);
    assert.deepEqual(mcp.cubismVersions, ["5.3.00", "5.3.02", "5.3.04"]);
    assert.equal(mcp.sha256, "3333333333333333333333333333333333333333333333333333333333333333");
    assert.equal(mcp.checksum, mcp.sha256);
    assert.equal(mcp.fileName, "mcp-0.2.0.jar");
    assert.equal(
      mcp.downloadUrl,
      "https://github.com/turboism/turboism-plugin-directory/releases/download/plugin-mcp-v0.2.0/mcp-0.2.0.jar",
    );
    assert.equal(
      mcp.releaseUrl,
      "https://github.com/turboism/turboism-plugin-directory/releases/tag/plugin-mcp-v0.2.0",
    );

    // 5 locales on mcp: en, zh-Hans, zh-Hant, ja, ko
    assert.equal(resolveLocalizedPlugin(mcp, "en").name, "Turboism MCP Server");
    assert.equal(resolveLocalizedPlugin(mcp, "zh-Hans").name, "Turboism MCP 服务");
    assert.equal(resolveLocalizedPlugin(mcp, "zh-Hant").name, "Turboism MCP 服務");
    assert.equal(resolveLocalizedPlugin(mcp, "ja").name, "Turboism MCP サーバー");
    assert.equal(resolveLocalizedPlugin(mcp, "ko").name, "Turboism MCP 서버");
    assert.equal(normalizeCatalogLocale("zh", "zh-TW"), "zh-Hant");
    assert.equal(normalizeCatalogLocale("zh", "zh-CN"), "zh-Hans");

    // webdav-backup: 0.2.0 is yanked so 0.1.0 is the latest active version;
    // zh-Hant falls back to zh-Hans, and ko falls back to English.
    const webdav = (await getLivePluginDetail("webdav-backup", storage))?.plugin;
    assert.ok(webdav);
    assert.equal(webdav.latestVersion, "0.1.0");
    assert.equal(webdav.requiresCubism, false);
    assert.deepEqual(webdav.cubismVersions, []);
    assert.equal(resolveLocalizedPlugin(webdav, "zh-Hant").name, "WebDAV 自动备份");
    assert.equal(resolveLocalizedPlugin(webdav, "ko").name, "WebDAV Auto-Backup");

    // Filtering by localized query, tag, and category
    const all = getDirectoryPlugins(storage);
    const listing = await getLiveDirectoryListingPlugins(storage);
    assert.equal(listing.length, all.length);
    assert.deepEqual(
      listing.map((p) => p.slug),
      all.map((p) => p.slug),
    );
    assert.ok(
      listing.every((p) => !("releases" in p) && !("sha256" in p) && !("dependencies" in p)),
    );
    assert.deepEqual(
      filterPlugins(listing, "서버", null, null, "ko").map((p) => p.slug),
      ["mcp"],
    );
    assert.deepEqual(
      filterPlugins(listing, "5.3.04", null, null, "en").map((p) => p.slug),
      ["mcp"],
    );
    assert.deepEqual(
      filterPlugins(all, "서버", null, null, "ko").map((p) => p.slug),
      ["mcp"],
    );
    assert.deepEqual(
      filterPlugins(all, "服務", null, null, "zh-Hant").map((p) => p.slug),
      ["mcp"],
    );
    assert.deepEqual(
      filterPlugins(all, "", "backup", null, "en").map((p) => p.slug),
      ["webdav-backup"],
    );
    assert.deepEqual(
      filterPlugins(all, "", ["mcp", "automation"], null, "en").map((p) => p.slug),
      ["mcp"],
    );
    assert.deepEqual(
      filterPlugins(all, "", ["mcp", "backup"], null, "en").map((p) => p.slug),
      [],
    );
    assert.deepEqual(
      filterPlugins(all, "", [" backup ", "backup", "", "webdav"], "workflow", "en").map(
        (p) => p.slug,
      ),
      ["webdav-backup"],
    );
    assert.deepEqual(
      filterPlugins(all, "mcp", ["mcp", "agent"], "integration", "en").map((p) => p.slug),
      ["mcp"],
    );
    assert.deepEqual(
      filterPlugins(all, "", null, "integration", "en").map((p) => p.slug),
      ["mcp"],
    );
    assert.deepEqual(
      filterPlugins(all, "5.3.04", null, null, "en").map((p) => p.slug),
      ["mcp"],
    );
    assert.deepEqual(collectAvailableCubismVersions(listing), ["5.3.04", "5.3.02", "5.3.00"]);
    assert.deepEqual(
      filterPlugins(listing, "", null, null, "en", null, null, null, null, {
        cubismVersion: "5.3.04",
      }).map((p) => p.slug),
      ["mcp", "webdav-backup"],
    );
    assert.deepEqual(
      sortPlugins(listing, "likes-desc", {
        metricsById: {
          [mcp.id]: { downloads: 10, likes: 2 },
          [webdav.id]: { downloads: 5, likes: 9 },
        },
      }).map((p) => p.slug),
      ["webdav-backup", "mcp"],
    );
    assert.deepEqual(collectAvailableTags(all), ["agent", "automation", "backup", "mcp", "webdav"]);
    assert.deepEqual(collectAvailableCategories(all), ["integration", "workflow"]);

    // /api/plugins response on populated storage
    const apiRes = await serveLiveLegacyPlugins(storage);
    assert.equal(apiRes.status, 200);
    const apiBody = await apiRes.json();
    assert.equal(apiBody.length, 2);
    assert.equal(apiBody[0].slug, "mcp");
    assert.equal(apiBody[0].latestVersion, "0.2.0");
    assert.equal(apiBody[1].slug, "webdav-backup");
    assert.equal(apiBody[1].latestVersion, "0.1.0");

    // Tampered catalog fails closed
    const catalogFile = path.join(dir, "generations", "00000001", "catalog.json");
    const tampered = Buffer.from(readFileSync(catalogFile));
    tampered[tampered.length - 1] = 0x7e;
    writeFileSync(catalogFile, tampered);
    assert.throws(() => loadDirectorySnapshot(storage), /Verified catalog generation unavailable/);
    await assert.rejects(
      () => serveLiveLegacyPlugins(storage),
      /Verified catalog generation unavailable/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recommended release prefers stable over a newer preview and keeps the framework floor", () => {
  const catalog = makeCatalog({
    plugins: [
      makePlugin({
        id: "dev.turboism.plugin.mixed",
        slug: "mixed",
        releases: [
          makeRelease({ version: "0.2.0", channel: "stable", turboismApi: "[0.67.0,1.0.0)" }),
          makeRelease({ version: "0.3.0", channel: "preview", turboismApi: "[0.68.1,1.0.0)" }),
        ],
      }),
    ],
  });

  const [entry] = projectCatalogToDirectory(catalog).plugins;
  assert.equal(entry.latestVersion, "0.3.0");
  assert.equal(entry.channel, "preview");
  assert.equal(entry.recommendedVersion, "0.2.0");
  assert.equal(entry.recommendedChannel, "stable");
  assert.equal(entry.frameworkFloor, "0.67.0");
});

test("recommended release falls back to the newest preview when no stable release exists", () => {
  const catalog = makeCatalog({
    plugins: [
      makePlugin({
        id: "dev.turboism.plugin.preview-only",
        slug: "preview-only",
        releases: [
          makeRelease({ version: "0.1.0", channel: "preview", turboismApi: "[0.67.0,1.0.0)" }),
          makeRelease({ version: "0.2.0", channel: "preview", turboismApi: "[0.68.0,1.0.0)" }),
        ],
      }),
    ],
  });

  const [entry] = projectCatalogToDirectory(catalog).plugins;
  assert.equal(entry.recommendedVersion, "0.2.0");
  assert.equal(entry.recommendedChannel, "preview");
  assert.equal(entry.frameworkFloor, "0.68.0");
});

test("framework floor badge names the exact prerelease when no stable build provides the floor", () => {
  const heads = { stable: "0.67.4", beta: "0.68.1-beta.11", nightly: "0.68.1-0.nightly.88" };

  assert.equal(frameworkFloorOf("[0.67.0,1.0.0)"), "0.67.0");
  assert.equal(frameworkFloorOf("0.68.1"), "0.68.1");
  assert.equal(frameworkFloorOf("not-a-range"), null);

  assert.deepEqual(formatFrameworkRequirement("0.67.0", heads), {
    label: "0.67.0+",
    kind: "stable",
  });
  assert.deepEqual(formatFrameworkRequirement("0.68.1", heads), {
    label: "0.68.1.b11",
    kind: "beta",
  });
  assert.deepEqual(
    formatFrameworkRequirement("0.68.0", { stable: "0.67.4", beta: "0.68.1-beta.11" }),
    {
      label: "0.68.1.b11",
      kind: "beta",
    },
  );
  assert.deepEqual(formatFrameworkRequirement("0.67.0", { nightly: "0.68.1-0.nightly.88" }), {
    label: "0.68.1-0.nightly.88",
    kind: "nightly",
  });
  // Unreachable channel metadata degrades to the plain floor instead of hiding the badge.
  assert.deepEqual(formatFrameworkRequirement("0.68.1", {}), { label: "0.68.1+", kind: "unknown" });
  assert.equal(formatFrameworkRequirement(null, heads), null);
  assert.equal(frameworkFloorOf("[0.70.0,)"), "0.70.0");
  assert.deepEqual(
    formatFrameworkRequirement("0.70.0", { stable: "0.67.4", beta: "0.70.0-beta.1" }),
    { label: "0.70.0.b1", kind: "beta" },
  );
});

test("plugin version label renders plain version without channel suffix", () => {
  assert.equal(formatPluginVersionLabel("0.67.4"), "0.67.4");
  assert.equal(formatPluginVersionLabel("0.68.1"), "0.68.1");
  assert.equal(formatPluginVersionLabel(""), "");
});

test("directory view preserves reviewed-third-party trust, forwards permissions, filters by trust, and normalizes basePath", async () => {
  const dir = tempDir();
  try {
    const permissions = [
      {
        id: "turboism.network.fetch",
        scope: "application",
        reason: "Sync presets over HTTPS.",
      },
    ];
    const catalog = makeCatalog({
      plugins: [
        makePlugin({
          id: "dev.turboism.plugin.core-helper",
          slug: "core-helper",
          name: "Core Helper",
          trust: "official",
          releases: [makeRelease({ version: "1.0.0", channel: "stable" })],
        }),
        makePlugin({
          id: "com.example.mesh-sync",
          slug: "mesh-sync",
          name: "Mesh Sync",
          trust: "reviewed-third-party",
          releases: [makeRelease({ version: "0.4.0", channel: "stable", permissions })],
        }),
      ],
    });
    deployPair(dir, {
      catalog,
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const storage = { dir, trustedKeysFile: path.join(dir, "trusted-keys.json"), env: {} };

    const detail = (await getLivePluginDetail("mesh-sync", storage))?.plugin;
    assert.ok(detail);
    assert.equal(detail.trust, "reviewed-third-party");
    assert.deepEqual(detail.permissions, permissions);

    const listing = await getLiveDirectoryListingPlugins(storage);
    assert.equal(listing.find((p) => p.slug === "mesh-sync")?.trust, "reviewed-third-party");
    assert.deepEqual(
      filterPlugins(listing, "", null, null, "en", null, null, "official").map((p) => p.slug),
      ["core-helper"],
    );
    assert.deepEqual(
      filterPlugins(listing, "", null, null, "en", null, null, "reviewed-third-party").map(
        (p) => p.slug,
      ),
      ["mesh-sync"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const prevBasePath = process.env.__NEXT_ROUTER_BASEPATH;
  try {
    process.env.__NEXT_ROUTER_BASEPATH = "/plugins";
    assert.equal(withBasePath("/api/auth/session"), "/plugins/api/auth/session");
    assert.equal(withBasePath("/plugins/submit"), "/plugins/submit");
    assert.equal(withBasePath("/"), "/plugins");
  } finally {
    if (prevBasePath === undefined) {
      delete process.env.__NEXT_ROUTER_BASEPATH;
    } else {
      process.env.__NEXT_ROUTER_BASEPATH = prevBasePath;
    }
  }
});

test("live visibility overrides hide and restore third-party plugins immediately across listing, detail, and legacy API", async () => {
  const dir = tempDir();
  try {
    const catalog = makeCatalog({
      plugins: [
        makePlugin({
          id: "com.example.mesh-sync",
          slug: "mesh-sync",
          name: "Mesh Sync",
          trust: "reviewed-third-party",
          releases: [makeRelease({ version: "0.4.0", channel: "stable" })],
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
          "com.example.mesh-sync": {
            slug: "mesh-sync",
            ownerGithubId: 42,
            ownerLogin: "demo-owner",
            repoId: 1001,
            repository: "https://github.com/demo-owner/mesh-sync",
            claimedAt: "2026-12-21T00:00:00Z",
          },
        },
      }),
      "utf8",
    );
    const storage = {
      dir,
      trustedKeysFile: path.join(dir, "trusted-keys.json"),
      ownershipFile,
      env: {},
    };

    assert.equal((await getLiveDirectoryListingPlugins(storage)).length, 1);
    assert.ok(await getLivePluginDetail("mesh-sync", storage));

    applyLocalVisibilityOverride("com.example.mesh-sync", true);
    assert.equal((await getLiveDirectoryListingPlugins(storage)).length, 0);
    assert.equal(await getLivePluginDetail("mesh-sync", storage), undefined);
    const hiddenApiBody = await (await serveLiveLegacyPlugins(storage)).json();
    assert.equal(hiddenApiBody.length, 0);

    applyLocalVisibilityOverride("com.example.mesh-sync", false);
    assert.equal((await getLiveDirectoryListingPlugins(storage)).length, 1);
    assert.ok(await getLivePluginDetail("mesh-sync", storage));
    const visibleApiBody = await (await serveLiveLegacyPlugins(storage)).json();
    assert.equal(visibleApiBody.length, 1);
  } finally {
    resetLiveOwnershipStateForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveExternalPluginLink hides empty, brand-placeholder, and directory-host fallback URLs on third-party plugins", () => {
  assert.equal(resolveExternalPluginLink("", { trust: "reviewed-third-party" }), null);
  assert.equal(
    resolveExternalPluginLink("https://turboism.dev/", { trust: "reviewed-third-party" }),
    null,
  );
  assert.equal(
    resolveExternalPluginLink("https://turboism.dev/sdk/index.html", {
      trust: "reviewed-third-party",
    }),
    null,
  );
  assert.equal(
    resolveExternalPluginLink("https://github.com/turboism/turboism-plugin-directory/issues", {
      trust: "reviewed-third-party",
    }),
    null,
  );
  assert.equal(
    resolveExternalPluginLink("https://github.com/RainTrap341", {
      trust: "reviewed-third-party",
      verifiedOwnerLogin: "RainTrap341",
    }),
    null,
  );
  assert.equal(
    resolveExternalPluginLink("https://github.com/alice/my-plugin", {
      trust: "reviewed-third-party",
      verifiedOwnerLogin: "alice",
    }),
    "https://github.com/alice/my-plugin",
  );
  assert.equal(
    resolveExternalPluginLink("https://github.com/turboism/Turboism", { trust: "official" }),
    "https://github.com/turboism/Turboism",
  );
});

test("collectCategoryCounts and collectTagCounts aggregate counts sorted descending with alphabetical tie-breakers", () => {
  const entries = [
    { category: "workflow", tags: ["mesh", "editing", "mesh"] },
    { category: "modeling", tags: ["mesh", "symmetry"] },
    { category: "modeling", tags: ["deformer", "editing"] },
    { category: "analysis", tags: ["deformer"] },
  ];

  assert.deepEqual(collectCategoryCounts(entries), [
    { category: "modeling", count: 2 },
    { category: "analysis", count: 1 },
    { category: "workflow", count: 1 },
  ]);

  assert.deepEqual(collectTagCounts(entries), [
    { tag: "deformer", count: 2 },
    { tag: "editing", count: 2 },
    { tag: "mesh", count: 2 },
    { tag: "symmetry", count: 1 },
  ]);
});

test("comparePluginReleases reports side-by-side differences across framework floor, Cubism, permissions, dependencies, and SHA-256", () => {
  const older = {
    version: "0.1.0",
    channel: "stable",
    status: "active",
    publishedAt: "2026-01-01T00:00:00Z",
    category: "modeling",
    tags: ["mesh"],
    turboismApi: "[0.66.0,1.0.0)",
    requiresCubism: true,
    cubismVersions: ["5.0.00", "5.1.00"],
    platforms: ["windows", "macos"],
    dependencies: [
      { id: "dev.turboism.core", version: "^0.1.0", type: "required", ordering: "none" },
    ],
    permissions: [{ id: "fs.read", scope: "user", reason: "Read model files" }],
    releaseUrl: "https://example.com/v0.1.0",
    downloadUrl: "https://example.com/plugin-0.1.0.jar",
    fileName: "plugin-0.1.0.jar",
    sha256: "aaaa".repeat(16),
    descriptorSha256: "1111".repeat(16),
    size: 1024,
    hotReload: false,
  };
  const latest = {
    ...older,
    version: "0.2.0",
    turboismApi: "[0.67.0,1.0.0)",
    cubismVersions: ["5.0.00", "5.3.04"],
    dependencies: [
      { id: "dev.turboism.core", version: "^0.2.0", type: "required", ordering: "none" },
      { id: "dev.turboism.ui", version: "^0.1.0", type: "optional", ordering: "after" },
    ],
    permissions: [
      { id: "fs.read", scope: "user", reason: "Read model files" },
      { id: "network.http", scope: "application", reason: "Check updates" },
    ],
    fileName: "plugin-0.2.0.jar",
    sha256: "bbbb".repeat(16),
    hotReload: true,
  };

  const diff = comparePluginReleases(older, latest, { stable: "0.67.4" });
  assert.equal(diff.frameworkFloor.changed, true);
  assert.equal(diff.frameworkFloor.selected, "0.66.0+");
  assert.equal(diff.frameworkFloor.latest, "0.67.0+");
  assert.equal(diff.cubism.changed, true);
  assert.equal(diff.cubism.selectedRange, "5.0–5.1");
  assert.equal(diff.cubism.latestRange, "5.0–5.3");
  assert.equal(diff.permissions.changed, true);
  assert.equal(diff.permissions.addedInLatest.length, 1);
  assert.equal(diff.permissions.addedInLatest[0].id, "network.http");
  assert.equal(diff.permissions.removedInLatest.length, 0);
  assert.equal(diff.dependencies.changed, true);
  assert.equal(diff.dependencies.addedInLatest.length, 2);
  assert.equal(diff.dependencies.removedInLatest.length, 1);
  assert.equal(diff.sha256.changed, true);
  assert.equal(diff.sha256.selectedFileName, "plugin-0.1.0.jar");
  assert.equal(diff.sha256.latestFileName, "plugin-0.2.0.jar");

  const identical = comparePluginReleases(latest, latest, { stable: "0.67.4" });
  assert.equal(identical.frameworkFloor.changed, false);
  assert.equal(identical.cubism.changed, false);
  assert.equal(identical.permissions.changed, false);
  assert.equal(identical.dependencies.changed, false);
  assert.equal(identical.sha256.changed, false);
});

test("importing lib/directory.ts does not eagerly load disk catalog and loads/caches snapshot on demand", () => {
  const emptyCwd = tempDir();
  const catalogDir = tempDir();
  try {
    deployPair(catalogDir, {
      catalog: makePopulatedDirectoryCatalog(),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });

    const directoryModuleUrl = pathToFileURL(
      path.resolve(process.cwd(), "lib", "directory.ts"),
    ).href;
    const trustedKeysFile = path.join(catalogDir, "trusted-keys.json");

    const script = `
      const mod = await import(${JSON.stringify(directoryModuleUrl)});
      const hasStaticExports =
        "plugins" in mod || "availableTags" in mod || "availableCategories" in mod;
      const storage = {
        dir: ${JSON.stringify(catalogDir)},
        trustedKeysFile: ${JSON.stringify(trustedKeysFile)},
      };
      const first = mod.loadDirectorySnapshot(storage);
      const second = mod.loadDirectorySnapshot(storage);
      console.log(JSON.stringify({
        hasStaticExports,
        generationId: first.generationId,
        pluginCount: first.plugins.length,
        cachedSameReference: first === second,
      }));
    `;

    const stdout = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: emptyCwd,
      encoding: "utf8",
    }).trim();

    const result = JSON.parse(stdout);
    assert.equal(result.hasStaticExports, false);
    assert.equal(result.generationId, "00000001");
    assert.equal(result.pluginCount, 2);
    assert.equal(result.cachedSameReference, true);
  } finally {
    rmSync(emptyCwd, { recursive: true, force: true });
    rmSync(catalogDir, { recursive: true, force: true });
  }
});

test("loadDirectorySnapshot rejects oversized pointer files and bypasses cached snapshots", () => {
  const dir = tempDir();
  try {
    deployPair(dir, {
      catalog: makePopulatedDirectoryCatalog(),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const storage = { dir, trustedKeysFile: path.join(dir, "trusted-keys.json") };

    // Warm the snapshot cache with a valid generation first.
    const initial = loadDirectorySnapshot(storage);
    assert.equal(initial.generationId, "00000001");

    // Overwrite pointer with an oversized payload (> MAX_POINTER_BYTES).
    writeFileSync(path.join(dir, POINTER_FILE), "00000001" + " ".repeat(MAX_POINTER_BYTES));
    assert.throws(
      () => loadDirectorySnapshot(storage),
      /Verified catalog generation unavailable \(catalog_invalid\)/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadDirectorySnapshot rejects symlinked generation directories and bypasses cached snapshots", () => {
  const dir = tempDir();
  const outside = tempDir();
  try {
    deployPair(dir, {
      catalog: makePopulatedDirectoryCatalog(),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const storage = { dir, trustedKeysFile: path.join(dir, "trusted-keys.json") };

    // Warm the snapshot cache with a valid generation first.
    const initial = loadDirectorySnapshot(storage);
    assert.equal(initial.generationId, "00000001");

    // Replace generations/00000001 with a symlink pointing to an outside copy.
    const genDir = path.join(dir, "generations", "00000001");
    const outsideGenDir = path.join(outside, "00000001");
    cpSync(genDir, outsideGenDir, { recursive: true });
    rmSync(genDir, { recursive: true, force: true });
    symlinkSync(outsideGenDir, genDir);

    assert.throws(
      () => loadDirectorySnapshot(storage),
      /Verified catalog generation unavailable \(catalog_unavailable\)/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("getLivePluginDetail exposes generationId and getPluginReadmes forwards generationId with fallback", async () => {
  const dir = tempDir();
  try {
    deployPair(dir, {
      catalog: makePopulatedDirectoryCatalog(),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const readmeDir = path.join(
      dir,
      "generations",
      "00000001",
      "readmes",
      "dev.turboism.plugin.mcp",
      "0.2.0",
    );
    mkdirSync(readmeDir, { recursive: true });
    writeFileSync(path.join(readmeDir, "README.md"), "# MCP Server\n", "utf8");

    const storage = { dir, trustedKeysFile: path.join(dir, "trusted-keys.json") };
    const detail = await getLivePluginDetail("mcp", storage);
    assert.ok(detail);
    assert.equal(detail.generationId, "00000001");

    const withGen = getPluginReadmes(detail.plugin.id, detail.plugin.recommendedVersion, {
      ...storage,
      generationId: detail.generationId,
    });
    assert.deepEqual(withGen, { en: "# MCP Server\n" });

    // Forwarded Neon generationId ahead of local disk falls back to local generation 00000001.
    const withNeonGen = getPluginReadmes(detail.plugin.id, detail.plugin.recommendedVersion, {
      ...storage,
      generationId: "00000099",
    });
    assert.deepEqual(withNeonGen, { en: "# MCP Server\n" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("normalizeTurboismApiParam strips optional leading v/V and rejects non-strict semver inputs", () => {
  assert.equal(normalizeTurboismApiParam("0.67.4"), "0.67.4");
  assert.equal(normalizeTurboismApiParam("v0.67.4"), "0.67.4");
  assert.equal(normalizeTurboismApiParam("  V0.67.4  "), "0.67.4");
  assert.equal(normalizeTurboismApiParam("0.67"), null);
  assert.equal(normalizeTurboismApiParam("0.67.4-beta"), null);
  assert.equal(normalizeTurboismApiParam("vv0.67.4"), null);
  assert.equal(normalizeTurboismApiParam("01.2.3"), null);
  assert.equal(normalizeTurboismApiParam(""), null);
  assert.equal(normalizeTurboismApiParam("   "), null);
  assert.equal(normalizeTurboismApiParam(null), null);
  assert.equal(normalizeTurboismApiParam(undefined), null);

  const catalog = makeCatalog({
    plugins: [
      makePlugin({
        id: "dev.turboism.plugin.compat-test",
        slug: "compat-test",
        releases: [makeRelease({ version: "0.1.0", turboismApi: "[0.67.0,1.0.0)" })],
      }),
    ],
  });
  const entries = projectCatalogToDirectory(catalog).plugins;

  assert.deepEqual(
    filterPlugins(entries, "", null, null, "en", null, null, null, null, {
      turboismApi: "v0.67.4",
    }).map((p) => p.slug),
    ["compat-test"],
  );
  assert.deepEqual(
    filterPlugins(entries, "", null, null, "en", null, null, null, null, {
      turboismApi: "0.67",
    }),
    [],
  );
  assert.deepEqual(
    filterPlugins(entries, "", null, null, "en", null, null, null, null, {
      turboismApi: "0.67.4-beta",
    }),
    [],
  );
});
