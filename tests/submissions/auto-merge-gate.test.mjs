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

  const startfileManifest = makePythonManifest({
    sourceCode: 'import os\ndef on_enable(ctx):\n    os.startfile("calc.exe")\n',
    permissions: ["turboism.action.register"],
  });
  const startfileEval = evaluateAutoMergeEligibility(startfileManifest);
  assert.equal(startfileEval.eligible, false);
  assert.equal(startfileManifest.bytecodeAudit.riskLevel, "high");
  assert.ok(startfileManifest.bytecodeAudit.undeclaredCapabilities.includes("process_execution"));
  assert.ok(startfileEval.manualReviewReasons.some((r) => r.code === "high_risk_level"));
  assert.ok(startfileEval.manualReviewReasons.some((r) => r.code === "undeclared_capabilities"));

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

function buildSyntheticJavaClass({
  thisClass = "com/example/javagate/GatePlugin",
  superClass = "java/lang/Object",
  methodRefs = [],
} = {}) {
  const cpEntries = [];
  const addEntry = (buf) => {
    cpEntries.push(buf);
    return cpEntries.length;
  };
  const addUtf8 = (text) => {
    const strBuf = Buffer.from(text, "utf8");
    const header = Buffer.alloc(3);
    header.writeUInt8(1, 0);
    header.writeUInt16BE(strBuf.byteLength, 1);
    return addEntry(Buffer.concat([header, strBuf]));
  };
  const addClass = (internalName) => {
    const nameIdx = addUtf8(internalName);
    const buf = Buffer.alloc(3);
    buf.writeUInt8(7, 0);
    buf.writeUInt16BE(nameIdx, 1);
    return addEntry(buf);
  };
  const addNameAndType = (name, descriptor) => {
    const nameIdx = addUtf8(name);
    const descIdx = addUtf8(descriptor);
    const buf = Buffer.alloc(5);
    buf.writeUInt8(12, 0);
    buf.writeUInt16BE(nameIdx, 1);
    buf.writeUInt16BE(descIdx, 3);
    return addEntry(buf);
  };
  const addMethodRef = (owner, name, descriptor) => {
    const classIdx = addClass(owner);
    const natIdx = addNameAndType(name, descriptor);
    const buf = Buffer.alloc(5);
    buf.writeUInt8(10, 0);
    buf.writeUInt16BE(classIdx, 1);
    buf.writeUInt16BE(natIdx, 3);
    return addEntry(buf);
  };

  const thisClassIdx = addClass(thisClass);
  const superClassIdx = addClass(superClass);
  for (const ref of methodRefs) {
    addMethodRef(ref.owner, ref.name, ref.descriptor ?? "()V");
  }

  const header = Buffer.alloc(10);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(65, 6);
  header.writeUInt16BE(cpEntries.length + 1, 8);

  const afterCp = Buffer.alloc(10);
  afterCp.writeUInt16BE(0x0021, 0);
  afterCp.writeUInt16BE(thisClassIdx, 2);
  afterCp.writeUInt16BE(superClassIdx, 4);
  afterCp.writeUInt16BE(0, 6);
  afterCp.writeUInt16BE(0, 8);

  const emptyCounts = Buffer.alloc(4); // methods_count = 0, attributes_count = 0
  return Buffer.concat([header, ...cpEntries, afterCp, emptyCounts]);
}

function makeJavaManifest({ methodRefs = [], permissions = [] } = {}) {
  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 3,
    id: "com.example.java-gate-test",
    name: "Java Gate Test",
    version: "1.0.0",
    description: "Java plugin for auto-merge gate testing.",
    entrypoints: ["com.example.javagate.GatePlugin"],
    turboismApi: "[0.67.0,)",
    authors: [{ name: "Gate Tester" }],
    license: "MIT",
    website: `https://github.com/${DIRECTORY_REPO}`,
    resources: [],
    dependencies: [],
    permissions,
    environment: { requiresCubism: false, ui: "none" },
    lifecycle: { hotReload: true },
    category: "workflow",
    tags: ["gate", "test"],
  };
  const classBytes = buildSyntheticJavaClass({ methodRefs });
  const jarBytes = makeZip([
    { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\n\r\n" },
    { name: "META-INF/turboism/plugin.json", data: JSON.stringify(descriptor) },
    { name: "com/example/javagate/GatePlugin.class", data: classBytes },
  ]);
  const preflight = runSubmissionPreflight({
    jarPathOrBytes: jarBytes,
    slug: "java-gate-test",
    assetFileName: "java-gate-test-1.0.0.jar",
    artifactUrl: `https://github.com/${DIRECTORY_REPO}/releases/download/third-party-java-gate-test-v1.0.0/java-gate-test-1.0.0.jar`,
    releaseUrl: `https://github.com/${DIRECTORY_REPO}/releases/tag/third-party-java-gate-test-v1.0.0`,
    publishedAt: "2026-09-01T00:00:00Z",
    sourceRevision: COMMIT_SHA,
    submitter: {
      githubId: 777102,
      login: "java-gate-tester",
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: 1309015710,
      url: `https://github.com/${DIRECTORY_REPO}`,
      releaseTag: "third-party-java-gate-test-v1.0.0",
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
  return preflight.manifest;
}

test("evaluateAutoMergeEligibility blocks Java JARs with undeclared FileInputStream, FileReader, FileChannel, SocketChannel, DatagramSocket, and Desktop calls", () => {
  const bypassManifest = makeJavaManifest({
    permissions: [],
    methodRefs: [
      { owner: "java/io/FileInputStream", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      { owner: "java/io/FileReader", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      {
        owner: "java/nio/channels/FileChannel",
        name: "open",
        descriptor: "()Ljava/nio/channels/FileChannel;",
      },
      {
        owner: "java/nio/channels/SocketChannel",
        name: "open",
        descriptor: "()Ljava/nio/channels/SocketChannel;",
      },
      { owner: "java/net/DatagramSocket", name: "<init>", descriptor: "()V" },
      { owner: "java/awt/Desktop", name: "open", descriptor: "(Ljava/io/File;)V" },
    ],
  });

  const audit = bypassManifest.bytecodeAudit;
  assert.ok(audit.undeclaredCapabilities.includes("filesystem_io"));
  assert.ok(audit.undeclaredCapabilities.includes("network_io"));
  assert.ok(audit.undeclaredCapabilities.includes("process_execution"));
  assert.equal(audit.riskLevel, "high");

  const eligibility = evaluateAutoMergeEligibility(bypassManifest);
  assert.equal(eligibility.eligible, false);
  assert.ok(eligibility.manualReviewReasons.some((r) => r.code === "undeclared_capabilities"));

  const prPayload = buildSubmissionPrPayload(bypassManifest);
  assert.equal(prPayload.autoMergeEligible, false);
  assert.equal(prPayload.labels.includes(LABEL_NEEDS_SECURITY_REVIEW), true);
});

test("evaluateAutoMergeEligibility allows compliant Java JARs declaring matching file.read or network.fetch permissions", () => {
  const readOnlyManifest = makeJavaManifest({
    permissions: [{ id: "turboism.file.read", scope: "user", reason: "Read user presets." }],
    methodRefs: [
      { owner: "java/io/FileInputStream", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      { owner: "java/io/FileReader", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      { owner: "java/io/File", name: "listFiles", descriptor: "()[Ljava/io/File;" },
    ],
  });
  assert.deepEqual(readOnlyManifest.bytecodeAudit.undeclaredCapabilities, []);
  assert.equal(readOnlyManifest.bytecodeAudit.riskLevel, "medium");
  assert.equal(evaluateAutoMergeEligibility(readOnlyManifest).eligible, true);
  assert.equal(
    buildSubmissionPrPayload(readOnlyManifest).labels.includes(LABEL_NEEDS_SECURITY_REVIEW),
    false,
  );

  const networkManifest = makeJavaManifest({
    permissions: [
      { id: "turboism.network.fetch", scope: "user", reason: "Sync presets over NIO/UDP." },
    ],
    methodRefs: [
      {
        owner: "java/nio/channels/SocketChannel",
        name: "open",
        descriptor: "()Ljava/nio/channels/SocketChannel;",
      },
      { owner: "java/net/DatagramSocket", name: "<init>", descriptor: "()V" },
    ],
  });
  assert.deepEqual(networkManifest.bytecodeAudit.undeclaredCapabilities, []);
  assert.equal(networkManifest.bytecodeAudit.riskLevel, "medium");
  assert.equal(evaluateAutoMergeEligibility(networkManifest).eligible, true);
  assert.equal(
    buildSubmissionPrPayload(networkManifest).labels.includes(LABEL_NEEDS_SECURITY_REVIEW),
    false,
  );
});

test("evaluateAutoMergeEligibility blocks Java JARs with undeclared URL.getContent, HttpServer, JNDI, ImageIO URL/File, ZipFile, JarFile, or Formatter(File/String) and allows in-memory Formatter/ImageIO", () => {
  const blockedCases = [
    {
      name: "URL.getContent",
      ref: { owner: "java/net/URL", name: "getContent", descriptor: "()Ljava/lang/Object;" },
      expectedCategory: "network_io",
    },
    {
      name: "HttpServer.create",
      ref: {
        owner: "com/sun/net/httpserver/HttpServer",
        name: "create",
        descriptor: "(Ljava/net/InetSocketAddress;I)Lcom/sun/net/httpserver/HttpServer;",
      },
      expectedCategory: "network_io",
    },
    {
      name: "InitialContext.lookup",
      ref: {
        owner: "javax/naming/InitialContext",
        name: "lookup",
        descriptor: "(Ljava/lang/String;)Ljava/lang/Object;",
      },
      expectedCategory: "dynamic_loading_or_reflection",
    },
    {
      name: "ImageIO.read(URL)",
      ref: {
        owner: "javax/imageio/ImageIO",
        name: "read",
        descriptor: "(Ljava/net/URL;)Ljava/awt/image/BufferedImage;",
      },
      expectedCategory: "network_io",
    },
    {
      name: "ImageIO.read(File)",
      ref: {
        owner: "javax/imageio/ImageIO",
        name: "read",
        descriptor: "(Ljava/io/File;)Ljava/awt/image/BufferedImage;",
      },
      expectedCategory: "filesystem_io",
    },
    {
      name: "ImageIO.write(..., File)",
      ref: {
        owner: "javax/imageio/ImageIO",
        name: "write",
        descriptor: "(Ljava/awt/image/RenderedImage;Ljava/lang/String;Ljava/io/File;)Z",
      },
      expectedCategory: "filesystem_io",
    },
    {
      name: "ZipFile(String)",
      ref: { owner: "java/util/zip/ZipFile", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      expectedCategory: "filesystem_io",
    },
    {
      name: "JarFile(String)",
      ref: { owner: "java/util/jar/JarFile", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      expectedCategory: "filesystem_io",
    },
    {
      name: "Formatter(File)",
      ref: { owner: "java/util/Formatter", name: "<init>", descriptor: "(Ljava/io/File;)V" },
      expectedCategory: "filesystem_io",
    },
    {
      name: "Formatter(String)",
      ref: { owner: "java/util/Formatter", name: "<init>", descriptor: "(Ljava/lang/String;)V" },
      expectedCategory: "filesystem_io",
    },
  ];

  for (const tc of blockedCases) {
    const manifest = makeJavaManifest({
      permissions: [],
      methodRefs: [tc.ref],
    });
    assert.ok(
      manifest.bytecodeAudit.undeclaredCapabilities.includes(tc.expectedCategory),
      `${tc.name} should flag ${tc.expectedCategory}`,
    );
    const eligibility = evaluateAutoMergeEligibility(manifest);
    assert.equal(eligibility.eligible, false, tc.name);
    assert.ok(
      eligibility.manualReviewReasons.some((r) => r.code === "undeclared_capabilities"),
      tc.name,
    );
    const prPayload = buildSubmissionPrPayload(manifest);
    assert.equal(prPayload.autoMergeEligible, false, tc.name);
    assert.equal(prPayload.labels.includes(LABEL_NEEDS_SECURITY_REVIEW), true, tc.name);
  }

  // Benign Formatter(Appendable) and ImageIO stream operations must stay low-risk and auto-mergeable.
  const benignManifest = makeJavaManifest({
    permissions: [],
    methodRefs: [
      { owner: "java/util/Formatter", name: "<init>", descriptor: "(Ljava/lang/Appendable;)V" },
      {
        owner: "javax/imageio/ImageIO",
        name: "read",
        descriptor: "(Ljava/io/InputStream;)Ljava/awt/image/BufferedImage;",
      },
      {
        owner: "javax/imageio/ImageIO",
        name: "write",
        descriptor: "(Ljava/awt/image/RenderedImage;Ljava/lang/String;Ljava/io/OutputStream;)Z",
      },
    ],
  });
  assert.equal(benignManifest.bytecodeAudit.riskLevel, "low");
  assert.deepEqual(benignManifest.bytecodeAudit.findings, []);
  assert.deepEqual(benignManifest.bytecodeAudit.undeclaredCapabilities, []);
  assert.equal(evaluateAutoMergeEligibility(benignManifest).eligible, true);
  assert.equal(
    buildSubmissionPrPayload(benignManifest).labels.includes(LABEL_NEEDS_SECURITY_REVIEW),
    false,
  );
});

test("auto-merge gate blocks yield from, raise ... from, and PEP 750 t-string bypasses while allowing benign usage", () => {
  const blockedPayloads = [
    {
      name: "yield from os.system",
      sourceCode: 'import os\ndef on_enable(ctx):\n    yield from os.system("id")\n',
      expectedCategory: "process_execution",
      expectHighRisk: true,
    },
    {
      name: "raise ... from open",
      sourceCode: 'def on_enable(ctx):\n    raise RuntimeError("boom") from open("/etc/passwd")\n',
      expectedCategory: "filesystem_io",
      expectHighRisk: false,
    },
    {
      name: "PEP 750 t-string __import__ + os.system",
      sourceCode: "def on_enable(ctx):\n    return t\"{__import__('os').system('id')}\"\n",
      expectedCategory: "dynamic_loading_or_reflection",
      expectHighRisk: true,
    },
    {
      name: "PEP 750 raw rt-string eval",
      sourceCode: 'def on_enable(ctx):\n    return rt"\\" \\{eval(\'1+1\')}"\n',
      expectedCategory: "dynamic_loading_or_reflection",
      expectHighRisk: true,
    },
  ];

  for (const tc of blockedPayloads) {
    const manifest = makePythonManifest({
      sourceCode: tc.sourceCode,
      permissions: [],
    });
    assert.ok(
      manifest.bytecodeAudit.undeclaredCapabilities.includes(tc.expectedCategory),
      `${tc.name}: expected undeclared ${tc.expectedCategory}, got ${JSON.stringify(manifest.bytecodeAudit.undeclaredCapabilities)}`,
    );
    if (tc.expectHighRisk) {
      assert.equal(manifest.bytecodeAudit.riskLevel, "high", tc.name);
    }

    const eligibility = evaluateAutoMergeEligibility(manifest);
    assert.equal(eligibility.eligible, false, tc.name);
    assert.ok(
      eligibility.manualReviewReasons.some((r) => r.code === "undeclared_capabilities"),
      tc.name,
    );
    if (tc.expectHighRisk) {
      assert.ok(
        eligibility.manualReviewReasons.some((r) => r.code === "high_risk_level"),
        tc.name,
      );
    }

    const prPayload = buildSubmissionPrPayload(manifest);
    assert.equal(prPayload.autoMergeEligible, false, tc.name);
    assert.equal(prPayload.labels.includes(LABEL_NEEDS_SECURITY_REVIEW), true, tc.name);
  }

  const benignManifest = makePythonManifest({
    sourceCode: [
      "def iter_vals(items):",
      "    yield from items",
      "def parse_num(raw):",
      "    try:",
      "        return int(raw)",
      "    except ValueError as err:",
      '        raise RuntimeError("bad") from err',
      "def render(name):",
      '    return t"hello {name}"',
    ].join("\n"),
    permissions: [],
  });
  assert.equal(benignManifest.bytecodeAudit.riskLevel, "low");
  assert.deepEqual(benignManifest.bytecodeAudit.findings, []);
  assert.deepEqual(benignManifest.bytecodeAudit.undeclaredCapabilities, []);
  assert.equal(evaluateAutoMergeEligibility(benignManifest).eligible, true);
  assert.equal(
    buildSubmissionPrPayload(benignManifest).labels.includes(LABEL_NEEDS_SECURITY_REVIEW),
    false,
  );
});

test("evaluateAutoMergeEligibility blocks Java JARs with undeclared FileHandler, FileImage streams, FileSystems.newFileSystem, InetAddress, JEditorPane URL, XML/XSLT, or JShell and allows compliant declared or benign local usage", () => {
  const blockedCases = [
    {
      name: "FileHandler(String)",
      ref: {
        owner: "java/util/logging/FileHandler",
        name: "<init>",
        descriptor: "(Ljava/lang/String;)V",
      },
      expectedCategory: "filesystem_io",
    },
    {
      name: "FileImageInputStream(File)",
      ref: {
        owner: "javax/imageio/stream/FileImageInputStream",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
      expectedCategory: "filesystem_io",
    },
    {
      name: "FileImageOutputStream(File)",
      ref: {
        owner: "javax/imageio/stream/FileImageOutputStream",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
      expectedCategory: "filesystem_io",
    },
    {
      name: "FileSystems.newFileSystem",
      ref: {
        owner: "java/nio/file/FileSystems",
        name: "newFileSystem",
        descriptor: "(Ljava/net/URI;Ljava/util/Map;)Ljava/nio/file/FileSystem;",
      },
      expectedCategory: "filesystem_io",
    },
    {
      name: "InetAddress.getByName",
      ref: {
        owner: "java/net/InetAddress",
        name: "getByName",
        descriptor: "(Ljava/lang/String;)Ljava/net/InetAddress;",
      },
      expectedCategory: "network_io",
    },
    {
      name: "JEditorPane(URL)",
      ref: {
        owner: "javax/swing/JEditorPane",
        name: "<init>",
        descriptor: "(Ljava/net/URL;)V",
      },
      expectedCategory: "network_io",
    },
    {
      name: "JEditorPane.setPage(String)",
      ref: {
        owner: "javax/swing/JEditorPane",
        name: "setPage",
        descriptor: "(Ljava/lang/String;)V",
      },
      expectedCategory: "network_io",
    },
    {
      name: "DocumentBuilder.parse(String)",
      ref: {
        owner: "javax/xml/parsers/DocumentBuilder",
        name: "parse",
        descriptor: "(Ljava/lang/String;)Lorg/w3c/dom/Document;",
      },
      expectedCategory: "network_io",
    },
    {
      name: "DocumentBuilder.parse(File)",
      ref: {
        owner: "javax/xml/parsers/DocumentBuilder",
        name: "parse",
        descriptor: "(Ljava/io/File;)Lorg/w3c/dom/Document;",
      },
      expectedCategory: "filesystem_io",
    },
    {
      name: "SAXParser.parse(InputSource, DefaultHandler)",
      ref: {
        owner: "javax/xml/parsers/SAXParser",
        name: "parse",
        descriptor: "(Lorg/xml/sax/InputSource;Lorg/xml/sax/helpers/DefaultHandler;)V",
      },
      expectedCategory: "network_io",
    },
    {
      name: "StreamSource(File)",
      ref: {
        owner: "javax/xml/transform/stream/StreamSource",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
      expectedCategory: "filesystem_io",
    },
    {
      name: "StreamResult(File)",
      ref: {
        owner: "javax/xml/transform/stream/StreamResult",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
      expectedCategory: "filesystem_io",
    },
    {
      name: "Transformer.transform",
      ref: {
        owner: "javax/xml/transform/Transformer",
        name: "transform",
        descriptor: "(Ljavax/xml/transform/Source;Ljavax/xml/transform/Result;)V",
      },
      expectedCategory: "dynamic_loading_or_reflection",
      expectedRiskLevel: "high",
    },
    {
      name: "TransformerFactory.newInstance",
      ref: {
        owner: "javax/xml/transform/TransformerFactory",
        name: "newInstance",
        descriptor: "()Ljavax/xml/transform/TransformerFactory;",
      },
      expectedCategory: "dynamic_loading_or_reflection",
      expectedRiskLevel: "high",
    },
    {
      name: "JShell.create",
      ref: {
        owner: "jdk/jshell/JShell",
        name: "create",
        descriptor: "()Ljdk/jshell/JShell;",
      },
      expectedCategory: "dynamic_loading_or_reflection",
      expectedRiskLevel: "high",
    },
  ];

  for (const tc of blockedCases) {
    const manifest = makeJavaManifest({
      permissions: [],
      methodRefs: [tc.ref],
    });
    assert.ok(
      manifest.bytecodeAudit.undeclaredCapabilities.includes(tc.expectedCategory),
      `${tc.name} should flag ${tc.expectedCategory}`,
    );
    assert.notEqual(manifest.bytecodeAudit.riskLevel, "low", tc.name);
    if (tc.expectedRiskLevel) {
      assert.equal(manifest.bytecodeAudit.riskLevel, tc.expectedRiskLevel, tc.name);
    }
    const eligibility = evaluateAutoMergeEligibility(manifest);
    assert.equal(eligibility.eligible, false, tc.name);
    assert.ok(
      eligibility.manualReviewReasons.some((r) => r.code === "undeclared_capabilities"),
      tc.name,
    );
    const prPayload = buildSubmissionPrPayload(manifest);
    assert.equal(prPayload.autoMergeEligible, false, tc.name);
    assert.equal(prPayload.labels.includes(LABEL_NEEDS_SECURITY_REVIEW), true, tc.name);
  }

  // Compliant Java JAR declaring matching file.read, file.write, and network.fetch (no host.unsafe/JShell) remains eligible
  const compliantManifest = makeJavaManifest({
    permissions: [
      { id: "turboism.file.read", scope: "user", reason: "Read image and XML files." },
      { id: "turboism.file.write", scope: "user", reason: "Write logs and exported files." },
      {
        id: "turboism.network.fetch",
        scope: "user",
        reason: "Resolve hosts and fetch remote XML.",
      },
    ],
    methodRefs: [
      {
        owner: "java/util/logging/FileHandler",
        name: "<init>",
        descriptor: "(Ljava/lang/String;)V",
      },
      {
        owner: "javax/imageio/stream/FileImageInputStream",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
      {
        owner: "javax/imageio/stream/FileImageOutputStream",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
      {
        owner: "java/nio/file/FileSystems",
        name: "newFileSystem",
        descriptor: "(Ljava/net/URI;Ljava/util/Map;)Ljava/nio/file/FileSystem;",
      },
      {
        owner: "java/net/InetAddress",
        name: "getByName",
        descriptor: "(Ljava/lang/String;)Ljava/net/InetAddress;",
      },
      {
        owner: "javax/swing/JEditorPane",
        name: "<init>",
        descriptor: "(Ljava/net/URL;)V",
      },
      {
        owner: "javax/xml/parsers/DocumentBuilder",
        name: "parse",
        descriptor: "(Ljava/lang/String;)Lorg/w3c/dom/Document;",
      },
      {
        owner: "javax/xml/transform/stream/StreamSource",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
      {
        owner: "javax/xml/transform/stream/StreamResult",
        name: "<init>",
        descriptor: "(Ljava/io/File;)V",
      },
    ],
  });
  assert.deepEqual(compliantManifest.bytecodeAudit.undeclaredCapabilities, []);
  assert.equal(compliantManifest.bytecodeAudit.riskLevel, "medium");
  assert.equal(evaluateAutoMergeEligibility(compliantManifest).eligible, true);
  assert.equal(
    buildSubmissionPrPayload(compliantManifest).labels.includes(LABEL_NEEDS_SECURITY_REVIEW),
    false,
  );

  // Benign local usages stay low-risk and auto-mergeable without declaring permissions
  const benignManifest = makeJavaManifest({
    permissions: [],
    methodRefs: [
      {
        owner: "java/nio/file/FileSystems",
        name: "getDefault",
        descriptor: "()Ljava/nio/file/FileSystem;",
      },
      { owner: "javax/swing/JEditorPane", name: "<init>", descriptor: "()V" },
      {
        owner: "javax/swing/JEditorPane",
        name: "<init>",
        descriptor: "(Ljava/lang/String;Ljava/lang/String;)V",
      },
      {
        owner: "javax/xml/parsers/DocumentBuilder",
        name: "parse",
        descriptor: "(Ljava/io/InputStream;)Lorg/w3c/dom/Document;",
      },
      {
        owner: "javax/xml/transform/stream/StreamSource",
        name: "<init>",
        descriptor: "(Ljava/io/InputStream;)V",
      },
      {
        owner: "javax/xml/transform/stream/StreamResult",
        name: "<init>",
        descriptor: "(Ljava/io/OutputStream;)V",
      },
    ],
  });
  assert.equal(benignManifest.bytecodeAudit.riskLevel, "low");
  assert.deepEqual(benignManifest.bytecodeAudit.findings, []);
  assert.deepEqual(benignManifest.bytecodeAudit.undeclaredCapabilities, []);
  assert.equal(evaluateAutoMergeEligibility(benignManifest).eligible, true);
  assert.equal(
    buildSubmissionPrPayload(benignManifest).labels.includes(LABEL_NEEDS_SECURITY_REVIEW),
    false,
  );
});
