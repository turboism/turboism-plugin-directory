// Shared zero-dependency file-safety, catalog/ownership/manifest loaders, and CLI entrypoint helpers
// for scripts/catalog-v2/ pipeline scripts (Node 22 built-ins and local repo modules only).
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  MAX_CATALOG_BYTES,
  parseStrictJsonBytes,
  validateCatalogBytes,
} from "../../../lib/catalog-v2/catalog.mjs";
import { parseOwnershipRegistry } from "../../../lib/submissions/ownership.mjs";
import { validateSubmissionManifest } from "../../../lib/submissions/preflight.mjs";

export const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;

let atomicWriteSequence = 0;

export function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readBoundedRegularFile(filePath, maxBytes, label) {
  let lstat;
  try {
    lstat = lstatSync(filePath);
  } catch {
    throw new Error(`${label} "${filePath}" is not readable.`);
  }
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new Error(`${label} "${filePath}" must be a regular non-symlink file.`);
  }
  if (lstat.size > maxBytes) {
    throw new Error(`${label} "${filePath}" exceeds ${maxBytes} bytes.`);
  }
  return readFileSync(filePath);
}

export function writeFileAtomic(filePath, bytes) {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  mkdirSync(dir, { recursive: true });
  atomicWriteSequence += 1;
  const tempPath = path.join(
    dir,
    `.${path.basename(resolved)}.tmp-${process.pid}-${Date.now()}-${atomicWriteSequence}`,
  );
  try {
    const fd = openSync(tempPath, "wx", 0o600);
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tempPath, resolved);
  } catch (error) {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      // Ignore cleanup errors on temp file.
    }
    throw error;
  }
}

export function loadValidatedCatalog(catalogPath) {
  const catalogBytes = readBoundedRegularFile(catalogPath, MAX_CATALOG_BYTES, "catalog");
  const catalogParsed = validateCatalogBytes(catalogBytes);
  if (!catalogParsed.ok) {
    const detail = catalogParsed.errors
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid source catalog: ${detail}`);
  }
  return catalogParsed.catalog;
}

export function loadOwnershipRegistry(ownershipPath, maxBytes = MAX_MANIFEST_BYTES) {
  const ownershipBytes = readBoundedRegularFile(ownershipPath, maxBytes, "ownership registry");
  const ownershipParsed = parseOwnershipRegistry(ownershipBytes);
  if (!ownershipParsed.ok) {
    const detail = ownershipParsed.errors
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid ownership registry: ${detail}`);
  }
  return ownershipParsed.registry;
}

export function loadSubmissionManifest(
  filePath,
  {
    maxBytes = MAX_MANIFEST_BYTES,
    jsonErrorPrefix = "Invalid submission manifest JSON",
    validationErrorPrefix = "Invalid submission manifest structure",
  } = {},
) {
  const manifestBytes = readBoundedRegularFile(filePath, maxBytes, "submission manifest");
  const manifestParsed = parseStrictJsonBytes(manifestBytes);
  if (!manifestParsed.ok || !isPlainObject(manifestParsed.value)) {
    throw new Error(
      `${jsonErrorPrefix}: ${manifestParsed.ok ? "must be an object" : manifestParsed.message}`,
    );
  }
  const manifest = manifestParsed.value;
  const manifestValidation = validateSubmissionManifest(manifest);
  if (!manifestValidation.ok) {
    const detail = manifestValidation.errors
      .map((issue) => `${issue.path}: ${issue.message}`)
      .join("; ");
    throw new Error(`${validationErrorPrefix}: ${detail}`);
  }
  return manifest;
}

export function runCliIfMain(metaUrl, mainFn, argv = process.argv) {
  if (argv[1] && metaUrl === pathToFileURL(path.resolve(argv[1])).href) {
    mainFn().catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
    return true;
  }
  return false;
}
