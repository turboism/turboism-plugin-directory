#!/usr/bin/env node
/**
 * Publish contract semantic comparison and sync script.
 *
 * Compares `lib/submissions/publish-contract.json` against the authoritative
 * `Turboism/scripts/python_sdk_template/publish-contract.json` by parsed JSON
 * keys, scalar values, and array contents (ignoring whitespace and formatting),
 * while preserving explicitly allowlisted directory-local fields such as
 * `artifacts.python.cubismSidecarFallbackPath`.
 *
 * Default (offline CI) mode:
 *   node scripts/sync-publish-contract.mjs
 *   Validates the schema and structure of `lib/submissions/publish-contract.json`.
 *
 * Upstream comparison / sync mode:
 *   node scripts/sync-publish-contract.mjs --upstream /path/to/Turboism
 *   node scripts/sync-publish-contract.mjs --upstream /path/to/publish-contract.json
 *   node scripts/sync-publish-contract.mjs --upstream-ref main --upstream-repo ../Turboism
 *   node scripts/sync-publish-contract.mjs --write --upstream ../Turboism
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseSyncCliArgs,
  readUpstreamText,
  runSyncCliIfMain,
  writeTextEnsuringDir,
} from "./lib/upstream-sync-cli.mjs";

export const UPSTREAM_RELATIVE_PATH = "scripts/python_sdk_template/publish-contract.json";
export const LOCAL_RELATIVE_PATH = "lib/submissions/publish-contract.json";
export const EXPECTED_FORMAT = "turboism.plugin.publish-contract";
export const EXPECTED_SCHEMA_VERSION = 1;

/**
 * Directory-local fields intentionally owned by turboism-plugin-directory that
 * do not exist in upstream Turboism's publish-contract.json and must be
 * preserved across comparisons and `--write` syncs.
 */
export const DIRECTORY_LOCAL_FIELDS = new Set(["artifacts.python.cubismSidecarFallbackPath"]);

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value) {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/**
 * Parses and validates the top-level structure of a `publish-contract.json` file.
 *
 * @param {string} text
 * @param {string} [sourceLabel]
 * @returns {Record<string, unknown>}
 */
export function parsePublishContractJson(text, sourceLabel = "publish-contract.json") {
  if (typeof text !== "string") {
    throw new Error(`${sourceLabel}: expected string content`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${sourceLabel}: invalid JSON (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`${sourceLabel}: root document must be a JSON object`);
  }
  if (parsed.format !== EXPECTED_FORMAT) {
    throw new Error(
      `${sourceLabel}: expected format "${EXPECTED_FORMAT}", got ${JSON.stringify(parsed.format)}`,
    );
  }
  if (parsed.schemaVersion !== EXPECTED_SCHEMA_VERSION) {
    throw new Error(
      `${sourceLabel}: expected schemaVersion ${EXPECTED_SCHEMA_VERSION}, got ${JSON.stringify(parsed.schemaVersion)}`,
    );
  }
  if (!isPositiveInteger(parsed.desktopCatalogVerifierRecommendedMaxBytes)) {
    throw new Error(
      `${sourceLabel}: "desktopCatalogVerifierRecommendedMaxBytes" must be a positive integer`,
    );
  }
  if (!isPlainObject(parsed.desktopCatalogVerifierMaxBytesByChannel)) {
    throw new Error(
      `${sourceLabel}: missing or non-object "desktopCatalogVerifierMaxBytesByChannel" section`,
    );
  }
  if (!isPositiveInteger(parsed.rawChunkedUploadMaxBytes)) {
    throw new Error(`${sourceLabel}: "rawChunkedUploadMaxBytes" must be a positive integer`);
  }
  if (!isPlainObject(parsed.artifacts)) {
    throw new Error(`${sourceLabel}: missing or non-object "artifacts" section`);
  }
  for (const kind of ["java", "python"]) {
    const artifact = parsed.artifacts[kind];
    if (!isPlainObject(artifact)) {
      throw new Error(`${sourceLabel}: missing or non-object "artifacts.${kind}" section`);
    }
    if (typeof artifact.extension !== "string" || artifact.extension.trim() === "") {
      throw new Error(`${sourceLabel}: "artifacts.${kind}.extension" must be a non-empty string`);
    }
    if (typeof artifact.mediaType !== "string" || artifact.mediaType.trim() === "") {
      throw new Error(`${sourceLabel}: "artifacts.${kind}.mediaType" must be a non-empty string`);
    }
    if (typeof artifact.descriptorPath !== "string" || artifact.descriptorPath.trim() === "") {
      throw new Error(
        `${sourceLabel}: "artifacts.${kind}.descriptorPath" must be a non-empty string`,
      );
    }
    if (
      !Array.isArray(artifact.admittedSchemaVersions) ||
      artifact.admittedSchemaVersions.length === 0
    ) {
      throw new Error(
        `${sourceLabel}: "artifacts.${kind}.admittedSchemaVersions" must be a non-empty array`,
      );
    }
  }
  return parsed;
}

function compareNodes(expected, actual, keyPath, report) {
  if (Array.isArray(expected) && Array.isArray(actual)) {
    const allStrings =
      expected.every((item) => typeof item === "string") &&
      actual.every((item) => typeof item === "string");
    if (allStrings) {
      const expectedSet = new Set(expected);
      const actualSet = new Set(actual);
      const missing = [...expectedSet].filter((item) => !actualSet.has(item));
      const extra = [...actualSet].filter((item) => !expectedSet.has(item));
      if (missing.length > 0 || extra.length > 0) {
        report.listDiffs.push({ path: keyPath, missing, extra });
        if (missing.length > 0) {
          report.errors.push(
            `${keyPath}: missing ${missing.length} item(s): ${missing.join(", ")}`,
          );
        }
        if (extra.length > 0) {
          report.errors.push(`${keyPath}: extra ${extra.length} item(s): ${extra.join(", ")}`);
        }
      }
      return;
    }
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
      report.valueMismatches.push({ path: keyPath, expected, actual });
      report.errors.push(
        `${keyPath}: array mismatch (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`,
      );
    }
    return;
  }

  if (isPlainObject(expected) && isPlainObject(actual)) {
    const expectedKeys = Object.keys(expected);
    const actualKeys = Object.keys(actual);
    const expectedKeySet = new Set(expectedKeys);
    const actualKeySet = new Set(actualKeys);

    for (const key of expectedKeys) {
      const childPath = keyPath ? `${keyPath}.${key}` : key;
      if (!actualKeySet.has(key)) {
        report.missingKeys.push(childPath);
        report.errors.push(`Missing key "${childPath}" in local publish-contract.json`);
      } else {
        compareNodes(expected[key], actual[key], childPath, report);
      }
    }
    for (const key of actualKeys) {
      if (!expectedKeySet.has(key)) {
        const childPath = keyPath ? `${keyPath}.${key}` : key;
        if (DIRECTORY_LOCAL_FIELDS.has(childPath)) {
          report.preservedLocalKeys.push(childPath);
          continue;
        }
        report.extraKeys.push(childPath);
        report.errors.push(`Extra key "${childPath}" in local publish-contract.json`);
      }
    }
    return;
  }

  if (expected !== actual) {
    report.valueMismatches.push({ path: keyPath, expected, actual });
    report.errors.push(
      `${keyPath}: value mismatch (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`,
    );
  }
}

/**
 * Semantically compares upstream and local `publish-contract.json` objects while
 * allowing explicitly registered directory-local fields.
 *
 * @param {Record<string, unknown>} upstreamContract
 * @param {Record<string, unknown>} localContract
 */
export function comparePublishContract(upstreamContract, localContract) {
  const report = {
    ok: true,
    missingKeys: [],
    extraKeys: [],
    preservedLocalKeys: [],
    listDiffs: [],
    valueMismatches: [],
    errors: [],
  };

  compareNodes(upstreamContract, localContract, "", report);
  report.ok = report.errors.length === 0;
  return report;
}

/**
 * Merges upstream `publish-contract.json` with preserved directory-local fields
 * from the existing local contract.
 *
 * @param {Record<string, unknown>} upstreamContract
 * @param {Record<string, unknown>} localContract
 * @returns {Record<string, unknown>}
 */
export function mergePublishContract(upstreamContract, localContract) {
  const merged = structuredClone(upstreamContract);
  for (const dottedPath of DIRECTORY_LOCAL_FIELDS) {
    const parts = dottedPath.split(".");
    let src = localContract;
    let found = true;
    for (const part of parts) {
      if (!isPlainObject(src) || !(part in src)) {
        found = false;
        break;
      }
      src = src[part];
    }
    if (!found) continue;

    let dst = merged;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const part = parts[i];
      if (!isPlainObject(dst[part])) {
        dst[part] = {};
      }
      dst = dst[part];
    }
    dst[parts[parts.length - 1]] = structuredClone(src);
  }
  return merged;
}

/**
 * Builds a structured drift summary for JSON output and PR description rendering.
 */
export function buildPublishContractDriftSummary({
  comparison,
  upstreamSource = null,
  localSource = LOCAL_RELATIVE_PATH,
}) {
  return {
    hasDrift: !comparison.ok,
    upstreamSource,
    localSource,
    missingKeys: [...comparison.missingKeys],
    extraKeys: [...comparison.extraKeys],
    preservedLocalKeys: [...comparison.preservedLocalKeys],
    listDiffs: comparison.listDiffs.map((diff) => ({
      path: diff.path,
      missing: [...diff.missing],
      extra: [...diff.extra],
    })),
    valueMismatches: comparison.valueMismatches.map((mismatch) => ({
      path: mismatch.path,
      expected: mismatch.expected,
      actual: mismatch.actual,
    })),
    errors: [...comparison.errors],
  };
}

/**
 * Renders a Markdown summary suitable for automated draft PR descriptions.
 *
 * @param {ReturnType<typeof buildPublishContractDriftSummary>} summary
 * @returns {string}
 */
export function renderPublishContractDriftMarkdown(summary) {
  const lines = ["## Upstream Publish Contract Sync", ""];

  if (!summary.hasDrift) {
    lines.push(
      "No semantic drift detected between upstream `Turboism/scripts/python_sdk_template/publish-contract.json` and local `lib/submissions/publish-contract.json`.",
    );
    return lines.join("\n");
  }

  if (summary.upstreamSource) {
    lines.push(`Upstream source: \`${summary.upstreamSource}\``);
  }
  lines.push(`Local snapshot: \`${summary.localSource}\``);
  if (summary.preservedLocalKeys.length > 0) {
    lines.push(
      `Preserved directory-local fields: ${summary.preservedLocalKeys.map((key) => `\`${key}\``).join(", ")}`,
    );
  }
  lines.push("");

  if (summary.missingKeys.length > 0) {
    lines.push(`### Missing contract keys (${summary.missingKeys.length})`);
    for (const key of summary.missingKeys) {
      lines.push(`- \`${key}\``);
    }
    lines.push("");
  }

  if (summary.extraKeys.length > 0) {
    lines.push(`### Extra local contract keys (${summary.extraKeys.length})`);
    for (const key of summary.extraKeys) {
      lines.push(`- \`${key}\``);
    }
    lines.push("");
  }

  if (summary.listDiffs.length > 0) {
    lines.push(`### Contract list differences (${summary.listDiffs.length})`);
    for (const diff of summary.listDiffs) {
      const parts = [];
      if (diff.missing.length > 0) {
        parts.push(`missing: ${diff.missing.map((item) => `\`${item}\``).join(", ")}`);
      }
      if (diff.extra.length > 0) {
        parts.push(`extra: ${diff.extra.map((item) => `\`${item}\``).join(", ")}`);
      }
      lines.push(`- \`${diff.path}\`: ${parts.join("; ")}`);
    }
    lines.push("");
  }

  if (summary.valueMismatches.length > 0) {
    lines.push(`### Quota / field value mismatches (${summary.valueMismatches.length})`);
    for (const mismatch of summary.valueMismatches) {
      lines.push(
        `- \`${mismatch.path}\`: expected \`${JSON.stringify(mismatch.expected)}\`, local \`${JSON.stringify(mismatch.actual)}\``,
      );
    }
    lines.push("");
  }

  lines.push("### Maintainer review checklist");
  lines.push(
    "- [ ] Review quota and schema changes in `lib/submissions/publish-contract.json` (directory-local fields such as `artifacts.python.cubismSidecarFallbackPath` are preserved automatically)",
  );
  lines.push(
    "- [ ] Update `docs/submission-security-gate.md`, `docs/plugin-directory-api-v2.md`, and tests (`tests/submissions/python-plugin-zip.test.mjs`, `tests/docs-contract-parity.test.mjs`) if limits changed",
  );
  lines.push(
    "- [ ] Run `npm run format`, `npm run check:publish-contract`, and `npm run release:check`",
  );
  lines.push("- [ ] Mark this draft PR ready for review and merge");

  return lines.join("\n");
}

const CLI_HELP_LINES = [
  "Usage: node scripts/sync-publish-contract.mjs [options]",
  "",
  "Options:",
  "  --check                       Validate local publish contract (and compare with upstream if given)",
  "  --write                       Sync local publish-contract.json from upstream (preserving directory-local fields)",
  "  --upstream <path>             Path to Turboism repo or publish-contract.json",
  "  --upstream-ref <git-ref>      Git ref in upstream Turboism repo",
  "  --upstream-repo <path>        Upstream Turboism repo directory (default: ../Turboism)",
  "  --local <path>                Override local lib/submissions/publish-contract.json path",
  "  --summary-json <path>         Write structured JSON drift summary to path",
  "  --summary-md <path>           Write Markdown PR drift summary to path",
];

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..");
  const opts = parseSyncCliArgs(process.argv.slice(2), {
    extraValueFlags: {
      "--local": "localPath",
    },
    helpLines: CLI_HELP_LINES,
  });
  const localPath = path.resolve(opts.localPath || path.join(repoRoot, LOCAL_RELATIVE_PATH));

  const localBefore = parsePublishContractJson(readFileSync(localPath, "utf8"), localPath);
  const upstream = readUpstreamText({
    ...opts,
    upstreamRelativePath: UPSTREAM_RELATIVE_PATH,
    missingFileLabel: "publish-contract.json",
  });
  const upstreamContract = upstream
    ? parsePublishContractJson(upstream.text, upstream.label)
    : null;

  if (!upstreamContract) {
    if (opts.write) {
      throw new Error("--write requires --upstream <path> or --upstream-ref <git-ref>");
    }
    const artifactKinds = Object.keys(localBefore.artifacts).length;
    console.log(
      `OK: ${LOCAL_RELATIVE_PATH} validated (${artifactKinds} artifact contracts, schemaVersion=${localBefore.schemaVersion}).`,
    );
    return;
  }

  const beforeComparison = comparePublishContract(upstreamContract, localBefore);
  const summary = buildPublishContractDriftSummary({
    comparison: beforeComparison,
    upstreamSource: upstream.label,
    localSource: LOCAL_RELATIVE_PATH,
  });

  if (opts.write && !beforeComparison.ok) {
    const merged = mergePublishContract(upstreamContract, localBefore);
    writeFileSync(localPath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
    console.log(`Updated ${localPath} from ${upstream.label}.`);
  }

  if (opts.summaryJsonPath) {
    writeTextEnsuringDir(opts.summaryJsonPath, `${JSON.stringify(summary, null, 2)}\n`);
  }
  if (opts.summaryMdPath) {
    writeTextEnsuringDir(opts.summaryMdPath, `${renderPublishContractDriftMarkdown(summary)}\n`);
  }

  const finalLocal = opts.write
    ? parsePublishContractJson(readFileSync(localPath, "utf8"), localPath)
    : localBefore;
  const finalComparison = comparePublishContract(upstreamContract, finalLocal);

  if (!finalComparison.ok) {
    console.error("Publish contract drift detected:");
    for (const error of finalComparison.errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }

  const artifactKinds = Object.keys(finalLocal.artifacts).length;
  console.log(
    `OK: ${LOCAL_RELATIVE_PATH} is semantically aligned with ${upstream.label} (${artifactKinds} artifact contracts).`,
  );
}

runSyncCliIfMain({
  metaUrl: import.meta.url,
  scriptName: "sync-publish-contract",
  main,
});
