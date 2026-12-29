import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildPublishContractDriftSummary,
  canonicalContractSha256,
  comparePublishContracts,
  parseAndValidatePublishContract,
  renderPublishContractDriftMarkdown,
  validatePublishContractDoc,
} from "../../scripts/sync-publish-contract.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts/sync-publish-contract.mjs");
const LOCAL_CONTRACT_PATH = path.join(REPO_ROOT, "lib/submissions/publish-contract.json");
const LOCAL_LOCK_PATH = path.join(REPO_ROOT, "lib/submissions/publish-contract.sha256");
const WORKFLOW_PATH = path.join(REPO_ROOT, ".github/workflows/check-upstream-publish-contract.yml");

test("local publish-contract.json and publish-contract.sha256 match canonical SHA-256 and schema invariants", () => {
  const doc = parseAndValidatePublishContract(
    readFileSync(LOCAL_CONTRACT_PATH, "utf8"),
    LOCAL_CONTRACT_PATH,
  );
  const lockSha = readFileSync(LOCAL_LOCK_PATH, "utf8").trim();
  const computedSha = canonicalContractSha256(doc);

  assert.match(lockSha, /^[0-9a-f]{64}$/);
  assert.equal(lockSha, computedSha);
  assert.equal(doc.artifacts.python.maxPermissions, 100);
  assert.equal(doc.artifacts.python.maxCubismVersions, 256);
  assert.equal("cubismSidecarFallbackPath" in doc.artifacts.python, false);
});

test("validatePublishContractDoc rejects deprecated cubismSidecarFallbackPath and invalid channel caps", () => {
  const baseDoc = parseAndValidatePublishContract(readFileSync(LOCAL_CONTRACT_PATH, "utf8"));

  const withFallback = structuredClone(baseDoc);
  withFallback.artifacts.python.cubismSidecarFallbackPath =
    "META-INF/turboism/cubism-versions.json";
  assert.ok(
    validatePublishContractDoc(withFallback).some((err) =>
      err.includes("cubismSidecarFallbackPath"),
    ),
  );

  const badChannelCap = structuredClone(baseDoc);
  badChannelCap.desktopCatalogVerifierMaxCubismVersionsByChannel.beta.maxCubismVersions = 512;
  assert.ok(validatePublishContractDoc(badChannelCap).some((err) => err.includes("exceeds")));
});

test("sync-publish-contract.mjs CLI verifies canonical match, detects drift, and syncs with --write", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "publish-contract-sync-test-"));
  try {
    const baseDoc = parseAndValidatePublishContract(readFileSync(LOCAL_CONTRACT_PATH, "utf8"));
    const expectedSha = canonicalContractSha256(baseDoc);

    // Formatting differences (compact JSON vs pretty JSON) must pass with exit code 0
    const compactUpstreamPath = path.join(tmpDir, "upstream-contract.json");
    writeFileSync(compactUpstreamPath, JSON.stringify(baseDoc), "utf8");
    const okOut = execFileSync(
      process.execPath,
      [
        SCRIPT_PATH,
        "--upstream",
        compactUpstreamPath,
        "--local",
        LOCAL_CONTRACT_PATH,
        "--lock",
        LOCAL_LOCK_PATH,
      ],
      { encoding: "utf8" },
    );
    assert.match(okOut, /OK:.*aligned/);

    // Introduce drift in local copy and stale lockfile
    const driftedLocalPath = path.join(tmpDir, "local-drifted.json");
    const driftedLockPath = path.join(tmpDir, "local-drifted.sha256");
    const drifted = structuredClone(baseDoc);
    drifted.artifacts.python.maxPermissions = 64;
    drifted.artifacts.python.maxCubismVersions = 100;
    drifted.desktopCatalogVerifierMaxCubismVersionsByChannel.beta.maxCubismVersions = 100;
    writeFileSync(driftedLocalPath, `${JSON.stringify(drifted, null, 2)}\n`, "utf8");
    writeFileSync(driftedLockPath, "0".repeat(64) + "\n", "utf8");

    const comparison = comparePublishContracts(baseDoc, drifted, {
      localLockSha: "0".repeat(64),
    });
    assert.equal(comparison.ok, false);
    assert.equal(comparison.lockfileMismatch, true);
    const summary = buildPublishContractDriftSummary({
      comparison,
      upstreamSource: "Turboism/scripts/python_sdk_template/publish-contract.json",
    });
    const markdown = renderPublishContractDriftMarkdown(summary);
    assert.match(markdown, /artifacts\.python\.maxPermissions/);
    assert.match(markdown, /artifacts\.python\.maxCubismVersions/);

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
          "--lock",
          driftedLockPath,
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
    }
    assert.equal(failed, true, "Expected non-zero exit code on contract drift");

    const writtenSummary = JSON.parse(readFileSync(summaryJsonPath, "utf8"));
    assert.equal(writtenSummary.hasDrift, true);
    assert.equal(writtenSummary.upstreamSha, expectedSha);

    // Sync with --write repairs both publish-contract.json and publish-contract.sha256
    const writeOut = execFileSync(
      process.execPath,
      [
        SCRIPT_PATH,
        "--write",
        "--upstream",
        compactUpstreamPath,
        "--local",
        driftedLocalPath,
        "--lock",
        driftedLockPath,
      ],
      { encoding: "utf8" },
    );
    assert.match(writeOut, /Updated/);
    assert.equal(readFileSync(driftedLockPath, "utf8").trim(), expectedSha);
    assert.equal(
      canonicalContractSha256(JSON.parse(readFileSync(driftedLocalPath, "utf8"))),
      expectedSha,
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("check-upstream-publish-contract.yml is strictly event-driven with draft PR and deduplicated issue fallback", () => {
  const workflow = readFileSync(WORKFLOW_PATH, "utf8");
  assert.match(workflow, /repository_dispatch:/);
  assert.match(workflow, /types:\s*\[upstream-publish-contract-updated\]/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /workflow_call:/);
  assert.doesNotMatch(workflow, /^\s*schedule:/m, "Workflow must not use scheduled polling");
  assert.match(workflow, /--draft/);
  assert.match(workflow, /<!-- publish-contract-drift-tracker -->/);
  assert.match(workflow, /PERMISSION_SYNC_APP_ID/);
  assert.match(workflow, /PERMISSION_SYNC_PR_TOKEN/);
});
