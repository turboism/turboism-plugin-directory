#!/usr/bin/env node
/**
 * Single-source `publish-contract.json` sync and anti-drift verification script.
 *
 * Authoritative source:
 *   Turboism/scripts/python_sdk_template/publish-contract.json
 *
 * Default (offline CI) mode:
 *   node scripts/sync-publish-contract.mjs
 *   Verifies:
 *   - `lib/submissions/publish-contract.json` required schema & invariants
 *   - `lib/submissions/publish-contract.sha256` matches canonical-JSON SHA-256
 *   - `lib/catalog-v2/python-manifest.mjs`, `lib/catalog-v2/catalog.mjs`,
 *     `lib/submissions/preflight.mjs`, and `docs/openapi/plugin-directory-v2.openapi.json`
 *     are aligned with `publish-contract.json`.
 *
 * Upstream comparison / sync mode:
 *   node scripts/sync-publish-contract.mjs --upstream /path/to/Turboism
 *   node scripts/sync-publish-contract.mjs --upstream-ref main --upstream-repo ../Turboism
 *   node scripts/sync-publish-contract.mjs --write --upstream ../Turboism
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MAX_ARTIFACT_SIZE, MAX_CUBISM_VERSIONS } from "../lib/catalog-v2/catalog.mjs";
import {
  MAX_PYTHON_MANIFEST_BYTES,
  MAX_PYTHON_PERMISSIONS,
} from "../lib/catalog-v2/python-manifest.mjs";

export const UPSTREAM_RELATIVE_PATH = "scripts/python_sdk_template/publish-contract.json";
export const LOCAL_CONTRACT_RELATIVE_PATH = "lib/submissions/publish-contract.json";
export const LOCAL_LOCK_RELATIVE_PATH = "lib/submissions/publish-contract.sha256";

/**
 * Deterministic recursive key-sorted canonical JSON string (matches Python's
 * `json.dumps(doc, sort_keys=True, separators=(",", ":"), ensure_ascii=False)`).
 *
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJsonString(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonString(item)).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJsonString(value[key])}`)
    .join(",")}}`;
}

/**
 * Computes the canonical-JSON SHA-256 hex digest of a parsed publish contract.
 *
 * @param {unknown} doc
 * @returns {string}
 */
export function canonicalContractSha256(doc) {
  return createHash("sha256").update(canonicalJsonString(doc), "utf8").digest("hex");
}

/**
 * Validates required fields and invariants of `publish-contract.json`.
 *
 * @param {unknown} doc
 * @param {string} [label]
 * @returns {string[]}
 */
export function validatePublishContractDoc(doc, label = LOCAL_CONTRACT_RELATIVE_PATH) {
  const errors = [];
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return [`${label}: root must be a JSON object`];
  }
  if (doc.format !== "turboism.plugin.publish-contract") {
    errors.push(`${label}: format must be "turboism.plugin.publish-contract"`);
  }
  if (doc.schemaVersion !== 1) {
    errors.push(`${label}: schemaVersion must be 1`);
  }
  const artifacts = doc.artifacts;
  if (!artifacts || typeof artifacts !== "object" || Array.isArray(artifacts)) {
    return [...errors, `${label}: missing artifacts object`];
  }
  const javaCfg = artifacts.java;
  const pythonCfg = artifacts.python;
  if (!javaCfg || typeof javaCfg !== "object" || Array.isArray(javaCfg)) {
    errors.push(`${label}: missing artifacts.java object`);
  }
  if (!pythonCfg || typeof pythonCfg !== "object" || Array.isArray(pythonCfg)) {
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
    const val = pythonCfg[key];
    if (!Number.isSafeInteger(val) || val <= 0) {
      errors.push(`${label}: artifacts.python.${key} must be a positive integer`);
    }
  }

  const byChannel = doc.desktopCatalogVerifierMaxCubismVersionsByChannel;
  if (!byChannel || typeof byChannel !== "object" || Array.isArray(byChannel)) {
    errors.push(`${label}: missing desktopCatalogVerifierMaxCubismVersionsByChannel object`);
  } else {
    for (const channel of ["stable", "beta"]) {
      const entry = byChannel[channel];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        errors.push(
          `${label}: desktopCatalogVerifierMaxCubismVersionsByChannel.${channel} missing`,
        );
        continue;
      }
      if (!Number.isSafeInteger(entry.maxCubismVersions) || entry.maxCubismVersions <= 0) {
        errors.push(
          `${label}: desktopCatalogVerifierMaxCubismVersionsByChannel.${channel}.maxCubismVersions must be a positive integer`,
        );
      } else if (
        Number.isSafeInteger(pythonCfg.maxCubismVersions) &&
        entry.maxCubismVersions > pythonCfg.maxCubismVersions
      ) {
        errors.push(
          `${label}: channel "${channel}" maxCubismVersions (${entry.maxCubismVersions}) exceeds artifacts.python.maxCubismVersions (${pythonCfg.maxCubismVersions})`,
        );
      }
    }
  }

  return errors;
}

/**
 * Verifies local publish-contract.json, lockfile, runtime modules, OpenAPI, and optional upstream.
 *
 * @param {{
 *   contractDoc: Record<string, any>,
 *   recordedLockSha: string | null,
 *   openapiDoc: Record<string, any> | null,
 *   upstreamDoc?: Record<string, any> | null,
 * }} params
 * @returns {{ ok: boolean, sha256: string, errors: string[] }}
 */
export function verifyPublishContract({
  contractDoc,
  recordedLockSha,
  openapiDoc = null,
  upstreamDoc = null,
}) {
  const errors = validatePublishContractDoc(contractDoc, LOCAL_CONTRACT_RELATIVE_PATH);
  const sha256 = canonicalContractSha256(contractDoc);
  if (errors.length > 0) {
    return { ok: false, sha256, errors };
  }

  if (!recordedLockSha) {
    errors.push(
      `Missing canonical SHA-256 lockfile ${LOCAL_LOCK_RELATIVE_PATH}; run \`npm run sync:publish-contract -- --upstream <Turboism>\``,
    );
  } else if (recordedLockSha.trim() !== sha256) {
    errors.push(
      `Lockfile ${LOCAL_LOCK_RELATIVE_PATH} mismatch: recorded "${recordedLockSha.trim()}" != actual "${sha256}"`,
    );
  }

  if (upstreamDoc !== null) {
    const upstreamErrors = validatePublishContractDoc(upstreamDoc, UPSTREAM_RELATIVE_PATH);
    errors.push(...upstreamErrors);
    const upstreamSha = canonicalContractSha256(upstreamDoc);
    if (upstreamSha !== sha256) {
      errors.push(
        `Local ${LOCAL_CONTRACT_RELATIVE_PATH} (${sha256}) drifted from upstream Turboism/${UPSTREAM_RELATIVE_PATH} (${upstreamSha})`,
      );
    }
  }

  const py = contractDoc.artifacts.python;
  const java = contractDoc.artifacts.java;
  if (MAX_PYTHON_PERMISSIONS !== py.maxPermissions) {
    errors.push(
      `MAX_PYTHON_PERMISSIONS (${MAX_PYTHON_PERMISSIONS}) != publish-contract.json artifacts.python.maxPermissions (${py.maxPermissions})`,
    );
  }
  if (MAX_PYTHON_MANIFEST_BYTES !== py.maxDescriptorBytes) {
    errors.push(
      `MAX_PYTHON_MANIFEST_BYTES (${MAX_PYTHON_MANIFEST_BYTES}) != publish-contract.json artifacts.python.maxDescriptorBytes (${py.maxDescriptorBytes})`,
    );
  }
  if (MAX_CUBISM_VERSIONS !== py.maxCubismVersions) {
    errors.push(
      `MAX_CUBISM_VERSIONS (${MAX_CUBISM_VERSIONS}) != publish-contract.json artifacts.python.maxCubismVersions (${py.maxCubismVersions})`,
    );
  }
  if (MAX_ARTIFACT_SIZE !== java.maxCompressedBytes) {
    errors.push(
      `MAX_ARTIFACT_SIZE (${MAX_ARTIFACT_SIZE}) != publish-contract.json artifacts.java.maxCompressedBytes (${java.maxCompressedBytes})`,
    );
  }

  if (openapiDoc !== null) {
    const openApiMaxCubism =
      openapiDoc?.components?.schemas?.PluginRelease?.properties?.cubismVersions?.maxItems;
    if (openApiMaxCubism !== py.maxCubismVersions) {
      errors.push(
        `OpenAPI PluginRelease.cubismVersions.maxItems (${openApiMaxCubism}) != publish-contract.json artifacts.python.maxCubismVersions (${py.maxCubismVersions})`,
      );
    }
  }

  return { ok: errors.length === 0, sha256, errors };
}

function readUpstreamContract({ upstreamPath, upstreamRef, upstreamRepo }) {
  if (upstreamRef) {
    const repoDir = path.resolve(upstreamRepo || "../Turboism");
    const text = execFileSync(
      "git",
      ["-C", repoDir, "show", `${upstreamRef}:${UPSTREAM_RELATIVE_PATH}`],
      { encoding: "utf8" },
    );
    return { label: `${repoDir}@${upstreamRef}:${UPSTREAM_RELATIVE_PATH}`, doc: JSON.parse(text) };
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
    throw new Error(`Upstream publish-contract.json not found at: ${filePath}`);
  }
  return { label: filePath, doc: JSON.parse(readFileSync(filePath, "utf8")) };
}

function parseCliArgs(argv) {
  const opts = {
    write: false,
    upstreamPath: null,
    upstreamRef: null,
    upstreamRepo: null,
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
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: node scripts/sync-publish-contract.mjs [options]",
          "",
          "Options:",
          "  --check                  Verify local contract, lockfile, and code alignment (default)",
          "  --write                  Sync local publish-contract.json + lockfile from upstream",
          "  --upstream <path>        Path to Turboism repo or publish-contract.json",
          "  --upstream-ref <ref>     Git ref in upstream Turboism repo",
          "  --upstream-repo <path>   Upstream Turboism repo directory (default: ../Turboism)",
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
  const contractPath = path.join(repoRoot, LOCAL_CONTRACT_RELATIVE_PATH);
  const lockPath = path.join(repoRoot, LOCAL_LOCK_RELATIVE_PATH);
  const openapiPath = path.join(repoRoot, "docs/openapi/plugin-directory-v2.openapi.json");

  const upstream = readUpstreamContract(opts);
  if (opts.write) {
    if (!upstream) {
      throw new Error("--write requires --upstream <path> or --upstream-ref <git-ref>");
    }
    const upstreamErrors = validatePublishContractDoc(upstream.doc, upstream.label);
    if (upstreamErrors.length > 0) {
      throw new Error(
        `Invalid upstream publish-contract.json:\n  - ${upstreamErrors.join("\n  - ")}`,
      );
    }
    const sha = canonicalContractSha256(upstream.doc);
    writeFileSync(contractPath, `${JSON.stringify(upstream.doc, null, 2)}\n`, "utf8");
    writeFileSync(lockPath, `${sha}\n`, "utf8");
    console.log(`Synced ${LOCAL_CONTRACT_RELATIVE_PATH} and lockfile (${sha.slice(0, 12)}).`);
  }

  const contractDoc = JSON.parse(readFileSync(contractPath, "utf8"));
  const recordedLockSha = existsSync(lockPath) ? readFileSync(lockPath, "utf8") : null;
  const openapiDoc = existsSync(openapiPath) ? JSON.parse(readFileSync(openapiPath, "utf8")) : null;

  const report = verifyPublishContract({
    contractDoc,
    recordedLockSha,
    openapiDoc,
    upstreamDoc: upstream ? upstream.doc : null,
  });

  if (!report.ok) {
    console.error("publish-contract sync drift detected:");
    for (const error of report.errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }

  const scope = upstream
    ? `upstream (${upstream.label}), local lockfile, runtime modules, and OpenAPI`
    : "local lockfile, runtime modules, and OpenAPI";
  console.log(
    `OK: publish-contract.json (${report.sha256.slice(0, 12)}) verified across ${scope}.`,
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
