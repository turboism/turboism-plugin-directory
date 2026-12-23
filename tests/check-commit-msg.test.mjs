import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  hasAssistantCoauthorTrailer,
  stripAssistantCoauthorTrailers,
} from "../scripts/check-commit-msg.mjs";

const SCRIPT = path.resolve(process.cwd(), "scripts/check-commit-msg.mjs");

function runGuard(args, env = process.env) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env,
  });
}

function withTempMsg(content, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "commit-msg-test-"));
  const filePath = path.join(dir, "COMMIT_EDITMSG");
  fs.writeFileSync(filePath, content, "utf8");
  try {
    fn(filePath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("rejects AI coding agent Co-authored-by trailers by default", () => {
  for (const identity of [
    "Claude Opus 4.6 <noreply@anthropic.com>",
    "Copilot <223556219+Copilot@users.noreply.github.com>",
    "Cursor <cursoragent@cursor.com>",
    "Gemini <gemini@google.com>",
    "Codex <codex@openai.com>",
    "Aider <aider@aider.chat>",
    "Devin <devin@cognition.ai>",
  ]) {
    const msg = `feat: update catalog\n\nCo-authored-by: ${identity}\n`;
    assert.equal(hasAssistantCoauthorTrailer(msg), true, identity);
    withTempMsg(msg, (filePath) => {
      const result = runGuard([filePath]);
      assert.equal(result.status, 1, `expected failure for ${identity}`);
      assert.match(result.stderr, /assistant-coauthor-trailer/);
    });
  }
});

test("allows human Co-authored-by trailers and accepted workspace bots", () => {
  for (const identity of [
    "Jane Doe <jane@example.com>",
    "google-labs-stitch[bot] <google-labs-stitch[bot]@users.noreply.github.com>",
    "github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>",
    "turboism-plugin-directory[bot] <bot@turboism.dev>",
    "turboism[bot] <bot@turboism.dev>",
    "turboism-agent <agent@turboism.dev>",
  ]) {
    const msg = `chore: publish catalog\n\nCo-authored-by: ${identity}\n`;
    assert.equal(hasAssistantCoauthorTrailer(msg), false, identity);
    withTempMsg(msg, (filePath) => {
      const result = runGuard([filePath]);
      assert.equal(result.status, 0, `expected pass for ${identity}: ${result.stderr}`);
    });
  }
});

test("strips AI Co-authored-by trailers in --strip mode while preserving human trailers", () => {
  const initial =
    "feat: update directory\n\n" +
    "Co-authored-by: Jane Doe <jane@example.com>\n" +
    "Co-authored-by: Claude <noreply@anthropic.com>\n";

  const { cleaned, removed } = stripAssistantCoauthorTrailers(initial);
  assert.equal(removed, 1);
  assert.match(cleaned, /Co-authored-by: Jane Doe <jane@example\.com>/);
  assert.doesNotMatch(cleaned, /Claude/);

  withTempMsg(initial, (filePath) => {
    const result = runGuard(["--strip", filePath]);
    assert.equal(result.status, 0, result.stderr);
    const updated = fs.readFileSync(filePath, "utf8");
    assert.equal(updated, cleaned);
  });
});

test("supports TURBOISM_STRIP_COAUTHOR=1 environment variable", () => {
  withTempMsg("fix: badge\n\nCo-authored-by: Copilot <assistant@example.invalid>\n", (filePath) => {
    const result = runGuard([filePath], { ...process.env, TURBOISM_STRIP_COAUTHOR: "1" });
    assert.equal(result.status, 0, result.stderr);
    const updated = fs.readFileSync(filePath, "utf8");
    assert.equal(updated, "fix: badge\n");
  });
});

test("fails closed on missing file", () => {
  const result = runGuard(["/nonexistent/path/COMMIT_EDITMSG"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /fail closed/);
});
