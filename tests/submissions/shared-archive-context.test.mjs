import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import {
  ZIP_ERROR_CODES,
  ZipArchiveError,
  createParsedArchiveContext,
  createParsedArchiveContextFromEntries,
  getZipReaderMetricsForTest,
  isParsedArchiveContext,
  resetZipReaderMetricsForTest,
} from "../../lib/zip/archive-reader.mjs";
import { extractJarReadmes } from "../../lib/catalog-v2/readme.mjs";
import {
  buildDeterministicJarBytes,
  buildDeterministicJarBytesAsync,
  normalizeUploadedArchive,
  normalizeUploadedDirectoryEntries,
} from "../../lib/submissions/archive-normalizer.mjs";
import { scanJarBytecode } from "../../lib/submissions/bytecode-scan.mjs";
import { handleSubmissionsPreflight } from "../../lib/submissions/http.mjs";
import { OWNERSHIP_FORMAT, OWNERSHIP_SCHEMA_VERSION } from "../../lib/submissions/ownership.mjs";
import { runSubmissionPreflight } from "../../lib/submissions/preflight.mjs";
import { scanPythonZip } from "../../lib/submissions/python-ast-scan.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "shared-archive-context-test-secret-0123456789abcdef";
const TEST_USER = {
  githubId: 991001,
  login: "archive-perf-author",
  name: "Archive Perf Author",
  avatarUrl: "https://avatars.githubusercontent.com/u/991001",
};

function buildMinimalClassBytes(internalClassName = "com/perf/demo/PerfDemoPlugin") {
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

  const thisClassIdx = addClass(internalClassName);
  const superClassIdx = addClass("java/lang/Object");

  const header = Buffer.alloc(10);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(65, 6);
  header.writeUInt16BE(cpEntries.length + 1, 8);

  const body = Buffer.alloc(14);
  body.writeUInt16BE(0x0021, 0);
  body.writeUInt16BE(thisClassIdx, 2);
  body.writeUInt16BE(superClassIdx, 4);
  return Buffer.concat([header, ...cpEntries, body]);
}

function buildCleanJavaJarBytes({ extraResources = [] } = {}) {
  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 4,
    id: "com.perf.demo-helper",
    name: "Perf Demo Helper",
    version: "1.0.0",
    description: "Clean Java plugin for shared archive context tests.",
    entrypoints: ["com.perf.demo.PerfDemoPlugin"],
    turboismApi: "[0.70.0,)",
    authors: [{ name: "Archive Perf Author" }],
    license: "MIT",
    website: "https://github.com/archive-perf-author/perf-demo",
    dependencies: [],
    permissions: [],
    environment: { requiresCubism: false, ui: "none" },
    lifecycle: { hotReload: true },
    category: "workflow",
    tags: ["automation"],
  };

  const entries = new Map([
    ["META-INF/MANIFEST.MF", Buffer.from("Manifest-Version: 1.0\n", "utf8")],
    [
      "META-INF/turboism/plugin.json",
      Buffer.from(`${JSON.stringify(descriptor, null, 2)}\n`, "utf8"),
    ],
    ["META-INF/turboism/readme/README.md", Buffer.from("# Perf Demo Helper\n", "utf8")],
    ["com/perf/demo/PerfDemoPlugin.class", buildMinimalClassBytes()],
    ["assets/textures/model.png", Buffer.from("PNG-RESOURCE-DATA".repeat(256), "utf8")],
    ["assets/audio/bgm.wav", Buffer.from("WAV-RESOURCE-DATA".repeat(256), "utf8")],
    ["README.md", Buffer.from("# Outer Readme\n", "utf8")],
    ...extraResources,
  ]);
  return buildDeterministicJarBytes(entries);
}

function buildCleanPythonZipBytes({ vendorDir = undefined } = {}) {
  const manifest = {
    schemaVersion: 4,
    id: "com.perf.py-helper",
    name: "Perf Python Helper",
    version: "1.0.0",
    description: "Clean Python plugin for shared archive context tests.",
    language: "python",
    entry: "main.py:Plugin",
    turboismApi: "[0.70.0,1.0.0)",
    authors: [{ name: "Archive Perf Author" }],
    license: "MIT",
    category: "workflow",
    tags: ["python", "automation"],
    environment: { requiresCubism: false },
    ...(vendorDir !== undefined ? { python: { requiresPython: ">=3.11", vendorDir } } : {}),
  };

  const resolvedVendorFolder = vendorDir ?? "vendor";
  const entries = new Map([
    ["plugin.json", Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8")],
    ["main.py", Buffer.from("class Plugin:\n    def on_enable(self):\n        return 1\n", "utf8")],
    [
      `${resolvedVendorFolder}/third_party_lib.py`,
      Buffer.from("import subprocess\ndef helper():\n    return subprocess.run\n", "utf8"),
    ],
    ["assets/model.bin", Buffer.from("PY-RESOURCE-DATA".repeat(256), "utf8")],
    ["README.md", Buffer.from("# Perf Python Helper\n", "utf8")],
  ]);
  return buildDeterministicJarBytes(entries);
}

function makeDirectUploadRequest({ fileBytes, fileName, payload = {} }) {
  const token = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const form = new FormData();
  form.set("payload", JSON.stringify({ channel: "stable", ...payload }));
  form.set("packageFile", new Blob([fileBytes], { type: "application/octet-stream" }), fileName);
  return new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
    method: "POST",
    headers: {
      origin: PUBLIC_ORIGIN,
      cookie: `${SESSION_COOKIE_NAME}=${token}`,
    },
    body: form,
  });
}

function createEmptyCatalogAndOwnership() {
  return {
    catalog: { plugins: [] },
    ownership: {
      format: OWNERSHIP_FORMAT,
      schemaVersion: OWNERSHIP_SCHEMA_VERSION,
      claims: {},
    },
  };
}

function createHttpEnv() {
  return {
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    GITHUB_OAUTH_CLIENT_ID: "Iv23liTestClient",
    GITHUB_OAUTH_CLIENT_SECRET: "secret",
    GITHUB_SUBMISSION_APP_ID: "98765",
    GITHUB_SUBMISSION_INSTALLATION_ID: "54321",
    GITHUB_DIRECTORY_REPO: "turboism/turboism-plugin-directory",
    GITHUB_DIRECTORY_BASE_BRANCH: "main",
  };
}

test("normalizeUploadedArchive clean passthrough .jar skips decompressing unrelated resources and preserves exact bytes", async () => {
  const jarBytes = buildCleanJavaJarBytes();

  resetZipReaderMetricsForTest();
  const normalized = await normalizeUploadedArchive({
    bytes: jarBytes,
    fileName: "perf-demo-1.0.0.jar",
  });
  const metrics = getZipReaderMetricsForTest();

  assert.equal(normalized.ok, true);
  assert.equal(normalized.normalizationMode, "passthrough-jar");
  assert.equal(normalized.jarBytes, jarBytes);
  assert.equal(isParsedArchiveContext(normalized.archiveContext), true);
  assert.equal(metrics.parseCentralDirectoryCalls, 1);
  assert.deepEqual(metrics.readEntryNames.sort(), ["META-INF/turboism/plugin.json", "README.md"]);
  assert.ok(!metrics.readEntryNames.includes("assets/textures/model.png"));
  assert.ok(!metrics.readEntryNames.includes("assets/audio/bgm.wav"));
  assert.ok(!metrics.readEntryNames.includes("com/perf/demo/PerfDemoPlugin.class"));
});

test("normalizeUploadedArchive clean passthrough Python .zip skips decompressing unrelated resources and preserves exact bytes", async () => {
  const zipBytes = buildCleanPythonZipBytes({ vendorDir: "third_party" });

  resetZipReaderMetricsForTest();
  const normalized = await normalizeUploadedArchive({
    bytes: zipBytes,
    fileName: "perf-py-1.0.0.zip",
  });
  const metrics = getZipReaderMetricsForTest();

  assert.equal(normalized.ok, true);
  assert.equal(normalized.normalizationMode, "passthrough-zip");
  assert.equal(normalized.runtime, "python");
  assert.equal(normalized.jarBytes, zipBytes);
  assert.equal(isParsedArchiveContext(normalized.archiveContext), true);
  assert.equal(metrics.parseCentralDirectoryCalls, 1);
  assert.deepEqual(metrics.readEntryNames.sort(), ["README.md", "plugin.json"]);
  assert.ok(!metrics.readEntryNames.includes("assets/model.bin"));
  assert.ok(!metrics.readEntryNames.includes("main.py"));
  assert.ok(!metrics.readEntryNames.includes("third_party/third_party_lib.py"));
});

test("direct upload HTTP preflight parses central directory exactly once for clean Java .jar and never inflates unrelated resources", async () => {
  const jarBytes = buildCleanJavaJarBytes();
  const { catalog, ownership } = createEmptyCatalogAndOwnership();
  const req = makeDirectUploadRequest({
    fileBytes: jarBytes,
    fileName: "perf-demo-1.0.0.jar",
  });

  resetZipReaderMetricsForTest();
  const response = await handleSubmissionsPreflight(req, {
    env: createHttpEnv(),
    catalog,
    ownership,
  });
  const metrics = getZipReaderMetricsForTest();
  const body = await response.json();

  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.ok, true);
  assert.equal(body.preview.packageNormalization.mode, "passthrough-jar");
  assert.equal(metrics.parseCentralDirectoryCalls, 1);
  assert.ok(!metrics.readEntryNames.includes("assets/textures/model.png"));
  assert.ok(!metrics.readEntryNames.includes("assets/audio/bgm.wav"));
  assert.ok(metrics.readEntryNames.includes("com/perf/demo/PerfDemoPlugin.class"));
});

test("direct upload HTTP preflight parses central directory once for clean Python .zip and never reads plugin.json twice in preflight", async () => {
  for (const vendorDir of ["third_party", undefined]) {
    const zipBytes = buildCleanPythonZipBytes({ vendorDir });
    const { catalog, ownership } = createEmptyCatalogAndOwnership();
    const req = makeDirectUploadRequest({
      fileBytes: zipBytes,
      fileName: "perf-py-1.0.0.zip",
    });

    resetZipReaderMetricsForTest();
    const response = await handleSubmissionsPreflight(req, {
      env: createHttpEnv(),
      catalog,
      ownership,
    });
    const metrics = getZipReaderMetricsForTest();
    const body = await response.json();

    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(body.ok, true);
    assert.equal(body.preview.packageNormalization.mode, "passthrough-zip");
    // Vendored Python sources are statically audited too, so the scan covers both files and
    // reports the vendored subprocess use.
    assert.equal(body.preview.bytecodeAudit.scannedClassCount, 2);
    assert.equal(body.preview.bytecodeAudit.vendoredFileCount, 1);
    assert.equal(body.preview.bytecodeAudit.findings.length, 2);
    assert.equal(metrics.parseCentralDirectoryCalls, 1);
    // Normalization reads plugin.json once + preflight reads plugin.json once (scanPythonZip does NOT re-read it)
    const pluginJsonReads = metrics.readEntryNames.filter((name) => name === "plugin.json").length;
    assert.equal(pluginJsonReads, 2);
    assert.ok(!metrics.readEntryNames.includes("assets/model.bin"));
    assert.ok(
      metrics.readEntryNames.includes(`${vendorDir ?? "vendor"}/third_party_lib.py`),
      "vendored python sources must be statically audited without executing them",
    );
  }
});

test("runSubmissionPreflight (GitHub Release path) parses central directory once for Java JAR and Python ZIP and reads plugin.json once", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "shared-archive-ctx-"));
  try {
    const { catalog, ownership } = createEmptyCatalogAndOwnership();
    const jarBytes = buildCleanJavaJarBytes();
    const jarPath = path.join(dir, "perf-demo-1.0.0.jar");
    writeFileSync(jarPath, jarBytes);

    resetZipReaderMetricsForTest();
    const javaRes = runSubmissionPreflight({
      jarPathOrBytes: jarPath,
      slug: "perf-demo",
      assetFileName: "perf-demo-1.0.0.jar",
      artifactUrl:
        "https://github.com/archive-perf-author/perf-demo/releases/download/v1.0.0/perf-demo-1.0.0.jar",
      releaseUrl: "https://github.com/archive-perf-author/perf-demo/releases/tag/v1.0.0",
      channel: "stable",
      publishedAt: "2026-06-01T00:00:00Z",
      sourceRevision: "a".repeat(40),
      submitter: {
        githubId: TEST_USER.githubId,
        login: TEST_USER.login,
        name: TEST_USER.name,
        verificationReason: "repo_owner",
      },
      repository: {
        id: 123456,
        fullName: "archive-perf-author/perf-demo",
        url: "https://github.com/archive-perf-author/perf-demo",
        defaultBranch: "main",
        releaseTag: "v1.0.0",
      },
      catalog,
      ownership,
    });
    const javaMetrics = getZipReaderMetricsForTest();
    assert.equal(javaRes.ok, true);
    assert.equal(javaMetrics.parseCentralDirectoryCalls, 1);
    assert.ok(!javaMetrics.readEntryNames.includes("assets/textures/model.png"));

    for (const vendorDir of ["third_party", undefined]) {
      const pyBytes = buildCleanPythonZipBytes({ vendorDir });
      resetZipReaderMetricsForTest();
      const pyRes = runSubmissionPreflight({
        jarPathOrBytes: pyBytes,
        slug: "perf-py",
        assetFileName: "perf-py-1.0.0.zip",
        artifactUrl:
          "https://github.com/archive-perf-author/perf-py/releases/download/v1.0.0/perf-py-1.0.0.zip",
        releaseUrl: "https://github.com/archive-perf-author/perf-py/releases/tag/v1.0.0",
        channel: "stable",
        publishedAt: "2026-06-01T00:00:00Z",
        sourceRevision: "b".repeat(40),
        submitter: {
          githubId: TEST_USER.githubId,
          login: TEST_USER.login,
          name: TEST_USER.name,
          verificationReason: "repo_owner",
        },
        repository: {
          id: 123457,
          fullName: "archive-perf-author/perf-py",
          url: "https://github.com/archive-perf-author/perf-py",
          defaultBranch: "main",
          releaseTag: "v1.0.0",
        },
        catalog,
        ownership,
      });
      const pyMetrics = getZipReaderMetricsForTest();
      assert.equal(pyRes.ok, true);
      assert.equal(pyMetrics.parseCentralDirectoryCalls, 1);
      assert.equal(
        pyMetrics.readEntryNames.filter((name) => name === "plugin.json").length,
        1,
        "Python preflight must not decompress plugin.json twice",
      );
      assert.equal(pyRes.manifest.bytecodeAudit.vendoredFileCount, 1);
      assert.equal(pyRes.manifest.bytecodeAudit.findings.length, 2);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("non-passthrough repacked archive parses central directory once and avoids re-inflating in preflight", async () => {
  const { catalog, ownership } = createEmptyCatalogAndOwnership();

  // Case A: Direct upload with category override forces repack
  const jarBytes = buildCleanJavaJarBytes();
  const overrideReq = makeDirectUploadRequest({
    fileBytes: jarBytes,
    fileName: "perf-demo-1.0.0.jar",
    payload: { category: "modeling" },
  });

  resetZipReaderMetricsForTest();
  const overrideResp = await handleSubmissionsPreflight(overrideReq, {
    env: createHttpEnv(),
    catalog,
    ownership,
  });
  const overrideMetrics = getZipReaderMetricsForTest();
  const overrideBody = await overrideResp.json();
  assert.equal(overrideResp.status, 200, JSON.stringify(overrideBody));
  assert.equal(overrideBody.preview.packageNormalization.mode, "repacked-archive");
  assert.equal(overrideMetrics.parseCentralDirectoryCalls, 1);

  // Case B: Wrapped folder ZIP forces repack
  const wrappedZip = makeZip([
    {
      name: "outer-folder/META-INF/turboism/plugin.json",
      data: JSON.stringify({
        format: "turboism.plugin.meta",
        schemaVersion: 4,
        id: "com.perf.wrapped-helper",
        name: "Wrapped Helper",
        version: "1.0.0",
        description: "Wrapped plugin folder.",
        entrypoints: ["com.perf.demo.PerfDemoPlugin"],
        turboismApi: "[0.70.0,)",
        authors: [{ name: "Archive Perf Author" }],
        license: "MIT",
        dependencies: [],
        permissions: [],
        environment: { requiresCubism: false, ui: "none" },
        category: "workflow",
        tags: ["automation"],
      }),
      method: 8,
    },
    {
      name: "outer-folder/com/perf/demo/PerfDemoPlugin.class",
      data: buildMinimalClassBytes(),
      method: 8,
    },
    { name: "outer-folder/README.md", data: "# Wrapped Helper\n", method: 8 },
  ]);

  const wrappedReq = makeDirectUploadRequest({
    fileBytes: wrappedZip,
    fileName: "wrapped-helper.zip",
  });

  resetZipReaderMetricsForTest();
  const wrappedResp = await handleSubmissionsPreflight(wrappedReq, {
    env: createHttpEnv(),
    catalog,
    ownership,
  });
  const wrappedMetrics = getZipReaderMetricsForTest();
  const wrappedBody = await wrappedResp.json();
  assert.equal(wrappedResp.status, 200, JSON.stringify(wrappedBody));
  assert.equal(wrappedBody.preview.packageNormalization.mode, "repacked-archive");
  assert.equal(wrappedMetrics.parseCentralDirectoryCalls, 1);
});

test("large passthrough .jar avoids inflating multi-MiB resource blobs during normalization and preflight", async () => {
  // Build 5 x 5 MiB = 25 MiB of incompressible-enough-for-ratio-cap resource entries (stored, method 0)
  const chunk = Buffer.alloc(5 * 1024 * 1024, 0x41);
  const largeResources = [];
  for (let i = 0; i < 5; i += 1) {
    largeResources.push({ name: `assets/blob-${i}.bin`, data: chunk, method: 0 });
  }
  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 4,
    id: "com.perf.large-assets",
    name: "Large Assets Plugin",
    version: "1.0.0",
    description: "Tests zero-inflation passthrough for large resource assets.",
    entrypoints: ["com.perf.demo.PerfDemoPlugin"],
    turboismApi: "[0.70.0,)",
    authors: [{ name: "Archive Perf Author" }],
    license: "MIT",
    dependencies: [],
    permissions: [],
    environment: { requiresCubism: false, ui: "none" },
    category: "workflow",
    tags: ["automation"],
  };
  const largeJar = makeZip([
    { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\n", method: 8 },
    {
      name: "META-INF/turboism/plugin.json",
      data: JSON.stringify(descriptor),
      method: 8,
    },
    { name: "com/perf/demo/PerfDemoPlugin.class", data: buildMinimalClassBytes(), method: 8 },
    { name: "META-INF/turboism/readme/README.md", data: "# Large Assets\n", method: 8 },
    ...largeResources,
  ]);

  const { catalog, ownership } = createEmptyCatalogAndOwnership();
  resetZipReaderMetricsForTest();
  const normalized = await normalizeUploadedArchive({
    bytes: largeJar,
    fileName: "large-assets-1.0.0.jar",
  });
  assert.equal(normalized.ok, true);
  assert.equal(normalized.normalizationMode, "passthrough-jar");
  assert.equal(normalized.jarBytes, largeJar);

  const preflight = runSubmissionPreflight({
    jarPathOrBytes: normalized.jarBytes,
    archiveContext: normalized.archiveContext,
    slug: "large-assets",
    assetFileName: normalized.suggestedFileName,
    artifactUrl:
      "https://github.com/turboism/turboism-plugin-directory/releases/download/submission-large-assets-1.0.0/large-assets-1.0.0.jar",
    releaseUrl:
      "https://github.com/turboism/turboism-plugin-directory/releases/tag/submission-large-assets-1.0.0",
    channel: "stable",
    publishedAt: "2026-06-01T00:00:00Z",
    sourceRevision: "c".repeat(40),
    submitter: {
      githubId: TEST_USER.githubId,
      login: TEST_USER.login,
      name: TEST_USER.name,
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: 1,
      fullName: "turboism/turboism-plugin-directory",
      url: "https://github.com/turboism/turboism-plugin-directory",
      defaultBranch: "main",
      releaseTag: "submission-large-assets-1.0.0",
    },
    catalog,
    ownership,
  });

  const metrics = getZipReaderMetricsForTest();
  assert.equal(preflight.ok, true);
  assert.equal(metrics.parseCentralDirectoryCalls, 1);
  assert.equal(
    metrics.readEntryNames.filter((name) => name.startsWith("assets/blob-")).length,
    0,
    "40 MiB of unrelated resource blobs must never be read or inflated",
  );
});

test("standalone scanJarBytecode, scanPythonZip, and extractJarReadmes remain backward compatible with raw Buffers", () => {
  const jarBytes = buildCleanJavaJarBytes();
  const pyBytes = buildCleanPythonZipBytes({ vendorDir: "third_party" });

  const bytecode = scanJarBytecode(jarBytes, []);
  assert.equal(bytecode.scannedClassCount, 1);
  assert.equal(bytecode.riskLevel, "low");

  const pyScan = scanPythonZip(pyBytes, []);
  assert.equal(pyScan.scannedClassCount, 2);
  assert.equal(pyScan.vendoredFileCount, 1);
  assert.equal(pyScan.findings.length, 2);

  const jarReadmes = extractJarReadmes(jarBytes);
  assert.equal(jarReadmes.en.content, "# Perf Demo Helper\n");
  const pyReadmes = extractJarReadmes(pyBytes);
  assert.equal(pyReadmes.en.content, "# Perf Python Helper\n");
});

function makeDirectPreflightInput(normalized, slug) {
  const { catalog, ownership } = createEmptyCatalogAndOwnership();
  return {
    jarPathOrBytes: normalized.jarBytes,
    archiveContext: normalized.archiveContext,
    slug,
    assetFileName: normalized.suggestedFileName,
    artifactUrl: `https://github.com/turboism/turboism-plugin-directory/releases/download/submission-${slug}-1.0.0/${normalized.suggestedFileName}`,
    releaseUrl: `https://github.com/turboism/turboism-plugin-directory/releases/tag/submission-${slug}-1.0.0`,
    channel: "stable",
    publishedAt: "2026-06-01T00:00:00Z",
    sourceRevision: "d".repeat(40),
    submitter: {
      githubId: TEST_USER.githubId,
      login: TEST_USER.login,
      name: TEST_USER.name,
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: 1,
      fullName: "turboism/turboism-plugin-directory",
      url: "https://github.com/turboism/turboism-plugin-directory",
      defaultBranch: "main",
      releaseTag: `submission-${slug}-1.0.0`,
    },
    catalog,
    ownership,
    repoReadmes: normalized.extractedReadmes,
  };
}

test("all repacked and directory normalization branches return archiveContext with zero re-parse and zero re-inflation during preflight", async () => {
  // 1. repacked-archive (Java JAR with category override)
  {
    const jarBytes = buildCleanJavaJarBytes();
    resetZipReaderMetricsForTest();
    const normalized = await normalizeUploadedArchive({
      bytes: jarBytes,
      fileName: "perf-demo-1.0.0.jar",
      descriptorOverrides: { category: "modeling" },
    });
    assert.equal(normalized.ok, true);
    assert.equal(normalized.normalizationMode, "repacked-archive");
    assert.equal(isParsedArchiveContext(normalized.archiveContext), true);
    const afterNorm = getZipReaderMetricsForTest();
    assert.equal(afterNorm.parseCentralDirectoryCalls, 1);

    const preflight = runSubmissionPreflight(makeDirectPreflightInput(normalized, "repacked-java"));
    const afterPreflight = getZipReaderMetricsForTest();
    assert.equal(preflight.ok, true, JSON.stringify(preflight));
    assert.equal(afterPreflight.parseCentralDirectoryCalls, afterNorm.parseCentralDirectoryCalls);
    assert.equal(
      afterPreflight.readEntryCalls,
      afterNorm.readEntryCalls,
      "preflight must read preloaded repacked Java entries without calling inflateRawSync",
    );
  }

  // 2. repacked-zip (Python ZIP with category override)
  {
    const pyZipBytes = buildCleanPythonZipBytes({ vendorDir: "third_party" });
    resetZipReaderMetricsForTest();
    const normalized = await normalizeUploadedArchive({
      bytes: pyZipBytes,
      fileName: "perf-py-1.0.0.zip",
      descriptorOverrides: { category: "modeling" },
    });
    assert.equal(normalized.ok, true);
    assert.equal(normalized.normalizationMode, "repacked-zip");
    assert.equal(isParsedArchiveContext(normalized.archiveContext), true);
    const afterNorm = getZipReaderMetricsForTest();
    assert.equal(afterNorm.parseCentralDirectoryCalls, 1);

    const preflight = runSubmissionPreflight(makeDirectPreflightInput(normalized, "repacked-py"));
    const afterPreflight = getZipReaderMetricsForTest();
    assert.equal(preflight.ok, true, JSON.stringify(preflight));
    assert.equal(afterPreflight.parseCentralDirectoryCalls, afterNorm.parseCentralDirectoryCalls);
    assert.equal(
      afterPreflight.readEntryCalls,
      afterNorm.readEntryCalls,
      "preflight must read preloaded repacked Python entries without calling inflateRawSync",
    );
    assert.equal(preflight.manifest.bytecodeAudit.scannedClassCount, 2);
  }

  // 3. repacked unwrapped-nested-jar (ZIP wrapping a JAR + category override forces repack of inner JAR)
  {
    const innerJar = buildCleanJavaJarBytes();
    const outerZip = makeZip([
      { name: "release-bundle/perf-demo-1.0.0.jar", data: innerJar, method: 0 },
      { name: "release-bundle/README.md", data: "# Outer Bundle Readme\n", method: 8 },
    ]);
    resetZipReaderMetricsForTest();
    const normalized = await normalizeUploadedArchive({
      bytes: outerZip,
      fileName: "release-bundle.zip",
      descriptorOverrides: { category: "modeling" },
    });
    assert.equal(normalized.ok, true);
    assert.equal(normalized.normalizationMode, "unwrapped-nested-jar");
    assert.equal(isParsedArchiveContext(normalized.archiveContext), true);
    const afterNorm = getZipReaderMetricsForTest();
    // 1 for outer zip + 1 for inner jar; 0 extra during preflight
    assert.equal(afterNorm.parseCentralDirectoryCalls, 2);

    const preflight = runSubmissionPreflight(
      makeDirectPreflightInput(normalized, "repacked-nested-jar"),
    );
    const afterPreflight = getZipReaderMetricsForTest();
    assert.equal(preflight.ok, true, JSON.stringify(preflight));
    assert.equal(afterPreflight.parseCentralDirectoryCalls, afterNorm.parseCentralDirectoryCalls);
    assert.equal(
      afterPreflight.readEntryCalls,
      afterNorm.readEntryCalls,
      "preflight must not re-inflate repacked nested JAR entries",
    );
  }

  // 4. normalizeUploadedDirectoryEntries (unpacked folder drop -> 0 central directory parses & 0 inflations total!)
  {
    const descriptor = {
      format: "turboism.plugin.meta",
      schemaVersion: 4,
      id: "com.perf.dir-helper",
      name: "Dir Helper",
      version: "1.0.0",
      description: "Directory drop plugin.",
      entrypoints: ["com.perf.demo.PerfDemoPlugin"],
      turboismApi: "[0.70.0,)",
      authors: [{ name: "Archive Perf Author" }],
      license: "MIT",
      dependencies: [],
      permissions: [],
      environment: { requiresCubism: false, ui: "none" },
      category: "workflow",
      tags: ["automation"],
    };
    const dirEntries = [
      {
        path: "dir-helper/META-INF/MANIFEST.MF",
        bytes: Buffer.from("Manifest-Version: 1.0\n", "utf8"),
      },
      {
        path: "dir-helper/META-INF/turboism/plugin.json",
        bytes: Buffer.from(`${JSON.stringify(descriptor, null, 2)}\n`, "utf8"),
      },
      {
        path: "dir-helper/META-INF/turboism/readme/README.md",
        bytes: Buffer.from("# Dir Helper\n", "utf8"),
      },
      {
        path: "dir-helper/com/perf/demo/PerfDemoPlugin.class",
        bytes: buildMinimalClassBytes(),
      },
      {
        path: "dir-helper/assets/blob.bin",
        bytes: Buffer.from("DIR-ASSET-DATA".repeat(256), "utf8"),
      },
    ];
    resetZipReaderMetricsForTest();
    const normalized = await normalizeUploadedDirectoryEntries({
      entries: dirEntries,
      folderName: "dir-helper",
    });
    assert.equal(normalized.ok, true);
    assert.equal(normalized.normalizationMode, "repacked-archive");
    assert.equal(isParsedArchiveContext(normalized.archiveContext), true);
    const afterNorm = getZipReaderMetricsForTest();
    assert.equal(afterNorm.parseCentralDirectoryCalls, 0);
    assert.equal(afterNorm.readEntryCalls, 0);

    const preflight = runSubmissionPreflight(makeDirectPreflightInput(normalized, "dir-helper"));
    const afterPreflight = getZipReaderMetricsForTest();
    assert.equal(preflight.ok, true, JSON.stringify(preflight));
    assert.equal(afterPreflight.parseCentralDirectoryCalls, 0);
    assert.equal(afterPreflight.readEntryCalls, 0);
  }
});

test("buildDeterministicJarBytesAsync produces byte-identical deterministic archives across concurrent runs and passes strict ZIP checks", async () => {
  const entries = new Map([
    ["z/last.txt", Buffer.from("last entry payload ".repeat(128), "utf8")],
    ["META-INF/turboism/plugin.json", Buffer.from('{"id":"com.test.det"}\n', "utf8")],
    ["META-INF/MANIFEST.MF", Buffer.from("Manifest-Version: 1.0\n", "utf8")],
    ["META-INF/turboism/cubism-versions.json", Buffer.from('{"versions":["5.3.0"]}\n', "utf8")],
    ["META-INF/extra.txt", Buffer.from("meta inf extra", "utf8")],
    ["a/empty.txt", Buffer.alloc(0)],
    ["a/first.class", buildMinimalClassBytes()],
    ["assets/incompressible.bin", Buffer.from([1, 2, 3, 4])],
  ]);

  // Pin the exact level-6 deterministic fixture digest so any unintentional change to
  // DEFAULT_DEFLATE_LEVEL or ZIP header layout is caught immediately.
  const PINNED_LEVEL6_FIXTURE_SHA256 =
    "df3806b64e8af56ab1f5e25dc80d598ed441288ab73d09bec92b5d72e3de0b51";
  const PINNED_LEVEL6_FIXTURE_BYTES = 1162;

  const syncBytes = buildDeterministicJarBytes(entries);
  const syncSha = createHash("sha256").update(syncBytes).digest("hex");
  assert.equal(syncBytes.byteLength, PINNED_LEVEL6_FIXTURE_BYTES);
  assert.equal(syncSha, PINNED_LEVEL6_FIXTURE_SHA256);

  const asyncRuns = await Promise.all([
    buildDeterministicJarBytesAsync(entries, { concurrency: 1 }),
    buildDeterministicJarBytesAsync(entries, { concurrency: 4 }),
    buildDeterministicJarBytesAsync(entries, { concurrency: 8 }),
    buildDeterministicJarBytesAsync(entries),
  ]);

  for (const buf of asyncRuns) {
    assert.equal(
      Buffer.compare(buf, syncBytes),
      0,
      "async output must match sync output byte-for-byte",
    );
    assert.equal(createHash("sha256").update(buf).digest("hex"), syncSha);
  }

  // Strictly parse the generated archive and verify entry ordering and decompression
  const strictContext = createParsedArchiveContext(asyncRuns[0], {
    validateSafePaths: true,
    rejectSymlinks: true,
  });
  assert.deepEqual(
    strictContext.entries.map((e) => e.name),
    [
      "META-INF/MANIFEST.MF",
      "META-INF/turboism/plugin.json",
      "META-INF/turboism/cubism-versions.json",
      "META-INF/extra.txt",
      "a/empty.txt",
      "a/first.class",
      "assets/incompressible.bin",
      "z/last.txt",
    ],
  );
  for (const [name, expected] of entries.entries()) {
    assert.equal(Buffer.compare(strictContext.readEntryBytes(name), expected), 0);
  }
});

test("ParsedArchiveContext with preloadedEntryBytes still enforces maxBytes, maxCompressionRatio, and size invariants", () => {
  const payload = Buffer.alloc(4096, 0x41);
  const ctx = createParsedArchiveContextFromEntries({
    bytes: Buffer.alloc(64),
    eocd: {
      eocdOffset: 42,
      diskNumber: 0,
      cdStartDisk: 0,
      entriesOnDisk: 2,
      totalEntries: 2,
      cdSize: 0,
      cdOffset: 42,
      commentLen: 0,
    },
    entries: [
      {
        name: "bomb.txt",
        flags: 0x0800,
        method: 8,
        compressedSize: 10,
        uncompressedSize: 4096,
        nameLen: 8,
        extraLen: 0,
        commentLen: 0,
        externalAttrs: 0,
        localOffset: 0,
      },
      {
        name: "mismatch.txt",
        flags: 0x0800,
        method: 0,
        compressedSize: 4,
        uncompressedSize: 10,
        nameLen: 12,
        extraLen: 0,
        commentLen: 0,
        externalAttrs: 0,
        localOffset: 0,
      },
    ],
    preloadedEntryBytes: new Map([
      ["bomb.txt", payload],
      ["mismatch.txt", Buffer.from("1234", "utf8")],
    ]),
  });

  assert.throws(
    () => ctx.readEntryBytes("bomb.txt", { maxBytes: 1024 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.ENTRY_TOO_LARGE,
  );
  assert.throws(
    () => ctx.readEntryBytes("bomb.txt", { maxCompressionRatio: 100 }),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.COMPRESSION_RATIO_EXCEEDED,
  );
  assert.throws(
    () => ctx.readEntryBytes("mismatch.txt"),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.UNCOMPRESSED_SIZE_MISMATCH,
  );
  assert.equal(Buffer.compare(ctx.readEntryBytes("bomb.txt", { maxBytes: 4096 }), payload), 0);
});
