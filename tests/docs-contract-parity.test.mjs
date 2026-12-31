import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = process.cwd();

function readRepoFile(...segments) {
  return readFileSync(path.join(REPO_ROOT, ...segments), "utf8");
}

function extractAutoMergeReasonCodes(policySource) {
  const codes = [...policySource.matchAll(/code:\s*"([a-z0-9_]+)"/g)].map((match) => match[1]);
  return [...new Set(codes)];
}

function extractReleaseCheckTaskLabels(scriptSource) {
  const blockMatch = scriptSource.match(/const\s+RELEASE_CHECK_TASKS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(blockMatch, "Expected RELEASE_CHECK_TASKS array in scripts/run-release-check.mjs");
  const labels = [...blockMatch[1].matchAll(/label:\s*"([^"]+)"/g)].map((match) => match[1]);
  assert.ok(labels.length > 0, "Expected at least one task label in RELEASE_CHECK_TASKS");
  return labels;
}

test("docs/submission-security-gate.md covers all auto-merge reason codes, capability categories, permissions, and Python archive rules", () => {
  const policySource = readRepoFile("lib", "submissions", "auto-merge-policy.mjs");
  const astRules = JSON.parse(readRepoFile("lib", "submissions", "python-ast-rules.json"));
  const publishContract = JSON.parse(readRepoFile("lib", "submissions", "publish-contract.json"));
  const gateDoc = readRepoFile("docs", "submission-security-gate.md");

  const reasonCodes = extractAutoMergeReasonCodes(policySource);
  assert.equal(reasonCodes.length, 5, "Expected 5 manual review reason codes in auto-merge policy");
  for (const code of reasonCodes) {
    assert.ok(
      gateDoc.includes(`\`${code}\``),
      `docs/submission-security-gate.md must document auto-merge reason code "${code}"`,
    );
  }

  const categories = Object.values(astRules.capabilities.categories);
  assert.equal(categories.length, 5, "Expected 5 capability categories in python-ast-rules.json");
  for (const category of categories) {
    assert.ok(
      gateDoc.includes(`\`${category}\``),
      `docs/submission-security-gate.md must document capability category "${category}"`,
    );
  }

  const permissions = Object.values(astRules.capabilities.permissions);
  assert.equal(permissions.length, 5, "Expected 5 turboism.* permissions in python-ast-rules.json");
  for (const permission of permissions) {
    assert.ok(
      gateDoc.includes(`\`${permission}\``),
      `docs/submission-security-gate.md must document permission "${permission}"`,
    );
  }

  for (const [category, recommended] of Object.entries(
    astRules.capabilities.recommendedPermissionsByCategory,
  )) {
    const rowPattern = new RegExp(`^\\|\\s*\`${category}\`\\s*\\|`);
    const rowLine = gateDoc.split(/\r?\n/).find((line) => rowPattern.test(line.trim()));
    assert.ok(
      rowLine,
      `docs/submission-security-gate.md must include a table row mapping category "${category}"`,
    );
    for (const permission of recommended) {
      assert.ok(
        rowLine.includes(`\`${permission}\``),
        `docs/submission-security-gate.md row for "${category}" must map to "${permission}"`,
      );
    }
  }

  for (const ext of publishContract.artifacts.python.disallowedArchiveExtensions) {
    assert.ok(
      gateDoc.includes(`\`${ext}\``),
      `docs/submission-security-gate.md must document disallowed Python archive extension "${ext}"`,
    );
  }

  for (const suffix of publishContract.artifacts.python.nativeExtensionSuffixes) {
    assert.ok(
      gateDoc.includes(`\`${suffix}\``),
      `docs/submission-security-gate.md must document native extension suffix "${suffix}"`,
    );
  }
});

test("AGENTS.md and README.md cover all release:check tasks and permission/AST scripts", () => {
  const releaseCheckSource = readRepoFile("scripts", "run-release-check.mjs");
  const pkg = JSON.parse(readRepoFile("package.json"));
  const agentsDoc = readRepoFile("AGENTS.md");
  const readmeDoc = readRepoFile("README.md");

  const taskLabels = extractReleaseCheckTaskLabels(releaseCheckSource);
  assert.equal(taskLabels.length, 8, "Expected 8 release:check tasks in run-release-check.mjs");

  for (const label of taskLabels) {
    assert.ok(
      agentsDoc.includes(`\`${label}\``),
      `AGENTS.md must document release:check task "${label}"`,
    );
    assert.ok(
      readmeDoc.includes(`\`${label}\``),
      `README.md must document release:check task "${label}"`,
    );
  }

  const requiredScripts = [
    "check:permissions",
    "sync:permissions",
    "check:ast-rules",
    "sync:ast-rules",
    "check:ast-parity",
  ];
  for (const scriptName of requiredScripts) {
    assert.ok(
      typeof pkg.scripts?.[scriptName] === "string",
      `package.json must define script "${scriptName}"`,
    );
    assert.ok(agentsDoc.includes(scriptName), `AGENTS.md must document npm script "${scriptName}"`);
    assert.ok(readmeDoc.includes(scriptName), `README.md must document npm script "${scriptName}"`);
  }

  assert.ok(
    agentsDoc.includes("docs/submission-security-gate.md"),
    "AGENTS.md must link to docs/submission-security-gate.md",
  );
  assert.ok(
    readmeDoc.includes("docs/submission-security-gate.md"),
    "README.md must link to docs/submission-security-gate.md",
  );
});

test("docs/plugin-directory-api-v2.md and plugin-nomination template cover both .jar and .zip without stale JAR-only wording", () => {
  const apiDoc = readRepoFile("docs", "plugin-directory-api-v2.md");
  const nominationTemplate = readRepoFile(".github", "ISSUE_TEMPLATE", "plugin-nomination.md");

  // Section 5.3 must reference docs/submission-security-gate.md
  const section53Match = apiDoc.match(/### 5\.3[\s\S]*?(?=### 5\.4)/);
  assert.ok(section53Match, "Expected Section 5.3 in docs/plugin-directory-api-v2.md");
  assert.ok(
    section53Match[0].includes("submission-security-gate.md"),
    "Section 5.3 of docs/plugin-directory-api-v2.md must link to submission-security-gate.md",
  );

  // Reject stale JAR-only wording in docs/plugin-directory-api-v2.md
  const staleApiPatterns = [
    /A client MUST NOT install a JAR using only data returned by the dynamic discovery endpoint\./,
    /size, JAR hash, descriptor hash, identity, or strict JAR policy differs/,
    /tampered catalog\/signature\/hash\/key\/JAR\/descriptor\/category\/tag fixtures fail closed/,
    /production identity encoding and anonymous JAR download are measured/,
    /every cataloged JAR\b/,
    /zero measured JARs\b/,
    /non-empty JAR evidence\b/,
  ];
  for (const pattern of staleApiPatterns) {
    assert.doesNotMatch(
      apiDoc,
      pattern,
      `docs/plugin-directory-api-v2.md contains stale JAR-only wording matching ${pattern}`,
    );
  }

  // Nomination template must support both .jar and .zip and link to security gate docs
  assert.ok(
    nominationTemplate.includes(".jar") && nominationTemplate.includes(".zip"),
    ".github/ISSUE_TEMPLATE/plugin-nomination.md must mention both .jar and .zip artifacts",
  );
  assert.ok(
    nominationTemplate.includes("submission-security-gate.md"),
    ".github/ISSUE_TEMPLATE/plugin-nomination.md must link to submission-security-gate.md",
  );

  // Reject stale JAR-only wording in plugin-nomination.md
  const staleTemplatePatterns = [
    /publicly downloadable `?\.jar`? artifact\./,
    /Release JAR URL/,
    /正式版本 JAR 地址/,
  ];
  for (const pattern of staleTemplatePatterns) {
    assert.doesNotMatch(
      nominationTemplate,
      pattern,
      `.github/ISSUE_TEMPLATE/plugin-nomination.md contains stale JAR-only wording matching ${pattern}`,
    );
  }
});
