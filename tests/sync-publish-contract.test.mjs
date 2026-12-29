import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  canonicalContractSha256,
  validatePublishContractDoc,
  verifyPublishContract,
} from "../scripts/sync-publish-contract.mjs";

const REPO_ROOT = process.cwd();
const CONTRACT_DOC = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "lib/submissions/publish-contract.json"), "utf8"),
);
const LOCK_SHA = readFileSync(
  path.join(REPO_ROOT, "lib/submissions/publish-contract.sha256"),
  "utf8",
).trim();
const OPENAPI_DOC = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "docs/openapi/plugin-directory-v2.openapi.json"), "utf8"),
);

test("publish-contract.json passes offline verification and canonical SHA-256 lockfile check", () => {
  const report = verifyPublishContract({
    contractDoc: CONTRACT_DOC,
    recordedLockSha: LOCK_SHA,
    openapiDoc: OPENAPI_DOC,
  });
  assert.equal(report.ok, true, JSON.stringify(report.errors));
  assert.equal(report.sha256, LOCK_SHA);
});

test("verifyPublishContract detects lockfile mismatch, upstream drift, and deprecated cubismSidecarFallbackPath", () => {
  const badLock = verifyPublishContract({
    contractDoc: CONTRACT_DOC,
    recordedLockSha: "0".repeat(64),
    openapiDoc: OPENAPI_DOC,
  });
  assert.equal(badLock.ok, false);
  assert.ok(badLock.errors.some((e) => e.includes("Lockfile")));

  const driftedUpstream = structuredClone(CONTRACT_DOC);
  driftedUpstream.artifacts.python.maxPermissions = 64;
  const upstreamDrift = verifyPublishContract({
    contractDoc: CONTRACT_DOC,
    recordedLockSha: LOCK_SHA,
    openapiDoc: OPENAPI_DOC,
    upstreamDoc: driftedUpstream,
  });
  assert.equal(upstreamDrift.ok, false);
  assert.ok(upstreamDrift.errors.some((e) => e.includes("drifted from upstream")));

  const withFallback = structuredClone(CONTRACT_DOC);
  withFallback.artifacts.python.cubismSidecarFallbackPath =
    "META-INF/turboism/cubism-versions.json";
  const fallbackErrors = validatePublishContractDoc(withFallback);
  assert.ok(fallbackErrors.some((e) => e.includes("cubismSidecarFallbackPath")));

  // Formatting/key-order differences produce identical canonical SHA-256.
  const reordered = Object.fromEntries(Object.entries(CONTRACT_DOC).reverse());
  assert.equal(canonicalContractSha256(reordered), LOCK_SHA);
});
