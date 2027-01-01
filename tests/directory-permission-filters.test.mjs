import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { getLiveDirectoryListingPlugins } from "../lib/directory.ts";
import {
  buildDirectoryReturnHref,
  buildPluginDetailHref,
  filterPlugins,
  normalizePermissionAccessParam,
  normalizePermissionNamespaceParams,
  sanitizeDirectoryQueryString,
} from "../lib/directory-view.mjs";
import {
  PERMISSION_FILE_READ,
  PERMISSION_FILE_WRITE,
  PERMISSION_NETWORK_FETCH,
  PERMISSION_PROCESS_RUN,
  PERMISSION_TAXONOMY,
  SENSITIVE_SYSTEM_PERMISSIONS,
  SYSTEM_PERMISSION_NAMESPACES,
  buildCompactPermissionSummary,
} from "../lib/permissions/taxonomy.mjs";
import { deployPair, makeCatalog, makePlugin, makeRelease } from "./catalog-v2/fixtures.mjs";

const REPO_ROOT = process.cwd();

test("SYSTEM_PERMISSION_NAMESPACES is derived from SENSITIVE_SYSTEM_PERMISSIONS and PERMISSION_TAXONOMY", () => {
  const expectedNamespaces = new Set(
    SENSITIVE_SYSTEM_PERMISSIONS.map((id) => PERMISSION_TAXONOMY[id]?.namespaceKey),
  );
  assert.deepEqual(new Set(SYSTEM_PERMISSION_NAMESPACES), expectedNamespaces);
  assert.deepEqual(SYSTEM_PERMISSION_NAMESPACES, ["file", "network", "process", "host"]);
});

test("buildCompactPermissionSummary deduplicates system IDs and namespaces and omits empty arrays for editor-only plugins", () => {
  const editorOnly = buildCompactPermissionSummary([
    { id: "turboism.cubism.model.read", scope: "application", reason: "Read model" },
    { id: "turboism.ui.panel.register", scope: "application", reason: "Add panel" },
  ]);
  assert.deepEqual(editorOnly, {
    total: 2,
    hasSystemAccess: false,
  });
  assert.equal("systemPermissionIds" in editorOnly, false);
  assert.equal("systemNamespaces" in editorOnly, false);

  const systemSummary = buildCompactPermissionSummary([
    { id: PERMISSION_FILE_READ, scope: "user", reason: "Read files" },
    { id: PERMISSION_FILE_WRITE, scope: "user", reason: "Write files" },
    { id: PERMISSION_FILE_READ, scope: "application", reason: "Duplicate id" },
    { id: PERMISSION_PROCESS_RUN, scope: "user", reason: "Run tool" },
    { id: "turboism.ui.toolbar.register", scope: "application", reason: "Toolbar" },
  ]);
  assert.deepEqual(systemSummary, {
    total: 5,
    hasSystemAccess: true,
    systemPermissionIds: [PERMISSION_FILE_READ, PERMISSION_FILE_WRITE, PERMISSION_PROCESS_RUN],
    systemNamespaces: ["file", "process"],
  });
});

test("getLiveDirectoryListingPlugins projects permissionSummary from recommended release rather than latest preview", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "dir-perm-proj-"));
  try {
    const stableRelease = makeRelease({
      version: "1.0.0",
      channel: "stable",
      publishedAt: "2026-01-01T00:00:00Z",
      permissions: [
        { id: "turboism.cubism.model.read", scope: "application", reason: "Read model" },
      ],
    });
    const previewRelease = makeRelease({
      version: "2.0.0",
      channel: "preview",
      publishedAt: "2026-02-01T00:00:00Z",
      permissions: [
        { id: PERMISSION_PROCESS_RUN, scope: "user", reason: "Experimental CLI runner" },
        { id: PERMISSION_NETWORK_FETCH, scope: "user", reason: "Experimental fetch" },
      ],
    });
    const plugin = makePlugin({
      id: "dev.turboism.plugin.sample",
      slug: "sample",
      releases: [stableRelease, previewRelease],
    });
    const catalog = makeCatalog({ plugins: [plugin] });
    deployPair(dir, {
      catalog,
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });

    const listings = await getLiveDirectoryListingPlugins({
      dir,
      trustedKeysFile: path.join(dir, "trusted-keys.json"),
      env: {},
    });
    assert.equal(listings.length, 1);
    assert.equal(listings[0].recommendedVersion, "1.0.0");
    assert.equal(listings[0].latestVersion, "2.0.0");
    assert.deepEqual(listings[0].permissionSummary, {
      total: 1,
      hasSystemAccess: false,
    });
    // Guardrail: full permissions array and reason strings must not be serialized onto listing entries
    assert.equal("permissions" in listings[0], false);
    assert.equal("releases" in listings[0], false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("live catalog listing permissionSummary matches static audit counts and keeps payload delta <= 5 KB", async () => {
  const listings = await getLiveDirectoryListingPlugins({ env: {} });
  assert.ok(listings.length > 0, "Expected non-empty live directory listings");

  for (const entry of listings) {
    assert.ok(entry.permissionSummary, `Missing permissionSummary on ${entry.id}`);
    assert.ok(
      entry.permissionSummary.total > 0,
      `Expected non-zero declared permissions on ${entry.id}`,
    );
    assert.equal(
      "permissions" in entry,
      false,
      `Must not serialize full permissions on ${entry.id}`,
    );
  }

  const withSummaryBytes = Buffer.byteLength(JSON.stringify(listings), "utf8");
  const withoutSummaryBytes = Buffer.byteLength(
    JSON.stringify(
      listings.map((entry) => {
        const rest = { ...entry };
        delete rest.permissionSummary;
        return rest;
      }),
    ),
    "utf8",
  );
  const deltaBytes = withSummaryBytes - withoutSummaryBytes;
  assert.ok(
    deltaBytes <= 5120,
    `Expected permissionSummary payload delta <= 5120 bytes (5 KB), got ${deltaBytes} bytes`,
  );

  const editorOnly = filterPlugins(listings, "", null, null, "en", null, null, null, null, {
    permissionAccess: "editor-only",
  });
  const systemOnly = filterPlugins(listings, "", null, null, "en", null, null, null, null, {
    permissionAccess: "system",
  });
  assert.equal(editorOnly.length + systemOnly.length, listings.length);
  assert.ok(editorOnly.every((item) => item.permissionSummary?.hasSystemAccess === false));
  assert.ok(systemOnly.every((item) => item.permissionSummary?.hasSystemAccess === true));

  const filePlugins = filterPlugins(listings, "", null, null, "en", null, null, null, null, {
    permissionNamespaces: ["file"],
  });
  const processPlugins = filterPlugins(listings, "", null, null, "en", null, null, null, null, {
    permissionNamespaces: ["process"],
  });
  const networkPlugins = filterPlugins(listings, "", null, null, "en", null, null, null, null, {
    permissionNamespaces: ["network"],
  });
  const fileAndProcess = filterPlugins(listings, "", null, null, "en", null, null, null, null, {
    permissionNamespaces: ["file", "process"],
  });
  assert.ok(filePlugins.length > 0);
  assert.ok(processPlugins.length > 0);
  assert.ok(networkPlugins.length > 0);
  assert.ok(
    fileAndProcess.every(
      (item) =>
        item.permissionSummary?.systemNamespaces?.includes("file") &&
        item.permissionSummary?.systemNamespaces?.includes("process"),
    ),
  );
  assert.ok(fileAndProcess.length <= Math.min(filePlugins.length, processPlugins.length));

  // Combining editor-only with a system namespace yields empty set
  const impossible = filterPlugins(listings, "", null, null, "en", null, null, null, null, {
    permissionAccess: "editor-only",
    permissionNamespaces: ["file"],
  });
  assert.equal(impossible.length, 0);
});

test("normalizePermissionAccessParam, normalizePermissionNamespaceParams, sanitizeDirectoryQueryString, and buildDirectoryReturnHref handle valid and invalid params", () => {
  assert.equal(normalizePermissionAccessParam("editor-only"), "editor-only");
  assert.equal(normalizePermissionAccessParam(" SYSTEM "), "system");
  assert.equal(normalizePermissionAccessParam("admin"), null);
  assert.equal(normalizePermissionAccessParam(""), null);
  assert.equal(normalizePermissionAccessParam(null), null);

  assert.deepEqual(normalizePermissionNamespaceParams(["file", "FILE", "process", "cubism", ""]), [
    "file",
    "process",
  ]);
  assert.deepEqual(normalizePermissionNamespaceParams("network"), ["network"]);
  assert.deepEqual(normalizePermissionNamespaceParams("invalid"), []);

  assert.equal(
    sanitizeDirectoryQueryString("?access=EDITOR-ONLY&perm=file&perm=FILE&perm=bogus&foo=bar"),
    "access=editor-only&perm=file",
  );
  assert.equal(
    sanitizeDirectoryQueryString("access=invalid&perm=network&perm=process&runtime=python"),
    "perm=network&perm=process&runtime=python",
  );

  const detailHref = buildPluginDetailHref("/sample", "access=system&perm=file&perm=process");
  const fromParam = new URL(detailHref, "https://example.test").searchParams.get("from");
  assert.equal(buildDirectoryReturnHref(fromParam), "/?access=system&perm=file&perm=process");
});

test("4-locale permission filter translations are complete and language-provider stays compact", () => {
  const source = readFileSync(path.join(REPO_ROOT, "components/language-provider.tsx"), "utf8");
  for (const key of [
    "permissionFilterLabel",
    "permissionAccessAll",
    "permissionAccessEditorOnly",
    "permissionAccessSystem",
    "permissionNamespaceFilterLabel",
    "permissionNamespaceShortLabels",
    "permissionSwitchHint",
    "permissionCardLinkAria",
  ]) {
    const matches = source.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in Copy type and all 4 locales (ko, en, zh, ja), found ${matches.length}`,
    );
  }
  assert.ok(
    Buffer.byteLength(source, "utf8") < 70_000,
    `Expected components/language-provider.tsx < 70 KiB, got ${Buffer.byteLength(source, "utf8")} bytes`,
  );
});

test("server-paginated /api/directory payload and client query string support access and perm filters with live facet counts", async () => {
  const { buildDirectoryPagePayload, handleGetDirectoryPage } = await import("../lib/directory.ts");
  const queryClientSource = readFileSync(
    path.join(REPO_ROOT, "lib/directory-query-client.ts"),
    "utf8",
  );
  assert.match(queryClientSource, /params\.set\("access", query\.access\)/);
  assert.match(queryClientSource, /params\.append\("perm", trimmed\)/);

  const listings = await getLiveDirectoryListingPlugins({ env: {} });

  const defaultPayload = buildDirectoryPagePayload(listings, {}, {});
  assert.equal(defaultPayload.facets.permissionAccessCounts.all, listings.length);
  assert.equal(
    defaultPayload.facets.permissionAccessCounts.editorOnly +
      defaultPayload.facets.permissionAccessCounts.system,
    listings.length,
  );
  assert.deepEqual(
    defaultPayload.facets.permissionNamespaceCounts.map((entry) => entry.namespace),
    [...SYSTEM_PERMISSION_NAMESPACES],
  );

  const editorOnlyPayload = buildDirectoryPagePayload(listings, {}, { access: "editor-only" });
  assert.equal(
    editorOnlyPayload.pagination.totalItems,
    defaultPayload.facets.permissionAccessCounts.editorOnly,
  );
  assert.ok(editorOnlyPayload.items.every((item) => !item.permissionSummary?.hasSystemAccess));
  assert.deepEqual(
    editorOnlyPayload.facets.permissionNamespaceCounts,
    defaultPayload.facets.permissionNamespaceCounts,
  );
  assert.ok(editorOnlyPayload.facets.permissionNamespaceCounts.some((entry) => entry.count > 0));

  const impossiblePayload = buildDirectoryPagePayload(
    listings,
    {},
    { access: "editor-only", perm: ["file"] },
  );
  assert.equal(impossiblePayload.pagination.totalItems, 0);
  assert.ok(impossiblePayload.facets.permissionNamespaceCounts.every((entry) => entry.count === 0));

  const response = await handleGetDirectoryPage(
    new Request("https://example.test/api/directory?access=system&perm=file"),
    { env: {} },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.pagination.totalItems > 0);
  assert.ok(
    body.items.every(
      (item) =>
        item.permissionSummary?.hasSystemAccess === true &&
        item.permissionSummary?.systemNamespaces?.includes("file"),
    ),
  );
});
