import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { comparePluginReleases } from "../lib/directory-view.mjs";
import {
  PERMISSION_FILE_READ,
  PERMISSION_FILE_WRITE,
  PERMISSION_HOST_UNSAFE,
  PERMISSION_NETWORK_FETCH,
  PERMISSION_PROCESS_RUN,
  PERMISSION_RISK_TIER_ORDER,
  PERMISSION_RISK_TIERS,
  PERMISSION_TAXONOMY,
  SENSITIVE_SYSTEM_PERMISSIONS,
  classifyPermission,
  classifyReleaseDiffPermissions,
  groupPermissionsByRiskTier,
  resolvePermissionTitle,
  summarizePermissionRisks,
} from "../lib/permissions/taxonomy.mjs";
import {
  PERMISSION_FILE_READ as SCORING_FILE_READ,
  PERMISSION_FILE_WRITE as SCORING_FILE_WRITE,
  PERMISSION_HOST_UNSAFE as SCORING_HOST_UNSAFE,
  PERMISSION_NETWORK_FETCH as SCORING_NETWORK_FETCH,
  PERMISSION_PROCESS_RUN as SCORING_PROCESS_RUN,
} from "../lib/submissions/capability-scoring.mjs";

const REPO_ROOT = process.cwd();

test("submission scanners and capability-scoring share canonical system permission constants from taxonomy", () => {
  assert.equal(SCORING_PROCESS_RUN, PERMISSION_PROCESS_RUN);
  assert.equal(SCORING_NETWORK_FETCH, PERMISSION_NETWORK_FETCH);
  assert.equal(SCORING_FILE_READ, PERMISSION_FILE_READ);
  assert.equal(SCORING_FILE_WRITE, PERMISSION_FILE_WRITE);
  assert.equal(SCORING_HOST_UNSAFE, PERMISSION_HOST_UNSAFE);

  assert.deepEqual(SENSITIVE_SYSTEM_PERMISSIONS, [
    "turboism.process.run",
    "turboism.network.fetch",
    "turboism.file.read",
    "turboism.file.write",
    "turboism.host.unsafe",
  ]);

  for (const scannerFile of [
    "lib/submissions/bytecode-scan.mjs",
    "lib/submissions/python-ast-scan.mjs",
    "lib/submissions/capability-scoring.mjs",
  ]) {
    const source = readFileSync(path.join(REPO_ROOT, scannerFile), "utf8");
    assert.match(
      source,
      /from\s+["']\.\.\/permissions\/taxonomy\.mjs["']/,
      `${scannerFile} must import sensitive permission constants from ../permissions/taxonomy.mjs`,
    );
  }
});

test("all live catalog permission IDs and host.unsafe are classified in taxonomy and localized in en, zh, ja, and ko", () => {
  const catalog = JSON.parse(readFileSync(path.join(REPO_ROOT, "catalog/v2/catalog.json"), "utf8"));
  const catalogPermIds = new Set([PERMISSION_HOST_UNSAFE]);

  for (const plugin of catalog.plugins ?? []) {
    for (const release of plugin.releases ?? []) {
      for (const perm of release.permissions ?? []) {
        catalogPermIds.add(perm.id);
      }
    }
  }

  assert.ok(
    catalogPermIds.size >= 45,
    `expected at least 45 permission IDs, got ${catalogPermIds.size}`,
  );

  for (const id of catalogPermIds) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(PERMISSION_TAXONOMY, id),
      `missing taxonomy entry for ${id}`,
    );
    const classified = classifyPermission(id);
    assert.equal(classified.known, true);
    assert.ok(PERMISSION_RISK_TIER_ORDER.includes(classified.riskTier));
    assert.equal(classified.isSystem, SENSITIVE_SYSTEM_PERMISSIONS.includes(id));
  }

  const languageProviderSource = readFileSync(
    path.join(REPO_ROOT, "components/language-provider.tsx"),
    "utf8",
  );

  // Verify every permission ID appears in all 4 locale blocks (ko, en, zh, ja).
  for (const id of catalogPermIds) {
    const escaped = id.replace(/\./g, "\\.");
    const matches = languageProviderSource.match(new RegExp(`"${escaped}":\\s*"[^"]+"`, "g")) ?? [];
    assert.equal(
      matches.length,
      4,
      `expected 4 localized permissionTitles entries (ko/en/zh/ja) for ${id}, found ${matches.length}`,
    );
  }
});

test("unknown future turboism.* IDs and malformed inputs resolve deterministically without throwing", () => {
  const cases = [
    ["turboism.process.spawn", PERMISSION_RISK_TIERS.SYSTEM, true, "process"],
    ["turboism.network.socket", PERMISSION_RISK_TIERS.SYSTEM, true, "network"],
    ["turboism.file.delete", PERMISSION_RISK_TIERS.SYSTEM, true, "file"],
    ["turboism.host.native", PERMISSION_RISK_TIERS.SYSTEM, true, "host"],
    ["turboism.cubism.future.read", PERMISSION_RISK_TIERS.MODEL_DATA, false, "cubism"],
    ["turboism.config.global.write", PERMISSION_RISK_TIERS.MODEL_DATA, false, "config"],
    ["turboism.ui.dock.contribute", PERMISSION_RISK_TIERS.EDITOR_UI, false, "ui"],
    ["turboism.experimental.custom", PERMISSION_RISK_TIERS.MODEL_DATA, false, "unknown"],
    ["  turboism.file.read  ", PERMISSION_RISK_TIERS.SYSTEM, true, "file"],
    ["", PERMISSION_RISK_TIERS.MODEL_DATA, false, "unknown"],
    [null, PERMISSION_RISK_TIERS.MODEL_DATA, false, "unknown"],
    [undefined, PERMISSION_RISK_TIERS.MODEL_DATA, false, "unknown"],
  ];

  for (const [input, expectedTier, expectedSystem, expectedNamespace] of cases) {
    const result = classifyPermission(input);
    assert.equal(result.riskTier, expectedTier, `tier mismatch for ${String(input)}`);
    assert.equal(result.isSystem, expectedSystem, `isSystem mismatch for ${String(input)}`);
    assert.equal(result.namespaceKey, expectedNamespace, `namespace mismatch for ${String(input)}`);
  }

  const labels = {
    byId: { "turboism.file.read": "Read local files" },
    byNamespace: {
      network: "Network access capability",
      ui: "Editor UI extension",
      unknown: "Additional plugin capability",
    },
  };

  assert.equal(resolvePermissionTitle("turboism.file.read", labels), "Read local files");
  assert.equal(resolvePermissionTitle("turboism.network.ws", labels), "Network access capability");
  assert.equal(resolvePermissionTitle("turboism.ui.widget.add", labels), "Editor UI extension");
  assert.equal(
    resolvePermissionTitle("turboism.future.something", labels),
    "Additional plugin capability",
  );
  assert.equal(resolvePermissionTitle("turboism.custom.x", null), "turboism.custom.x");
});

test("groupPermissionsByRiskTier and summarizePermissionRisks order system -> model_data -> editor_ui", () => {
  const perms = [
    { id: "turboism.ui.menu.contribute", scope: "application", reason: "Add menu" },
    { id: "turboism.cubism.model.read", scope: "application", reason: "Read model" },
    { id: "turboism.file.write", scope: "application", reason: "Write files" },
    { id: "turboism.process.run", scope: "application", reason: "Run CLI" },
    { id: "turboism.ui.status.notify", scope: "application", reason: "Notify" },
  ];

  const groups = groupPermissionsByRiskTier(perms);
  assert.deepEqual(
    groups.map((g) => g.tier),
    [
      PERMISSION_RISK_TIERS.SYSTEM,
      PERMISSION_RISK_TIERS.MODEL_DATA,
      PERMISSION_RISK_TIERS.EDITOR_UI,
    ],
  );

  const summary = summarizePermissionRisks(perms);
  assert.equal(summary.total, 5);
  assert.equal(summary.hasSystemAccess, true);
  assert.deepEqual(summary.counts, { system: 2, model_data: 1, editor_ui: 2 });
  assert.deepEqual(
    summary.systemPermissions.map((item) => item.permission.id),
    ["turboism.file.write", "turboism.process.run"],
  );

  const nonSystemSummary = summarizePermissionRisks([
    { id: "turboism.ui.menu.contribute", scope: "application", reason: "Menu" },
  ]);
  assert.equal(nonSystemSummary.hasSystemAccess, false);
  assert.equal(nonSystemSummary.counts.system, 0);
  assert.equal(nonSystemSummary.counts.editor_ui, 1);
});

test("classifyReleaseDiffPermissions marks added, removed, unchanged, and newly added system capabilities", () => {
  const olderRelease = {
    version: "0.67.0",
    turboismApi: "0.67.0",
    requiresCubism: false,
    cubismVersions: [],
    permissions: [
      { id: "turboism.ui.menu.contribute", scope: "application", reason: "Menu" },
      { id: "turboism.cubism.model.read", scope: "application", reason: "Read model" },
    ],
    dependencies: [],
    sha256: "aaa",
    fileName: "plugin-0.67.0.jar",
  };
  const latestRelease = {
    version: "0.68.0",
    turboismApi: "0.68.0",
    requiresCubism: false,
    cubismVersions: [],
    permissions: [
      { id: "turboism.ui.menu.contribute", scope: "application", reason: "Menu" },
      { id: "turboism.file.write", scope: "application", reason: "Write files" },
      { id: "turboism.ui.dialog.contribute", scope: "application", reason: "Dialog" },
    ],
    dependencies: [],
    sha256: "bbb",
    fileName: "plugin-0.68.0.jar",
  };

  const diff = comparePluginReleases(olderRelease, latestRelease);
  const classified = classifyReleaseDiffPermissions(diff.permissions);

  assert.equal(classified.addedSystemCount, 1);
  assert.deepEqual(
    classified.selected.map((item) => [
      item.permission.id,
      item.status,
      item.classification.riskTier,
    ]),
    [
      ["turboism.ui.menu.contribute", "unchanged", "editor_ui"],
      ["turboism.cubism.model.read", "removed", "model_data"],
    ],
  );
  assert.deepEqual(
    classified.latest.map((item) => [
      item.permission.id,
      item.status,
      item.classification.riskTier,
    ]),
    [
      ["turboism.ui.menu.contribute", "unchanged", "editor_ui"],
      ["turboism.file.write", "added", "system"],
      ["turboism.ui.dialog.contribute", "added", "editor_ui"],
    ],
  );
});
