// Pure client-safe validation and template generation for GitHub Actions OIDC
// headless releases (`POST /api/submissions/ci-release`) and `.github/turboism-publishers.json`.
// Validation rules intentionally mirror `lib/submissions/ownership.mjs` without Node-only imports.

export const DEFAULT_OIDC_WORKFLOW_PATH = ".github/workflows/turboism-release.yml";
export const DEFAULT_OIDC_PUBLIC_ORIGIN = "https://turboism.dev";
export const MAX_WORKFLOW_PATH_LENGTH = 200;
export const MAX_ENVIRONMENT_NAME_LENGTH = 100;
export const MAX_ASSET_FILE_NAME_LENGTH = 200;

const RE_WORKFLOW_PATH = /^\.github\/workflows\/[A-Za-z0-9._-]+\.(?:ya?ml)$/;
const RE_GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;
const RE_CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const RE_SAFE_YAML_SCALAR = /^[A-Za-z0-9._:/-]+$/;
const RE_YAML_RESERVED_SCALAR = /^(?:true|false|yes|no|on|off|null|~|---|\.\.\.)$/i;
const RE_YAML_NUMERIC_SCALAR = /^[+-]?(?:0x[0-9a-f]+|0o[0-7]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i;

/**
 * Validates a workflow path strictly matching `lib/submissions/ownership.mjs`.
 * @param {string} rawWorkflow
 * @returns {{ ok: true, value: string } | { ok: false, code: "workflow_required" | "workflow_traversal" | "workflow_too_long" | "workflow_invalid_format" }}
 */
export function validateOidcWorkflowPath(rawWorkflow) {
  if (typeof rawWorkflow !== "string" || rawWorkflow.length === 0) {
    return { ok: false, code: "workflow_required" };
  }
  if (rawWorkflow.includes("..")) {
    return { ok: false, code: "workflow_traversal" };
  }
  if (rawWorkflow.length > MAX_WORKFLOW_PATH_LENGTH) {
    return { ok: false, code: "workflow_too_long" };
  }
  if (!RE_WORKFLOW_PATH.test(rawWorkflow)) {
    return { ok: false, code: "workflow_invalid_format" };
  }
  return { ok: true, value: rawWorkflow };
}

/**
 * Validates an optional GitHub Deployment Environment name matching `lib/submissions/ownership.mjs`.
 * Empty string means no environment restriction.
 * @param {string} rawEnvironment
 * @returns {{ ok: true, value: string | null } | { ok: false, code: "environment_whitespace" | "environment_too_long" | "environment_control_chars" }}
 */
export function validateOidcEnvironment(rawEnvironment) {
  if (typeof rawEnvironment !== "string" || rawEnvironment.length === 0) {
    return { ok: true, value: null };
  }
  if (rawEnvironment.trim() !== rawEnvironment) {
    return { ok: false, code: "environment_whitespace" };
  }
  if (rawEnvironment.length > MAX_ENVIRONMENT_NAME_LENGTH) {
    return { ok: false, code: "environment_too_long" };
  }
  if (RE_CONTROL_CHARS.test(rawEnvironment)) {
    return { ok: false, code: "environment_control_chars" };
  }
  return { ok: true, value: rawEnvironment };
}

/**
 * Validates an optional release asset file name for the `ci-release` JSON payload.
 * Empty string means auto-select the eligible `.jar` / `.zip` asset on the GitHub Release.
 * @param {string} rawAssetFileName
 * @returns {{ ok: true, value: string | null } | { ok: false, code: "asset_whitespace" | "asset_too_long" | "asset_invalid_chars" }}
 */
export function validateOidcAssetFileName(rawAssetFileName) {
  if (typeof rawAssetFileName !== "string" || rawAssetFileName.length === 0) {
    return { ok: true, value: null };
  }
  if (rawAssetFileName.trim() !== rawAssetFileName) {
    return { ok: false, code: "asset_whitespace" };
  }
  if (rawAssetFileName.length > MAX_ASSET_FILE_NAME_LENGTH) {
    return { ok: false, code: "asset_too_long" };
  }
  if (
    RE_CONTROL_CHARS.test(rawAssetFileName) ||
    rawAssetFileName.includes("/") ||
    rawAssetFileName.includes("\\")
  ) {
    return { ok: false, code: "asset_invalid_chars" };
  }
  return { ok: true, value: rawAssetFileName };
}

/**
 * Validates all OIDC setup form inputs together.
 * @param {{ workflowPath: string, environment?: string, assetFileName?: string }} input
 */
export function validateOidcSetupInputs(input) {
  const workflowResult = validateOidcWorkflowPath(input.workflowPath);
  const environmentResult = validateOidcEnvironment(input.environment ?? "");
  const assetResult = validateOidcAssetFileName(input.assetFileName ?? "");

  /** @type {{ workflowPath?: string, environment?: string, assetFileName?: string }} */
  const errors = {};
  if (!workflowResult.ok) errors.workflowPath = workflowResult.code;
  if (!environmentResult.ok) errors.environment = environmentResult.code;
  if (!assetResult.ok) errors.assetFileName = assetResult.code;

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    values: {
      workflowPath: workflowResult.ok ? workflowResult.value : "",
      environment: environmentResult.ok ? environmentResult.value : null,
      assetFileName: assetResult.ok ? assetResult.value : null,
    },
    errors,
  };
}

/**
 * Formats a scalar string safely for YAML values.
 * Values containing `: `, leading/trailing `:`, leading `-`, YAML reserved/numeric literals,
 * or non-safe characters are JSON-quoted to guarantee valid YAML output.
 * @param {string} value
 * @returns {string}
 */
export function formatYamlScalar(value) {
  if (
    RE_SAFE_YAML_SCALAR.test(value) &&
    !value.includes(": ") &&
    !value.endsWith(":") &&
    !value.startsWith(":") &&
    !value.startsWith("-") &&
    !RE_YAML_RESERVED_SCALAR.test(value) &&
    !RE_YAML_NUMERIC_SCALAR.test(value)
  ) {
    return value;
  }
  return JSON.stringify(value);
}

/**
 * Generates a strict `.github/turboism-publishers.json` snippet compatible with
 * `parsePublishersManifest` in `lib/submissions/ownership.mjs`.
 * @param {{ workflowPath: string, environment?: string | null, publisherLogin?: string | null }} options
 * @returns {string}
 */
export function generatePublishersManifestSnippet({
  workflowPath,
  environment = null,
  publisherLogin = null,
}) {
  const normalizedLogin =
    typeof publisherLogin === "string" && RE_GITHUB_LOGIN.test(publisherLogin.trim())
      ? publisherLogin.trim()
      : "your-github-login";

  const trustedWorkflowEntry =
    typeof environment === "string" && environment.length > 0
      ? { workflow: workflowPath, environment }
      : workflowPath;

  const manifest = {
    publishers: [normalizedLogin],
    trustedWorkflows: [trustedWorkflowEntry],
  };

  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/**
 * Generates a complete GitHub Actions workflow YAML that requests an OIDC JWT
 * with the deployment origin audience and calls `POST /api/submissions/ci-release`.
 * @param {{ ownerRepo: string, origin: string, endpointUrl: string, environment?: string | null, assetFileName?: string | null, dryRun?: boolean }} options
 * @returns {string}
 */
export function generateGitHubActionsWorkflowYaml({
  ownerRepo,
  origin,
  endpointUrl,
  environment = null,
  assetFileName = null,
  dryRun = false,
}) {
  const cleanOrigin = origin.replace(/\/+$/, "") || DEFAULT_OIDC_PUBLIC_ORIGIN;
  const hasEnvironment = typeof environment === "string" && environment.length > 0;
  const hasAssetFileName = typeof assetFileName === "string" && assetFileName.length > 0;
  const isDryRun = dryRun === true;

  const lines = [
    "name: Publish to Turboism Plugin Directory",
    "",
    "on:",
    "  release:",
    "    types: [published]",
    "",
    "permissions:",
    "  contents: read",
    "  id-token: write",
    "",
    "jobs:",
    "  publish-to-directory:",
    "    runs-on: ubuntu-latest",
  ];

  if (hasEnvironment) {
    lines.push(`    environment: ${formatYamlScalar(environment)}`);
  }

  lines.push(
    "    steps:",
    "      - name: Submit release via GitHub Actions OIDC",
    "        env:",
    `          OIDC_AUDIENCE: ${formatYamlScalar(cleanOrigin)}`,
    `          CI_RELEASE_URL: ${formatYamlScalar(endpointUrl)}`,
    `          PLUGIN_REPOSITORY: ${formatYamlScalar(ownerRepo)}`,
    "          RELEASE_TAG: ${{ github.event.release.tag_name }}",
  );

  if (hasAssetFileName) {
    lines.push(`          ASSET_FILE_NAME: ${formatYamlScalar(assetFileName)}`);
  }

  lines.push(
    "        run: |",
    "          set -euo pipefail",
    '          ENCODED_AUDIENCE="$(jq -rn --arg v "${OIDC_AUDIENCE}" \'$v | @uri\')"',
    '          OIDC_TOKEN="$(',
    "            curl --fail --silent --show-error \\",
    '              -H "Authorization: bearer ${ACTIONS_ID_TOKEN_REQUEST_TOKEN}" \\',
    '              "${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${ENCODED_AUDIENCE}" \\',
    "            | jq -er '.value'",
    '          )"',
  );

  const jqArgs = [
    '          PAYLOAD="$(',
    "            jq -n \\",
    '              --arg repository "${PLUGIN_REPOSITORY}" \\',
    '              --arg tag "${RELEASE_TAG}" \\',
  ];
  const jqFields = ["repository: $repository", "tag: $tag"];

  if (hasAssetFileName) {
    jqArgs.push('              --arg assetFileName "${ASSET_FILE_NAME}" \\');
    jqFields.push("assetFileName: $assetFileName");
  }
  if (isDryRun) {
    jqArgs.push("              --argjson dryRun true \\");
    jqFields.push("dryRun: $dryRun");
  }

  jqArgs.push(`              '{${jqFields.join(", ")}}'`);
  jqArgs.push('          )"');

  lines.push(...jqArgs);
  lines.push(
    "          curl --fail-with-body --silent --show-error \\",
    '            -X POST "${CI_RELEASE_URL}" \\',
    '            -H "Authorization: Bearer ${OIDC_TOKEN}" \\',
    '            -H "Content-Type: application/json" \\',
    '            -d "${PAYLOAD}"',
    "",
  );

  return lines.join("\n");
}
