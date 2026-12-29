#!/usr/bin/env node
/**
 * Publish contract canonical SHA-256 verification and upstream sync script.
 *
 * Compares `lib/submissions/publish-contract.json` and `lib/submissions/publish-contract.sha256`
 * against the authoritative `Turboism/scripts/python_sdk_template/publish-contract.json`
 * using canonical JSON (sorted object keys, no extraneous whitespace, UTF-8) SHA-256 digests,
 * matching `Turboism/scripts/check_publish_contract_sync.py`.
 *
 * Default (offline CI) mode:
 *   node scripts/sync-publish-contract.mjs
 *   Validates the schema of `lib/submissions/publish-contract.json` and verifies
 *   `lib/submissions/publish-contract.sha256` matches its canonical JSON SHA-256 digest.
 *
 * Upstream comparison / sync mode:
 *   node scripts/sync-publish-contract.mjs --upstream /path/to/Turboism
 *   node scripts/sync-publish-contract.mjs --upstream /path/to/publish-contract.json
 *   node scripts/sync-publish-contract.mjs --upstream-ref main --upstream-repo ../Turboism
 *   node scripts/sync-publish-contract.mjs --write --upstream ../Turboism
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const UPSTREAM_CONTRACT_RELATIVE_PATH = "scripts/python_sdk_template/publish-contract.json";
export const UPSTREAM_LOCK_RELATIVE_PATH = "scripts/python_sdk_template/publish-contract.sha256";
export const LOCAL_CONTRACT_RELATIVE_PATH = "lib/submissions/publish-contract.json";
export const LOCAL_LOCK_RELATIVE_PATH = "lib/submissions/publish-contract.sha256";
export const EXPECTED_FORMAT = "turboism.plugin.publish-contract";
export const EXPECTED_SCHEMA_VERSION = 1;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveInteger(value) {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function canonicalizeJsonValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  if (isPlainObject(value)) {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalizeJsonValue(value[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Returns deterministic, formatting-independent UTF-8 JSON bytes matching Python's
 * `json.dumps(doc, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")`.
 *
 * @param {unknown} doc
 * @returns {Buffer}
 */
export function canonicalJsonBytes(doc) {
  return Buffer.from(JSON.stringify(canonicalizeJsonValue(doc)), "utf8");
}

/**
 * Computes the canonical-JSON SHA-256 hex digest for `publish-contract.json`.
 *
 * @param {unknown} doc
 * @returns {string}
 */
export function canonicalContractSha256(doc) {
  return createHash("sha256").update(canonicalJsonBytes(doc)).digest("hex");
}

/**
 * Validates required fields and invariants of `publish-contract.json`, matching
 * `Turboism/scripts/check_publish_contract_sync.py:validate_contract_doc`.
 *
 * @param {unknown} doc
 * @param {string} [label]
 * @returns {string[]}
 */
export function validatePublishContractDoc(doc, label = "publish-contract.json") {
  const errors = [];
  if (!isPlainObject(doc)) {
    return [`${label}: root must be a JSON object`];
  }
  if (doc.format !== EXPECTED_FORMAT) {
    errors.push(`${label}: format must be '${EXPECTED_FORMAT}'`);
  }
  if (doc.schemaVersion !== EXPECTED_SCHEMA_VERSION) {
    errors.push(`${label}: schemaVersion must be ${EXPECTED_SCHEMA_VERSION}`);
  }

  const artifacts = doc.artifacts;
  if (!isPlainObject(artifacts)) {
    return [...errors, `${label}: missing artifacts object`];
  }
  const javaCfg = artifacts.java;
  const pythonCfg = artifacts.python;
  if (!isPlainObject(javaCfg)) {
    errors.push(`${label}: missing artifacts.java object`);
  }
  if (!isPlainObject(pythonCfg)) {
    return [...errors, `${label}: missing artifacts.python object`];
  }

  if ("cubismSidecarFallbackPath" in pythonCfg) {
    errors.push(`${label}: artifacts.python must not define deprecated cubismSidecarFallbackPath`);
  }

  for (const key of [
    "maxPermissions",
    "maxCubismVersions",
    "maxDescriptorBytes",
    "maxCompressedBytes",
  ]) {
    if (!isPositiveInteger(pythonCfg[key])) {
      errors.push(`${label}: artifacts.python.${key} must be a positive integer`);
    }
  }

  const byChannel = doc.desktopCatalogVerifierMaxCubismVersionsByChannel;
  if (!isPlainObject(byChannel)) {
    errors.push(`${label}: missing desktopCatalogVerifierMaxCubismVersionsByChannel object`);
  } else {
    for (const channel of ["stable", "beta"]) {
      const entry = byChannel[channel];
      if (!isPlainObject(entry)) {
        errors.push(
          `${label}: desktopCatalogVerifierMaxCubismVersionsByChannel.${channel} missing`,
        );
        continue;
      }
      const cap = entry.maxCubismVersions;
      if (!isPositiveInteger(cap)) {
        errors.push(
          `${label}: desktopCatalogVerifierMaxCubismVersionsByChannel.${channel}.maxCubismVersions must be a positive integer`,
        );
      } else if (
        isPositiveInteger(pythonCfg.maxCubismVersions) &&
        cap > pythonCfg.maxCubismVersions
      ) {
        errors.push(
          `${label}: channel '${channel}' maxCubismVersions (${cap}) exceeds artifacts.python.maxCubismVersions (${pythonCfg.maxCubismVersions})`,
        );
      }
    }
  }

  return errors;
}

/**
 * Parses and validates a `publish-contract.json` document string.
 *
 * @param {string} text
 * @param {string} [sourceLabel]
 * @returns {Record<string, unknown>}
 */
export function parseAndValidatePublishContract(text, sourceLabel = "publish-contract.json") {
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
  const errors = validatePublishContractDoc(parsed, sourceLabel);
  if (errors.length > 0) {
    throw new Error(errors.join("; "));
  }
  return parsed;
}

function compareNodes(expected, actual, keyPath, report) {
  if (Array.isArray(expected) && Array.isArray(actual)) {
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
 * Compares upstream and local `publish-contract.json` documents and optional lockfiles.
 *
 * @param {Record<string, unknown>} upstreamDoc
 * @param {Record<string, unknown>} localDoc
 * @param {{ localLockSha?: string | null, upstreamLockSha?: string | null }} [options]
 */
export function comparePublishContracts(upstreamDoc, localDoc, options = {}) {
  const upstreamSha = canonicalContractSha256(upstreamDoc);
  const localSha = canonicalContractSha256(localDoc);
  const localLockSha =
    typeof options.localLockSha === "string" ? options.localLockSha.trim() : null;
  const upstreamLockSha =
    typeof options.upstreamLockSha === "string" ? options.upstreamLockSha.trim() : null;

  const report = {
    ok: true,
    upstreamSha,
    localSha,
    localLockSha,
    upstreamLockSha,
    missingKeys: [],
    extraKeys: [],
    valueMismatches: [],
    lockfileMismatch: false,
    errors: [],
  };

  if (upstreamLockSha !== null && upstreamLockSha !== upstreamSha) {
    report.errors.push(
      `Upstream publish-contract.sha256 (${upstreamLockSha}) does not match upstream publish-contract.json (${upstreamSha})`,
    );
  }

  compareNodes(upstreamDoc, localDoc, "", report);

  if (localLockSha === null) {
    report.lockfileMismatch = true;
    report.errors.push(
      `Local lockfile ${LOCAL_LOCK_RELATIVE_PATH} is missing (expected ${upstreamSha})`,
    );
  } else if (localLockSha !== upstreamSha) {
    report.lockfileMismatch = true;
    report.errors.push(
      `Local lockfile ${LOCAL_LOCK_RELATIVE_PATH} mismatch: recorded ${JSON.stringify(localLockSha)} != expected ${JSON.stringify(upstreamSha)}`,
    );
  }

  report.ok = report.errors.length === 0 && upstreamSha === localSha;
  return report;
}

/**
 * Builds a structured drift summary for JSON output and PR/issue description rendering.
 */
export function buildPublishContractDriftSummary({
  comparison,
  upstreamSource = null,
  localSource = LOCAL_CONTRACT_RELATIVE_PATH,
  localLockSource = LOCAL_LOCK_RELATIVE_PATH,
}) {
  return {
    hasDrift: !comparison.ok,
    upstreamSource,
    localSource,
    localLockSource,
    upstreamSha: comparison.upstreamSha,
    localSha: comparison.localSha,
    localLockSha: comparison.localLockSha,
    lockfileMismatch: comparison.lockfileMismatch,
    missingKeys: [...comparison.missingKeys],
    extraKeys: [...comparison.extraKeys],
    valueMismatches: comparison.valueMismatches.map((mismatch) => ({
      path: mismatch.path,
      expected: mismatch.expected,
      actual: mismatch.actual,
    })),
    errors: [...comparison.errors],
  };
}

/**
 * Renders a Markdown summary suitable for automated draft PR and fallback issue descriptions.
 *
 * @param {ReturnType<typeof buildPublishContractDriftSummary>} summary
 * @returns {string}
 */
export function renderPublishContractDriftMarkdown(summary) {
  const lines = ["## Upstream Publish Contract Sync", ""];

  if (!summary.hasDrift) {
    lines.push(
      `No drift detected between upstream \`Turboism/${UPSTREAM_CONTRACT_RELATIVE_PATH}\` and local \`${summary.localSource}\` (sha256: \`${summary.upstreamSha}\`).`,
    );
    return lines.join("\n");
  }

  if (summary.upstreamSource) {
    lines.push(`- Upstream source: \`${summary.upstreamSource}\``);
  }
  lines.push(`- Local contract: \`${summary.localSource}\``);
  lines.push(`- Local lockfile: \`${summary.localLockSource}\``);
  lines.push(`- Upstream canonical SHA-256: \`${summary.upstreamSha}\``);
  lines.push(`- Local canonical SHA-256: \`${summary.localSha}\``);
  lines.push(
    `- Local lockfile SHA-256: ${summary.localLockSha ? `\`${summary.localLockSha}\`` : "_missing_"}`,
  );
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

  if (summary.valueMismatches.length > 0) {
    lines.push(`### Contract value mismatches (${summary.valueMismatches.length})`);
    for (const mismatch of summary.valueMismatches) {
      lines.push(
        `- \`${mismatch.path}\`: upstream \`${JSON.stringify(mismatch.expected)}\`, local \`${JSON.stringify(mismatch.actual)}\``,
      );
    }
    lines.push("");
  }

  lines.push("### Maintainer review checklist");
  lines.push(
    "- [ ] Verify whether updated contract limits or fields require changes in `lib/catalog-v2/python-manifest.mjs`, `lib/catalog-v2/catalog.mjs`, `lib/submissions/preflight.mjs`, or `docs/openapi/plugin-directory-v2.openapi.json`",
  );
  lines.push(
    "- [ ] Add or update regression tests in `tests/submissions/python-plugin-zip.test.mjs` and `tests/catalog-v2/openapi.test.mjs`",
  );
  lines.push(
    "- [ ] Run `npm run format`, `npm run check:publish-contract`, and `npm run release:check`",
  );
  lines.push("- [ ] Mark this draft PR ready for review and merge");

  return lines.join("\n");
}

function writeTextEnsuringDir(filePath, content) {
  const resolved = path.resolve(filePath);
  mkdirSync(path.dirname(resolved), { recursive: true });
  writeFileSync(resolved, content, "utf8");
}

function readUpstreamContract({ upstreamPath, upstreamRef, upstreamRepo }) {
  if (upstreamRef) {
    const repoDir = path.resolve(upstreamRepo || "../Turboism");
    const contractText = execFileSync(
      "git",
      ["-C", repoDir, "show", `${upstreamRef}:${UPSTREAM_CONTRACT_RELATIVE_PATH}`],
      { encoding: "utf8" },
    );
    let lockSha = null;
    try {
      lockSha = execFileSync(
        "git",
        ["-C", repoDir, "show", `${upstreamRef}:${UPSTREAM_LOCK_RELATIVE_PATH}`],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      ).trim();
    } catch {
      lockSha = null;
    }
    return {
      label: `${repoDir}@${upstreamRef}:${UPSTREAM_CONTRACT_RELATIVE_PATH}`,
      text: contractText,
      lockSha,
    };
  }
  if (!upstreamPath) return null;
  const resolved = path.resolve(upstreamPath);
  if (!existsSync(resolved)) {
    throw new Error(`Upstream path does not exist: ${resolved}`);
  }
  const isDir = statSync(resolved).isDirectory();
  const filePath = isDir ? path.join(resolved, UPSTREAM_CONTRACT_RELATIVE_PATH) : resolved;
  if (!existsSync(filePath)) {
    throw new Error(`Upstream publish-contract.json not found at: ${filePath}`);
  }
  let lockSha = null;
  const lockFilePath = isDir
    ? path.join(resolved, UPSTREAM_LOCK_RELATIVE_PATH)
    : path.join(path.dirname(filePath), "publish-contract.sha256");
  if (existsSync(lockFilePath)) {
    lockSha = readFileSync(lockFilePath, "utf8").trim();
  }
  return {
    label: filePath,
    text: readFileSync(filePath, "utf8"),
    lockSha,
  };
}

function parseCliArgs(argv) {
  const opts = {
    write: false,
    upstreamPath: null,
    upstreamRef: null,
    upstreamRepo: null,
    localPath: null,
    lockPath: null,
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
    } else if (arg === "--lock" && argv[i + 1]) {
      opts.lockPath = argv[++i];
    } else if (arg === "--summary-json" && argv[i + 1]) {
      opts.summaryJsonPath = argv[++i];
    } else if (arg === "--summary-md" && argv[i + 1]) {
      opts.summaryMdPath = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: node scripts/sync-publish-contract.mjs [options]",
          "",
          "Options:",
          "  --check                       Validate local contract & lockfile (and compare with upstream if given)",
          "  --write                       Sync local publish-contract.json and publish-contract.sha256 from upstream",
          "  --upstream <path>             Path to Turboism repo or publish-contract.json",
          "  --upstream-ref <git-ref>      Git ref in upstream Turboism repo",
          "  --upstream-repo <path>        Upstream Turboism repo directory (default: ../Turboism)",
          "  --local <path>                Override local lib/submissions/publish-contract.json path",
          "  --lock <path>                 Override local lib/submissions/publish-contract.sha256 path",
          "  --summary-json <path>         Write structured JSON drift summary to path",
          "  --summary-md <path>           Write Markdown PR/issue drift summary to path",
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
  const localPath = path.resolve(
    opts.localPath || path.join(repoRoot, LOCAL_CONTRACT_RELATIVE_PATH),
  );
  const lockPath = path.resolve(
    opts.lockPath ||
      (opts.localPath
        ? path.join(path.dirname(localPath), "publish-contract.sha256")
        : path.join(repoRoot, LOCAL_LOCK_RELATIVE_PATH)),
  );

  const localBeforeDoc = parseAndValidatePublishContract(
    readFileSync(localPath, "utf8"),
    localPath,
  );
  const localBeforeLockSha = existsSync(lockPath) ? readFileSync(lockPath, "utf8").trim() : null;
  const upstream = readUpstreamContract(opts);

  if (!upstream) {
    if (opts.write) {
      throw new Error("--write requires --upstream <path> or --upstream-ref <git-ref>");
    }
    const expectedSha = canonicalContractSha256(localBeforeDoc);
    if (localBeforeLockSha === null) {
      throw new Error(`Missing canonical SHA-256 lockfile ${lockPath} (expected ${expectedSha})`);
    }
    if (localBeforeLockSha !== expectedSha) {
      throw new Error(
        `Lockfile ${lockPath} mismatch: recorded ${JSON.stringify(localBeforeLockSha)} != actual ${JSON.stringify(expectedSha)}`,
      );
    }
    console.log(
      `OK: ${LOCAL_CONTRACT_RELATIVE_PATH} and ${LOCAL_LOCK_RELATIVE_PATH} verified (${expectedSha.slice(0, 12)}).`,
    );
    return;
  }

  const upstreamDoc = parseAndValidatePublishContract(upstream.text, upstream.label);
  const beforeComparison = comparePublishContracts(upstreamDoc, localBeforeDoc, {
    localLockSha: localBeforeLockSha,
    upstreamLockSha: upstream.lockSha,
  });
  const summary = buildPublishContractDriftSummary({
    comparison: beforeComparison,
    upstreamSource: upstream.label,
    localSource: LOCAL_CONTRACT_RELATIVE_PATH,
    localLockSource: LOCAL_LOCK_RELATIVE_PATH,
  });

  if (opts.write && !beforeComparison.ok) {
    const expectedSha = canonicalContractSha256(upstreamDoc);
    writeTextEnsuringDir(localPath, `${JSON.stringify(upstreamDoc, null, 2)}\n`);
    writeTextEnsuringDir(lockPath, `${expectedSha}\n`);
    console.log(`Updated ${localPath} and ${lockPath} from ${upstream.label}.`);
  }

  if (opts.summaryJsonPath) {
    writeTextEnsuringDir(opts.summaryJsonPath, `${JSON.stringify(summary, null, 2)}\n`);
  }
  if (opts.summaryMdPath) {
    writeTextEnsuringDir(opts.summaryMdPath, `${renderPublishContractDriftMarkdown(summary)}\n`);
  }

  const finalLocalDoc = opts.write
    ? parseAndValidatePublishContract(readFileSync(localPath, "utf8"), localPath)
    : localBeforeDoc;
  const finalLockSha = opts.write
    ? existsSync(lockPath)
      ? readFileSync(lockPath, "utf8").trim()
      : null
    : localBeforeLockSha;
  const finalComparison = comparePublishContracts(upstreamDoc, finalLocalDoc, {
    localLockSha: finalLockSha,
    upstreamLockSha: upstream.lockSha,
  });

  if (!finalComparison.ok) {
    console.error("Publish contract drift detected:");
    for (const error of finalComparison.errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }

  console.log(
    `OK: ${LOCAL_CONTRACT_RELATIVE_PATH} (${finalComparison.localSha.slice(0, 12)}) is aligned with ${upstream.label}.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(
      `sync-publish-contract failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
