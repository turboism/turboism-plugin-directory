import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildDeterministicJarBytes, normalizeUploadedArchive } from "../../lib/submissions/archive-normalizer.mjs";
import { runSubmissionPreflight } from "../../lib/submissions/preflight.mjs";
import { checkJarBinding, validateParsedCatalog } from "../../lib/catalog-v2/catalog.mjs";

const VALID_PY_MANIFEST = {
  schemaVersion: 2,
  id: "dev.example.pyhello",
  name: "Py Quick Hello",
  version: "1.0.0",
  description: "Hello World Python plugin",
  language: "python",
  entry: "main.py",
  authors: ["Tan"],
  license: "MIT",
  hotReload: true,
};

function makeZip(entries) {
  const map = new Map();
  for (const [k, v] of Object.entries(entries)) {
    map.set(k, Buffer.from(v, "utf8"));
  }
  return buildDeterministicJarBytes(map);
}

test("normalizes sample-py-hello-plugin.zip (py-quick-hello/plugin.json + main.py) as Python ZIP without mutating plugin.json", () => {
  const rawZip = makeZip({
    "py-quick-hello/plugin.json": JSON.stringify(VALID_PY_MANIFEST, null, 2),
    "py-quick-hello/main.py": "def on_enable(ctx):\n    print('Hello World')\n",
  });

  const normalized = normalizeUploadedArchive({
    bytes: rawZip,
    fileName: "sample-py-hello-plugin.zip",
    descriptorOverrides: { category: "modeling", tags: ["hello", "demo"] },
  });

  assert.equal(normalized.ok, true);
  assert.equal(normalized.runtime, "python");
  assert.ok(normalized.suggestedFileName.endsWith(".zip"));
  // Python plugin.json must NOT receive category/tags overrides (PythonPluginManifestReader forbids unknown fields).
  assert.equal("category" in normalized.descriptor, false);
  assert.equal("tags" in normalized.descriptor, false);

  const preflight = runSubmissionPreflight({
    jarPathOrBytes: normalized.jarBytes,
    assetFileName: normalized.suggestedFileName,
    artifactUrl: `https://github.com/turboism/turboism-plugin-directory/releases/download/third-party-tan-pyhello-v1.0.0/${normalized.suggestedFileName}`,
    releaseUrl: "https://github.com/turboism/turboism-plugin-directory/releases/tag/third-party-tan-pyhello-v1.0.0",
    sourceRevision: "0123456789abcdef0123456789abcdef01234567",
    publishedAt: "2026-12-20T00:00:00Z",
    channel: "stable",
    slug: "tan-pyhello",
    submitter: {
      githubId: 12345,
      login: "Tan",
      verificationReason: "direct_package_upload",
    },
    repository: {
      id: 99999,
      url: "https://github.com/turboism/turboism-plugin-directory",
      releaseTag: "third-party-tan-pyhello-v1.0.0",
    },
    overrides: {
      category: "modeling",
      tags: ["hello", "demo"],
    },
    catalog: { plugins: [] },
    ownership: { format: "turboism.plugin.ownership", schemaVersion: 1, claims: {} },
  });

  assert.equal(preflight.ok, true, JSON.stringify(preflight.errors));
  assert.equal(preflight.release.runtime, "python");
  assert.equal(preflight.release.artifact.mediaType, "application/zip");
  assert.equal(preflight.release.category, "modeling");
  assert.deepEqual(preflight.release.tags, ["python", "hello", "demo"]);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "turboism-py-plugin-"));
  const zipPath = path.join(tmpDir, normalized.suggestedFileName);
  try {
    fs.writeFileSync(zipPath, normalized.jarBytes);
    const binding = checkJarBinding(zipPath, preflight.release, preflight.plugin.id);
    assert.equal(binding.ok, true, JSON.stringify(binding.errors));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const catalogDoc = {
    format: "turboism.plugin.catalog",
    schemaVersion: 2,
    catalogVersion: 1,
    publishedAt: "2026-12-20T00:00:00Z",
    plugins: [preflight.plugin],
  };
  const catalogCheck = validateParsedCatalog(catalogDoc);
  assert.equal(catalogCheck.ok, true, JSON.stringify(catalogCheck.errors));
});

test("rejects Python plugin.json with unknown fields or missing entry file", () => {
  const unknownFieldZip = makeZip({
    "plugin.json": JSON.stringify({ ...VALID_PY_MANIFEST, category: "workflow" }),
    "main.py": "pass\n",
  });
  const res1 = runSubmissionPreflight({
    jarPathOrBytes: unknownFieldZip,
    assetFileName: "bad.zip",
    artifactUrl: "https://github.com/a/b/releases/download/v1.0.0/bad.zip",
    releaseUrl: "https://github.com/a/b/releases/tag/v1.0.0",
    sourceRevision: "0123456789abcdef0123456789abcdef01234567",
    publishedAt: "2026-12-20T00:00:00Z",
    channel: "stable",
    slug: "tan-bad",
    submitter: { githubId: 12345, login: "Tan", verificationReason: "direct_package_upload" },
    repository: { id: 99999, url: "https://github.com/a/b", releaseTag: "v1.0.0" },
    catalog: { plugins: [] },
    ownership: { format: "turboism.plugin.ownership", schemaVersion: 1, claims: {} },
  });
  assert.equal(res1.ok, false);
  assert.ok(res1.errors.some((e) => e.message.includes("Unknown Python plugin.json field: category")));

  const missingEntryZip = makeZip({
    "plugin.json": JSON.stringify(VALID_PY_MANIFEST),
  });
  const res2 = runSubmissionPreflight({
    jarPathOrBytes: missingEntryZip,
    assetFileName: "missing.zip",
    artifactUrl: "https://github.com/a/b/releases/download/v1.0.0/missing.zip",
    releaseUrl: "https://github.com/a/b/releases/tag/v1.0.0",
    sourceRevision: "0123456789abcdef0123456789abcdef01234567",
    publishedAt: "2026-12-20T00:00:00Z",
    channel: "stable",
    slug: "tan-missing",
    submitter: { githubId: 12345, login: "Tan", verificationReason: "direct_package_upload" },
    repository: { id: 99999, url: "https://github.com/a/b", releaseTag: "v1.0.0" },
    catalog: { plugins: [] },
    ownership: { format: "turboism.plugin.ownership", schemaVersion: 1, claims: {} },
  });
  assert.equal(res2.ok, false);
  assert.ok(res2.errors.some((e) => e.message.includes("missing in archive")));
});
