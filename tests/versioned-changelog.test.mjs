import test from "node:test";
import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
  CHANGELOG_LOCALE_FILES,
  MAX_CHANGELOG_BYTES,
  MAX_CHANGELOG_CACHE_ENTRIES,
  extractJarChangelogs,
  loadPluginChangelogs,
  resetPluginChangelogCacheForTest,
  writeGenerationChangelogs,
} from "../lib/catalog-v2/changelog.mjs";
import {
  MAX_README_CACHE_ENTRIES,
  loadPluginReadmes,
  resetPluginReadmeCacheForTest,
} from "../lib/catalog-v2/readme.mjs";
import {
  CHANGELOG_LOCALE_FILES as DOC_CHANGELOG_LOCALE_FILES,
  buildVersionedDocCacheKey,
  docLocaleOf,
  formatChangelogLiveStatus,
  loadVersionedDoc,
} from "../lib/versioned-doc-loader.mjs";
import { normalizeUploadedArchive } from "../lib/submissions/archive-normalizer.mjs";
import { runSubmissionPreflight } from "../lib/submissions/preflight.mjs";
import {
  DEV_MOCK_REPO_FULL_NAME,
  getDevMockReleases,
} from "../lib/submissions/dev-mock-fixtures.mjs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

function buildZipArchive(outFile, entries) {
  const script = `
import sys, json, zipfile
out_file = sys.argv[1]
entries = json.loads(sys.argv[2])
with zipfile.ZipFile(out_file, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for item in entries:
        info = zipfile.ZipInfo(item["name"])
        if item.get("symlink"):
            info.external_attr = (0o120777 << 16)
        else:
            info.external_attr = (0o100644 << 16)
        zf.writestr(info, item["content"].encode("utf-8"))
`;
  execFileSync("python3", ["-c", script, outFile, JSON.stringify(entries)]);
}

test("extractJarChangelogs extracts localized changelogs from Java JARs, enforces 64 KiB cap, and rejects symlinks", () => {
  const workDir = mkdtempSync(path.join(tmpdir(), "tb-changelog-jar-"));
  try {
    const jarPath = path.join(workDir, "sample-1.0.0.jar");
    buildZipArchive(jarPath, [
      { name: "META-INF/turboism/plugin.json", content: "{}" },
      {
        name: "META-INF/turboism/changelog/CHANGELOG.md",
        content: "## 1.0.0\n- Initial release\n",
      },
      { name: "META-INF/turboism/changelog/CHANGELOG_ko.md", content: "## 1.0.0\n- 초기 릴리스\n" },
    ]);

    const result = extractJarChangelogs(jarPath);
    assert.equal(result.en?.content, "## 1.0.0\n- Initial release\n");
    assert.equal(result.ko?.content, "## 1.0.0\n- 초기 릴리스\n");

    const oversizedJarPath = path.join(workDir, "oversized-1.0.0.jar");
    buildZipArchive(oversizedJarPath, [
      { name: "META-INF/turboism/plugin.json", content: "{}" },
      {
        name: "META-INF/turboism/changelog/CHANGELOG_zh.md",
        content: "x".repeat(MAX_CHANGELOG_BYTES + 128),
      },
    ]);
    assert.throws(
      () => extractJarChangelogs(oversizedJarPath),
      (err) => err?.code === "entry_too_large",
      "oversized changelog (> 64 KiB) must be rejected",
    );

    const symlinkJarPath = path.join(workDir, "symlink-1.0.0.jar");
    buildZipArchive(symlinkJarPath, [
      { name: "META-INF/turboism/plugin.json", content: "{}" },
      {
        name: "META-INF/turboism/changelog/CHANGELOG_ja.md",
        content: "## 1.0.0\n- 初回リリース\n",
        symlink: true,
      },
    ]);
    assert.throws(
      () => extractJarChangelogs(symlinkJarPath),
      /Symbolic link entry is not allowed/,
      "symlinked changelog entry must be rejected",
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("extractJarChangelogs extracts root and single-root-dir changelogs from Python ZIPs", () => {
  const workDir = mkdtempSync(path.join(tmpdir(), "tb-changelog-py-"));
  try {
    const zipPath = path.join(workDir, "py-plugin-1.2.0.zip");
    buildZipArchive(zipPath, [
      {
        name: "my_plugin/plugin.json",
        content: JSON.stringify({ id: "com.example.py", version: "1.2.0", runtime: "python" }),
      },
      { name: "my_plugin/main.py", content: "def run():\n  pass\n" },
      { name: "my_plugin/CHANGELOG.md", content: "## 1.2.0\n- Added Python support\n" },
      { name: "my_plugin/CHANGELOG_zh.md", content: "## 1.2.0\n- 新增 Python 支持\n" },
    ]);

    const result = extractJarChangelogs(zipPath);
    assert.equal(result.en?.content, "## 1.2.0\n- Added Python support\n");
    assert.equal(result.zh?.content, "## 1.2.0\n- 新增 Python 支持\n");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("writeGenerationChangelogs writes sidecar files, merges submission changelogs, and loadPluginChangelogs reads them", () => {
  const workDir = mkdtempSync(path.join(tmpdir(), "tb-changelog-gen-"));
  resetPluginChangelogCacheForTest();
  try {
    const jarPath = path.join(workDir, "sample-1.0.0.jar");
    buildZipArchive(jarPath, [
      { name: "META-INF/turboism/changelog/CHANGELOG.md", content: "## 1.0.0\n- From JAR\n" },
    ]);

    const genDir = path.join(workDir, "generations", "00000001");
    const manifest = writeGenerationChangelogs(
      genDir,
      { "com.example.sample@1.0.0": jarPath },
      {
        "com.example.sample@1.0.0": {
          ko: "## 1.0.0\n- 제출 PR에서 추가됨\n",
        },
        "com.example.sample@1.1.0": {
          en: "## 1.1.0\n- From submission manifest\n",
        },
      },
    );

    assert.equal(manifest.schemaVersion, 1);
    assert.ok(manifest.plugins["com.example.sample@1.0.0"].en);
    assert.ok(manifest.plugins["com.example.sample@1.0.0"].ko);
    assert.ok(manifest.plugins["com.example.sample@1.1.0"].en);

    const loaded100 = loadPluginChangelogs("com.example.sample", "1.0.0", {
      dir: workDir,
      generationId: "00000001",
    });
    assert.equal(loaded100.en, "## 1.0.0\n- From JAR\n");
    assert.equal(loaded100.ko, "## 1.0.0\n- 제출 PR에서 추가됨\n");

    const loaded110 = loadPluginChangelogs("com.example.sample", "1.1.0", {
      dir: workDir,
      generationId: "00000001",
    });
    assert.equal(loaded110.en, "## 1.1.0\n- From submission manifest\n");

    const missing = loadPluginChangelogs("com.example.sample", "0.9.0", {
      dir: workDir,
      generationId: "00000001",
    });
    assert.deepEqual(missing, {});
    assert.equal(CHANGELOG_LOCALE_FILES.en, "CHANGELOG.md");
  } finally {
    resetPluginChangelogCacheForTest();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("loadPluginChangelogs skips catalog.json, falls back from missing Neon generationId, caches hits with zero readFileSync, and returns shallow copies", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "catalog-v2-changelog-cache-"));
  resetPluginChangelogCacheForTest();
  try {
    const gen1ChangelogDir = path.join(
      dir,
      "generations",
      "00000001",
      "changelogs",
      "dev.turboism.plugin.demo",
      "1.0.0",
    );
    mkdirSync(gen1ChangelogDir, { recursive: true });
    writeFileSync(
      path.join(gen1ChangelogDir, "CHANGELOG.md"),
      "## 1.0.0\n- Demo EN Gen 1\n",
      "utf8",
    );
    writeFileSync(
      path.join(gen1ChangelogDir, "CHANGELOG_zh.md"),
      "## 1.0.0\n- Demo ZH Gen 1\n",
      "utf8",
    );
    writeFileSync(path.join(dir, "current"), "00000001", "utf8");
    // Deliberately omit catalog.json and catalog.json.sig to prove they are never read.

    // 1. Direct generationId reads changelogs without requiring catalog.json.
    const spy = t.mock.method(fs, "readFileSync");
    const first = loadPluginChangelogs("dev.turboism.plugin.demo", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.deepEqual(first, {
      en: "## 1.0.0\n- Demo EN Gen 1\n",
      zh: "## 1.0.0\n- Demo ZH Gen 1\n",
    });
    assert.equal(spy.mock.callCount(), 4, "cold miss reads the 4 locale paths");

    // 2. Mutating the returned object must not pollute the cache.
    first.en = "MUTATED";
    first.ko = "INJECTED";

    // 3. Hot cache hit for the same generationId performs zero readFileSync calls.
    spy.mock.resetCalls();
    const second = loadPluginChangelogs("dev.turboism.plugin.demo", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.equal(spy.mock.callCount(), 0, "hot cache hit must not call readFileSync");
    assert.deepEqual(second, {
      en: "## 1.0.0\n- Demo EN Gen 1\n",
      zh: "## 1.0.0\n- Demo ZH Gen 1\n",
    });

    // 4. Missing locale files still cache the empty object to avoid repeated ENOENT reads.
    spy.mock.resetCalls();
    const emptyFirst = loadPluginChangelogs("dev.turboism.plugin.absent", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.deepEqual(emptyFirst, {});
    assert.equal(spy.mock.callCount(), 4, "cold miss on absent plugin probes 4 locale paths");

    spy.mock.resetCalls();
    const emptySecond = loadPluginChangelogs("dev.turboism.plugin.absent", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.deepEqual(emptySecond, {});
    assert.equal(spy.mock.callCount(), 0, "cached empty result must not call readFileSync");

    // 5. Missing Neon generationId (00000099 not on local disk) falls back to local current (00000001)
    //    and reuses the cached changelogs without re-reading the 4 locale files.
    spy.mock.resetCalls();
    const neonFallback = loadPluginChangelogs("dev.turboism.plugin.demo", "1.0.0", {
      dir,
      generationId: "00000099",
    });
    assert.deepEqual(neonFallback, {
      en: "## 1.0.0\n- Demo EN Gen 1\n",
      zh: "## 1.0.0\n- Demo ZH Gen 1\n",
    });
    assert.equal(spy.mock.callCount(), 0, "fallback hit in cache must not re-read changelog files");

    // 5b. Invalid generationId (e.g. traversal attempt) also safely falls back to current.
    spy.mock.resetCalls();
    const invalidGenFallback = loadPluginChangelogs("dev.turboism.plugin.demo", "1.0.0", {
      dir,
      generationId: "../00000001",
    });
    assert.deepEqual(invalidGenFallback, {
      en: "## 1.0.0\n- Demo EN Gen 1\n",
      zh: "## 1.0.0\n- Demo ZH Gen 1\n",
    });
    assert.equal(spy.mock.callCount(), 0);

    // 6. Switching current pointer to generation 00000002 is isolated by generationId cache key.
    const gen2ChangelogDir = path.join(
      dir,
      "generations",
      "00000002",
      "changelogs",
      "dev.turboism.plugin.demo",
      "1.0.0",
    );
    mkdirSync(gen2ChangelogDir, { recursive: true });
    writeFileSync(
      path.join(gen2ChangelogDir, "CHANGELOG.md"),
      "## 1.0.0\n- Demo EN Gen 2\n",
      "utf8",
    );
    writeFileSync(path.join(dir, "current"), "00000002", "utf8");

    const fromGen2 = loadPluginChangelogs("dev.turboism.plugin.demo", "1.0.0", { dir });
    assert.deepEqual(fromGen2, { en: "## 1.0.0\n- Demo EN Gen 2\n" });

    // 7. resetPluginChangelogCacheForTest invalidates cached content for rewritten files in same gen.
    writeFileSync(
      path.join(gen2ChangelogDir, "CHANGELOG.md"),
      "## 1.0.0\n- Demo EN Gen 2 Updated\n",
      "utf8",
    );
    resetPluginChangelogCacheForTest();
    const afterReset = loadPluginChangelogs("dev.turboism.plugin.demo", "1.0.0", {
      dir,
      generationId: "00000002",
    });
    assert.deepEqual(afterReset, { en: "## 1.0.0\n- Demo EN Gen 2 Updated\n" });
  } finally {
    resetPluginChangelogCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadPluginChangelogs evicts least-recently-used entries when exceeding MAX_CHANGELOG_CACHE_ENTRIES and isolates cache from READMEs", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "catalog-v2-changelog-lru-"));
  resetPluginChangelogCacheForTest();
  resetPluginReadmeCacheForTest();
  try {
    mkdirSync(path.join(dir, "generations", "00000001", "changelogs"), { recursive: true });
    mkdirSync(path.join(dir, "generations", "00000001", "readmes"), { recursive: true });
    writeFileSync(path.join(dir, "current"), "00000001", "utf8");

    assert.equal(MAX_CHANGELOG_CACHE_ENTRIES, 256);

    // Populate MAX_CHANGELOG_CACHE_ENTRIES distinct entries (p0 .. p255).
    for (let i = 0; i < MAX_CHANGELOG_CACHE_ENTRIES; i += 1) {
      loadPluginChangelogs(`dev.turboism.plugin.p${i}`, "1.0.0", {
        dir,
        generationId: "00000001",
      });
    }

    // Touch p0 so it becomes most-recently-used and p1 becomes least-recently-used.
    loadPluginChangelogs("dev.turboism.plugin.p0", "1.0.0", {
      dir,
      generationId: "00000001",
    });

    // Insert one more entry to trigger LRU eviction (should evict p1, keeping p0).
    loadPluginChangelogs(`dev.turboism.plugin.p${MAX_CHANGELOG_CACHE_ENTRIES}`, "1.0.0", {
      dir,
      generationId: "00000001",
    });

    const spy = t.mock.method(fs, "readFileSync");
    // Entry p1 was evicted (least recently used), so re-reading it hits disk.
    loadPluginChangelogs("dev.turboism.plugin.p1", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.equal(
      spy.mock.callCount(),
      4,
      "evicted least-recently-used entry must re-read from disk",
    );

    // Entry p0 (recently accessed) must hit memory with zero readFileSync calls.
    spy.mock.resetCalls();
    loadPluginChangelogs("dev.turboism.plugin.p0", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.equal(spy.mock.callCount(), 0, "recently accessed entry must remain cached");

    // Entry p3 (still in cache) must also hit memory with zero readFileSync calls.
    spy.mock.resetCalls();
    loadPluginChangelogs("dev.turboism.plugin.p3", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.equal(spy.mock.callCount(), 0, "recent entry must remain cached");

    // Flood the README cache beyond its cap and verify the CHANGELOG cache is unaffected.
    for (let i = 0; i <= MAX_README_CACHE_ENTRIES + 10; i += 1) {
      loadPluginReadmes(`dev.turboism.plugin.r${i}`, "1.0.0", {
        dir,
        generationId: "00000001",
      });
    }
    spy.mock.resetCalls();
    loadPluginChangelogs("dev.turboism.plugin.p3", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.equal(
      spy.mock.callCount(),
      0,
      "README cache traffic must not evict CHANGELOG cache entries",
    );
  } finally {
    resetPluginChangelogCacheForTest();
    resetPluginReadmeCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadPluginChangelogs safely rejects invalid inputs and path traversal attempts", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "catalog-v2-changelog-guard-"));
  resetPluginChangelogCacheForTest();
  try {
    const genDir = path.join(dir, "generations", "00000001");
    mkdirSync(path.join(genDir, "changelogs"), { recursive: true });
    writeFileSync(path.join(dir, "current"), "00000001", "utf8");
    // Place canary CHANGELOG.md outside the changelogs/ root to confirm it is never read.
    writeFileSync(path.join(genDir, "CHANGELOG.md"), "SECRET OUTSIDE ROOT\n", "utf8");
    writeFileSync(path.join(dir, "CHANGELOG.md"), "SECRET AT BASE\n", "utf8");

    const spy = t.mock.method(fs, "readFileSync");

    assert.deepEqual(loadPluginChangelogs("", "1.0.0", { dir, generationId: "00000001" }), {});
    assert.deepEqual(
      loadPluginChangelogs("dev.turboism.plugin.demo", "", { dir, generationId: "00000001" }),
      {},
    );
    assert.deepEqual(
      loadPluginChangelogs(/** @type {any} */ (null), "1.0.0", { dir, generationId: "00000001" }),
      {},
    );
    assert.deepEqual(
      loadPluginChangelogs("dev.turboism.plugin.demo", /** @type {any} */ (undefined), {
        dir,
        generationId: "00000001",
      }),
      {},
    );
    assert.deepEqual(loadPluginChangelogs("..", ".", { dir, generationId: "00000001" }), {});
    assert.deepEqual(loadPluginChangelogs("..", "..", { dir, generationId: "00000001" }), {});
    assert.deepEqual(
      loadPluginChangelogs("dev.turboism.plugin.demo", "../../..", {
        dir,
        generationId: "00000001",
      }),
      {},
    );
    assert.deepEqual(loadPluginChangelogs("../..", "1.0.0", { dir, generationId: "00000001" }), {});
    assert.deepEqual(
      loadPluginChangelogs("../readmes", "1.0.0", { dir, generationId: "00000001" }),
      {},
    );
    assert.deepEqual(loadPluginChangelogs(".", ".", { dir, generationId: "00000001" }), {});

    assert.equal(
      spy.mock.callCount(),
      0,
      "invalid and traversal inputs must not call readFileSync",
    );
  } finally {
    resetPluginChangelogCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("docLocaleOf, buildVersionedDocCacheKey, and CHANGELOG_LOCALE_FILES work as expected", () => {
  assert.deepEqual(DOC_CHANGELOG_LOCALE_FILES, CHANGELOG_LOCALE_FILES);
  assert.equal(docLocaleOf("ko-KR"), "ko");
  assert.equal(docLocaleOf("zh-Hans"), "zh");
  assert.equal(docLocaleOf("ja-JP"), "ja");
  assert.equal(docLocaleOf("en-US"), "en");
  assert.equal(docLocaleOf("de-DE"), "en");

  assert.notEqual(
    buildVersionedDocCacheKey("/api/changelogs/a", "1.0.0", "ko"),
    buildVersionedDocCacheKey("/api/changelogs/a", "1.0.0", "en"),
  );
  assert.notEqual(
    buildVersionedDocCacheKey("/api/changelogs/a", "1.0.0", "en"),
    buildVersionedDocCacheKey("/api/changelogs/a", "2.0.0", "en"),
  );
});

test("loadVersionedDoc with CHANGELOG_LOCALE_FILES fetches locale first, falls back to English, and distinguishes 404 from network errors", async () => {
  const urls = [];
  const res = await loadVersionedDoc({
    basePath: "/plugins/api/changelogs/sample",
    version: "1.2.0",
    locale: "ko",
    localeFiles: DOC_CHANGELOG_LOCALE_FILES,
    signal: new AbortController().signal,
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.endsWith("CHANGELOG_ko.md")) {
        return { ok: false, status: 404, text: async () => "" };
      }
      return { ok: true, status: 200, text: async () => "## 1.2.0\n- English notes" };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.resolvedLocale, "en");
  assert.deepEqual(res.docs, { en: "## 1.2.0\n- English notes" });
  assert.equal(res.englishContent, "## 1.2.0\n- English notes");
  assert.deepEqual(urls, [
    "/plugins/api/changelogs/sample/1.2.0/CHANGELOG_ko.md",
    "/plugins/api/changelogs/sample/1.2.0/CHANGELOG.md",
  ]);

  // Cached English reuse on another locale
  const secondUrls = [];
  const second = await loadVersionedDoc({
    basePath: "/plugins/api/changelogs/sample",
    version: "1.2.0",
    locale: "ja",
    localeFiles: DOC_CHANGELOG_LOCALE_FILES,
    cachedEnglish: res.englishContent,
    signal: new AbortController().signal,
    fetchImpl: async (url) => {
      secondUrls.push(url);
      return { ok: false, status: 404, text: async () => "" };
    },
  });
  assert.equal(second.ok, true);
  assert.equal(second.resolvedLocale, "en");
  assert.deepEqual(second.docs, { en: "## 1.2.0\n- English notes" });
  assert.deepEqual(secondUrls, ["/plugins/api/changelogs/sample/1.2.0/CHANGELOG_ja.md"]);

  // All 404 -> notFound: true
  const notFoundRes = await loadVersionedDoc({
    basePath: "/plugins/api/changelogs/sample",
    version: "0.1.0",
    locale: "en",
    localeFiles: DOC_CHANGELOG_LOCALE_FILES,
    signal: new AbortController().signal,
    fetchImpl: async () => ({ ok: false, status: 404, text: async () => "" }),
  });
  assert.deepEqual(notFoundRes, { ok: false, aborted: false, notFound: true });

  // 500 server error -> notFound: false
  const serverErrRes = await loadVersionedDoc({
    basePath: "/plugins/api/changelogs/sample",
    version: "0.1.0",
    locale: "en",
    localeFiles: DOC_CHANGELOG_LOCALE_FILES,
    signal: new AbortController().signal,
    fetchImpl: async () => ({ ok: false, status: 500, text: async () => "" }),
  });
  assert.deepEqual(serverErrRes, { ok: false, aborted: false, notFound: false });

  // Abort -> aborted: true
  const controller = new AbortController();
  const abortPromise = loadVersionedDoc({
    basePath: "/plugins/api/changelogs/sample",
    version: "1.2.0",
    locale: "en",
    localeFiles: DOC_CHANGELOG_LOCALE_FILES,
    signal: controller.signal,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      }),
  });
  controller.abort();
  assert.deepEqual(await abortPromise, { ok: false, aborted: true, notFound: false });
});

test("submission archive-normalizer and preflight extract, validate, and persist changelogs", async () => {
  const workDir = mkdtempSync(path.join(tmpdir(), "tb-changelog-submit-"));
  try {
    const zipPath = path.join(workDir, "hello-py-1.0.0.zip");
    buildZipArchive(zipPath, [
      {
        name: "hello_py/plugin.json",
        content: JSON.stringify({
          schemaVersion: 2,
          id: "com.example.hellopy",
          name: "Hello Py",
          version: "1.0.0",
          description: "Example Python plugin for changelog testing.",
          language: "py",
          entry: "main.py",
          turboismApi: "[0.70.0,1.0.0)",
          environment: { requiresCubism: false },
          authors: [{ name: "Example Dev" }],
          permissions: ["turboism.action.register"],
        }),
      },
      { name: "hello_py/main.py", content: "def on_load():\n    return True\n" },
      { name: "hello_py/CHANGELOG.md", content: "## 1.0.0\n- Extracted from ZIP\n" },
    ]);

    const normalized = await normalizeUploadedArchive({
      bytes: readFileSync(zipPath),
      fileName: "hello-py-1.0.0.zip",
    });
    assert.equal(normalized.ok, true);
    assert.equal(normalized.extractedChangelogs.en, "## 1.0.0\n- Extracted from ZIP");

    const basePreflightArgs = {
      jarPathOrBytes: normalized.jarBytes,
      archiveContext: normalized.archiveContext,
      slug: "hello-py",
      assetFileName: normalized.suggestedFileName,
      artifactUrl: `https://github.com/example/hello-py/releases/download/v1.0.0/${normalized.suggestedFileName}`,
      releaseUrl: "https://github.com/example/hello-py/releases/tag/v1.0.0",
      channel: "stable",
      publishedAt: "2026-01-01T00:00:00Z",
      sourceRevision: "1".repeat(40),
      submitter: {
        githubId: 12345,
        login: "example",
        name: "Example Dev",
        verificationReason: "direct_package_upload",
      },
      repository: {
        id: 99999,
        fullName: "example/hello-py",
        url: "https://github.com/example/hello-py",
        defaultBranch: "main",
        releaseTag: "v1.0.0",
      },
      catalog: { plugins: [] },
      ownership: {
        format: "turboism.plugin.ownership",
        schemaVersion: 1,
        claims: {},
      },
      repoChangelogs: normalized.extractedChangelogs,
    };

    const preflightOk = runSubmissionPreflight({
      ...basePreflightArgs,
      overrides: {
        changelogs: {
          en: "## 1.0.0\n- Edited in wizard\n",
          ko: "## 1.0.0\n- 마법사에서 작성\n",
        },
      },
    });

    assert.equal(preflightOk.ok, true, JSON.stringify(preflightOk));
    assert.equal(preflightOk.manifest.changelogs?.en, "## 1.0.0\n- Edited in wizard");
    assert.equal(preflightOk.manifest.changelogs?.ko, "## 1.0.0\n- 마법사에서 작성");

    // Oversized changelog override (> 64 KiB) is rejected
    const preflightTooLarge = runSubmissionPreflight({
      ...basePreflightArgs,
      overrides: {
        changelogs: {
          en: "a".repeat(MAX_CHANGELOG_BYTES + 1),
        },
      },
    });
    assert.equal(preflightTooLarge.ok, false);
    assert.ok(
      preflightTooLarge.errors.some((issue) => issue.path === "overrides.changelogs.en"),
      "expected validation issue for oversized overrides.changelogs.en",
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("useVersionedChangelog, PluginDetailView, SubmitWizard, and i18n satisfy UI and schema contracts", () => {
  const mockReleases = getDevMockReleases(DEV_MOCK_REPO_FULL_NAME);
  assert.ok(Array.isArray(mockReleases) && mockReleases.length > 0);
  assert.equal(typeof mockReleases[0].body, "string");
  assert.ok(mockReleases[0].body.length > 0);

  const hook = read("components/use-versioned-changelog.ts");
  assert.match(hook, /useVersionedDoc\(/);
  const sharedHook = read("components/use-versioned-doc.ts");
  assert.match(sharedHook, /new AbortController\(\)/);
  assert.match(sharedHook, /requestSeqRef/);
  assert.match(sharedHook, /new Map/);
  assert.match(sharedHook, /retryNonce/);
  assert.match(sharedHook, /notFound/);

  const detailView = read("components/plugin-detail-view.tsx");
  assert.match(detailView, /useVersionedChangelog\(/);
  assert.match(detailView, /id="plugin-changelog-section"/);
  assert.match(detailView, /release\.releaseUrl/);
  assert.match(detailView, /VersionHistoryChangelogRow/);
  assert.doesNotMatch(
    detailView,
    /renderSafeReadmeMarkdown/,
    "PluginDetailView must consume server-rendered HTML instead of invoking renderSafeReadmeMarkdown on the client",
  );
  const detailPage = read("app/[...slug]/page.tsx");
  assert.match(detailPage, /renderLocalizedMarkdownMap/);
  const renderedDocHttp = read("lib/versioned-doc-http.mjs");
  assert.match(renderedDocHttp, /renderSafeReadmeMarkdown/);

  const lang = read("components/language-provider.tsx");
  const requiredLangKeys = [
    "changelogTitle",
    "changelogLoading",
    "changelogLoaded",
    "changelogUnavailable",
    "changelogLoadFailed",
    "viewReleaseNotes",
    "viewReleaseNotesForVersion",
    "showChangelog",
    "hideChangelog",
    "changelogColumnLabel",
  ];
  for (const key of requiredLangKeys) {
    const matches = lang.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in language-provider.tsx (5 total: Copy + 4 locales), found ${matches.length}`,
    );
  }

  const wizardI18n = read("lib/i18n/submit-wizard.ts");
  const requiredWizardKeys = [
    "changelogFieldLabel",
    "changelogFieldHint",
    "changelogPlaceholder",
    "changelogEditTab",
    "changelogPreviewTab",
    "changelogEmptyPreview",
    "changelogPrefilledNotice",
    "changelogPreviewLabel",
    "noChangelogAvailable",
  ];
  for (const key of requiredWizardKeys) {
    const matches = wizardI18n.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in submit-wizard.ts (5 total: SubmitWizardCopy + 4 locales), found ${matches.length}`,
    );
  }

  // Ensure Catalog v2 schema (KEY_ORDER.release) has NOT been expanded with changelog fields
  const catalogSrc = read("lib/catalog-v2/catalog.mjs");
  assert.doesNotMatch(catalogSrc, /changelog/);

  // Ensure not_found does not render a retry button in detail view or version history row
  assert.doesNotMatch(
    detailView,
    /status\s*===\s*"error"\s*\|\|\s*status\s*===\s*"not_found"/,
    "VersionHistoryChangelogRow must not render retry button on not_found",
  );
  assert.doesNotMatch(
    detailView,
    /changelogStatus\s*===\s*"error"\s*\|\|\s*changelogStatus\s*===\s*"not_found"/,
    "Main changelog section must not render retry button on not_found",
  );
  assert.match(
    detailView,
    /changelogStatus === "loading" \|\|\s*changelogStatus === "error" \|\|\s*Boolean\(activeChangelogHtml\) \|\|\s*Boolean\(activeReleaseUrl\)/,
    "Main changelog section must hide when empty and no release URL exists",
  );

  // Ensure submit wizard uses dynamic changelogLocale instead of hardcoded en and avoids dangerouslySetInnerHTML
  const submitWizardSrc = read("components/submit-wizard.tsx");
  assert.doesNotMatch(
    submitWizardSrc,
    /changelogs:\s*trimmedChangelog\.length\s*>\s*0\s*\?\s*\{\s*en:\s*trimmedChangelog\s*\}/,
    "SubmitWizard must not hardcode changelogs locale to en",
  );
  assert.match(
    submitWizardSrc,
    /\{\s*\[changelogLocale\]:\s*trimmedChangelog\s*\}/,
    "SubmitWizard must submit changelog under dynamic changelogLocale",
  );
  const previewHelperStart = submitWizardSrc.indexOf("function parseSafeHttpUrl");
  const previewHelperEnd = submitWizardSrc.indexOf("export function OptionalOverridesPanel");
  assert.ok(previewHelperStart !== -1 && previewHelperEnd > previewHelperStart);
  assert.doesNotMatch(
    submitWizardSrc.slice(previewHelperStart, previewHelperEnd),
    /dangerouslySetInnerHTML/,
    "SubmitWizard inline Markdown preview must render pure React nodes without dangerouslySetInnerHTML",
  );
});

const requireFromTest = createRequire(import.meta.url);

function loadSubmitWizardForChangelogTest() {
  const transpile = (relPath, customRequire) => {
    const source = read(relPath);
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
    }).outputText;
    const moduleObj = { exports: {} };
    new Function("require", "module", "exports", transpiled)(
      customRequire ?? requireFromTest,
      moduleObj,
      moduleObj.exports,
    );
    return moduleObj.exports;
  };

  const submitWizardI18n = transpile("lib/i18n/submit-wizard.ts");
  const publisherSharedI18n = transpile("lib/i18n/publisher-shared.ts");
  const submissionErrorsI18n = transpile("lib/i18n/submission-errors.ts");
  const IconStub = () => React.createElement("span", { "data-icon": "true" });
  const lucideProxy = new Proxy({}, { get: () => IconStub });

  const wizardModule = transpile("components/submit-wizard.tsx", (id) => {
    if (id === "react") return React;
    if (id === "react/jsx-runtime") return requireFromTest("react/jsx-runtime");
    if (id === "next/link") {
      return {
        __esModule: true,
        default: ({ href, children, ...props }) =>
          React.createElement("a", { href, ...props }, children),
      };
    }
    if (id === "next/navigation") return { useSearchParams: () => new URLSearchParams() };
    if (id === "lucide-react") return lucideProxy;
    if (id === "@/components/plugin-directory-shared") {
      return { trustBadgeClassName: () => "trust-badge" };
    }
    if (id === "@/components/language-provider") {
      return {
        useLanguage: () => ({
          copy: { categoryNames: {} },
          language: "zh",
          catalogLocale: "zh",
          setLanguage: () => {},
        }),
      };
    }
    if (id === "@/lib/i18n/submit-wizard") return submitWizardI18n;
    if (id === "@/lib/i18n/publisher-shared") return publisherSharedI18n;
    if (id === "@/lib/i18n/submission-errors") return submissionErrorsI18n;
    if (id === "@/components/permission-list") {
      return { PermissionRiskSummaryStrip: () => null, PermissionTieredList: () => null };
    }
    if (id === "@/components/plugin-media-manager") return { PluginMediaManager: () => null };
    if (id === "@/lib/media/media-manifest.mjs") {
      return { emptyPluginMediaManifest: () => ({ cover: null, screenshots: [] }) };
    }
    if (id === "@/components/publisher-sign-in-gate") return { PublisherSignInGate: () => null };
    if (id === "@/components/author-profile-provider") {
      return {
        useAuthorProfile: () => ({
          authorProfile: null,
          userLogin: null,
          isProfileModalOpen: false,
          setAuthorProfile: () => {},
          openAuthorProfileModal: () => {},
        }),
      };
    }
    if (id === "@/components/use-publisher-auth-session") {
      return { usePublisherAuthSession: () => ({ session: null, loading: false, error: null }) };
    }
    if (id === "@/components/ui/status-banner") {
      return {
        StatusBanner: ({ children }) => React.createElement("div", null, children),
      };
    }
    if (id === "@/lib/auth/client") {
      return {
        PUBLISHER_SUMMARY_LOCALES: ["zh", "en", "ja", "ko"],
        formatByteSize: (n) => `${n} B`,
        resolveSubmissionErrorMessage: (m) => m,
      };
    }
    if (id === "@/lib/base-path.mjs") return { withBasePath: (p) => p };
    if (id === "@/lib/catalog-v2/categories.mjs") {
      return { OFFICIAL_CATEGORIES: ["workflow", "development"] };
    }
    if (id === "@/lib/directory-view.mjs") return { resolveLocalizedPlugin: (p) => p };
    if (id === "@/lib/permissions/taxonomy.mjs") return { summarizePermissionRisks: () => ({}) };
    if (id === "@/lib/submissions/auto-merge-policy.mjs") {
      return { evaluateAutoMergeEligibility: () => ({ eligible: true, manualReviewReasons: [] }) };
    }
    if (id === "@/lib/submissions/slug-namespace.mjs") {
      return { resolvePluginPublicRoutePath: (s) => `/plugins/${s}` };
    }
    if (id === "@/lib/submissions/client-chunk-packer") {
      return {
        CHUNK_BYTE_SIZE: 1024,
        CHUNK_UPLOAD_CONCURRENCY: 2,
        CHUNK_UPLOAD_THRESHOLD_BYTES: 1024 * 1024,
        MAX_TOTAL_UPLOAD_BYTES: 128 * 1024 * 1024,
      };
    }
    if (id === "@/lib/submissions/submit-wizard-state") {
      return {};
    }
    return requireFromTest(id);
  });

  return {
    ...wizardModule,
    submitWizardI18n,
    publisherSharedI18n,
  };
}

test("renderSimpleMarkdownPreview renders inline bold, italic, code, safe links and rejects unsafe URLs", () => {
  const { renderSimpleMarkdownPreview } = loadSubmitWizardForChangelogTest();

  const md = [
    "## Release **v2.0** (`beta`)",
    "- Added **bold**, *italic*, _underscore_, and `inline_code`",
    "- Read [Docs](https://example.com/docs) and [HTTP](http://example.org/notes)",
    "- Blocked [XSS](javascript:alert(1)) and [Data](data:text/html,<script>alert(1)</script>)",
    "Keep snake_case_name and **unclosed bold and `unclosed code as plain text.",
    "Code protects `**literal**` markers.",
  ].join("\n");

  const html = renderToStaticMarkup(
    React.createElement("div", null, renderSimpleMarkdownPreview(md)),
  );

  assert.match(html, /<strong[^>]*>v2\.0<\/strong>/);
  assert.match(html, /<code[^>]*>beta<\/code>/);
  assert.match(html, /<strong[^>]*>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<em>underscore<\/em>/);
  assert.match(html, /<code[^>]*>inline_code<\/code>/);
  assert.match(
    html,
    /<a href="https:\/\/example\.com\/docs" target="_blank" rel="noreferrer"[^>]*>Docs<\/a>/,
  );
  assert.match(
    html,
    /<a href="http:\/\/example\.org\/notes" target="_blank" rel="noreferrer"[^>]*>HTTP<\/a>/,
  );

  assert.doesNotMatch(html, /href="javascript:/i);
  assert.doesNotMatch(html, /href="data:/i);
  assert.ok(html.includes("[XSS](javascript:alert(1))"));
  assert.ok(html.includes("snake_case_name"));
  assert.ok(html.includes("**unclosed bold"));
  assert.match(html, /<code[^>]*>\*\*literal\*\*<\/code>/);
});

test("OptionalOverridesPanel renders changelog locale selector with all supported locales", () => {
  const { OptionalOverridesPanel, submitWizardI18n, publisherSharedI18n } =
    loadSubmitWizardForChangelogTest();
  const submitCopy = submitWizardI18n.getSubmitWizardCopy("zh");
  const sharedCopy = publisherSharedI18n.getPublisherSharedCopy("zh");

  const html = renderToStaticMarkup(
    React.createElement(OptionalOverridesPanel, {
      categoryNames: {},
      submitCopy,
      sharedCopy,
      showClassificationFields: false,
      slugOverride: "",
      onSlugChange: () => {},
      categoryOverride: "",
      onCategoryChange: () => {},
      tagsInput: "",
      onTagsInputChange: () => {},
      authorOverride: "",
      onAuthorChange: () => {},
      homepageUrl: "",
      onHomepageUrlChange: () => {},
      supportUrl: "",
      onSupportUrlChange: () => {},
      summaryOverrides: { en: "", zh: "", ja: "", ko: "" },
      onSummaryOverridesChange: () => {},
      mediaManifest: { cover: null, screenshots: [] },
      onMediaManifestChange: () => {},
      changelogInput: "## 1.0.0\n- 修复问题",
      onChangelogChange: () => {},
      changelogLocale: "zh",
      onChangelogLocaleChange: () => {},
    }),
  );

  assert.ok(html.includes('id="submit-changelog-locale"'));
  assert.match(html, /<option value="zh" selected="">中文<\/option>/);
  assert.match(html, /<option value="en">英文<\/option>/);
  assert.match(html, /<option value="ja">日文<\/option>/);
  assert.match(html, /<option value="ko">韩文<\/option>/);
});

test("formatChangelogLiveStatus covers idle, loading, ready, empty/not_found, and error across en/zh/ja/ko", () => {
  const langSource = read("components/language-provider.tsx");
  const extractLocaleValue = (locale, key) => {
    const localePattern = new RegExp(`${locale}: \\{[\\s\\S]*?\\b${key}:\\s*"([^"]+)"`);
    const match = langSource.match(localePattern);
    assert.ok(match, `Expected ${locale}.${key} in components/language-provider.tsx`);
    return match[1];
  };

  for (const locale of ["ko", "en", "zh", "ja"]) {
    const copy = {
      changelogTitle: extractLocaleValue(locale, "changelogTitle"),
      changelogLoading: extractLocaleValue(locale, "changelogLoading"),
      changelogLoaded: extractLocaleValue(locale, "changelogLoaded"),
      changelogUnavailable: extractLocaleValue(locale, "changelogUnavailable"),
      changelogLoadFailed: extractLocaleValue(locale, "changelogLoadFailed"),
    };
    assert.match(copy.changelogLoaded, /\{version\}/);

    // 1. Idle stays silent (no initial-load announcement)
    assert.equal(
      formatChangelogLiveStatus({ status: "idle", hasContent: false, version: "1.0.0" }, copy),
      "",
    );

    // 2. Loading announces changelogLoading
    assert.equal(
      formatChangelogLiveStatus({ status: "loading", hasContent: false, version: "1.0.0" }, copy),
      copy.changelogLoading,
    );

    // 3. Ready with content announces versioned loaded status; different versions produce distinct text
    const readyV1 = formatChangelogLiveStatus(
      { status: "ready", hasContent: true, version: "1.0.0" },
      copy,
    );
    const readyV2 = formatChangelogLiveStatus(
      { status: "ready", hasContent: true, version: "1.2.0" },
      copy,
    );
    assert.equal(readyV1, copy.changelogLoaded.replace("{version}", "1.0.0"));
    assert.equal(readyV2, copy.changelogLoaded.replace("{version}", "1.2.0"));
    assert.notEqual(readyV1, readyV2);
    assert.doesNotMatch(readyV1, /\{[a-zA-Z]+\}/);

    // 4. Ready with empty content or not_found announces changelogUnavailable
    assert.equal(
      formatChangelogLiveStatus({ status: "ready", hasContent: false, version: "1.0.0" }, copy),
      copy.changelogUnavailable,
    );
    assert.equal(
      formatChangelogLiveStatus({ status: "not_found", hasContent: false, version: "1.0.0" }, copy),
      copy.changelogUnavailable,
    );

    // 5. Error announces changelogLoadFailed
    assert.equal(
      formatChangelogLiveStatus({ status: "error", hasContent: false, version: "1.0.0" }, copy),
      copy.changelogLoadFailed,
    );
  }
});
