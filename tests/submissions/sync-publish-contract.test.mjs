import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildPublishContractDriftSummary,
  comparePublishContract,
  mergePublishContract,
  parsePublishContractJson,
  renderPublishContractDriftMarkdown,
} from "../../scripts/sync-publish-contract.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts/sync-publish-contract.mjs");
const LOCAL_CONTRACT_PATH = path.join(REPO_ROOT, "lib/submissions/publish-contract.json");

test("comparePublishContract preserves allowlisted directory-local fields while catching semantic drift", () => {
  const localContract = parsePublishContractJson(readFileSync(LOCAL_CONTRACT_PATH, "utf8"));
  const upstreamMatch = structuredClone(localContract);
  delete upstreamMatch.artifacts.python.cubismSidecarFallbackPath;

  const aligned = comparePublishContract(upstreamMatch, localContract);
  assert.equal(aligned.ok, true);
  assert.deepEqual(aligned.errors, []);
  assert.deepEqual(aligned.preservedLocalKeys, ["artifacts.python.cubismSidecarFallbackPath"]);

  // Simulate upstream adding channel limits, maxPermissions, and increasing maxCubismVersions
  const upstreamDrifted = structuredClone(upstreamMatch);
  upstreamDrifted.desktopCatalogVerifierMaxCubismVersionsByChannel = {
    stable: { maxCubismVersions: 100, runtimeVersion: "<= 0.70.19-beta.1" },
    beta: { maxCubismVersions: 256, runtimeVersion: ">= 0.70.19-beta.2" },
  };
  upstreamDrifted.artifacts.python.maxPermissions = 100;
  upstreamDrifted.artifacts.python.maxCubismVersions = 256;

  const diff = comparePublishContract(upstreamDrifted, localContract);
  assert.equal(diff.ok, false);
  assert.deepEqual([...diff.missingKeys].sort(), [
    "artifacts.python.maxPermissions",
    "desktopCatalogVerifierMaxCubismVersionsByChannel",
  ]);
  assert.deepEqual(diff.extraKeys, []);
  assert.deepEqual(diff.preservedLocalKeys, ["artifacts.python.cubismSidecarFallbackPath"]);
  assert.deepEqual(diff.valueMismatches, [
    {
      path: "artifacts.python.maxCubismVersions",
      expected: 256,
      actual: 100,
    },
  ]);

  const merged = mergePublishContract(upstreamDrifted, localContract);
  assert.equal(
    merged.artifacts.python.cubismSidecarFallbackPath,
    "META-INF/turboism/cubism-versions.json",
  );
  assert.equal(merged.artifacts.python.maxCubismVersions, 256);
  assert.equal(merged.artifacts.python.maxPermissions, 100);
  assert.equal(comparePublishContract(upstreamDrifted, merged).ok, true);

  const summary = buildPublishContractDriftSummary({
    comparison: diff,
    upstreamSource: "Turboism/scripts/python_sdk_template/publish-contract.json",
  });
  const markdown = renderPublishContractDriftMarkdown(summary);
  assert.match(markdown, /desktopCatalogVerifierMaxCubismVersionsByChannel/);
  assert.match(markdown, /artifacts\.python\.maxPermissions/);
  assert.match(markdown, /artifacts\.python\.maxCubismVersions/);
  assert.match(markdown, /artifacts\.python\.cubismSidecarFallbackPath/);
});

test("sync-publish-contract.mjs CLI validates offline, reports drift, and preserves directory-local fields on --write", () => {
  const offlineOut = execFileSync(process.execPath, [SCRIPT_PATH], { encoding: "utf8" });
  assert.match(offlineOut, /OK:.*validated/);

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "publish-contract-sync-test-"));
  try {
    const localContract = parsePublishContractJson(readFileSync(LOCAL_CONTRACT_PATH, "utf8"));
    const upstreamContract = structuredClone(localContract);
    delete upstreamContract.artifacts.python.cubismSidecarFallbackPath;
    upstreamContract.artifacts.python.maxPermissions = 100;
    upstreamContract.artifacts.python.maxCubismVersions = 256;

    const upstreamPath = path.join(tmpDir, "upstream-publish-contract.json");
    const writableLocalPath = path.join(tmpDir, "local-publish-contract.json");
    const summaryJsonPath = path.join(tmpDir, "drift.json");
    const summaryMdPath = path.join(tmpDir, "drift.md");

    writeFileSync(upstreamPath, JSON.stringify(upstreamContract), "utf8");
    writeFileSync(writableLocalPath, `${JSON.stringify(localContract, null, 2)}\n`, "utf8");

    let failed = false;
    try {
      execFileSync(
        process.execPath,
        [
          SCRIPT_PATH,
          "--upstream",
          upstreamPath,
          "--local",
          writableLocalPath,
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
      assert.match(error.stderr, /artifacts\.python\.maxPermissions/);
      assert.match(error.stderr, /artifacts\.python\.maxCubismVersions/);
    }
    assert.equal(failed, true, "Expected non-zero exit code on publish contract drift");

    const summaryJson = JSON.parse(readFileSync(summaryJsonPath, "utf8"));
    assert.equal(summaryJson.hasDrift, true);
    assert.deepEqual(summaryJson.missingKeys, ["artifacts.python.maxPermissions"]);

    execFileSync(
      process.execPath,
      [SCRIPT_PATH, "--write", "--upstream", upstreamPath, "--local", writableLocalPath],
      { encoding: "utf8" },
    );
    const synced = parsePublishContractJson(readFileSync(writableLocalPath, "utf8"));
    assert.equal(synced.artifacts.python.maxCubismVersions, 256);
    assert.equal(synced.artifacts.python.maxPermissions, 100);
    assert.equal(
      synced.artifacts.python.cubismSidecarFallbackPath,
      "META-INF/turboism/cubism-versions.json",
    );
    assert.equal(comparePublishContract(upstreamContract, synced).ok, true);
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

test("downstream check-upstream-publish-contract.yml is purely event-driven with App auth and fail-closed issue tracking", () => {
  const workflowPath = path.join(
    REPO_ROOT,
    ".github/workflows/check-upstream-publish-contract.yml",
  );
  const workflow = readFileSync(workflowPath, "utf8");
  assert.match(workflow, /types:\s*\[upstream-publish-contract-updated\]/);
  assert.doesNotMatch(workflow, /^\s*schedule:/m);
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
  assert.match(workflow, /scripts\/python_sdk_template\/publish-contract\.json/);
  assert.match(workflow, /node scripts\/sync-publish-contract\.mjs --upstream\s+/);
  assert.match(workflow, /--draft/);
  assert.match(workflow, /publish-contract-drift-tracker/);
  assert.match(workflow, /gh issue create/);
  assert.match(workflow, /gh issue edit/);
});

test("check-upstream-publish-contract.yml validates token and PR API, fails on auth fallback after issue update, and creates/updates draft PR", () => {
  const workflowPath = path.join(
    REPO_ROOT,
    ".github/workflows/check-upstream-publish-contract.yml",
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

  const tempDir = mkdtempSync(path.join(os.tmpdir(), "turboism-publish-contract-preflight-"));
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
      "lib/submissions/publish-contract.json",
      "scripts/lib/upstream-sync-cli.mjs",
      "scripts/sync-publish-contract.mjs",
    ]) {
      writeFileSync(path.join(workRepo, rel), readFileSync(path.join(REPO_ROOT, rel), "utf8"));
    }

    const upstreamContract = parsePublishContractJson(readFileSync(LOCAL_CONTRACT_PATH, "utf8"));
    delete upstreamContract.artifacts.python.cubismSidecarFallbackPath;
    upstreamContract.artifacts.python.maxPermissions = 100;
    upstreamContract.artifacts.python.maxCubismVersions = 256;
    writeFileSync(
      path.join(workRepo, "upstream-turboism/scripts/python_sdk_template/publish-contract.json"),
      `${JSON.stringify(upstreamContract, null, 2)}\n`,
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
  state.prNumber = 404;
  state.bodies.push(bodyIdx >= 0 ? readFileSync(args[bodyIdx + 1], "utf8") : "");
  writeFileSync(statePath, JSON.stringify(state));
  process.stdout.write("https://github.com/turboism/turboism-plugin-directory/pull/404\\n");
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
  state.issueNumber = 505;
  state.issueTitles.push(titleIdx >= 0 ? args[titleIdx + 1] : "");
  state.issueBodies.push(bodyIdx >= 0 ? readFileSync(args[bodyIdx + 1], "utf8") : "");
  writeFileSync(statePath, JSON.stringify(state));
  process.stdout.write("https://github.com/turboism/turboism-plugin-directory/issues/505\\n");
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
      GITHUB_RUN_ID: "53125231299",
      SYNC_BRANCH: "automation/sync-upstream-publish-contract",
      UPSTREAM_REF: "main",
      UPSTREAM_SHA: "abc9876",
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

    // Case 1: Missing credentials -> no orphan branch, creates tracking issue, then exits non-zero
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
    assert.equal(missingKeyRun.status, 0);
    assert.equal(listRemoteBranches(), "");

    const missingOutputs = parseGithubOutputFile(githubOutputFile);
    assert.equal(missingOutputs.fallback_needed, "true");
    assert.equal(missingOutputs.fallback_reason, "missing-app-credentials");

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
    assert.notEqual(issueRun1.status, 0);
    assert.match(issueRun1.stdout, /::error::/);
    const stateAfterIssue1 = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(stateAfterIssue1.issueNumber, 505);
    assert.match(stateAfterIssue1.issueBodies[0], /<!-- publish-contract-drift-tracker -->/);

    // Case 2: PR API pre-flight 403 -> no orphan branch, updates tracking issue, then exits non-zero
    run("git", ["checkout", "--", "lib/submissions/publish-contract.json"], { cwd: workRepo });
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
    assert.equal(listRemoteBranches(), "");

    const preflightOutputs = parseGithubOutputFile(githubOutputFile);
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
    assert.notEqual(issueRun2.status, 0);
    assert.match(issueRun2.stdout, /::error::/);
    const stateAfterIssue2 = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(stateAfterIssue2.issueBodies.length, 2);

    // Case 3: Valid App token -> creates draft PR, then idempotently edits it
    run("git", ["checkout", "--", "lib/submissions/publish-contract.json"], { cwd: workRepo });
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
    assert.equal(listRemoteBranches(), "automation/sync-upstream-publish-contract");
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
    const calls = readFileSync(callsLog, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(calls.filter((c) => c[0] === "pr" && c[1] === "create").length, 1);
    assert.equal(calls.filter((c) => c[0] === "pr" && c[1] === "edit").length, 1);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
