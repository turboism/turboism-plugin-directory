import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  CHANGELOG_LOCALE_FILES,
  MAX_CHANGELOG_BYTES,
  extractJarChangelogs,
  loadPluginChangelogs,
  loadSubmissionChangelogs,
  writeGenerationChangelogs,
} from "../../lib/catalog-v2/changelog.mjs";
import { buildDeterministicJarBytes } from "../../lib/submissions/archive-normalizer.mjs";

function makeArchive(entries) {
  return buildDeterministicJarBytes(
    entries.map(([entryPath, content]) => ({
      name: entryPath,
      data: Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8"),
    })),
  );
}

test("extractJarChangelogs extracts localized changelogs from Java JAR META-INF/turboism/changelog/", () => {
  const jar = makeArchive([
    ["META-INF/turboism/plugin.json", JSON.stringify({ id: "com.example.demo", version: "1.2.0" })],
    ["META-INF/turboism/changelog/CHANGELOG.md", "## v1.2.0\n- Added dark mode"],
    ["META-INF/turboism/changelog/CHANGELOG.ko.md", "## v1.2.0\n- 다크 모드 추가"],
    ["META-INF/turboism/changelog/CHANGELOG_zh.md", "## v1.2.0\n- 新增深色模式"],
    ["META-INF/turboism/changelog/CHANGELOG-ja.md", "## v1.2.0\n- ダークモード追加"],
  ]);

  const result = extractJarChangelogs(jar);
  assert.deepEqual(Object.keys(result).sort(), ["en", "ja", "ko", "zh"]);
  assert.equal(result.en.fileName, CHANGELOG_LOCALE_FILES.en);
  assert.equal(result.ko.fileName, CHANGELOG_LOCALE_FILES.ko);
  assert.equal(result.zh.fileName, CHANGELOG_LOCALE_FILES.zh);
  assert.equal(result.ja.fileName, CHANGELOG_LOCALE_FILES.ja);
  assert.match(result.en.content, /Added dark mode/);
  assert.match(result.ko.content, /다크 모드 추가/);
  assert.match(result.zh.content, /新增深色模式/);
  assert.match(result.ja.content, /ダークモード追加/);
  assert.equal(result.en.sha256.length, 64);
});

test("extractJarChangelogs extracts root and single-folder wrapped CHANGELOG*.md from Python ZIPs", () => {
  const rootZip = makeArchive([
    ["plugin.json", JSON.stringify({ id: "com.example.py", version: "0.3.0" })],
    ["CHANGELOG.md", "## 0.3.0\n- Faster startup"],
    ["CHANGELOG.ko.md", "## 0.3.0\n- 빠른 시작"],
  ]);
  const rootResult = extractJarChangelogs(rootZip);
  assert.deepEqual(Object.keys(rootResult).sort(), ["en", "ko"]);
  assert.match(rootResult.en.content, /Faster startup/);
  assert.match(rootResult.ko.content, /빠른 시작/);

  const wrappedZip = makeArchive([
    ["my-py-plugin/plugin.json", JSON.stringify({ id: "com.example.py", version: "0.3.0" })],
    ["my-py-plugin/CHANGELOG.md", "## 0.3.0\n- Wrapped changelog"],
    ["my-py-plugin/CHANGELOG_ja.md", "## 0.3.0\n- ラップ済み変更履歴"],
  ]);
  const wrappedResult = extractJarChangelogs(wrappedZip);
  assert.deepEqual(Object.keys(wrappedResult).sort(), ["en", "ja"]);
  assert.match(wrappedResult.en.content, /Wrapped changelog/);
  assert.match(wrappedResult.ja.content, /ラップ済み変更履歴/);
});

test("extractJarChangelogs enforces the 64 KiB cap per changelog file", () => {
  const oversized = "x".repeat(MAX_CHANGELOG_BYTES + 128);
  const jar = makeArchive([["META-INF/turboism/changelog/CHANGELOG.md", oversized]]);

  assert.throws(
    () => extractJarChangelogs(jar),
    (err) => err?.code === "entry_too_large",
    "oversized changelog entry must be rejected with entry_too_large",
  );
});

test("writeGenerationChangelogs, loadSubmissionChangelogs, and loadPluginChangelogs round-trip with submission merge", () => {
  const tmpDir = mkdtempSync(path.join(tmpdir(), "turboism-changelog-test-"));
  try {
    const publicDir = path.join(tmpDir, "public");
    const submissionsDir = path.join(tmpDir, "submissions");
    const slugDir = path.join(submissionsDir, "demo-plugin");
    mkdirSync(slugDir, { recursive: true });

    // Submission manifest attaches en + ko changelogs
    writeFileSync(
      path.join(slugDir, "1.2.0.json"),
      JSON.stringify({
        schemaVersion: 1,
        plugin: { id: "com.example.demo", slug: "demo-plugin" },
        release: { version: "1.2.0" },
        changelogs: {
          en: "## v1.2.0 (from submission)\n- Updated notes",
          ko: "## v1.2.0 (제출 노트)\n- 업데이트",
        },
      }),
      "utf8",
    );

    const loadedSubmission = loadSubmissionChangelogs(submissionsDir);
    assert.ok(loadedSubmission["com.example.demo@1.2.0"]);
    assert.match(loadedSubmission["com.example.demo@1.2.0"].en, /from submission/);
    assert.match(loadedSubmission["com.example.demo@1.2.0"].ko, /제출 노트/);

    // Archive has en (will be overridden by submission) and ja (preserved)
    const archiveJar = makeArchive([
      ["META-INF/turboism/changelog/CHANGELOG.md", "## v1.2.0 (from archive)\n- Initial"],
      ["META-INF/turboism/changelog/CHANGELOG.ja.md", "## v1.2.0\n- アーカイブ変更履歴"],
    ]);
    const jarPath = path.join(tmpDir, "demo-1.2.0.jar");
    writeFileSync(jarPath, archiveJar);

    const genDir = path.join(publicDir, "generations", "gen-0001");
    const manifest = writeGenerationChangelogs(
      genDir,
      { "com.example.demo@1.2.0": jarPath },
      { submissionChangelogs: loadedSubmission },
    );

    assert.equal(manifest.generationId, "gen-0001");
    assert.deepEqual(Object.keys(manifest.plugins["com.example.demo@1.2.0"]).sort(), [
      "en",
      "ja",
      "ko",
    ]);

    const manifestFile = JSON.parse(readFileSync(path.join(genDir, "changelogs.json"), "utf8"));
    assert.equal(manifestFile.plugins["com.example.demo@1.2.0"].en.file, "CHANGELOG.md");

    const loaded = loadPluginChangelogs("com.example.demo", "1.2.0", {
      dir: publicDir,
      generationId: "gen-0001",
    });
    assert.match(loaded.en, /from submission/);
    assert.match(loaded.ko, /제출 노트/);
    assert.match(loaded.ja, /アーカイブ変更履歴/);

    // Traversal attempts must return empty object
    assert.deepEqual(
      loadPluginChangelogs("../escape", "1.2.0", { dir: publicDir, generationId: "gen-0001" }),
      {},
    );
    assert.deepEqual(
      loadPluginChangelogs("com.example.demo", "../../etc", {
        dir: publicDir,
        generationId: "gen-0001",
      }),
      {},
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
