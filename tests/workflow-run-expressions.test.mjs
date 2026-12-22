import assert from "node:assert/strict";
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
