import test from "node:test";
import assert from "node:assert/strict";
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  MAX_OWNERSHIP_BYTES,
  computeVerifiedGenerationFingerprint,
  defaultOwnershipFile,
  defaultTrustedKeysFile,
  loadBundledOwnershipClaims,
  readRegularFileStamp,
} from "../../lib/catalog-v2/storage-files.mjs";
import {
  GENERATIONS_DIR,
  MAX_POINTER_BYTES,
  POINTER_FILE,
  loadCurrentGenerationId,
  resolveGenerationDir,
} from "../../lib/catalog-v2/storage.mjs";
import { deployPair, makePopulatedDirectoryCatalog } from "./fixtures.mjs";

function tempDir() {
  return mkdtempSync(path.join(tmpdir(), "catalog-v2-storage-files-"));
}

function validOwnershipJson() {
  return JSON.stringify({
    format: "turboism.plugin.ownership",
    schemaVersion: 1,
    claims: {
      "com.example.demo": {
        slug: "demo",
        ownerGithubId: 42,
        ownerLogin: "octocat",
        repoId: 9001,
        repository: "https://github.com/octocat/demo",
        claimedAt: "2026-01-01T00:00:00Z",
      },
    },
  });
}

test("default path helpers and MAX_OWNERSHIP_BYTES match expected runtime locations", () => {
  assert.equal(MAX_OWNERSHIP_BYTES, 2 * 1024 * 1024);
  assert.equal(
    defaultTrustedKeysFile(),
    path.join(process.cwd(), "lib", "catalog-v2", "trusted-keys.json"),
  );
  assert.equal(defaultOwnershipFile(), path.join(process.cwd(), "catalog", "v2", "ownership.json"));
});

test("readRegularFileStamp stamps regular files and rejects missing paths, directories, and symlinks", () => {
  const dir = tempDir();
  try {
    const filePath = path.join(dir, "sample.txt");
    writeFileSync(filePath, "hello");
    const stats = lstatSync(filePath);
    assert.equal(readRegularFileStamp(filePath), `${stats.mtimeMs}:${stats.size}`);

    assert.equal(readRegularFileStamp(path.join(dir, "missing.txt")), null);
    assert.equal(readRegularFileStamp(dir), null);

    const linkPath = path.join(dir, "sample-link.txt");
    symlinkSync(filePath, linkPath);
    assert.equal(readRegularFileStamp(linkPath), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadBundledOwnershipClaims parses valid files and fails closed on symlinks, oversized files, and invalid data", () => {
  const dir = tempDir();
  try {
    const validPath = path.join(dir, "ownership.json");
    writeFileSync(validPath, validOwnershipJson());
    const claims = loadBundledOwnershipClaims(validPath);
    assert.equal(claims["com.example.demo"]?.slug, "demo");
    assert.equal(claims["com.example.demo"]?.ownerLogin, "octocat");

    // Missing path and directory fail closed to {}.
    assert.deepEqual(loadBundledOwnershipClaims(path.join(dir, "missing.json")), {});
    assert.deepEqual(loadBundledOwnershipClaims(dir), {});

    // Symlink to a valid ownership file fails closed to {}.
    const linkPath = path.join(dir, "ownership-link.json");
    symlinkSync(validPath, linkPath);
    assert.deepEqual(loadBundledOwnershipClaims(linkPath), {});

    // Oversized file (> MAX_OWNERSHIP_BYTES) fails closed to {}.
    const oversizedPath = path.join(dir, "oversized.json");
    writeFileSync(oversizedPath, Buffer.alloc(MAX_OWNERSHIP_BYTES + 1, 0x20));
    assert.deepEqual(loadBundledOwnershipClaims(oversizedPath), {});

    // Malformed JSON and invalid schema fail closed to {}.
    const brokenPath = path.join(dir, "broken.json");
    writeFileSync(brokenPath, "{not-json");
    assert.deepEqual(loadBundledOwnershipClaims(brokenPath), {});

    const invalidSchemaPath = path.join(dir, "invalid-schema.json");
    writeFileSync(invalidSchemaPath, JSON.stringify({ format: "wrong", schemaVersion: 1 }));
    assert.deepEqual(loadBundledOwnershipClaims(invalidSchemaPath), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("computeVerifiedGenerationFingerprint enforces pointer caps, strict generation IDs, and symlink guards", () => {
  const dir = tempDir();
  const outside = tempDir();
  try {
    deployPair(dir, {
      catalog: makePopulatedDirectoryCatalog(),
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const pointerPath = path.join(dir, POINTER_FILE);
    const genDir = path.join(dir, GENERATIONS_DIR, "00000001");

    const validFp = computeVerifiedGenerationFingerprint(dir, trustedKeysFile);
    assert.ok(validFp);
    assert.equal(validFp.split("|").length, 5);
    assert.ok(validFp.startsWith("00000001|"));

    // Oversized pointer (> MAX_POINTER_BYTES) is rejected even with valid ID prefix.
    writeFileSync(pointerPath, "00000001" + " ".repeat(MAX_POINTER_BYTES));
    assert.equal(computeVerifiedGenerationFingerprint(dir, trustedKeysFile), null);

    // Whitespace / trailing newline / non-numeric IDs are rejected by isValidGenerationId.
    for (const badId of ["00000001\n", " 00000001", "v1", "../escape", "0"]) {
      writeFileSync(pointerPath, badId);
      assert.equal(
        computeVerifiedGenerationFingerprint(dir, trustedKeysFile),
        null,
        `expected null for generationId=${JSON.stringify(badId)}`,
      );
    }

    // Symlinked pointer is rejected.
    const outsidePointer = path.join(outside, "current");
    writeFileSync(outsidePointer, "00000001");
    rmSync(pointerPath);
    symlinkSync(outsidePointer, pointerPath);
    assert.equal(computeVerifiedGenerationFingerprint(dir, trustedKeysFile), null);

    // Restore regular pointer.
    rmSync(pointerPath);
    writeFileSync(pointerPath, "00000001");
    assert.ok(computeVerifiedGenerationFingerprint(dir, trustedKeysFile));

    // Symlinked generation directory pointing to an identical copy is rejected.
    const outsideGenDir = path.join(outside, "gen-copy");
    cpSync(genDir, outsideGenDir, { recursive: true });
    rmSync(genDir, { recursive: true, force: true });
    symlinkSync(outsideGenDir, genDir);
    assert.equal(computeVerifiedGenerationFingerprint(dir, trustedKeysFile), null);

    // Non-directory genDir is rejected.
    rmSync(genDir);
    writeFileSync(genDir, "not-a-dir");
    assert.equal(computeVerifiedGenerationFingerprint(dir, trustedKeysFile), null);

    // Restore genDir and verify symlinked trustedKeysFile is rejected.
    rmSync(genDir);
    mkdirSync(genDir, { recursive: true });
    cpSync(outsideGenDir, genDir, { recursive: true });
    assert.ok(computeVerifiedGenerationFingerprint(dir, trustedKeysFile));

    const symlinkedKeys = path.join(dir, "trusted-keys-link.json");
    symlinkSync(trustedKeysFile, symlinkedKeys);
    assert.equal(computeVerifiedGenerationFingerprint(dir, symlinkedKeys), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("loadCurrentGenerationId and resolveGenerationDir enforce pointer caps, strict generation IDs, and symlink guards without reading catalog.json", () => {
  const dir = tempDir();
  const outside = tempDir();
  try {
    const genDir = path.join(dir, GENERATIONS_DIR, "00000001");
    mkdirSync(genDir, { recursive: true });
    const pointerPath = path.join(dir, POINTER_FILE);
    writeFileSync(pointerPath, "00000001");

    // Works even when catalog.json and catalog.json.sig do not exist at all.
    const ok = loadCurrentGenerationId(dir);
    assert.equal(ok.ok, true);
    assert.equal(ok.generationId, "00000001");
    assert.equal(ok.genDir, genDir);

    const directOk = resolveGenerationDir(dir, "00000001");
    assert.equal(directOk.ok, true);
    assert.equal(directOk.generationId, "00000001");
    assert.equal(directOk.genDir, genDir);

    // Oversized pointer (> MAX_POINTER_BYTES) is rejected with catalog_invalid.
    writeFileSync(pointerPath, "00000001" + " ".repeat(MAX_POINTER_BYTES));
    const oversized = loadCurrentGenerationId(dir);
    assert.equal(oversized.ok, false);
    assert.equal(oversized.code, "catalog_invalid");

    // Invalid generation IDs (traversal, whitespace, non-numeric, zero) are rejected.
    for (const badId of ["00000001\n", " 00000001", "v1", "../escape", "0", ""]) {
      writeFileSync(pointerPath, badId);
      const badPtr = loadCurrentGenerationId(dir);
      assert.equal(badPtr.ok, false, `pointer expected failure for ${JSON.stringify(badId)}`);
      assert.equal(badPtr.code, "catalog_unavailable");

      const badDirect = resolveGenerationDir(dir, badId);
      assert.equal(badDirect.ok, false, `direct expected failure for ${JSON.stringify(badId)}`);
      assert.equal(badDirect.code, "catalog_unavailable");
    }

    // Symlinked current pointer is rejected.
    const outsidePointer = path.join(outside, "current");
    writeFileSync(outsidePointer, "00000001");
    rmSync(pointerPath);
    symlinkSync(outsidePointer, pointerPath);
    const symlinkPtr = loadCurrentGenerationId(dir);
    assert.equal(symlinkPtr.ok, false);
    assert.equal(symlinkPtr.code, "catalog_unavailable");

    // Directory in place of current pointer is rejected.
    rmSync(pointerPath);
    mkdirSync(pointerPath);
    const dirPtr = loadCurrentGenerationId(dir);
    assert.equal(dirPtr.ok, false);
    assert.equal(dirPtr.code, "catalog_unavailable");

    // Restore valid pointer.
    rmSync(pointerPath, { recursive: true, force: true });
    writeFileSync(pointerPath, "00000001");
    assert.equal(loadCurrentGenerationId(dir).ok, true);

    // Missing generation directory is rejected.
    assert.equal(resolveGenerationDir(dir, "00000099").ok, false);

    // Symlinked generation directory is rejected.
    const outsideGenDir = path.join(outside, "00000001");
    mkdirSync(outsideGenDir, { recursive: true });
    rmSync(genDir, { recursive: true, force: true });
    symlinkSync(outsideGenDir, genDir);
    assert.equal(loadCurrentGenerationId(dir).ok, false);
    assert.equal(resolveGenerationDir(dir, "00000001").ok, false);

    // Non-directory generation path is rejected.
    rmSync(genDir);
    writeFileSync(genDir, "not-a-directory");
    assert.equal(loadCurrentGenerationId(dir).ok, false);
    assert.equal(resolveGenerationDir(dir, "00000001").ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
