// Shared fail-closed runtime storage helpers for catalog v2 files, ownership
// sidecars, and disk-generation cache fingerprinting.
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseOwnershipRegistry } from "../submissions/ownership.mjs";
import {
  GENERATIONS_DIR,
  MAX_POINTER_BYTES,
  POINTER_FILE,
  isValidGenerationId,
} from "./storage.mjs";

export const MAX_OWNERSHIP_BYTES = 2 * 1024 * 1024;

/**
 * Returns a cache stamp (`mtimeMs:size`) for a regular, non-symlink file, or
 * `null` if the path is missing, unreadable, a symlink, or not a regular file.
 * @param {string} filePath
 * @returns {string | null}
 */
export function readRegularFileStamp(filePath) {
  try {
    const stats = lstatSync(filePath);
    if (stats.isSymbolicLink() || !stats.isFile()) return null;
    return `${stats.mtimeMs}:${stats.size}`;
  } catch {
    return null;
  }
}

/** Default path to the committed trusted-key allowlist. */
export function defaultTrustedKeysFile() {
  return path.join(process.cwd(), "lib", "catalog-v2", "trusted-keys.json");
}

/** Default path to the bundled v2 ownership registry sidecar. */
export function defaultOwnershipFile() {
  return path.join(process.cwd(), "catalog", "v2", "ownership.json");
}

/**
 * Loads ownership claims from a bounded, non-symlink JSON file, failing closed
 * to an empty claims map on any filesystem, size-cap, or schema error.
 * @param {string} ownershipFile
 * @returns {Record<string, object>}
 */
export function loadBundledOwnershipClaims(ownershipFile) {
  try {
    const stats = lstatSync(ownershipFile);
    if (stats.isSymbolicLink() || !stats.isFile() || stats.size > MAX_OWNERSHIP_BYTES) {
      return {};
    }
    const parsed = parseOwnershipRegistry(readFileSync(ownershipFile));
    return parsed.ok ? parsed.registry.claims : {};
  } catch {
    return {};
  }
}

/**
 * Computes a stat-validated fingerprint for the active disk catalog generation
 * and trusted-key allowlist, rejecting symlinks, oversized pointers, invalid
 * generation IDs, and symlinked generation directories.
 * @param {string} dir
 * @param {string} trustedKeysFile
 * @returns {string | null}
 */
export function computeVerifiedGenerationFingerprint(dir, trustedKeysFile) {
  const currentPath = path.join(dir, POINTER_FILE);
  let pointerStats;
  try {
    pointerStats = lstatSync(currentPath);
  } catch {
    return null;
  }
  if (
    pointerStats.isSymbolicLink() ||
    !pointerStats.isFile() ||
    pointerStats.size > MAX_POINTER_BYTES
  ) {
    return null;
  }
  const currentStamp = `${pointerStats.mtimeMs}:${pointerStats.size}`;
  let generationId;
  try {
    generationId = readFileSync(currentPath, "utf8");
  } catch {
    return null;
  }
  if (!isValidGenerationId(generationId)) return null;
  const genDir = path.join(dir, GENERATIONS_DIR, generationId);
  try {
    const genStats = lstatSync(genDir);
    if (genStats.isSymbolicLink() || !genStats.isDirectory()) return null;
  } catch {
    return null;
  }
  const catalogStamp = readRegularFileStamp(path.join(genDir, "catalog.json"));
  const signatureStamp = readRegularFileStamp(path.join(genDir, "catalog.json.sig"));
  const keysStamp = readRegularFileStamp(trustedKeysFile);
  if (catalogStamp === null || signatureStamp === null || keysStamp === null) return null;
  return `${generationId}|${currentStamp}|${catalogStamp}|${signatureStamp}|${keysStamp}`;
}
