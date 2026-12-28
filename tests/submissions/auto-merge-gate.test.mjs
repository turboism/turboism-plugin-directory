import assert from "node:assert/strict";
import test from "node:test";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import {
  LABEL_NEEDS_SECURITY_REVIEW,
  buildSubmissionPrPayload,
  createOrUpdateSubmissionPr,
  evaluateAutoMergeEligibility,
} from "../../lib/submissions/github-client.mjs";
import { OWNERSHIP_FORMAT, OWNERSHIP_SCHEMA_VERSION } from "../../lib/submissions/ownership.mjs";
import { runSubmissionPreflight } from "../../lib/submissions/preflight.mjs";

const DIRECTORY_REPO = "turboism/turboism-plugin-directory";
const BASE_SHA = "a".repeat(40);
const COMMIT_SHA = "b".repeat(40);

function makePythonManifest({
  sourceCode = "def on_enable(ctx):\n    return 1\n",
  permissions = ["turboism.action.register"],
  extraEntries = [],
  auditOverrides = null,
} = {}) {
  const descriptor = {
    schemaVersion: 2,
    id: "com.example.py-gate-test",
    name: "Python Gate Test",
    version: "1.0.0",
    description: "Python plugin for auto-merge gate testing.",
    language: "py",
    entry: "main.py",
    turboismApi: "[0.70.0,1.0.0)",
    environment: { requiresCubism: false },
    authors: [{ name: "Gate Tester" }],
    permissions,
  };
  const zipBytes = makeZip([
    { name: "plugin.json", data: JSON.stringify(descriptor) },
    { name: "main.py", data: sourceCode },
    ...extraEntries,
  ]);
  const preflight = runSubmissionPreflight({
    jarPathOrBytes: zipBytes,
    slug: "py-gate-test",
    assetFileName: "py-gate-test-1.0.0.zip",
    artifactUrl: `https://github.com/${DIRECTORY_REPO}/releases/download/third-party-py-gate-test-v1.0.0/py-gate-test-1.0.0.zip`,
    releaseUrl: `https://github.com/${DIRECTORY_REPO}/releases/tag/third-party-py-gate-test-v1.0.0`,
    publishedAt: "2026-09-01T00:00:00Z",
    sourceRevision: COMMIT_SHA,
    submitter: {
      githubId: 777101,
      login: "gate-tester",
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: 1309015710,
      url: `https://github.com/${DIRECTORY_REPO}`,
      releaseTag: "third-party-py-gate-test-v1.0.0",
    },
    catalog: {
      format: "turboism.plugin.catalog",
      schemaVersion: 2,
      catalogVersion: 1,
      publishedAt: "2026-09-01T00:00:00Z",
      plugins: [],
    },
    ownership: {
      format: OWNERSHIP_FORMAT,
      schemaVersion: OWNERSHIP_SCHEMA_VERSION,
      claims: {},
    },
  });
  assert.equal(preflight.ok, true, JSON.stringify(preflight.errors));
  const manifest = preflight.manifest;
  if (auditOverrides) {
    manifest.bytecodeAudit = {
      ...manifest.bytecodeAudit,
      ...auditOverrides,
    };
  }
  return manifest;
}

function createMockPrFetch({ mergeCalls, labelPayloads, prBodies }) {
  return async (url, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    if (method === "GET" && url.includes("/git/ref/heads/submission/")) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (method === "POST" && url.endsWith("/git/refs")) {
      return new Response(JSON.stringify({ ref: "refs/heads/submission/py-gate-test-v1.0.0" }), {
        status: 201,
      });
    }
    if (method === "PUT" && url.includes("/contents/catalog/v2/submissions/")) {
      return new Response(JSON.stringify({ content: { path: url } }), { status: 201 });
    }
    if (method === "POST" && url.endsWith("/pulls")) {
      const body = JSON.parse(init.body);
      prBodies.push(body.body);
      return new Response(
        JSON.stringify({
          number: 91,
          html_url: `https://github.com/${DIRECTORY_REPO}/pull/91`,
        }),
        { status: 201 },
      );
    }
    if (method === "POST" && url.endsWith("/issues/91/labels")) {
      labelPayloads.push(JSON.parse(init.body).labels);
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (method === "PUT" && url.endsWith("/pulls/91/merge")) {
      mergeCalls.push(url);
      return new Response(JSON.stringify({ sha: COMMIT_SHA, merged: true }), { status: 200 });
    }
    if (method === "DELETE" && url.includes("/git/refs/heads/submission/")) {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected fetch ${method} ${url}`);
  };
}

test("evaluateAutoMergeEligibility allows low-risk declared submissions and blocks high-risk, undeclared, native-binary, and skipped-python submissions", () => {
  const safeManifest = makePythonManifest();
  const safeEval = evaluateAutoMergeEligibility(safeManifest);
  assert.equal(safeEval.eligible, true);
  assert.deepEqual(safeEval.manualReviewReasons, []);

  const highRiskManifest = makePythonManifest({
    sourceCode: 'import posix\nposix.system("id")\n',
    permissions: ["turboism.process.run"],
  });
  const highRiskEval = evaluateAutoMergeEligibility(highRiskManifest);
  assert.equal(highRiskEval.eligible, false);
  assert.deepEqual(
    highRiskEval.manualReviewReasons.map((r) => r.code),
    ["high_risk_level"],
  );

  const undeclaredManifest = makePythonManifest({
    sourceCode: 'import urllib\nurllib.request.urlopen("https://example.com")\n',
    permissions: ["turboism.action.register"],
  });
  const undeclaredEval = evaluateAutoMergeEligibility(undeclaredManifest);
  assert.equal(undeclaredEval.eligible, false);
  assert.deepEqual(
    undeclaredEval.manualReviewReasons.map((r) => r.code),
    ["undeclared_capabilities"],
  );
  assert.deepEqual(undeclaredEval.manualReviewReasons[0].details, ["network_io"]);

  const nativeManifest = makePythonManifest({
    permissions: ["turboism.host.unsafe"],
    extraEntries: [{ name: "vendor/native_ext.so", data: Buffer.from([0x7f, 0x45, 0x4c, 0x46]) }],
  });
  const nativeEval = evaluateAutoMergeEligibility(nativeManifest);
  assert.equal(nativeEval.eligible, false);
  assert.ok(nativeEval.manualReviewReasons.some((r) => r.code === "high_risk_level"));
  const nativeReason = nativeEval.manualReviewReasons.find(
    (r) => r.code === "native_extension_binaries",
  );
  assert.ok(nativeReason);
  assert.deepEqual(nativeReason.details, ["vendor/native_ext.so"]);

  const skippedManifest = makePythonManifest({
    auditOverrides: {
      status: "skipped-python",
      scannedClassCount: 0,
      riskLevel: "none",
      undeclaredCapabilities: [],
      findings: [],
    },
  });
  const skippedEval = evaluateAutoMergeEligibility(skippedManifest);
  assert.equal(skippedEval.eligible, false);
  assert.deepEqual(
    skippedEval.manualReviewReasons.map((r) => r.code),
    ["skipped_python_audit"],
  );
});

test("createOrUpdateSubmissionPr skips PUT /pulls/{prNumber}/merge and applies needs-security-review for gated submissions", async () => {
  const gatedCases = [
    {
      name: "high-risk process execution",
      manifest: makePythonManifest({
        sourceCode:
          'import asyncio\nasync def run():\n    await asyncio.create_subprocess_shell("id")\n',
        permissions: ["turboism.process.run"],
      }),
      expectedReasonCode: "high_risk_level",
    },
    {
      name: "undeclared network capability",
      manifest: makePythonManifest({
        sourceCode: 'import webbrowser\nwebbrowser.open("https://example.com")\n',
        permissions: ["turboism.action.register"],
      }),
      expectedReasonCode: "undeclared_capabilities",
    },
    {
      name: "native extension binary",
      manifest: makePythonManifest({
        permissions: ["turboism.host.unsafe"],
        extraEntries: [{ name: "libs/helper.pyd", data: Buffer.from("MZ") }],
      }),
      expectedReasonCode: "native_extension_binaries",
    },
    {
      name: "skipped-python audit",
      manifest: makePythonManifest({
        auditOverrides: {
          status: "skipped-python",
          scannedClassCount: 0,
          riskLevel: "none",
          undeclaredCapabilities: [],
          findings: [],
        },
      }),
      expectedReasonCode: "skipped_python_audit",
    },
  ];

  for (const tc of gatedCases) {
    const mergeCalls = [];
    const labelPayloads = [];
    const prBodies = [];

    const payload = buildSubmissionPrPayload(tc.manifest);
    assert.equal(payload.autoMergeEligible, false, tc.name);
    assert.ok(payload.labels.includes(LABEL_NEEDS_SECURITY_REVIEW), tc.name);
    assert.match(payload.body, /### Manual Security Review Required/, tc.name);
    assert.match(payload.body, new RegExp(tc.expectedReasonCode), tc.name);

    const result = await createOrUpdateSubmissionPr({
      manifest: tc.manifest,
      installationToken: "ghs_test_token",
      precheckContext: {
        existingPr: null,
        baseSha: BASE_SHA,
        slugCollisionVerified: true,
        rateLimitChecked: true,
      },
      fetchImpl: createMockPrFetch({ mergeCalls, labelPayloads, prBodies }),
    });

    assert.equal(result.ok, true, tc.name);
    assert.equal(result.action, "created", tc.name);
    assert.equal(result.autoMerged, false, tc.name);
    assert.equal(result.labelsApplied, true, tc.name);
    assert.equal(mergeCalls.length, 0, `${tc.name} must NOT call PUT /pulls/{prNumber}/merge`);
    assert.ok(
      labelPayloads[0]?.includes(LABEL_NEEDS_SECURITY_REVIEW),
      `${tc.name} must apply needs-security-review label`,
    );
    assert.ok(
      result.manualReviewReasons.some((r) => r.code === tc.expectedReasonCode),
      `${tc.name} must include ${tc.expectedReasonCode} in manualReviewReasons`,
    );
  }
});

test("createOrUpdateSubmissionPr still auto-merges compliant low-risk Python submissions", async () => {
  const safeManifest = makePythonManifest({
    sourceCode: "def on_enable(ctx):\n    return 'ready'\n",
    permissions: ["turboism.action.register"],
  });
  const mergeCalls = [];
  const labelPayloads = [];
  const prBodies = [];

  const result = await createOrUpdateSubmissionPr({
    manifest: safeManifest,
    installationToken: "ghs_test_token",
    precheckContext: {
      existingPr: null,
      baseSha: BASE_SHA,
      slugCollisionVerified: true,
      rateLimitChecked: true,
    },
    fetchImpl: createMockPrFetch({ mergeCalls, labelPayloads, prBodies }),
  });

  assert.equal(result.ok, true);
  assert.equal(result.action, "merged");
  assert.equal(result.autoMerged, true);
  assert.deepEqual(result.manualReviewReasons, []);
  assert.equal(mergeCalls.length, 1);
  assert.ok(!labelPayloads[0]?.includes(LABEL_NEEDS_SECURITY_REVIEW));
  assert.doesNotMatch(prBodies[0], /### Manual Security Review Required/);
});

test("auto-merge gate blocks ASCII namespace reflection and non-UTF-8 PEP 263 encoding bypasses while allowing UTF-8 plugins", () => {
  const blockedPayloads = [
    {
      name: 'vars(os)["system"]',
      sourceCode:
        'import os\ndef on_enable(ctx):\n    fn = vars(os)["system"]\n    return callable(fn)\n',
    },
    {
      name: 'globals()["__builtins__"]["__import__"]',
      sourceCode:
        'def on_enable(ctx):\n    bi = globals()["__builtins__"]\n    imp = bi["__import__"] if isinstance(bi, dict) else vars(bi)["__import__"]\n    return callable(imp)\n',
    },
    {
      name: "PEP 263 unicode_escape hiding import subprocess",
      sourceCode:
        '# coding: unicode_escape\n\\x69mport \\x73ubprocess\ndef on_enable(ctx):\n    return hasattr(\\x73ubprocess, "Popen")\n',
    },
  ];

  for (const tc of blockedPayloads) {
    const manifest = makePythonManifest({
      sourceCode: tc.sourceCode,
      permissions: [],
    });
    assert.equal(manifest.bytecodeAudit.riskLevel, "high", tc.name);
    assert.ok(manifest.bytecodeAudit.undeclaredCapabilities.length > 0, tc.name);

    const eligibility = evaluateAutoMergeEligibility(manifest);
    assert.equal(eligibility.eligible, false, tc.name);

    const payload = buildSubmissionPrPayload(manifest);
    assert.equal(payload.autoMergeEligible, false, tc.name);
    assert.ok(payload.labels.includes(LABEL_NEEDS_SECURITY_REVIEW), tc.name);
  }

  const utf8BenignManifest = makePythonManifest({
    sourceCode: "# -*- coding: utf-8 -*-\ndef on_enable(ctx):\n    return 'ready'\n",
    permissions: [],
  });
  assert.equal(utf8BenignManifest.bytecodeAudit.riskLevel, "low");
  assert.deepEqual(utf8BenignManifest.bytecodeAudit.undeclaredCapabilities, []);
  assert.equal(evaluateAutoMergeEligibility(utf8BenignManifest).eligible, true);
  assert.ok(
    !buildSubmissionPrPayload(utf8BenignManifest).labels.includes(LABEL_NEEDS_SECURITY_REVIEW),
  );
});
