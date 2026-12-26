import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { comparePluginReleases } from "../lib/directory-view.mjs";
import {
  CANONICAL_PERMISSION_IDS,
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
  isKnownPermissionId,
  resolvePermissionTitle,
  summarizePermissionRisks,
} from "../lib/permissions/taxonomy.mjs";
import {
  REQUIRED_LOCALES,
  extractLocalePermissionTitles,
  parsePermissionIdsText,
  verifyPermissionContract,
} from "../scripts/sync-permissions.mjs";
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

test("all 55 canonical SDK permission IDs and live catalog IDs are classified in taxonomy and localized in ko, en, zh, and ja", () => {
  const snapshotPath = path.join(REPO_ROOT, "lib/permissions/permission-ids.txt");
  const snapshotIds = parsePermissionIdsText(readFileSync(snapshotPath, "utf8"), snapshotPath);
  assert.equal(
    snapshotIds.length,
    55,
    `expected 55 canonical SDK permission IDs, got ${snapshotIds.length}`,
  );
  assert.equal(CANONICAL_PERMISSION_IDS.length, 55);

  const languageProviderSource = readFileSync(
    path.join(REPO_ROOT, "components/language-provider.tsx"),
    "utf8",
  );
  const localeTitlesByLocale = extractLocalePermissionTitles(languageProviderSource);
  const contractReport = verifyPermissionContract({
    snapshotIds,
    taxonomyIds: CANONICAL_PERMISSION_IDS,
    localeTitlesByLocale,
  });
  assert.equal(contractReport.ok, true, contractReport.errors.join("\n"));

  for (const id of snapshotIds) {
    assert.equal(isKnownPermissionId(id), true, `isKnownPermissionId should accept ${id}`);
    assert.ok(
      Object.prototype.hasOwnProperty.call(PERMISSION_TAXONOMY, id),
      `missing taxonomy entry for ${id}`,
    );
    const classified = classifyPermission(id);
    assert.equal(classified.known, true);
    assert.ok(PERMISSION_RISK_TIER_ORDER.includes(classified.riskTier));
    assert.equal(classified.isSystem, SENSITIVE_SYSTEM_PERMISSIONS.includes(id));

    for (const locale of REQUIRED_LOCALES) {
      const title = localeTitlesByLocale[locale].get(id);
      assert.ok(
        typeof title === "string" && title.length > 0,
        `expected non-empty localized title in "${locale}" for ${id}`,
      );
    }
  }

  // Every live catalog permission ID must also belong to the canonical vocabulary.
  const catalog = JSON.parse(readFileSync(path.join(REPO_ROOT, "catalog/v2/catalog.json"), "utf8"));
  for (const plugin of catalog.plugins ?? []) {
    for (const release of plugin.releases ?? []) {
      for (const perm of release.permissions ?? []) {
        assert.equal(
          isKnownPermissionId(perm.id),
          true,
          `live catalog permission ${perm.id} is not in canonical SDK vocabulary`,
        );
      }
    }
  }
});

test("isKnownPermissionId rejects unknown, misspelled, whitespace-padded, and non-string IDs", () => {
  const invalidIds = [
    "turboism.cubism.unknown.read",
    "turboism.cubism.model.raed",
    " turboism.file.read ",
    "turboism.file.read ",
    "",
    null,
    undefined,
    42,
    {},
    "toString",
    "constructor",
  ];
  for (const id of invalidIds) {
    assert.equal(isKnownPermissionId(id), false, `expected false for ${String(id)}`);
  }
});

test("sync-permissions.mjs CLI fails with explicit missing/extra items on vocabulary drift", () => {
  const scriptPath = path.join(REPO_ROOT, "scripts/sync-permissions.mjs");
  const snapshotPath = path.join(REPO_ROOT, "lib/permissions/permission-ids.txt");
  const snapshotText = readFileSync(snapshotPath, "utf8");
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "turboism-perm-sync-"));

  try {
    // 1. Snapshot missing a canonical permission -> non-zero exit naming the extra taxonomy ID.
    const missingOnePath = path.join(tempDir, "missing-one.txt");
    writeFileSync(
      missingOnePath,
      snapshotText.replace("turboism.ui.dialog.automate\n", ""),
      "utf8",
    );
    const missingResult = spawnSync(process.execPath, [scriptPath, "--snapshot", missingOnePath], {
      encoding: "utf8",
    });
    assert.notEqual(missingResult.status, 0);
    assert.match(missingResult.stderr, /turboism\.ui\.dialog\.automate/);

    // 2. Snapshot with an extra unmapped permission -> non-zero exit naming the missing taxonomy/i18n ID.
    const extraOnePath = path.join(tempDir, "extra-one.txt");
    writeFileSync(extraOnePath, `${snapshotText}turboism.cubism.future.intercept\n`, "utf8");
    const extraResult = spawnSync(process.execPath, [scriptPath, "--snapshot", extraOnePath], {
      encoding: "utf8",
    });
    assert.notEqual(extraResult.status, 0);
    assert.match(extraResult.stderr, /turboism\.cubism\.future\.intercept/);

    // 3. --write updates snapshot from upstream and reports remaining taxonomy/i18n gaps.
    const writableSnapshot = path.join(tempDir, "writable-snapshot.txt");
    writeFileSync(writableSnapshot, snapshotText, "utf8");
    const writeResult = spawnSync(
      process.execPath,
      [scriptPath, "--write", "--upstream", extraOnePath, "--snapshot", writableSnapshot],
      { encoding: "utf8" },
    );
    assert.notEqual(writeResult.status, 0);
    assert.match(readFileSync(writableSnapshot, "utf8"), /turboism\.cubism\.future\.intercept/);
    assert.match(writeResult.stderr, /PERMISSION_TAXONOMY/);
    assert.match(writeResult.stderr, /turboism\.cubism\.future\.intercept/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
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
