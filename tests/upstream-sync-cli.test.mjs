import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  parseSyncCliArgs,
  readUpstreamText,
  runSyncCliIfMain,
  writeTextEnsuringDir,
} from "../scripts/lib/upstream-sync-cli.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("parseSyncCliArgs parses shared flags, check/write toggles, and script-specific extraValueFlags", () => {
  const defaults = parseSyncCliArgs([], {
    extraValueFlags: { "--snapshot": "snapshotPath", "--titles": "titlesPath" },
  });
  assert.deepEqual(defaults, {
    write: false,
    upstreamPath: null,
    upstreamRef: null,
    upstreamRepo: null,
    summaryJsonPath: null,
    summaryMdPath: null,
    snapshotPath: null,
    titlesPath: null,
  });

  const parsed = parseSyncCliArgs(
    [
      "--write",
      "--upstream",
      "/tmp/upstream",
      "--upstream-ref",
      "main",
      "--upstream-repo",
      "/tmp/repo",
      "--summary-json",
      "/tmp/summary.json",
      "--summary-md",
      "/tmp/summary.md",
      "--snapshot",
      "/tmp/snapshot.txt",
      "--titles",
      "/tmp/titles.mjs",
      "--check",
    ],
    {
      extraValueFlags: { "--snapshot": "snapshotPath", "--titles": "titlesPath" },
    },
  );
  assert.deepEqual(parsed, {
    write: false,
    upstreamPath: "/tmp/upstream",
    upstreamRef: "main",
    upstreamRepo: "/tmp/repo",
    summaryJsonPath: "/tmp/summary.json",
    summaryMdPath: "/tmp/summary.md",
    snapshotPath: "/tmp/snapshot.txt",
    titlesPath: "/tmp/titles.mjs",
  });

  const writeEnabled = parseSyncCliArgs(["--check", "--write", "--local", "/tmp/local.json"], {
    extraValueFlags: { "--local": "localPath" },
  });
  assert.equal(writeEnabled.write, true);
  assert.equal(writeEnabled.localPath, "/tmp/local.json");
});

test("parseSyncCliArgs handles --help and -h and rejects unknown or incomplete arguments", () => {
  const captured = [];
  parseSyncCliArgs(["--help"], {
    helpLines: ["Usage: demo", "  --check"],
    onHelp: (text) => captured.push(text),
  });
  parseSyncCliArgs(["-h"], {
    helpLines: ["Usage: demo", "  --write"],
    onHelp: (text) => captured.push(text),
  });
  assert.deepEqual(captured, ["Usage: demo\n  --check", "Usage: demo\n  --write"]);

  for (const badArgv of [
    ["--unknown"],
    ["--upstream"],
    ["--upstream-ref"],
    ["--upstream-repo"],
    ["--summary-json"],
    ["--summary-md"],
    ["--local"],
    ["--upstream", "--write"],
    ["--upstream", "-h"],
    ["--local", "--check"],
    ["--upstream", ""],
    ["toString", "value"],
  ]) {
    assert.throws(
      () =>
        parseSyncCliArgs(badArgv, {
          extraValueFlags: { "--local": "localPath" },
        }),
      new RegExp(`Unknown or incomplete argument: ${badArgv[0]}`),
    );
  }
});

test("writeTextEnsuringDir creates nested parent directories and writes UTF-8 text", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "upstream-sync-cli-write-"));
  try {
    const nestedFile = path.join(tempDir, "a/b/c/summary.md");
    writeTextEnsuringDir(nestedFile, "hello\n");
    assert.equal(readFileSync(nestedFile, "utf8"), "hello\n");
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("readUpstreamText reads files, auto-joins directories, reads git refs, and reports missing paths", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "upstream-sync-cli-read-"));
  try {
    assert.equal(
      readUpstreamText({
        upstreamPath: null,
        upstreamRef: null,
        upstreamRepo: null,
        upstreamRelativePath: "nested/target.txt",
      }),
      null,
    );

    const directFile = path.join(tempDir, "direct.txt");
    writeFileSync(directFile, "direct-content\n", "utf8");
    const directResult = readUpstreamText({
      upstreamPath: directFile,
      upstreamRelativePath: "nested/target.txt",
      missingFileLabel: "permission-ids.txt",
    });
    assert.deepEqual(directResult, {
      label: directFile,
      text: "direct-content\n",
    });

    const repoDir = path.join(tempDir, "upstream-repo");
    const relPath = "scripts/python_sdk_template/python-ast-rules.json";
    const nestedTarget = path.join(repoDir, relPath);
    mkdirSync(path.dirname(nestedTarget), { recursive: true });
    writeFileSync(nestedTarget, '{"ok":true}\n', "utf8");

    const dirResult = readUpstreamText({
      upstreamPath: repoDir,
      upstreamRelativePath: relPath,
      missingFileLabel: "python-ast-rules.json",
    });
    assert.deepEqual(dirResult, {
      label: nestedTarget,
      text: '{"ok":true}\n',
    });

    const missingPath = path.join(tempDir, "does-not-exist");
    assert.throws(
      () =>
        readUpstreamText({
          upstreamPath: missingPath,
          upstreamRelativePath: relPath,
          missingFileLabel: "python-ast-rules.json",
        }),
      new RegExp(
        `Upstream path does not exist: ${missingPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
      ),
    );

    const emptyDir = path.join(tempDir, "empty-dir");
    mkdirSync(emptyDir, { recursive: true });
    assert.throws(
      () =>
        readUpstreamText({
          upstreamPath: emptyDir,
          upstreamRelativePath: "sdk/permission-ids.txt",
          missingFileLabel: "permission-ids.txt",
        }),
      /Upstream permission-ids\.txt not found at:/,
    );

    // Git ref reading via --upstream-ref and --upstream-repo
    execFileSync("git", ["init", "-b", "main"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], {
      cwd: repoDir,
      stdio: "ignore",
    });
    execFileSync("git", ["add", relPath], { cwd: repoDir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "add rules"], { cwd: repoDir, stdio: "ignore" });

    const gitResult = readUpstreamText({
      upstreamRef: "main",
      upstreamRepo: repoDir,
      upstreamRelativePath: relPath,
      missingFileLabel: "python-ast-rules.json",
    });
    assert.deepEqual(gitResult, {
      label: `${repoDir}@main:${relPath}`,
      text: '{"ok":true}\n',
    });
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("runSyncCliIfMain guards direct execution and sync scripts expose --help and error formatting", () => {
  let called = 0;
  const fakeEntry = path.join(REPO_ROOT, "scripts/sync-permissions.mjs");
  const fakeUrl = pathToFileURL(fakeEntry).href;

  assert.equal(
    runSyncCliIfMain({
      metaUrl: fakeUrl,
      scriptName: "demo",
      main: () => {
        called += 1;
      },
      argv1: undefined,
    }),
    false,
  );
  assert.equal(
    runSyncCliIfMain({
      metaUrl: fakeUrl,
      scriptName: "demo",
      main: () => {
        called += 1;
      },
      argv1: path.join(REPO_ROOT, "scripts/sync-python-ast-rules.mjs"),
    }),
    false,
  );
  assert.equal(called, 0);

  assert.equal(
    runSyncCliIfMain({
      metaUrl: fakeUrl,
      scriptName: "demo",
      main: () => {
        called += 1;
      },
      argv1: fakeEntry,
    }),
    true,
  );
  assert.equal(called, 1);

  // Symlinked invocation should still match the real module path.
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "upstream-sync-cli-symlink-"));
  try {
    const symlinkEntry = path.join(tempDir, "sync-permissions-link.mjs");
    symlinkSync(fakeEntry, symlinkEntry);
    assert.equal(
      runSyncCliIfMain({
        metaUrl: fakeUrl,
        scriptName: "demo",
        main: () => {
          called += 1;
        },
        argv1: symlinkEntry,
      }),
      true,
    );
    assert.equal(called, 2);

    const symlinkHelp = spawnSync(process.execPath, [symlinkEntry, "--help"], {
      encoding: "utf8",
    });
    assert.equal(symlinkHelp.status, 0);
    assert.match(symlinkHelp.stdout, /Usage: node scripts\/sync-permissions\.mjs \[options\]/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  for (const [relScript, expectedUsage, expectedPrefix] of [
    [
      "scripts/sync-permissions.mjs",
      "Usage: node scripts/sync-permissions.mjs [options]",
      "sync-permissions failed: Unknown or incomplete argument: --bogus",
    ],
    [
      "scripts/sync-python-ast-rules.mjs",
      "Usage: node scripts/sync-python-ast-rules.mjs [options]",
      "sync-python-ast-rules failed: Unknown or incomplete argument: --bogus",
    ],
  ]) {
    const scriptPath = path.join(REPO_ROOT, relScript);
    const helpRes = spawnSync(process.execPath, [scriptPath, "--help"], { encoding: "utf8" });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, new RegExp(expectedUsage.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

    const errRes = spawnSync(process.execPath, [scriptPath, "--bogus"], { encoding: "utf8" });
    assert.equal(errRes.status, 1);
    assert.match(errRes.stderr, new RegExp(expectedPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});
