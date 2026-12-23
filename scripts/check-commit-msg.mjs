#!/usr/bin/env node
/**
 * Fail-closed commit-msg guard blocking AI coding agent Co-authored-by trailers.
 *
 * Allows human Co-authored-by trailers and commits/trailers from accepted
 * workspace bots: google-labs-stitch[bot], github-actions[bot],
 * turboism-plugin-directory[bot], turboism[bot], and turboism-agent.
 *
 * Usage:
 *   node scripts/check-commit-msg.mjs [--strip|--strip-coauthor] <commit-msg-file>
 *
 * Exit codes:
 *   0 - clean (or stripped in strip mode)
 *   1 - forbidden AI co-author trailer detected
 *   2 - usage or I/O error (fail closed)
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const ASSISTANT_COAUTHOR_IDENTITIES = [
  "aider",
  "claude",
  "codex",
  "copilot",
  "cursor",
  "devin",
  "deepseek",
  "gemini",
  "glm",
  "openhands",
  "sisyphus",
];

export const ASSISTANT_COAUTHOR_TRAILER = new RegExp(
  `^[ \\t]*co-authored-by:.*\\b(?:${ASSISTANT_COAUTHOR_IDENTITIES.join("|")})\\b`,
  "im",
);

const ASSISTANT_COAUTHOR_LINE = new RegExp(
  `^[ \\t]*co-authored-by:.*\\b(?:${ASSISTANT_COAUTHOR_IDENTITIES.join("|")})\\b`,
  "i",
);

const GIT_SCISSORS_LINE = "# ------------------------ >8 ------------------------";

function splitScissors(message) {
  const lines = message.match(/[^\r\n]*(?:\r\n|\n|\r)?/g) ?? [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].replace(/\r?\n$/, "") === GIT_SCISSORS_LINE) {
      return [lines.slice(0, i).join(""), lines.slice(i).join("")];
    }
  }
  return [message, ""];
}

export function hasAssistantCoauthorTrailer(message) {
  const [effective] = splitScissors(message);
  return ASSISTANT_COAUTHOR_TRAILER.test(effective);
}

export function stripAssistantCoauthorTrailers(message) {
  const [effective, tail] = splitScissors(message);
  const rawLines = effective.match(/[^\r\n]+(?:\r\n|\n|\r)?|(?:\r\n|\n|\r)/g) ?? [];
  const kept = [];
  let removed = 0;

  for (const line of rawLines) {
    if (ASSISTANT_COAUTHOR_LINE.test(line)) {
      removed += 1;
      continue;
    }
    kept.push(line);
  }

  if (removed === 0) {
    return { cleaned: message, removed: 0 };
  }

  const trailingComments = [];
  while (kept.length > 0 && kept[kept.length - 1].trimStart().startsWith("#")) {
    trailingComments.push(kept.pop());
  }
  trailingComments.reverse();

  while (kept.length > 0 && kept[kept.length - 1].trim() === "") {
    kept.pop();
  }

  let cleanedEffective;
  if (trailingComments.length > 0) {
    if (kept.length > 0 && !/[\r\n]$/.test(kept[kept.length - 1])) {
      kept[kept.length - 1] += "\n";
    }
    if (kept.length > 0) {
      kept.push("\n");
    }
    cleanedEffective = kept.join("") + trailingComments.join("");
  } else {
    cleanedEffective = kept.join("");
    if (cleanedEffective.length > 0 && !/[\r\n]$/.test(cleanedEffective)) {
      cleanedEffective += "\n";
    }
  }

  return { cleaned: cleanedEffective + tail, removed };
}

export function checkCommitMsgFile(filePath, { strip = false } = {}) {
  const message = fs.readFileSync(filePath, "utf8");
  if (strip) {
    const { cleaned, removed } = stripAssistantCoauthorTrailers(message);
    if (removed > 0) {
      fs.writeFileSync(filePath, cleaned, "utf8");
    }
    return { ok: !hasAssistantCoauthorTrailer(cleaned), removed };
  }
  return { ok: !hasAssistantCoauthorTrailer(message), removed: 0 };
}

export function main(argv = process.argv.slice(2)) {
  let strip = process.env.TURBOISM_STRIP_COAUTHOR === "1";
  const files = [];

  for (const arg of argv) {
    if (arg === "--strip" || arg === "--strip-coauthor") {
      strip = true;
    } else if (arg.startsWith("-")) {
      process.stderr.write(`check-commit-msg: unknown option '${arg}'; refusing (fail closed)\n`);
      return 2;
    } else {
      files.push(arg);
    }
  }

  if (files.length !== 1) {
    process.stderr.write(
      "usage: node scripts/check-commit-msg.mjs [--strip|--strip-coauthor] <commit-msg-file>\n",
    );
    return 2;
  }

  const target = files[0];
  try {
    const result = checkCommitMsgFile(target, { strip });
    if (!result.ok) {
      process.stderr.write(
        `${target}: assistant-coauthor-trailer: remove AI coding agent Co-authored-by trailers ` +
          "(or run with --strip / TURBOISM_STRIP_COAUTHOR=1)\n",
      );
      return 1;
    }
    if (result.removed > 0) {
      process.stdout.write(
        `check-commit-msg: stripped ${result.removed} assistant co-author trailer(s)\n`,
      );
    }
    return 0;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    process.stderr.write(`check-commit-msg: error (${detail}); refusing (fail closed)\n`);
    return 2;
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  process.exitCode = main();
}
