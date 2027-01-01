import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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

function extractStepRunScript(workflow, stepMarker) {
  const stepStart = workflow.indexOf(stepMarker);
  assert.notEqual(stepStart, -1, `could not find step ${stepMarker}`);
  const runMarker = "        run: |\n";
  const runStart = workflow.indexOf(runMarker, stepStart);
  assert.notEqual(runStart, -1, `could not find run block in step ${stepMarker}`);
  const lines = workflow.slice(runStart + runMarker.length).split("\n");
  const scriptLines = [];
  for (const line of lines) {
    if (line.length === 0) {
      scriptLines.push("");
      continue;
    }
    if (!line.startsWith("          ")) {
      break;
    }
    scriptLines.push(line.slice(10));
  }
  return scriptLines.join("\n");
}

function parseGithubOutputFile(filePath) {
  const outputs = {};
  const text = readFileSync(filePath, "utf8");
  for (const line of text.split("\n")) {
    if (!line) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    outputs[line.slice(0, eqIdx)] = line.slice(eqIdx + 1);
  }
  return outputs;
}

test("downstream check-upstream-python-ast-rules.yml workflow is configured for unified App auth, scheduled fallback, and job-level tracking issue", () => {
  const workflowPath = path.join(
    REPO_ROOT,
    ".github/workflows/check-upstream-python-ast-rules.yml",
  );
  const workflow = readFileSync(workflowPath, "utf8");
  assert.match(workflow, /types:\s*\[upstream-python-ast-rules-updated\]/);
  assert.match(workflow, /schedule:\n\s+- cron: "0 6 \* \* \*"/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /workflow_call:/);
  assert.match(workflow, /^permissions:\n  contents: read\n\n/m);
  assert.doesNotMatch(workflow, /^  contents:\s*write$/m);
  assert.doesNotMatch(workflow, /^  pull-requests:\s*write$/m);
  assert.doesNotMatch(workflow, /^  issues:\s*write$/m);
  assert.match(workflow, /report-drift-issue:[\s\S]*?permissions:\n      issues: write/);
  assert.match(workflow, /actions\/create-github-app-token@[0-9a-f]{40}\b/);
  assert.match(workflow, /PERMISSION_SYNC_APP_ID/);
  assert.match(workflow, /PERMISSION_SYNC_APP_PRIVATE_KEY/);
  assert.match(workflow, /permission-contents:\s*write/);
  assert.match(workflow, /permission-pull-requests:\s*write/);
  assert.doesNotMatch(workflow, /permission-issues:\s*write/);
  assert.doesNotMatch(workflow, /PERMISSION_SYNC_PR_TOKEN/);
  assert.doesNotMatch(workflow, /token_source=github-token/);
  assert.match(workflow, /GH_TOKEN:\s*\$\{\{\s*steps\.app_token\.outputs\.token\s*\}\}/);
  assert.match(workflow, /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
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

test("check-upstream-python-ast-rules.yml validates token and PR API before pushing, falls back to deduplicated tracking issue, and idempotently creates or updates draft PR", () => {
  const workflowPath = path.join(
    REPO_ROOT,
    ".github/workflows/check-upstream-python-ast-rules.yml",
  );
  const workflow = readFileSync(workflowPath, "utf8");
  const syncScript = extractStepRunScript(
    workflow,
    "- name: Sync snapshot and create or update draft PR",
  );
  const fallbackIssueScript = extractStepRunScript(
    workflow,
    "- name: Create or update deduplicated tracking issue",
  );

  const tempDir = mkdtempSync(path.join(os.tmpdir(), "turboism-ast-preflight-"));
  try {
    const fakeBinDir = path.join(tempDir, "bin");
    const runnerTemp = path.join(tempDir, "runner-temp");
    const stateFile = path.join(tempDir, "gh-state.json");
    const callsLog = path.join(tempDir, "gh-calls.log");
    const summaryFile = path.join(tempDir, "step-summary.md");
    const githubOutputFile = path.join(tempDir, "github-output.txt");
    const workRepo = path.join(tempDir, "work-repo");

    const run = (cmd, args, opts = {}) => {
      const res = spawnSync(cmd, args, { encoding: "utf8", ...opts });
      assert.equal(
        res.status,
        0,
        `${cmd} ${args.join(" ")} failed (exit ${res.status}):\n${res.stdout}\n${res.stderr}`,
      );
      return res;
    };

    run("mkdir", [
      "-p",
      fakeBinDir,
      runnerTemp,
      path.join(workRepo, "lib/submissions"),
      path.join(workRepo, "scripts/lib"),
      path.join(workRepo, "upstream-turboism/scripts/python_sdk_template"),
    ]);

    for (const rel of [
      "lib/submissions/python-ast-rules.json",
      "scripts/lib/upstream-sync-cli.mjs",
      "scripts/sync-python-ast-rules.mjs",
    ]) {
      writeFileSync(path.join(workRepo, rel), readFileSync(path.join(REPO_ROOT, rel), "utf8"));
    }

    // Upstream has one extra rule entry to force drift
    const upstreamRules = parsePythonAstRulesJson(readFileSync(LOCAL_RULES_PATH, "utf8"));
    upstreamRules.rules.osProcessAttrs.push("preflight_test_exec");
    writeFileSync(
      path.join(workRepo, "upstream-turboism/scripts/python_sdk_template/python-ast-rules.json"),
      `${JSON.stringify(upstreamRules, null, 2)}\n`,
      "utf8",
    );

    const bareRemote = path.join(tempDir, "remote.git");
    run("git", ["init", "--bare", bareRemote]);
    run("git", ["init", "-b", "main"], { cwd: workRepo });
    run("git", ["config", "user.name", "Test User"], { cwd: workRepo });
    run("git", ["config", "user.email", "test@example.com"], { cwd: workRepo });
    run("git", ["add", "lib", "scripts"], { cwd: workRepo });
    run("git", ["commit", "-m", "initial"], { cwd: workRepo });

    run(
      "git",
      [
        "config",
        `url.${bareRemote}.insteadOf`,
        "https://x-access-token:fake-app-token@github.com/turboism/turboism-plugin-directory.git",
      ],
      { cwd: workRepo },
    );

    const mockGhPath = path.join(fakeBinDir, "gh");
    writeFileSync(
      mockGhPath,
      `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const statePath = process.env.MOCK_GH_STATE;
const callsPath = process.env.MOCK_GH_CALLS;
appendFileSync(callsPath, JSON.stringify(args) + "\\n");
const state = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, "utf8"))
  : { prNumber: null, bodies: [], issueNumber: null, issueTitles: [], issueBodies: [] };

if (args[0] === "api") {
  if (process.env.MOCK_API_FAIL === "true") {
    process.stderr.write("gh: Resource not accessible by integration (HTTP 403)\\n");
    process.exit(1);
  }
  process.stdout.write("[]\\n");
  process.exit(0);
}
if (args[0] === "pr" && args[1] === "list") {
  process.stdout.write(state.prNumber ? String(state.prNumber) : "");
  process.exit(0);
}
if (args[0] === "pr" && args[1] === "create") {
  const bodyIdx = args.indexOf("--body-file");
  state.prNumber = 202;
  state.bodies.push(bodyIdx >= 0 ? readFileSync(args[bodyIdx + 1], "utf8") : "");
  writeFileSync(statePath, JSON.stringify(state));
  process.stdout.write("https://github.com/turboism/turboism-plugin-directory/pull/202\\n");
  process.exit(0);
}
if (args[0] === "pr" && args[1] === "edit") {
  const bodyIdx = args.indexOf("--body-file");
  state.bodies.push(bodyIdx >= 0 ? readFileSync(args[bodyIdx + 1], "utf8") : "");
  writeFileSync(statePath, JSON.stringify(state));
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "list") {
  process.stdout.write(state.issueNumber ? String(state.issueNumber) : "");
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "create") {
  const titleIdx = args.indexOf("--title");
  const bodyIdx = args.indexOf("--body-file");
  state.issueNumber = 303;
  state.issueTitles.push(titleIdx >= 0 ? args[titleIdx + 1] : "");
  state.issueBodies.push(bodyIdx >= 0 ? readFileSync(args[bodyIdx + 1], "utf8") : "");
  writeFileSync(statePath, JSON.stringify(state));
  process.stdout.write("https://github.com/turboism/turboism-plugin-directory/issues/303\\n");
  process.exit(0);
}
if (args[0] === "issue" && args[1] === "edit") {
  const bodyIdx = args.indexOf("--body-file");
  state.issueBodies.push(bodyIdx >= 0 ? readFileSync(args[bodyIdx + 1], "utf8") : "");
  writeFileSync(statePath, JSON.stringify(state));
  process.exit(0);
}
process.stderr.write("unexpected gh invocation: " + args.join(" ") + "\\n");
process.exit(2);
`,
      { mode: 0o755 },
    );

    const baseEnv = {
      ...process.env,
      PATH: `${fakeBinDir}:${process.env.PATH}`,
      RUNNER_TEMP: runnerTemp,
      GITHUB_STEP_SUMMARY: summaryFile,
      GITHUB_OUTPUT: githubOutputFile,
      GITHUB_REPOSITORY: "turboism/turboism-plugin-directory",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_RUN_ID: "52761722930",
      SYNC_BRANCH: "automation/sync-upstream-python-ast-rules",
      UPSTREAM_REF: "main",
      UPSTREAM_SHA: "def5678",
      MOCK_GH_STATE: stateFile,
      MOCK_GH_CALLS: callsLog,
    };

    const listRemoteBranches = () =>
      run("git", [
        "--git-dir",
        bareRemote,
        "for-each-ref",
        "--format=%(refname:short)",
        "refs/heads",
      ]).stdout.trim();

    // Case 1: Missing App credentials -> no orphan branch, creates tracking issue
    writeFileSync(githubOutputFile, "", "utf8");
    const missingKeyRun = spawnSync("bash", ["-c", syncScript], {
      cwd: workRepo,
      env: {
        ...baseEnv,
        GH_TOKEN: "",
        APP_CONFIGURED: "false",
        MISSING_ID: "true",
        MISSING_KEY: "true",
      },
      encoding: "utf8",
    });
    assert.equal(
      missingKeyRun.status,
      0,
      `missing key run failed:\n${missingKeyRun.stdout}\n${missingKeyRun.stderr}`,
    );
    assert.match(missingKeyRun.stdout, /Aborting before git push --force/);
    assert.equal(listRemoteBranches(), "", "remote must not have an orphaned sync branch");

    const missingOutputs = parseGithubOutputFile(githubOutputFile);
    assert.equal(missingOutputs.fallback_needed, "true");
    assert.equal(missingOutputs.fallback_reason, "missing-app-credentials");
    assert.equal(missingOutputs.branch_pushed, "false");

    const issueRun1 = spawnSync("bash", ["-c", fallbackIssueScript], {
      cwd: workRepo,
      env: {
        ...baseEnv,
        GH_TOKEN: "fake-default-github-token",
        FALLBACK_REASON: missingOutputs.fallback_reason,
        BRANCH_PUSHED: missingOutputs.branch_pushed,
        SUMMARY_MD_B64: missingOutputs.summary_md_b64,
        FALLBACK_ERROR_B64: missingOutputs.fallback_error_b64,
      },
      encoding: "utf8",
    });
    assert.equal(
      issueRun1.status,
      0,
      `fallback issue run 1 failed:\n${issueRun1.stdout}\n${issueRun1.stderr}`,
    );
    const stateAfterIssue1 = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(stateAfterIssue1.issueNumber, 303);
    assert.match(stateAfterIssue1.issueBodies[0], /<!-- python-ast-rules-drift-tracker -->/);
    assert.match(stateAfterIssue1.issueBodies[0], /preflight_test_exec/);
    assert.match(stateAfterIssue1.issueBodies[0], /not pushed/);

    // Case 2: PR API pre-flight 403 -> no orphan branch, updates existing tracking issue
    run("git", ["checkout", "--", "lib/submissions/python-ast-rules.json"], { cwd: workRepo });
    writeFileSync(summaryFile, "", "utf8");
    writeFileSync(githubOutputFile, "", "utf8");

    const preflightFailRun = spawnSync("bash", ["-c", syncScript], {
      cwd: workRepo,
      env: {
        ...baseEnv,
        GH_TOKEN: "fake-app-token",
        APP_CONFIGURED: "true",
        MISSING_ID: "false",
        MISSING_KEY: "false",
        MOCK_API_FAIL: "true",
      },
      encoding: "utf8",
    });
    assert.equal(preflightFailRun.status, 0);
    assert.equal(
      listRemoteBranches(),
      "",
      "remote must not have an orphaned sync branch after pre-flight failure",
    );

    const preflightOutputs = parseGithubOutputFile(githubOutputFile);
    assert.equal(preflightOutputs.fallback_needed, "true");
    assert.equal(preflightOutputs.fallback_reason, "pr-api-preflight-failed");

    const issueRun2 = spawnSync("bash", ["-c", fallbackIssueScript], {
      cwd: workRepo,
      env: {
        ...baseEnv,
        GH_TOKEN: "fake-default-github-token",
        FALLBACK_REASON: preflightOutputs.fallback_reason,
        BRANCH_PUSHED: preflightOutputs.branch_pushed,
        SUMMARY_MD_B64: preflightOutputs.summary_md_b64,
        FALLBACK_ERROR_B64: preflightOutputs.fallback_error_b64,
      },
      encoding: "utf8",
    });
    assert.equal(issueRun2.status, 0);
    const stateAfterIssue2 = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(stateAfterIssue2.issueBodies.length, 2);
    assert.match(stateAfterIssue2.issueBodies[1], /HTTP 403/);

    // Case 3: Valid GitHub App token -> Run 1 creates draft PR, Run 2 idempotently edits existing PR
    run("git", ["checkout", "--", "lib/submissions/python-ast-rules.json"], { cwd: workRepo });
    writeFileSync(summaryFile, "", "utf8");
    writeFileSync(callsLog, "", "utf8");
    writeFileSync(githubOutputFile, "", "utf8");

    const happyEnv = {
      ...baseEnv,
      GH_TOKEN: "fake-app-token",
      APP_CONFIGURED: "true",
      MISSING_ID: "false",
      MISSING_KEY: "false",
      MOCK_API_FAIL: "false",
    };

    const run1 = spawnSync("bash", ["-c", syncScript], {
      cwd: workRepo,
      env: happyEnv,
      encoding: "utf8",
    });
    assert.equal(run1.status, 0, `Run 1 failed:\n${run1.stdout}\n${run1.stderr}`);
    assert.equal(listRemoteBranches(), "automation/sync-upstream-python-ast-rules");
    assert.equal(parseGithubOutputFile(githubOutputFile).fallback_needed, "false");

    run("git", ["checkout", "main"], { cwd: workRepo });
    writeFileSync(summaryFile, "", "utf8");
    writeFileSync(githubOutputFile, "", "utf8");

    const run2 = spawnSync("bash", ["-c", syncScript], {
      cwd: workRepo,
      env: happyEnv,
      encoding: "utf8",
    });
    assert.equal(run2.status, 0, `Run 2 failed:\n${run2.stdout}\n${run2.stderr}`);
    assert.equal(parseGithubOutputFile(githubOutputFile).fallback_needed, "false");

    const calls = readFileSync(callsLog, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const apiCalls = calls.filter((c) => c[0] === "api");
    const createCalls = calls.filter((c) => c[0] === "pr" && c[1] === "create");
    const editCalls = calls.filter((c) => c[0] === "pr" && c[1] === "edit");
    assert.equal(apiCalls.length, 2, "expected pre-flight PR API check on both runs");
    assert.equal(createCalls.length, 1, "expected exactly 1 gh pr create across 2 runs");
    assert.ok(createCalls[0].includes("--draft"), "expected draft PR creation");
    assert.equal(editCalls.length, 1, "expected 1 gh pr edit on second run");
    assert.equal(editCalls[0][2], "202");
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
