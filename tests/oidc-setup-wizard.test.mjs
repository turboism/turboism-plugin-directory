import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePublishersManifest } from "../lib/submissions/ownership.mjs";
import {
  DEFAULT_OIDC_WORKFLOW_PATH,
  formatYamlScalar,
  generateGitHubActionsWorkflowYaml,
  generatePublishersManifestSnippet,
  validateOidcAssetFileName,
  validateOidcEnvironment,
  validateOidcSetupInputs,
  validateOidcWorkflowPath,
} from "../lib/submissions/oidc-templates.mjs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("validateOidcWorkflowPath mirrors ownership.mjs workflow path rules", () => {
  assert.deepEqual(validateOidcWorkflowPath(DEFAULT_OIDC_WORKFLOW_PATH), {
    ok: true,
    value: DEFAULT_OIDC_WORKFLOW_PATH,
  });
  assert.deepEqual(validateOidcWorkflowPath(".github/workflows/release_prod-1.yaml"), {
    ok: true,
    value: ".github/workflows/release_prod-1.yaml",
  });

  assert.deepEqual(validateOidcWorkflowPath(""), { ok: false, code: "workflow_required" });
  assert.deepEqual(validateOidcWorkflowPath(".github/workflows/../evil.yml"), {
    ok: false,
    code: "workflow_traversal",
  });
  assert.deepEqual(validateOidcWorkflowPath("workflows/release.yml"), {
    ok: false,
    code: "workflow_invalid_format",
  });
  assert.deepEqual(validateOidcWorkflowPath(".github/workflows/release.txt"), {
    ok: false,
    code: "workflow_invalid_format",
  });
  assert.deepEqual(validateOidcWorkflowPath(`.github/workflows/${"a".repeat(190)}.yml`), {
    ok: false,
    code: "workflow_too_long",
  });
});

test("validateOidcEnvironment and validateOidcAssetFileName enforce strict ownership/request bounds", () => {
  assert.deepEqual(validateOidcEnvironment(""), { ok: true, value: null });
  assert.deepEqual(validateOidcEnvironment("release"), { ok: true, value: "release" });
  assert.deepEqual(validateOidcEnvironment(" release"), {
    ok: false,
    code: "environment_whitespace",
  });
  assert.deepEqual(validateOidcEnvironment("release "), {
    ok: false,
    code: "environment_whitespace",
  });
  assert.deepEqual(validateOidcEnvironment("a".repeat(101)), {
    ok: false,
    code: "environment_too_long",
  });
  assert.deepEqual(validateOidcEnvironment("prod\nenv"), {
    ok: false,
    code: "environment_control_chars",
  });

  assert.deepEqual(validateOidcAssetFileName(""), { ok: true, value: null });
  assert.deepEqual(validateOidcAssetFileName("my-plugin-1.2.0.jar"), {
    ok: true,
    value: "my-plugin-1.2.0.jar",
  });
  assert.deepEqual(validateOidcAssetFileName(" my-plugin.jar"), {
    ok: false,
    code: "asset_whitespace",
  });
  assert.deepEqual(validateOidcAssetFileName("dir/my-plugin.jar"), {
    ok: false,
    code: "asset_invalid_chars",
  });

  const combinedInvalid = validateOidcSetupInputs({
    workflowPath: "invalid.yml",
    environment: " prod ",
    assetFileName: "bad/name.jar",
  });
  assert.equal(combinedInvalid.ok, false);
  assert.equal(combinedInvalid.errors.workflowPath, "workflow_invalid_format");
  assert.equal(combinedInvalid.errors.environment, "environment_whitespace");
  assert.equal(combinedInvalid.errors.assetFileName, "asset_invalid_chars");
});

test("generatePublishersManifestSnippet outputs JSON accepted by parsePublishersManifest in both string and object modes", () => {
  const stringSnippet = generatePublishersManifestSnippet({
    workflowPath: ".github/workflows/turboism-release.yml",
    environment: null,
    publisherLogin: "acme-maintainer",
  });
  const parsedString = parsePublishersManifest(stringSnippet);
  assert.equal(parsedString.ok, true);
  assert.deepEqual(parsedString.publishers, ["acme-maintainer"]);
  assert.deepEqual(parsedString.trustedWorkflows, [
    { workflow: ".github/workflows/turboism-release.yml", environment: null },
  ]);

  const objectSnippet = generatePublishersManifestSnippet({
    workflowPath: ".github/workflows/release.yaml",
    environment: "production",
    publisherLogin: null,
  });
  const parsedObject = parsePublishersManifest(objectSnippet);
  assert.equal(parsedObject.ok, true);
  assert.deepEqual(parsedObject.publishers, ["your-github-login"]);
  assert.deepEqual(parsedObject.trustedWorkflows, [
    { workflow: ".github/workflows/release.yaml", environment: "production" },
  ]);
});

test("generateGitHubActionsWorkflowYaml includes OIDC permissions, audience, endpoint, and optional fields", () => {
  const baseYaml = generateGitHubActionsWorkflowYaml({
    ownerRepo: "acme/mesh-helper",
    origin: "https://turboism.dev",
    endpointUrl: "https://turboism.dev/plugins/api/submissions/ci-release",
    environment: null,
    assetFileName: null,
    dryRun: false,
  });
  assert.match(baseYaml, /id-token: write/);
  assert.match(baseYaml, /ACTIONS_ID_TOKEN_REQUEST_URL/);
  assert.match(baseYaml, /ACTIONS_ID_TOKEN_REQUEST_TOKEN/);
  assert.match(baseYaml, /OIDC_AUDIENCE: https:\/\/turboism\.dev/);
  assert.match(
    baseYaml,
    /CI_RELEASE_URL: https:\/\/turboism\.dev\/plugins\/api\/submissions\/ci-release/,
  );
  assert.match(baseYaml, /PLUGIN_REPOSITORY: acme\/mesh-helper/);
  assert.doesNotMatch(baseYaml, /dryRun/);
  assert.doesNotMatch(baseYaml, /ASSET_FILE_NAME/);
  assert.doesNotMatch(baseYaml, /^\s+environment:/m);

  const fullYaml = generateGitHubActionsWorkflowYaml({
    ownerRepo: "acme/mesh-helper",
    origin: "https://turboism.dev",
    endpointUrl: "https://turboism.dev/plugins/api/submissions/ci-release",
    environment: "release",
    assetFileName: "mesh-helper-1.2.0.jar",
    dryRun: true,
  });
  assert.match(fullYaml, /^\s+environment: release$/m);
  assert.match(fullYaml, /ASSET_FILE_NAME: mesh-helper-1\.2\.0\.jar/);
  assert.match(fullYaml, /--argjson dryRun true/);
  assert.match(fullYaml, /dryRun: \$dryRun/);
});

test("formatYamlScalar and workflow generator quote YAML scalars containing ': ', trailing ':', leading ':'/'-', or reserved/numeric literals", () => {
  assert.equal(formatYamlScalar("release"), "release");
  assert.equal(formatYamlScalar("https://turboism.dev"), "https://turboism.dev");
  assert.equal(formatYamlScalar("release: prod"), '"release: prod"');
  assert.equal(formatYamlScalar("release:"), '"release:"');
  assert.equal(formatYamlScalar(":release"), '":release"');
  assert.equal(formatYamlScalar("-release"), '"-release"');
  assert.equal(formatYamlScalar("true"), '"true"');
  assert.equal(formatYamlScalar("null"), '"null"');
  assert.equal(formatYamlScalar("123"), '"123"');

  const colonYaml = generateGitHubActionsWorkflowYaml({
    ownerRepo: "acme/mesh-helper",
    origin: "https://turboism.dev",
    endpointUrl: "https://turboism.dev/plugins/api/submissions/ci-release",
    environment: "release: prod",
    assetFileName: "plugin: v1.jar",
    dryRun: false,
  });
  assert.match(colonYaml, /^\s+environment: "release: prod"$/m);
  assert.match(colonYaml, /^\s+ASSET_FILE_NAME: "plugin: v1\.jar"$/m);

  const trailingColonYaml = generateGitHubActionsWorkflowYaml({
    ownerRepo: "acme/mesh-helper",
    origin: "https://turboism.dev",
    endpointUrl: "https://turboism.dev/plugins/api/submissions/ci-release",
    environment: "release:",
    assetFileName: "plugin:",
    dryRun: false,
  });
  assert.match(trailingColonYaml, /^\s+environment: "release:"$/m);
  assert.match(trailingColonYaml, /^\s+ASSET_FILE_NAME: "plugin:"$/m);
});

test("PublisherDashboard gates CI OIDC setup button on !isDirectHosted and restores focus via oidcTriggerRef", () => {
  const dashboard = read("components/publisher-dashboard.tsx");
  const modal = read("components/publisher-oidc-setup-modal.tsx");

  assert.match(
    dashboard,
    /\{!isDirectHosted && \(\s*<button[\s\S]*?oidcTriggerRef\.current = event\.currentTarget;[\s\S]*?setOidcSetupPlugin\(plugin\);[\s\S]*?dashboardCopy\.oidcSetupButton/,
  );
  assert.match(dashboard, /<PublisherOidcSetupModal[\s\S]*?finalFocus=\{oidcTriggerRef\}/);
  assert.match(modal, /from "@\/components\/ui\/dialog"/);
  assert.match(modal, /finalFocus=\{finalFocus\}/);
  assert.match(modal, /withBasePath\("\/api\/submissions\/ci-release"\)/);
  assert.match(modal, /publicAppOrigin\?\.trim\(\) \|\| DEFAULT_OIDC_PUBLIC_ORIGIN/);
  assert.match(modal, /oidcCopy\.previewOriginNotice/);
  assert.match(modal, /setCopyStatus\(\{ target, state: "error", seq \}\)/);
  assert.match(
    modal,
    /<span className="sr-only" role="status" aria-live="polite" aria-atomic="true">[\s\S]*?oidcCopy\.copiedAnnouncement[\s\S]*?oidcCopy\.copyFailedNotice[\s\S]*?<\/span>/,
  );
  assert.match(modal, /<StatusBanner tone="error" density="compact">/);
  assert.match(modal, /oidcCopy\.copyFailedNotice/);
});

test("all four locales define OIDC setup copy in publisher-dashboard.ts and trustedWorkflows in submit-wizard.ts", () => {
  const dashboardI18n = read("lib/i18n/publisher-dashboard.ts");
  for (const key of [
    "oidcSetupButton",
    "modalTitle",
    "modalDescription",
    "workflowPathLabel",
    "environmentLabel",
    "assetFileNameLabel",
    "dryRunLabel",
    "validationBlockedNotice",
    "step1Title",
    "step2Title",
    "copyButton",
    "copiedButton",
    "copyFailedButton",
    "copyFailedNotice",
    "previewOriginNotice",
    "workflow_invalid_format",
    "environment_whitespace",
  ]) {
    const matches = dashboardI18n.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in type definition plus all 4 locales (ko, en, zh, ja), found ${matches.length}`,
    );
  }

  const submitI18n = read("lib/i18n/submit-wizard.ts");
  const trustedWorkflowMatches = submitI18n.match(/trustedWorkflows/g) ?? [];
  assert.ok(
    trustedWorkflowMatches.length >= 8,
    `Expected trustedWorkflows in publisherFailHelpBody across all 4 locales, found ${trustedWorkflowMatches.length} occurrences`,
  );
  for (const key of ["existingPluginOidcHint", "existingPluginOidcLink"]) {
    const matches = submitI18n.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in SubmitWizardCopy plus all 4 locales (ko, en, zh, ja), found ${matches.length}`,
    );
  }
});

test("docs/plugin-directory-api-v2.md documents ci-release manifest JSON, workflow YAML, disallowed PR events, and error codes", () => {
  const apiDoc = read("docs/plugin-directory-api-v2.md");

  assert.match(apiDoc, /"trustedWorkflows":\s*\[/);
  assert.match(apiDoc, /"environment":\s*"release"/);
  assert.match(apiDoc, /id-token:\s*write/);
  assert.match(apiDoc, /ACTIONS_ID_TOKEN_REQUEST_URL/);
  assert.match(apiDoc, /dryRun/);
  assert.match(apiDoc, /pull_request_target/);
  assert.match(apiDoc, /oidc_untrusted_context/);
  assert.match(apiDoc, /oidc_audience_invalid/);
  assert.match(apiDoc, /repository_not_claimed/);
  assert.match(apiDoc, /publisher_verification_failed/);
});
