import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildPythonAstRulesDriftSummary,
  comparePythonAstRules,
  parsePythonAstRulesJson,
  renderPythonAstRulesDriftMarkdown,
  verifyScannerRuleKeyConsumption,
} from "../../scripts/sync-python-ast-rules.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts/sync-python-ast-rules.mjs");
const LOCAL_RULES_PATH = path.join(REPO_ROOT, "lib/submissions/python-ast-rules.json");
const SCANNER_PATH = path.join(REPO_ROOT, "lib/submissions/python-ast-scan.mjs");

test("comparePythonAstRules ignores formatting and array ordering while catching semantic drift", () => {
  const baseRules = parsePythonAstRulesJson(readFileSync(LOCAL_RULES_PATH, "utf8"));
  const reordered = structuredClone(baseRules);
  reordered.rules.osProcessAttrs.reverse();
  reordered.rules.pathlibReadMethods.reverse();

  const aligned = comparePythonAstRules(baseRules, reordered);
  assert.equal(aligned.ok, true);
  assert.deepEqual(aligned.errors, []);

  // Missing item, extra item, missing key, extra key, and scalar mismatch
  const drifted = structuredClone(baseRules);
  drifted.rules.osProcessAttrs = drifted.rules.osProcessAttrs.filter(
    (item) => item !== "startfile",
  );
  drifted.rules.osProcessAttrs.push("custom_extra_exec");
  delete drifted.rules.allowedPep263Encodings;
  drifted.rules.unexpectedExtraRule = ["foo"];
  drifted.quotas.maxAstDepth = 64;

  const diff = comparePythonAstRules(baseRules, drifted);
  assert.equal(diff.ok, false);
  assert.deepEqual(diff.missingKeys, ["rules.allowedPep263Encodings"]);
  assert.deepEqual(diff.extraKeys, ["rules.unexpectedExtraRule"]);
  assert.deepEqual(diff.listDiffs, [
    {
      path: "rules.osProcessAttrs",
      missing: ["startfile"],
      extra: ["custom_extra_exec"],
    },
  ]);
  assert.deepEqual(diff.valueMismatches, [
    {
      path: "quotas.maxAstDepth",
      expected: 128,
      actual: 64,
    },
  ]);

  const summary = buildPythonAstRulesDriftSummary({
    comparison: diff,
    upstreamSource: "Turboism/scripts/python_sdk_template/python-ast-rules.json",
  });
  const markdown = renderPythonAstRulesDriftMarkdown(summary);
  assert.match(markdown, /rules\.allowedPep263Encodings/);
  assert.match(markdown, /rules\.unexpectedExtraRule/);
  assert.match(markdown, /startfile/);
  assert.match(markdown, /custom_extra_exec/);
  assert.match(markdown, /quotas\.maxAstDepth/);
});

test("sync-python-ast-rules.mjs CLI exits 0 on semantic match and non-zero on drift with exact report", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "ast-rules-sync-test-"));
  try {
    const baseRules = parsePythonAstRulesJson(readFileSync(LOCAL_RULES_PATH, "utf8"));
    const compactUpstreamPath = path.join(tmpDir, "upstream-compact.json");
    writeFileSync(compactUpstreamPath, JSON.stringify(baseRules), "utf8");

    // Formatting differences (compact JSON vs pretty JSON) must pass with exit code 0
    const okOut = execFileSync(
      process.execPath,
      [SCRIPT_PATH, "--upstream", compactUpstreamPath, "--local", LOCAL_RULES_PATH],
      { encoding: "utf8" },
    );
    assert.match(okOut, /OK:.*semantically aligned/);

    // Introduce drift and verify non-zero exit + missing/extra details
    const driftedLocalPath = path.join(tmpDir, "local-drifted.json");
    const drifted = structuredClone(baseRules);
    drifted.rules.osProcessAttrs = drifted.rules.osProcessAttrs.filter(
      (item) => item !== "startfile",
    );
    drifted.rules.pathlibReadMethods.push("extra_method");
    writeFileSync(driftedLocalPath, `${JSON.stringify(drifted, null, 2)}\n`, "utf8");

    const summaryJsonPath = path.join(tmpDir, "drift.json");
    const summaryMdPath = path.join(tmpDir, "drift.md");
    let failed = false;
    try {
      execFileSync(
        process.execPath,
        [
          SCRIPT_PATH,
          "--upstream",
          compactUpstreamPath,
          "--local",
          driftedLocalPath,
          "--summary-json",
          summaryJsonPath,
          "--summary-md",
          summaryMdPath,
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (error) {
      failed = true;
      assert.notEqual(error.status, 0);
      assert.match(error.stderr, /rules\.osProcessAttrs: missing 1 item\(s\): startfile/);
      assert.match(error.stderr, /rules\.pathlibReadMethods: extra 1 item\(s\): extra_method/);
    }
    assert.equal(failed, true, "Expected non-zero exit code on rules drift");

    const summaryJson = JSON.parse(readFileSync(summaryJsonPath, "utf8"));
    assert.equal(summaryJson.hasDrift, true);
    assert.equal(summaryJson.listDiffs.length, 2);

    // --write syncs local file to match upstream and exits 0
    execFileSync(
      process.execPath,
      [SCRIPT_PATH, "--write", "--upstream", compactUpstreamPath, "--local", driftedLocalPath],
      { encoding: "utf8" },
    );
    const synced = parsePythonAstRulesJson(readFileSync(driftedLocalPath, "utf8"));
    assert.equal(comparePythonAstRules(baseRules, synced).ok, true);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("downstream check-upstream-python-ast-rules.yml workflow is configured for event-driven draft PR sync", () => {
  const workflowPath = path.join(
    REPO_ROOT,
    ".github/workflows/check-upstream-python-ast-rules.yml",
  );
  const workflow = readFileSync(workflowPath, "utf8");
  assert.match(workflow, /types:\s*\[upstream-python-ast-rules-updated\]/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^\s*schedule:/m);
  assert.match(workflow, /issues:\s*write/);
  assert.match(workflow, /actions\/create-github-app-token@[0-9a-f]{40}/);
  assert.match(workflow, /PERMISSION_SYNC_APP_ID/);
  assert.match(workflow, /PERMISSION_SYNC_APP_PRIVATE_KEY/);
  assert.match(workflow, /PERMISSION_SYNC_PR_TOKEN/);
  assert.match(workflow, /scripts\/python_sdk_template\/python-ast-rules\.json/);
  assert.match(workflow, /node scripts\/sync-python-ast-rules\.mjs --upstream\s+/);
  assert.match(workflow, /--draft/);
  assert.match(workflow, /python-ast-rules-drift-tracker/);
  assert.match(workflow, /gh issue create/);
  assert.match(workflow, /gh issue edit/);
});

test("every rules.* key in python-ast-rules.json is consumed by lib/submissions/python-ast-scan.mjs", () => {
  const localRules = parsePythonAstRulesJson(readFileSync(LOCAL_RULES_PATH, "utf8"));
  const scannerSource = readFileSync(SCANNER_PATH, "utf8");

  const result = verifyScannerRuleKeyConsumption(localRules, scannerSource);
  assert.equal(
    result.ok,
    true,
    `Unconsumed rules.* keys in python-ast-scan.mjs: ${result.unconsumedKeys.join(", ")}`,
  );
  assert.deepEqual(result.unconsumedKeys, []);

  // Synthetic unconsumed key must be caught by the guardrail
  const synthetic = structuredClone(localRules);
  synthetic.rules.unconsumedSyntheticRuleSet = ["foo"];
  const syntheticResult = verifyScannerRuleKeyConsumption(synthetic, scannerSource);
  assert.equal(syntheticResult.ok, false);
  assert.deepEqual(syntheticResult.unconsumedKeys, ["rules.unconsumedSyntheticRuleSet"]);
});
