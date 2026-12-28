import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { comparePluginReleases } from "../lib/directory-view.mjs";
import { validateParsedCatalog } from "../lib/catalog-v2/catalog.mjs";
import { validateAndNormalizePythonManifest } from "../lib/catalog-v2/python-manifest.mjs";
import { OWNERSHIP_FORMAT, OWNERSHIP_SCHEMA_VERSION } from "../lib/submissions/ownership.mjs";
import { runSubmissionPreflight } from "../lib/submissions/preflight.mjs";
import { makeCatalog, makePlugin, makeRelease, makeZip } from "./catalog-v2/fixtures.mjs";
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

test("all canonical SDK permission IDs and live catalog IDs are classified in taxonomy and localized in ko, en, zh, and ja", () => {
  const snapshotPath = path.join(REPO_ROOT, "lib/permissions/permission-ids.txt");
  const snapshotIds = parsePermissionIdsText(readFileSync(snapshotPath, "utf8"), snapshotPath);
  assert.ok(
    snapshotIds.length >= 72,
    `expected at least 72 canonical SDK permission IDs, got ${snapshotIds.length}`,
  );
  assert.equal(
    CANONICAL_PERMISSION_IDS.length,
    snapshotIds.length,
    `expected taxonomy count (${CANONICAL_PERMISSION_IDS.length}) to match snapshot count (${snapshotIds.length})`,
  );

  const titlesSource = readFileSync(path.join(REPO_ROOT, "lib/permissions/titles.mjs"), "utf8");
  const localeTitlesByLocale = extractLocalePermissionTitles(titlesSource);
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

const NEW_CUBISM_PERMISSIONS = Object.freeze([
  "turboism.cubism.history.intercept",
  "turboism.cubism.clipboard.intercept",
  "turboism.cubism.texture-atlas.intercept",
  "turboism.cubism.export.observe",
  "turboism.cubism.export.intercept",
  "turboism.cubism.edit-session.intercept",
  "turboism.cubism.temporary-deform.intercept",
  "turboism.cubism.model-object.intercept",
  "turboism.cubism.authoring-transaction.intercept",
  "turboism.cubism.physics-settings.intercept",
  "turboism.cubism.physics-bake.intercept",
  "turboism.cubism.model-template.intercept",
  "turboism.cubism.mesh-edit.intercept",
  "turboism.cubism.psd-replace.intercept",
  "turboism.cubism.animation-resource.intercept",
  "turboism.cubism.parameter-structure.intercept",
  "turboism.cubism.external-app-link.intercept",
]);

test("newly synced Cubism intercept and export permissions are known, classified as model_data/cubism, and localized", () => {
  const titlesSource = readFileSync(path.join(REPO_ROOT, "lib/permissions/titles.mjs"), "utf8");
  const localeTitlesByLocale = extractLocalePermissionTitles(titlesSource);

  for (const id of NEW_CUBISM_PERMISSIONS) {
    assert.equal(isKnownPermissionId(id), true, `expected ${id} to be known`);
    assert.deepEqual(classifyPermission(id), {
      id,
      riskTier: PERMISSION_RISK_TIERS.MODEL_DATA,
      isSystem: false,
      known: true,
      namespaceKey: "cubism",
    });
    for (const locale of REQUIRED_LOCALES) {
      const title = localeTitlesByLocale[locale].get(id);
      assert.ok(
        typeof title === "string" && title.length > 0,
        `expected localized title in "${locale}" for ${id}`,
      );
    }
  }
});

test("Python plugin.json validation accepts new Cubism permissions in v2 shorthand and v3-5 object formats while rejecting unknown IDs", () => {
  const basePythonDescriptor = {
    id: "com.example.cubism-intercept-py",
    name: "Cubism Intercept Helper",
    version: "1.0.0",
    description: "Uses new Cubism intercept and export permissions.",
    language: "py",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: { requiresCubism: true },
    authors: [{ name: "Example Author" }],
  };

  // v2 string shorthand
  const v2Result = validateAndNormalizePythonManifest({
    ...basePythonDescriptor,
    schemaVersion: 2,
    permissions: [...NEW_CUBISM_PERMISSIONS],
  });
  assert.equal(v2Result.ok, true);
  assert.deepEqual(v2Result.issues, []);
  assert.deepEqual(
    v2Result.normalized.permissions.map((perm) => perm.id),
    [...NEW_CUBISM_PERMISSIONS],
  );

  // v3-5 object permissions
  const v3Result = validateAndNormalizePythonManifest({
    ...basePythonDescriptor,
    format: "turboism.plugin.meta",
    schemaVersion: 3,
    license: "MIT",
    category: "modeling",
    tags: ["cubism"],
    permissions: NEW_CUBISM_PERMISSIONS.map((id) => ({
      id,
      scope: "application",
      reason: `Need ${id} for editor workflow integration.`,
    })),
  });
  assert.equal(v3Result.ok, true, JSON.stringify(v3Result.issues));
  assert.deepEqual(v3Result.issues, []);
  assert.deepEqual(
    v3Result.normalized.permissions.map((perm) => perm.id),
    [...NEW_CUBISM_PERMISSIONS],
  );

  // Misspelled/unknown permission must still be rejected
  const invalidV2 = validateAndNormalizePythonManifest({
    ...basePythonDescriptor,
    schemaVersion: 2,
    permissions: ["turboism.cubism.history.intercpet"],
  });
  assert.ok(
    invalidV2.issues.some((issue) => /unknown permission id/i.test(issue.message)),
    `expected unknown permission error, got: ${JSON.stringify(invalidV2.issues)}`,
  );

  const invalidV3 = validateAndNormalizePythonManifest({
    ...basePythonDescriptor,
    schemaVersion: 3,
    permissions: [
      {
        id: "turboism.cubism.clipboard.unknown",
        scope: "application",
        reason: "Invalid permission test.",
      },
    ],
  });
  assert.ok(
    invalidV3.issues.some((issue) => /unknown permission id/i.test(issue.message)),
    `expected unknown permission error, got: ${JSON.stringify(invalidV3.issues)}`,
  );
});

test("Java submission preflight accepts new Cubism permissions and rejects unknown IDs", () => {
  const makeJavaJar = (permissions) => {
    const descriptor = {
      format: "turboism.plugin.meta",
      schemaVersion: 3,
      id: "com.acme.cubism-intercept",
      version: "1.0.0",
      name: "Cubism Intercept Plugin",
      summary: "Intercepts Cubism history, clipboard, texture-atlas, and export operations.",
      license: "MIT",
      turboismApi: "[0.70.0,1.0.0)",
      category: "modeling",
      tags: ["cubism", "intercept"],
      environment: { requiresCubism: true, ui: "swing" },
      entrypoints: ["com.acme.cubismintercept.CubismInterceptPlugin"],
      authors: [{ name: "Acme" }],
      permissions,
      dependencies: [],
    };
    return makeZip([
      { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\n\r\n" },
      { name: "META-INF/turboism/plugin.json", data: JSON.stringify(descriptor) },
      {
        name: "META-INF/turboism/cubism-versions.json",
        data: JSON.stringify({
          format: "turboism.plugin-cubism-versions/v1",
          plugin: descriptor.id,
          supportedVersions: ["5.3.00", "5.3.02"],
        }),
      },
      {
        name: "META-INF/turboism/readme/README.md",
        data: "# Cubism Intercept Plugin\n\nDocumentation.\n",
      },
    ]);
  };

  const baseCatalog = {
    format: "turboism.plugin.catalog",
    schemaVersion: 2,
    catalogVersion: 1,
    publishedAt: "2026-09-01T00:00:00Z",
    plugins: [],
  };
  const baseOwnership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {},
  };

  const validPermissions = NEW_CUBISM_PERMISSIONS.map((id) => ({
    id,
    scope: "application",
    reason: `Use ${id} hook.`,
  }));
  const sharedPreflightInput = {
    slug: "cubism-intercept",
    assetFileName: "cubism-intercept-1.0.0.jar",
    artifactUrl:
      "https://github.com/acme/cubism-intercept/releases/download/v1.0.0/cubism-intercept-1.0.0.jar",
    releaseUrl: "https://github.com/acme/cubism-intercept/releases/tag/v1.0.0",
    sourceRevision: "a".repeat(40),
    publishedAt: "2026-09-10T10:00:00Z",
    submitter: { githubId: 12345, login: "acme-dev" },
    repository: {
      id: 67890,
      url: "https://github.com/acme/cubism-intercept",
      releaseTag: "v1.0.0",
    },
    catalog: baseCatalog,
    ownership: baseOwnership,
  };
  const validResult = runSubmissionPreflight({
    ...sharedPreflightInput,
    jarPathOrBytes: makeJavaJar(validPermissions),
  });
  assert.equal(
    validResult.ok,
    true,
    `expected Java preflight to accept new permissions, got errors: ${JSON.stringify(validResult.errors)}`,
  );

  const invalidResult = runSubmissionPreflight({
    ...sharedPreflightInput,
    jarPathOrBytes: makeJavaJar([
      {
        id: "turboism.cubism.texture-atlas.intercpet",
        scope: "application",
        reason: "Misspelled permission.",
      },
    ]),
  });
  assert.equal(invalidResult.ok, false);
  assert.ok(
    invalidResult.errors.some((issue) => /unknown permission id/i.test(issue.message)),
    `expected unknown permission error, got: ${JSON.stringify(invalidResult.errors)}`,
  );
});

test("Catalog v2 validation accepts new Cubism permissions and rejects unknown IDs", () => {
  const validCatalog = makeCatalog({
    plugins: [
      makePlugin({
        id: "dev.turboism.plugin.intercept-test",
        slug: "intercept-test",
        releases: [
          makeRelease({
            permissions: NEW_CUBISM_PERMISSIONS.map((id) => ({
              id,
              scope: "application",
              reason: `Validate ${id}.`,
            })),
          }),
        ],
      }),
    ],
  });
  const validResult = validateParsedCatalog(validCatalog);
  assert.equal(validResult.ok, true, JSON.stringify(validResult.errors));

  const invalidCatalog = structuredClone(validCatalog);
  invalidCatalog.plugins[0].releases[0].permissions = [
    {
      id: "turboism.cubism.export.unknown",
      scope: "application",
      reason: "Invalid permission.",
    },
  ];
  const invalidResult = validateParsedCatalog(invalidCatalog);
  assert.equal(invalidResult.ok, false);
  assert.ok(
    invalidResult.errors.some((issue) => /unknown permission id/i.test(issue.message)),
    `expected unknown permission error, got: ${JSON.stringify(invalidResult.errors)}`,
  );
});

test("upstream permission drift workflow is configured and sync-permissions --upstream detects missing IDs", () => {
  const workflowPath = path.join(REPO_ROOT, ".github/workflows/check-upstream-permissions.yml");
  const workflow = readFileSync(workflowPath, "utf8");
  assert.match(workflow, /repository_dispatch:/);
  assert.match(workflow, /upstream-permissions-updated/);
  assert.match(workflow, /schedule:/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /repository:\s*turboism\/Turboism/);
  assert.match(workflow, /node scripts\/sync-permissions\.mjs --upstream\s+/);
  assert.match(workflow, /gh pr create[\s\S]*--draft/);
  assert.match(workflow, /SYNC_BRANCH:\s*automation\/sync-upstream-permissions/);

  const scriptPath = path.join(REPO_ROOT, "scripts/sync-permissions.mjs");
  const snapshotPath = path.join(REPO_ROOT, "lib/permissions/permission-ids.txt");
  const snapshotText = readFileSync(snapshotPath, "utf8");
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "turboism-perm-upstream-drift-"));

  try {
    const simulatedLocalSnapshot = path.join(tempDir, "local-missing-one.txt");
    writeFileSync(
      simulatedLocalSnapshot,
      snapshotText.replace("turboism.cubism.history.intercept\n", ""),
      "utf8",
    );
    const driftResult = spawnSync(
      process.execPath,
      [scriptPath, "--upstream", snapshotPath, "--snapshot", simulatedLocalSnapshot],
      { encoding: "utf8" },
    );
    assert.notEqual(driftResult.status, 0);
    assert.match(
      driftResult.stderr,
      /Local snapshot is missing 1 upstream SDK permission\(s\): turboism\.cubism\.history\.intercept/,
    );

    // Simulate upstream adding a new permission and verify --write generates structured JSON & Markdown summaries.
    const simulatedUpstream = path.join(tempDir, "upstream-with-new.txt");
    writeFileSync(
      simulatedUpstream,
      `${snapshotText}turboism.cubism.future-veto.intercept\n`,
      "utf8",
    );
    const writableSnapshot = path.join(tempDir, "writable-snapshot.txt");
    writeFileSync(writableSnapshot, snapshotText, "utf8");
    const summaryJsonPath = path.join(tempDir, "drift-summary.json");
    const summaryMdPath = path.join(tempDir, "drift-summary.md");

    const writeSummaryResult = spawnSync(
      process.execPath,
      [
        scriptPath,
        "--write",
        "--upstream",
        simulatedUpstream,
        "--snapshot",
        writableSnapshot,
        "--summary-json",
        summaryJsonPath,
        "--summary-md",
        summaryMdPath,
      ],
      { encoding: "utf8" },
    );
    assert.notEqual(writeSummaryResult.status, 0);
    const summaryJson = JSON.parse(readFileSync(summaryJsonPath, "utf8"));
    assert.equal(summaryJson.hasDrift, true);
    assert.deepEqual(summaryJson.added, ["turboism.cubism.future-veto.intercept"]);
    assert.deepEqual(summaryJson.removed, []);
    assert.deepEqual(summaryJson.missingInTaxonomy, ["turboism.cubism.future-veto.intercept"]);
    assert.deepEqual(summaryJson.addedDetails, [
      {
        id: "turboism.cubism.future-veto.intercept",
        suggestedRiskTier: "model_data",
        suggestedNamespaceKey: "cubism",
      },
    ]);
    assert.ok(summaryJson.filesToUpdate.includes("lib/permissions/permission-ids.txt"));
    assert.ok(summaryJson.filesToUpdate.includes("lib/permissions/taxonomy.mjs"));
    assert.ok(summaryJson.filesToUpdate.includes("lib/permissions/titles.mjs"));

    const summaryMd = readFileSync(summaryMdPath, "utf8");
    assert.match(summaryMd, /turboism\.cubism\.future-veto\.intercept/);
    assert.match(summaryMd, /lib\/permissions\/taxonomy\.mjs/);
    assert.match(summaryMd, /lib\/permissions\/titles\.mjs/);
    assert.match(summaryMd, /Mark this draft PR ready for review/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
