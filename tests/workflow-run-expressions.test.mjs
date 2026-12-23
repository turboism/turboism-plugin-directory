import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const WORKFLOWS_DIR = path.join(REPO_ROOT, ".github", "workflows");

export function findInlineRunExpressions(content, filePath = "<workflow>") {
  const lines = content.split(/\r?\n/);
  const findings = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const match = raw.match(/^(\s*(?:-\s+)?)run\s*:(.*)$/);
    if (!match || raw.trimStart().startsWith("#")) {
      i += 1;
      continue;
    }

    const keyIndent = match[1].length;
    const valuePart = match[2].trim();

    if (/^[|>](?:[+-]\d*|\d*[+-]?)(?:\s+#.*)?$/.test(valuePart)) {
      i += 1;
      let blockIndent = null;
      while (i < lines.length) {
        const line = lines[i];
        if (line.trim() === "") {
          i += 1;
          continue;
        }
        const indent = line.length - line.trimStart().length;
        if (indent <= keyIndent) {
          break;
        }
        if (blockIndent === null) {
          blockIndent = indent;
        }
        if (indent < blockIndent) {
          break;
        }
        if (line.includes("${{")) {
          findings.push({ file: filePath, line: i + 1, text: line.trim() });
        }
        i += 1;
      }
      continue;
    }

    if (valuePart.includes("${{")) {
      findings.push({ file: filePath, line: i + 1, text: raw.trim() });
    }
    i += 1;
    while (i < lines.length) {
      const line = lines[i];
      if (line.trim() === "") {
        i += 1;
        continue;
      }
      const indent = line.length - line.trimStart().length;
      if (indent <= keyIndent) {
        break;
      }
      if (line.includes("${{")) {
        findings.push({ file: filePath, line: i + 1, text: line.trim() });
      }
      i += 1;
    }
  }

  return findings;
}

test("findInlineRunExpressions flags inline expressions in run blocks and allows env/if/with", () => {
  const unsafe = [
    "jobs:",
    "  deploy:",
    "    steps:",
    "      - name: Unsafe inline",
    '        run: echo "${{ steps.deploy.outputs.url }}"',
    "      - name: Unsafe block",
    "        run: |",
    "          set -euo pipefail",
    '          echo "${{ inputs.version }}"',
  ].join("\n");

  const findings = findInlineRunExpressions(unsafe, "fixture.yml");
  assert.equal(findings.length, 2);
  assert.equal(findings[0].line, 5);
  assert.equal(findings[1].line, 9);

  const safe = [
    "concurrency:",
    "  group: deploy-${{ github.ref }}",
    "jobs:",
    "  deploy:",
    "    if: ${{ github.ref == 'refs/heads/main' }}",
    "    steps:",
    "      - uses: actions/checkout@v4",
    "        with:",
    "          ref: ${{ github.sha }}",
    "      - name: Safe step",
    "        env:",
    "          DEPLOYMENT_URL: ${{ steps.deploy.outputs.url }}",
    '        run: echo "$DEPLOYMENT_URL"',
  ].join("\n");

  assert.deepEqual(findInlineRunExpressions(safe, "safe.yml"), []);
});

test("GitHub Actions workflow run blocks contain zero inline ${{ expressions", () => {
  const workflowFiles = readdirSync(WORKFLOWS_DIR)
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .sort();
  assert.ok(workflowFiles.length > 0, "expected at least one workflow file");

  const offenses = [];
  for (const name of workflowFiles) {
    const content = readFileSync(path.join(WORKFLOWS_DIR, name), "utf8");
    offenses.push(...findInlineRunExpressions(content, `.github/workflows/${name}`));
  }

  assert.deepEqual(
    offenses,
    [],
    `Found inline \${{ ... }} expressions in workflow run: blocks:\n${offenses
      .map((item) => `  ${item.file}:${item.line}: ${item.text}`)
      .join("\n")}`,
  );
});

test("deploy-production.yml validates deployment_url as a single https:// URL", () => {
  const deployWorkflow = readFileSync(path.join(WORKFLOWS_DIR, "deploy-production.yml"), "utf8");
  assert.match(deployWorkflow, /\^https:\/\/\[\^\[:space:\]\]\+\$/);
});

test("deploy-production.yml validates all Vercel secrets before npm ci and deploys with --archive=tgz", () => {
  const deployWorkflow = readFileSync(path.join(WORKFLOWS_DIR, "deploy-production.yml"), "utf8");

  assert.deepEqual(
    findInlineRunExpressions(deployWorkflow, ".github/workflows/deploy-production.yml"),
    [],
    "deploy-production.yml must not use inline ${{ expressions in run: blocks",
  );

  const stepsIndex = deployWorkflow.indexOf("steps:");
  const checkoutStepIndex = deployWorkflow.indexOf("- name: Check out main");
  const npmCiIndex = deployWorkflow.indexOf("run: npm ci");
  assert.ok(stepsIndex > 0, "expected steps: section");
  assert.ok(checkoutStepIndex > stepsIndex, "expected Check out main step after steps:");
  assert.ok(npmCiIndex > checkoutStepIndex, "expected npm ci step after checkout");

  const preflightSection = deployWorkflow.slice(stepsIndex, checkoutStepIndex);
  for (const secretName of ["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID"]) {
    assert.match(
      preflightSection,
      new RegExp(`${secretName}:\\s*\\$\\{\\{\\s*secrets\\.${secretName}\\s*\\}\\}`),
      `expected preflight step env: to bind ${secretName} from secrets`,
    );
  }
  assert.match(
    preflightSection,
    /::error::.*Production/,
    "expected preflight step to emit a ::error:: annotation referencing the Production environment",
  );

  const preflightRunMatch = preflightSection.match(/run:\s*\|\r?\n([\s\S]+)$/);
  assert.ok(preflightRunMatch, "expected preflight step to have a multiline run: block");
  const preflightScript = preflightRunMatch[1]
    .split(/\r?\n/)
    .filter((line) => line.startsWith("          ") || line.trim() === "")
    .map((line) => line.replace(/^ {10}/, ""))
    .join("\n");

  const allMissing = spawnSync("bash", ["-c", preflightScript], {
    env: { PATH: process.env.PATH ?? "" },
    encoding: "utf8",
  });
  assert.notEqual(allMissing.status, 0, "preflight must fail when all secrets are missing");
  for (const secretName of ["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID"]) {
    assert.match(
      allMissing.stdout + allMissing.stderr,
      new RegExp(secretName),
      `expected preflight failure output to mention ${secretName}`,
    );
  }

  const partialMissing = spawnSync("bash", ["-c", preflightScript], {
    env: {
      PATH: process.env.PATH ?? "",
      VERCEL_TOKEN: "tok_test",
      VERCEL_ORG_ID: "",
    },
    encoding: "utf8",
  });
  assert.notEqual(partialMissing.status, 0, "preflight must fail when any secret is missing");
  assert.doesNotMatch(
    partialMissing.stdout + partialMissing.stderr,
    /VERCEL_TOKEN/,
    "preflight failure output should only list missing secrets",
  );
  assert.match(partialMissing.stdout + partialMissing.stderr, /VERCEL_ORG_ID/);
  assert.match(partialMissing.stdout + partialMissing.stderr, /VERCEL_PROJECT_ID/);

  const allPresent = spawnSync("bash", ["-c", preflightScript], {
    env: {
      PATH: process.env.PATH ?? "",
      VERCEL_TOKEN: "tok_test",
      VERCEL_ORG_ID: "team_test",
      VERCEL_PROJECT_ID: "prj_test",
    },
    encoding: "utf8",
  });
  assert.equal(
    allPresent.status,
    0,
    `expected preflight to pass when all secrets are set: ${allPresent.stderr}`,
  );

  assert.match(
    deployWorkflow,
    /vercel@[^\s]+\s+deploy\s+--prebuilt\s+--archive=tgz\s+--prod\b/,
    "expected vercel deploy to pass --prebuilt --archive=tgz --prod",
  );
});
