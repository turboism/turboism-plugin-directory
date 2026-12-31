#!/usr/bin/env node
/**
 * Python AST security rules semantic comparison and sync script.
 *
 * Compares `lib/submissions/python-ast-rules.json` against the authoritative
 * `Turboism/scripts/python_sdk_template/python-ast-rules.json` by parsed JSON
 * keys, scalar values, and string-array sets (ignoring whitespace, indentation,
 * and single-line vs multi-line array formatting).
 *
 * Default (offline CI) mode:
 *   node scripts/sync-python-ast-rules.mjs
 *   Validates the schema and structure of `lib/submissions/python-ast-rules.json`.
 *
 * Upstream comparison / sync mode:
 *   node scripts/sync-python-ast-rules.mjs --upstream /path/to/Turboism
 *   node scripts/sync-python-ast-rules.mjs --upstream /path/to/python-ast-rules.json
 *   node scripts/sync-python-ast-rules.mjs --upstream-ref main --upstream-repo ../Turboism
 *   node scripts/sync-python-ast-rules.mjs --write --upstream ../Turboism
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const UPSTREAM_RELATIVE_PATH = "scripts/python_sdk_template/python-ast-rules.json";
export const LOCAL_RELATIVE_PATH = "lib/submissions/python-ast-rules.json";
export const SCANNER_RELATIVE_PATH = "lib/submissions/python-ast-scan.mjs";
export const EXPECTED_FORMAT = "turboism.python.ast-rules";
export const EXPECTED_SCHEMA_VERSION = 1;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses and validates the top-level structure of a `python-ast-rules.json` file.
 *
 * @param {string} text
 * @param {string} [sourceLabel]
 * @returns {Record<string, unknown>}
 */
export function parsePythonAstRulesJson(text, sourceLabel = "python-ast-rules.json") {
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
  for (const section of ["quotas", "capabilities", "rules"]) {
    if (!isPlainObject(parsed[section])) {
      throw new Error(`${sourceLabel}: missing or non-object "${section}" section`);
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
        report.errors.push(`Missing key "${childPath}" in local python-ast-rules.json`);
      } else {
        compareNodes(expected[key], actual[key], childPath, report);
      }
    }
    for (const key of actualKeys) {
      if (!expectedKeySet.has(key)) {
        const childPath = keyPath ? `${keyPath}.${key}` : key;
        report.extraKeys.push(childPath);
        report.errors.push(`Extra key "${childPath}" in local python-ast-rules.json`);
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
 * Semantically compares upstream and local `python-ast-rules.json` objects across
 * `format`, `schemaVersion`, `quotas`, `capabilities`, and `rules`.
 *
 * @param {Record<string, unknown>} upstreamRules
 * @param {Record<string, unknown>} localRules
 */
export function comparePythonAstRules(upstreamRules, localRules) {
  const report = {
    ok: true,
    missingKeys: [],
    extraKeys: [],
    listDiffs: [],
    valueMismatches: [],
    errors: [],
  };

  for (const topKey of ["format", "schemaVersion", "quotas", "capabilities", "rules"]) {
    compareNodes(upstreamRules[topKey], localRules[topKey], topKey, report);
  }

  report.ok = report.errors.length === 0;
  return report;
}

/**
 * Builds a structured drift summary for JSON output and PR description rendering.
 */
export function buildPythonAstRulesDriftSummary({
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
 * @param {ReturnType<typeof buildPythonAstRulesDriftSummary>} summary
 * @returns {string}
 */
export function renderPythonAstRulesDriftMarkdown(summary) {
  const lines = ["## Upstream Python AST Rules Sync", ""];

  if (!summary.hasDrift) {
    lines.push(
      "No semantic drift detected between upstream `Turboism/scripts/python_sdk_template/python-ast-rules.json` and local `lib/submissions/python-ast-rules.json`.",
    );
    return lines.join("\n");
  }

  if (summary.upstreamSource) {
    lines.push(`Upstream source: \`${summary.upstreamSource}\``);
  }
  lines.push(`Local snapshot: \`${summary.localSource}\``);
  lines.push("");

  if (summary.missingKeys.length > 0) {
    lines.push(`### Missing rule keys (${summary.missingKeys.length})`);
    for (const key of summary.missingKeys) {
      lines.push(`- \`${key}\``);
    }
    lines.push("");
  }

  if (summary.extraKeys.length > 0) {
    lines.push(`### Extra local rule keys (${summary.extraKeys.length})`);
    for (const key of summary.extraKeys) {
      lines.push(`- \`${key}\``);
    }
    lines.push("");
  }

  if (summary.listDiffs.length > 0) {
    lines.push(`### Rule entry differences (${summary.listDiffs.length})`);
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
    lines.push(`### Scalar / quota value mismatches (${summary.valueMismatches.length})`);
    for (const mismatch of summary.valueMismatches) {
      lines.push(
        `- \`${mismatch.path}\`: expected \`${JSON.stringify(mismatch.expected)}\`, local \`${JSON.stringify(mismatch.actual)}\``,
      );
    }
    lines.push("");
  }

  lines.push("### Maintainer review checklist");
  lines.push(
    "- [ ] Verify whether new or modified rule keys require scanner updates in `lib/submissions/python-ast-scan.mjs`",
  );
  lines.push(
    "- [ ] Add or update regression tests in `tests/submissions/python-ast-scan.test.mjs` and `tests/submissions/auto-merge-gate.test.mjs`",
  );
  lines.push("- [ ] Run `npm run format`, `npm run check:ast-rules`, and `npm run release:check`");
  lines.push("- [ ] Mark this draft PR ready for review and merge");

  return lines.join("\n");
}

/**
 * Verifies that every `rules.*` key declared in `python-ast-rules.json` is
 * actively consumed by `lib/submissions/python-ast-scan.mjs`.
 *
 * @param {Record<string, unknown>} rulesDoc
 * @param {string} scannerSource
 */
export function verifyScannerRuleKeyConsumption(rulesDoc, scannerSource) {
  const rules = rulesDoc?.rules;
  if (!isPlainObject(rules)) {
    throw new Error("Invalid python-ast-rules.json: missing rules object");
  }
  const unconsumedKeys = [];
  for (const [key, value] of Object.entries(rules)) {
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = Array.isArray(value)
      ? new RegExp(`requireRuleStringSet\\(\\s*["']${escapedKey}["']\\s*\\)`)
      : new RegExp(`PYTHON_AST_RULE_SETS\\.${escapedKey}\\b`);
    if (!pattern.test(scannerSource)) {
      unconsumedKeys.push(`rules.${key}`);
    }
  }
  return {
    ok: unconsumedKeys.length === 0,
    unconsumedKeys,
  };
}

function writeTextEnsuringDir(filePath, content) {
  const resolved = path.resolve(filePath);
  mkdirSync(path.dirname(resolved), { recursive: true });
  writeFileSync(resolved, content, "utf8");
}

function readUpstreamText({ upstreamPath, upstreamRef, upstreamRepo }) {
  if (upstreamRef) {
    const repoDir = path.resolve(upstreamRepo || "../Turboism");
    return {
      label: `${repoDir}@${upstreamRef}:${UPSTREAM_RELATIVE_PATH}`,
      text: execFileSync(
        "git",
        ["-C", repoDir, "show", `${upstreamRef}:${UPSTREAM_RELATIVE_PATH}`],
        {
          encoding: "utf8",
        },
      ),
    };
  }
  if (!upstreamPath) return null;
  const resolved = path.resolve(upstreamPath);
  if (!existsSync(resolved)) {
    throw new Error(`Upstream path does not exist: ${resolved}`);
  }
  const filePath = statSync(resolved).isDirectory()
    ? path.join(resolved, UPSTREAM_RELATIVE_PATH)
    : resolved;
  if (!existsSync(filePath)) {
    throw new Error(`Upstream python-ast-rules.json not found at: ${filePath}`);
  }
  return {
    label: filePath,
    text: readFileSync(filePath, "utf8"),
  };
}

function parseCliArgs(argv) {
  const opts = {
    write: false,
    upstreamPath: null,
    upstreamRef: null,
    upstreamRepo: null,
    localPath: null,
    summaryJsonPath: null,
    summaryMdPath: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      opts.write = false;
    } else if (arg === "--write") {
      opts.write = true;
    } else if (arg === "--upstream" && argv[i + 1]) {
      opts.upstreamPath = argv[++i];
    } else if (arg === "--upstream-ref" && argv[i + 1]) {
      opts.upstreamRef = argv[++i];
    } else if (arg === "--upstream-repo" && argv[i + 1]) {
      opts.upstreamRepo = argv[++i];
    } else if (arg === "--local" && argv[i + 1]) {
      opts.localPath = argv[++i];
    } else if (arg === "--summary-json" && argv[i + 1]) {
      opts.summaryJsonPath = argv[++i];
    } else if (arg === "--summary-md" && argv[i + 1]) {
      opts.summaryMdPath = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: node scripts/sync-python-ast-rules.mjs [options]",
          "",
          "Options:",
          "  --check                       Validate local rules (and compare with upstream if given)",
          "  --write                       Sync local python-ast-rules.json from upstream",
          "  --upstream <path>             Path to Turboism repo or python-ast-rules.json",
          "  --upstream-ref <git-ref>      Git ref in upstream Turboism repo",
          "  --upstream-repo <path>        Upstream Turboism repo directory (default: ../Turboism)",
          "  --local <path>                Override local lib/submissions/python-ast-rules.json path",
          "  --summary-json <path>         Write structured JSON drift summary to path",
          "  --summary-md <path>           Write Markdown PR drift summary to path",
        ].join("\n"),
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..");
  const opts = parseCliArgs(process.argv.slice(2));
  const localPath = path.resolve(opts.localPath || path.join(repoRoot, LOCAL_RELATIVE_PATH));

  const localBeforeRules = parsePythonAstRulesJson(readFileSync(localPath, "utf8"), localPath);
  const upstream = readUpstreamText(opts);
  const upstreamRules = upstream ? parsePythonAstRulesJson(upstream.text, upstream.label) : null;

  if (!upstreamRules) {
    if (opts.write) {
      throw new Error("--write requires --upstream <path> or --upstream-ref <git-ref>");
    }
    if (!opts.localPath) {
      const scannerPath = path.join(repoRoot, SCANNER_RELATIVE_PATH);
      const scannerSource = readFileSync(scannerPath, "utf8");
      const consumption = verifyScannerRuleKeyConsumption(localBeforeRules, scannerSource);
      if (!consumption.ok) {
        console.error(
          `Unconsumed python-ast-rules.json keys in ${SCANNER_RELATIVE_PATH}: ${consumption.unconsumedKeys.join(", ")}`,
        );
        process.exit(1);
      }
    }
    const ruleCount = Object.keys(localBeforeRules.rules).length;
    console.log(
      `OK: ${LOCAL_RELATIVE_PATH} validated (${ruleCount} rule entries, schemaVersion=${localBeforeRules.schemaVersion}).`,
    );
    return;
  }

  const beforeComparison = comparePythonAstRules(upstreamRules, localBeforeRules);
  const summary = buildPythonAstRulesDriftSummary({
    comparison: beforeComparison,
    upstreamSource: upstream.label,
    localSource: LOCAL_RELATIVE_PATH,
  });

  if (opts.write && !beforeComparison.ok) {
    writeFileSync(localPath, `${JSON.stringify(upstreamRules, null, 2)}\n`, "utf8");
    console.log(`Updated ${localPath} from ${upstream.label}.`);
  }

  if (opts.summaryJsonPath) {
    writeTextEnsuringDir(opts.summaryJsonPath, `${JSON.stringify(summary, null, 2)}\n`);
  }
  if (opts.summaryMdPath) {
    writeTextEnsuringDir(opts.summaryMdPath, `${renderPythonAstRulesDriftMarkdown(summary)}\n`);
  }

  const finalLocalRules = opts.write
    ? parsePythonAstRulesJson(readFileSync(localPath, "utf8"), localPath)
    : localBeforeRules;
  const finalComparison = comparePythonAstRules(upstreamRules, finalLocalRules);

  if (!finalComparison.ok) {
    console.error("Python AST rules drift detected:");
    for (const error of finalComparison.errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }

  const ruleCount = Object.keys(finalLocalRules.rules).length;
  console.log(
    `OK: ${LOCAL_RELATIVE_PATH} is semantically aligned with ${upstream.label} (${ruleCount} rule entries).`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(
      `sync-python-ast-rules failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
