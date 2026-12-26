import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const COMMIT_MSG_HOOK = join(REPO_ROOT, ".githooks", "commit-msg");
const PRE_PUSH_HOOK = join(REPO_ROOT, ".githooks", "pre-push");
const ZERO_OID = "0".repeat(40);

const AI_IDENTITIES = [
  "aider",
  "amp",
  "claude",
  "cline",
  "codex",
  "copilot",
  "cursor",
  "deepseek",
  "devin",
  "gemini",
  "glm",
  "kiro",
  "mistral",
  "openhands",
  "sisyphus",
  "vibe",
  "windsurf",
];

const AI_DOMAINS = [
  "aider.chat",
  "all-hands.dev",
  "ampcode.com",
  "anthropic.com",
  "cline.bot",
  "codeium.com",
  "cognition.ai",
  "cursor.com",
  "deepseek.com",
  "mistral.ai",
  "openai.com",
  "zhipuai.cn",
];

const ACCEPTED_BOTS = [
  "google-labs-stitch[bot]",
  "github-actions[bot]",
  "turboism-plugin-directory[bot]",
  "turboism[bot]",
  "turboism-agent",
];

function cleanGitEnv(overrides = {}) {
  const env = { ...process.env };
  for (const key of [
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_AUTHOR_DATE",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
    "GIT_COMMITTER_DATE",
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
  ]) {
    delete env[key];
  }
  return {
    ...env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    ...overrides,
  };
}

function runGit(cwd, args, envOverrides = {}) {
  const result = spawnSync("git", args, {
    cwd,
    env: cleanGitEnv({
      GIT_AUTHOR_NAME: "Alice Human",
      GIT_AUTHOR_EMAIL: "alice@example.com",
      GIT_COMMITTER_NAME: "Alice Human",
      GIT_COMMITTER_EMAIL: "alice@example.com",
      ...envOverrides,
    }),
    encoding: "utf8",
  });
  assert.equal(
    result.status,
    0,
    `git ${args.join(" ")} failed (${result.status}): ${result.stderr}`,
  );
  return result.stdout.trim();
}

function runCommitMsg(cwd, message, envOverrides = {}) {
  const msgPath = join(cwd, "COMMIT_EDITMSG");
  writeFileSync(msgPath, message, "utf8");
  return spawnSync(COMMIT_MSG_HOOK, [msgPath], {
    cwd,
    env: cleanGitEnv({
      GIT_AUTHOR_NAME: "Alice Human",
      GIT_AUTHOR_EMAIL: "alice@example.com",
      GIT_COMMITTER_NAME: "Alice Human",
      GIT_COMMITTER_EMAIL: "alice@example.com",
      ...envOverrides,
    }),
    encoding: "utf8",
  });
}

function runPrePush(cwd, stdinText, remoteName = "origin") {
  return spawnSync(PRE_PUSH_HOOK, [remoteName, "https://example.invalid/repo.git"], {
    cwd,
    input: stdinText,
    env: cleanGitEnv(),
    encoding: "utf8",
  });
}

test("hooks exist and are executable", () => {
  for (const hookPath of [COMMIT_MSG_HOOK, PRE_PUSH_HOOK]) {
    const mode = statSync(hookPath).mode;
    assert.ok((mode & 0o111) !== 0, `${hookPath} must be executable`);
  }
});

test("commit-msg allows human attribution, substring non-matches, accepted bots, and scissors tail", () => {
  const dir = mkdtempSync(join(tmpdir(), "githooks-commit-msg-pass-"));
  try {
    runGit(dir, ["init", "-q"]);

    const humanMsg = [
      "feat: update layout",
      "",
      "Co-Authored-By: Bob Human <bob@example.com>",
      "Co-Authored-By: Camp Leader <camp@example.com>",
      "Co-Authored-By: Claudette Devine <devine@example.com>",
      "Co-Authored-By: Viber User <viber@example.com>",
    ].join("\n");
    const humanRes = runCommitMsg(dir, humanMsg);
    assert.equal(humanRes.status, 0, humanRes.stderr);

    for (const bot of ACCEPTED_BOTS) {
      const botMsg = `chore: automated update\n\nCo-Authored-By: ${bot} <123+${bot}@users.noreply.github.com>\n`;
      const botRes = runCommitMsg(dir, botMsg);
      assert.equal(botRes.status, 0, `expected ${bot} trailer to pass: ${botRes.stderr}`);

      const quotedBotMsg = `chore: quoted bot\n\nCo-Authored-By: "${bot}" <123+${bot}@users.noreply.github.com>\n`;
      const quotedRes = runCommitMsg(dir, quotedBotMsg);
      assert.equal(
        quotedRes.status,
        0,
        `expected quoted ${bot} trailer to pass: ${quotedRes.stderr}`,
      );

      const authorBotRes = runCommitMsg(dir, "chore: bot author\n", {
        GIT_AUTHOR_NAME: bot,
        GIT_AUTHOR_EMAIL: `${bot}@users.noreply.github.com`,
        GIT_COMMITTER_NAME: bot,
        GIT_COMMITTER_EMAIL: `${bot}@users.noreply.github.com`,
      });
      assert.equal(
        authorBotRes.status,
        0,
        `expected ${bot} author/committer to pass: ${authorBotRes.stderr}`,
      );
    }

    const scissorsMsg = [
      "docs: mention diff example",
      "",
      "# ------------------------ >8 ------------------------",
      "# Do not modify or remove the line above.",
      "Co-Authored-By: Mistral Vibe <vibe@mistral.ai>",
      "Co-Authored-By: Claude <noreply@anthropic.com>",
    ].join("\n");
    const scissorsRes = runCommitMsg(dir, scissorsMsg);
    assert.equal(scissorsRes.status, 0, scissorsRes.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("commit-msg rejects all 17 AI identities, all 12 vendor domains, unauthorized bots, and AI git identities", () => {
  const dir = mkdtempSync(join(tmpdir(), "githooks-commit-msg-fail-"));
  try {
    runGit(dir, ["init", "-q"]);

    const mistralVibeRes = runCommitMsg(
      dir,
      "feat: test\n\nCo-Authored-By: Mistral Vibe <vibe@mistral.ai>\n",
    );
    assert.notEqual(mistralVibeRes.status, 0, "Mistral Vibe trailer must be rejected");

    for (const identity of AI_IDENTITIES) {
      const msg = `feat: test ${identity}\n\nCo-Authored-By: ${identity} <helper@example.com>\n`;
      const res = runCommitMsg(dir, msg);
      assert.notEqual(res.status, 0, `AI identity '${identity}' must be rejected`);
    }

    for (const domain of AI_DOMAINS) {
      const msg = `feat: test ${domain}\n\nCo-Authored-By: Helper <helper@${domain}>\n`;
      const res = runCommitMsg(dir, msg);
      assert.notEqual(res.status, 0, `AI domain '${domain}' must be rejected`);

      const subMsg = `feat: test sub.${domain}\n\nCo-Authored-By: Helper <helper@mail.${domain}>\n`;
      const subRes = runCommitMsg(dir, subMsg);
      assert.notEqual(subRes.status, 0, `AI subdomain 'mail.${domain}' must be rejected`);
    }

    const rogueBotRes = runCommitMsg(
      dir,
      "feat: rogue bot\n\nCo-Authored-By: claude[bot] <claude[bot]@users.noreply.github.com>\n",
    );
    assert.notEqual(rogueBotRes.status, 0, "unauthorized [bot] identity must be rejected");

    const beforeScissorsRes = runCommitMsg(
      dir,
      [
        "feat: bad trailer before scissors",
        "",
        "Co-Authored-By: Mistral Vibe <vibe@mistral.ai>",
        "# ------------------------ >8 ------------------------",
        "diff --git a/a b/a",
      ].join("\n"),
    );
    assert.notEqual(beforeScissorsRes.status, 0, "trailer before scissors must be rejected");

    const badAuthorNameRes = runCommitMsg(dir, "feat: clean msg\n", {
      GIT_AUTHOR_NAME: "Mistral Vibe",
      GIT_AUTHOR_EMAIL: "human@example.com",
    });
    assert.notEqual(badAuthorNameRes.status, 0, "AI GIT_AUTHOR_NAME must be rejected");

    const badAuthorDomainRes = runCommitMsg(dir, "feat: clean msg\n", {
      GIT_AUTHOR_NAME: "Regular Name",
      GIT_AUTHOR_EMAIL: "helper@anthropic.com",
    });
    assert.notEqual(badAuthorDomainRes.status, 0, "AI GIT_AUTHOR_EMAIL domain must be rejected");

    const badCommitterEmailRes = runCommitMsg(dir, "feat: clean msg\n", {
      GIT_COMMITTER_NAME: "Regular Name",
      GIT_COMMITTER_EMAIL: "vibe@mistral.ai",
    });
    assert.notEqual(badCommitterEmailRes.status, 0, "AI GIT_COMMITTER_EMAIL must be rejected");

    const badCommitterNameRes = runCommitMsg(dir, "feat: clean msg\n", {
      GIT_COMMITTER_NAME: "Windsurf",
      GIT_COMMITTER_EMAIL: "human@example.com",
    });
    assert.notEqual(badCommitterNameRes.status, 0, "AI GIT_COMMITTER_NAME must be rejected");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("commit-msg fails closed on missing/unreadable message file or missing git identity", () => {
  const dir = mkdtempSync(join(tmpdir(), "githooks-commit-msg-closed-"));
  try {
    runGit(dir, ["init", "-q"]);

    const missingArg = spawnSync(COMMIT_MSG_HOOK, [], {
      cwd: dir,
      env: cleanGitEnv({
        GIT_AUTHOR_NAME: "Alice Human",
        GIT_AUTHOR_EMAIL: "alice@example.com",
        GIT_COMMITTER_NAME: "Alice Human",
        GIT_COMMITTER_EMAIL: "alice@example.com",
      }),
      encoding: "utf8",
    });
    assert.notEqual(missingArg.status, 0);

    const missingFile = spawnSync(COMMIT_MSG_HOOK, [join(dir, "DOES_NOT_EXIST")], {
      cwd: dir,
      env: cleanGitEnv({
        GIT_AUTHOR_NAME: "Alice Human",
        GIT_AUTHOR_EMAIL: "alice@example.com",
        GIT_COMMITTER_NAME: "Alice Human",
        GIT_COMMITTER_EMAIL: "alice@example.com",
      }),
      encoding: "utf8",
    });
    assert.notEqual(missingFile.status, 0);

    const dirArg = spawnSync(COMMIT_MSG_HOOK, [dir], {
      cwd: dir,
      env: cleanGitEnv({
        GIT_AUTHOR_NAME: "Alice Human",
        GIT_AUTHOR_EMAIL: "alice@example.com",
        GIT_COMMITTER_NAME: "Alice Human",
        GIT_COMMITTER_EMAIL: "alice@example.com",
      }),
      encoding: "utf8",
    });
    assert.notEqual(dirArg.status, 0);

    const msgPath = join(dir, "COMMIT_EDITMSG");
    writeFileSync(msgPath, "feat: valid message\n", "utf8");
    const noIdent = spawnSync(COMMIT_MSG_HOOK, [msgPath], {
      cwd: dir,
      env: cleanGitEnv({ HOME: dir }),
      encoding: "utf8",
    });
    assert.notEqual(noIdent.status, 0, "missing git identity must fail closed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-push validates new branch pushes, incremental pushes, branch deletions, and fail-closed inputs", () => {
  const dir = mkdtempSync(join(tmpdir(), "githooks-pre-push-"));
  try {
    const bareDir = join(dir, "remote.git");
    const workDir = join(dir, "work");
    runGit(dir, ["init", "--bare", "-q", bareDir]);
    runGit(dir, ["init", "-q", workDir]);
    runGit(workDir, ["remote", "add", "origin", bareDir]);

    const commitFile = (name, content, message, envOverrides = {}) => {
      writeFileSync(join(workDir, name), content, "utf8");
      runGit(workDir, ["add", name]);
      runGit(workDir, ["commit", "-q", "--no-verify", "-m", message], envOverrides);
      return runGit(workDir, ["rev-parse", "HEAD"]);
    };

    // 1. New branch push with clean commit passes
    const cleanSha = commitFile("a.txt", "1\n", "feat: initial clean commit");
    const newBranchClean = runPrePush(
      workDir,
      `refs/heads/main ${cleanSha} refs/heads/main ${ZERO_OID}\n`,
    );
    assert.equal(newBranchClean.status, 0, newBranchClean.stderr);

    // Push clean main so origin/main exists
    runGit(workDir, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
    runGit(workDir, ["fetch", "-q", "origin"]);

    // 2. Incremental push with bad Co-Authored-By trailer fails with SHA
    const badTrailerSha = commitFile(
      "b.txt",
      "2\n",
      "feat: bad trailer\n\nCo-Authored-By: Mistral Vibe <vibe@mistral.ai>",
    );
    const incBadTrailer = runPrePush(
      workDir,
      `refs/heads/main ${badTrailerSha} refs/heads/main ${cleanSha}\n`,
    );
    assert.notEqual(incBadTrailer.status, 0);
    assert.match(incBadTrailer.stderr, new RegExp(badTrailerSha));
    assert.match(incBadTrailer.stderr, /assistant-coauthor-trailer/);

    // 3. New branch with bad author header fails with SHA
    runGit(workDir, ["checkout", "-q", "-b", "feat/bad-author", cleanSha]);
    const badAuthorSha = commitFile("c.txt", "3\n", "feat: bad author", {
      GIT_AUTHOR_NAME: "Mistral Vibe",
      GIT_AUTHOR_EMAIL: "vibe@mistral.ai",
    });
    const newBranchBadAuthor = runPrePush(
      workDir,
      `refs/heads/feat/bad-author ${badAuthorSha} refs/heads/feat/bad-author ${ZERO_OID}\n`,
    );
    assert.notEqual(newBranchBadAuthor.status, 0);
    assert.match(newBranchBadAuthor.stderr, new RegExp(badAuthorSha));
    assert.match(newBranchBadAuthor.stderr, /assistant-author-identity/);

    // 4. New branch with bad committer header fails with SHA
    runGit(workDir, ["checkout", "-q", "-b", "feat/bad-committer", cleanSha]);
    const badCommitterSha = commitFile("d.txt", "4\n", "feat: bad committer", {
      GIT_COMMITTER_NAME: "Helper",
      GIT_COMMITTER_EMAIL: "helper@anthropic.com",
    });
    const newBranchBadCommitter = runPrePush(
      workDir,
      `refs/heads/feat/bad-committer ${badCommitterSha} refs/heads/feat/bad-committer ${ZERO_OID}\n`,
    );
    assert.notEqual(newBranchBadCommitter.status, 0);
    assert.match(newBranchBadCommitter.stderr, new RegExp(badCommitterSha));
    assert.match(newBranchBadCommitter.stderr, /assistant-committer-identity/);

    // 5. Clean incremental push passes
    runGit(workDir, ["checkout", "-q", "-b", "feat/clean", cleanSha]);
    const cleanIncSha = commitFile(
      "e.txt",
      "5\n",
      "feat: clean incremental\n\nCo-Authored-By: turboism[bot] <1+turboism[bot]@users.noreply.github.com>",
    );
    const incClean = runPrePush(
      workDir,
      `refs/heads/feat/clean ${cleanIncSha} refs/heads/feat/clean ${cleanSha}\n`,
    );
    assert.equal(incClean.status, 0, incClean.stderr);

    // 6. Remote branch deletion push passes
    const deletePush = runPrePush(
      workDir,
      `(delete) ${ZERO_OID} refs/heads/feat/old ${cleanSha}\n`,
    );
    assert.equal(deletePush.status, 0, deletePush.stderr);

    // 7. Fail closed on empty stdin and malformed stdin
    const emptyStdin = runPrePush(workDir, "");
    assert.notEqual(emptyStdin.status, 0, "empty stdin must fail closed");

    const malformedStdin = runPrePush(workDir, "refs/heads/main only-two-fields\n");
    assert.notEqual(malformedStdin.status, 0, "malformed stdin must fail closed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
