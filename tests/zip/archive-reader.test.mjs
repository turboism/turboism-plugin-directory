import test from "node:test";
import assert from "node:assert/strict";
import {
  closeSync,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  ZIP_64_EOCD_LOCATOR_SIG,
  ZIP_EOCD_SIZE,
  ZIP_ERROR_CODES,
  ZipArchiveError,
  createParsedArchiveContext,
  createParsedArchiveContextFromEntries,
  findStrictZipEocd,
  getZipReaderMetricsForTest,
  isParsedArchiveContext,
  parseZipCentralDirectory,
  readBoundedArchiveBytes,
  readZipEntryBytes,
  readZipEntryBytesAsync,
  resetZipReaderMetricsForTest,
  resolveParsedArchiveContext,
} from "../../lib/zip/archive-reader.mjs";
import { extractJarReadmes } from "../../lib/catalog-v2/readme.mjs";
import { scanJarBytecode } from "../../lib/submissions/bytecode-scan.mjs";
import { makeZip } from "../catalog-v2/fixtures.mjs";

function tempDir() {
  return mkdtempSync(path.join(tmpdir(), "zip-archive-reader-"));
}

test("readBoundedArchiveBytes accepts Buffer, Uint8Array, and regular files while enforcing bounds", () => {
  const dir = tempDir();
  try {
    const zipBytes = makeZip([{ name: "hello.txt", data: "hello world", method: 8 }]);
    const fromBuf = readBoundedArchiveBytes(zipBytes, { maxBytes: 1024, minBytes: 1 });
    assert.equal(fromBuf, zipBytes);

    const uint8 = new Uint8Array(zipBytes);
    const fromUint8 = readBoundedArchiveBytes(uint8, { maxBytes: 1024, minBytes: 1 });
    assert.ok(Buffer.isBuffer(fromUint8));
    assert.deepEqual(fromUint8, zipBytes);

    const filePath = path.join(dir, "sample.jar");
    writeFileSync(filePath, zipBytes);
    const fromFile = readBoundedArchiveBytes(filePath, { maxBytes: 1024, minBytes: 1 });
    assert.deepEqual(fromFile, zipBytes);

    // minBytes check
    assert.throws(
      () => readBoundedArchiveBytes(Buffer.alloc(0), { minBytes: 1, maxBytes: 1024 }),
      (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.FILE_TOO_SMALL,
    );

    // maxBytes check on buffer
    assert.throws(
      () => readBoundedArchiveBytes(zipBytes, { maxBytes: 10 }),
      (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.FILE_TOO_LARGE,
    );

    // Symlink rejection
    const linkPath = path.join(dir, "link.jar");
    symlinkSync(filePath, linkPath);
    assert.throws(
      () => readBoundedArchiveBytes(linkPath, { maxBytes: 1024 }),
      (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.SYMLINK_NOT_ALLOWED,
    );

    // Directory / non-regular file rejection
    const subDir = path.join(dir, "folder.jar");
    mkdirSync(subDir);
    assert.throws(
      () => readBoundedArchiveBytes(subDir, { maxBytes: 1024 }),
      (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.NOT_REGULAR_FILE,
    );

    // Pre-read fstatSync size cap rejection (sparse file)
    const bigPath = path.join(dir, "big.jar");
    const fd = openSync(bigPath, "w");
    writeSync(fd, Buffer.alloc(64));
    ftruncateSync(fd, 1024 * 1024 + 1);
    closeSync(fd);
    assert.throws(
      () => readBoundedArchiveBytes(bigPath, { maxBytes: 1024 * 1024 }),
      (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.FILE_TOO_LARGE,
    );

    // Invalid / unreadable input
    assert.throws(
      () => readBoundedArchiveBytes(path.join(dir, "does-not-exist.jar"), { maxBytes: 1024 }),
      (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.UNREADABLE_FILE,
    );
    assert.throws(
      () => readBoundedArchiveBytes("", { maxBytes: 1024 }),
      (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.INVALID_INPUT,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("findStrictZipEocd rejects trailing junk, ZIP64 locator, multi-disk, and ZIP64 sentinels", () => {
  const base = makeZip([{ name: "a.txt", data: "abc", method: 0 }]);

  // Valid EOCD
  const valid = findStrictZipEocd(base);
  assert.equal(valid.totalEntries, 1);
  assert.equal(valid.cdOffset + valid.cdSize, valid.eocdOffset);

  // Valid archive comment matching exact EOF
  const comment = Buffer.from("comment123");
  const withComment = Buffer.concat([base, comment]);
  withComment.writeUInt16LE(comment.byteLength, base.byteLength - ZIP_EOCD_SIZE + 20);
  const commentedEocd = findStrictZipEocd(withComment);
  assert.equal(commentedEocd.commentLen, comment.byteLength);

  // Trailing junk after EOCD
  const withJunk = Buffer.concat([base, Buffer.from("JUNK")]);
  assert.throws(
    () => findStrictZipEocd(withJunk),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.EOCD_NOT_FOUND,
  );

  // ZIP64 EOCD locator (0x07064b50) immediately before EOCD
  const eocdPos = base.byteLength - ZIP_EOCD_SIZE;
  const zip64Locator = Buffer.alloc(20);
  zip64Locator.writeUInt32LE(ZIP_64_EOCD_LOCATOR_SIG, 0);
  const withZip64Locator = Buffer.concat([
    base.subarray(0, eocdPos),
    zip64Locator,
    base.subarray(eocdPos),
  ]);
  assert.throws(
    () => findStrictZipEocd(withZip64Locator),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.ZIP64_NOT_SUPPORTED,
  );

  // Multi-disk record
  const multiDisk = Buffer.from(base);
  multiDisk.writeUInt16LE(1, multiDisk.byteLength - ZIP_EOCD_SIZE + 4);
  assert.throws(
    () => findStrictZipEocd(multiDisk),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.MULTI_DISK_NOT_SUPPORTED,
  );

  // Central directory does not end at EOCD
  const badCdBounds = Buffer.from(base);
  badCdBounds.writeUInt32LE(
    badCdBounds.readUInt32LE(badCdBounds.byteLength - ZIP_EOCD_SIZE + 12) + 4,
    badCdBounds.byteLength - ZIP_EOCD_SIZE + 12,
  );
  assert.throws(
    () => findStrictZipEocd(badCdBounds),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.CD_BOUNDS_INVALID,
  );

  // ZIP64 sentinel in totalEntries
  const zip64Sentinel = Buffer.from(base);
  zip64Sentinel.writeUInt16LE(0xffff, zip64Sentinel.byteLength - ZIP_EOCD_SIZE + 8);
  zip64Sentinel.writeUInt16LE(0xffff, zip64Sentinel.byteLength - ZIP_EOCD_SIZE + 10);
  assert.throws(
    () => findStrictZipEocd(zip64Sentinel),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.ZIP64_NOT_SUPPORTED,
  );
});

test("parseZipCentralDirectory enforces entry count, encryption, ZIP64 entries, and preserves externalAttrs", () => {
  const zip = makeZip([
    { name: "one.txt", data: "1", method: 0 },
    { name: "two.txt", data: "2", method: 8 },
  ]);

  // Entry count limit
  assert.throws(
    () => parseZipCentralDirectory(zip, { maxEntries: 1 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.TOO_MANY_ENTRIES,
  );

  // Encrypted entry rejected
  const encrypted = Buffer.from(zip);
  const eocd = findStrictZipEocd(encrypted);
  encrypted.writeUInt16LE(0x0001, eocd.cdOffset + 8);
  assert.throws(
    () => parseZipCentralDirectory(encrypted),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.ENCRYPTED_ENTRY_NOT_ALLOWED,
  );

  // ZIP64 entry sentinel rejected
  const zip64Entry = Buffer.from(zip);
  zip64Entry.writeUInt32LE(0xffffffff, eocd.cdOffset + 24);
  assert.throws(
    () => parseZipCentralDirectory(zip64Entry),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.ZIP64_NOT_SUPPORTED,
  );

  // externalAttrs preserved (e.g. Unix symlink mode 0o120777 << 16)
  const withAttrs = Buffer.from(zip);
  const unixSymlinkAttrs = (0o120777 << 16) >>> 0;
  withAttrs.writeUInt32LE(unixSymlinkAttrs, eocd.cdOffset + 38);
  const parsed = parseZipCentralDirectory(withAttrs);
  assert.equal(parsed.entries.length, 2);
  assert.equal(parsed.entries[0].externalAttrs, unixSymlinkAttrs);
});

test("readZipEntryBytes validates local/central header agreement, ratio limits, methods, and exact uncompressed size", () => {
  const storedZip = makeZip([{ name: "stored.txt", data: "hello stored", method: 0 }]);
  const deflatedZip = makeZip([{ name: "deflated.txt", data: "hello deflated", method: 8 }]);
  const emptyDeflatedZip = makeZip([{ name: "empty.txt", data: "", method: 8 }]);

  // Happy paths: STORED, DEFLATE, and 0-byte DEFLATE
  const storedEntry = parseZipCentralDirectory(storedZip).entries[0];
  assert.equal(
    readZipEntryBytes(storedZip, storedEntry, { maxBytes: 1024 }).toString("utf8"),
    "hello stored",
  );

  const deflatedEntry = parseZipCentralDirectory(deflatedZip).entries[0];
  assert.equal(
    readZipEntryBytes(deflatedZip, deflatedEntry, { maxBytes: 1024 }).toString("utf8"),
    "hello deflated",
  );

  const emptyEntry = parseZipCentralDirectory(emptyDeflatedZip).entries[0];
  assert.equal(readZipEntryBytes(emptyDeflatedZip, emptyEntry, { maxBytes: 0 }).byteLength, 0);

  // Local header signature mismatch
  const badLocalSig = Buffer.from(deflatedZip);
  badLocalSig.writeUInt32LE(0xdeadbeef, 0);
  assert.throws(
    () => readZipEntryBytes(badLocalSig, deflatedEntry, { maxBytes: 1024 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.MALFORMED_LOCAL_HEADER,
  );

  // Local-to-central flags mismatch
  const flagsMismatch = Buffer.from(deflatedZip);
  flagsMismatch.writeUInt16LE(0x0002, 6);
  assert.throws(
    () => readZipEntryBytes(flagsMismatch, deflatedEntry, { maxBytes: 1024 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.LOCAL_CENTRAL_MISMATCH,
  );

  // Local-to-central method mismatch
  const methodMismatch = Buffer.from(deflatedZip);
  methodMismatch.writeUInt16LE(0, 8);
  assert.throws(
    () => readZipEntryBytes(methodMismatch, deflatedEntry, { maxBytes: 1024 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.LOCAL_CENTRAL_MISMATCH,
  );

  // Local-to-central name mismatch
  const nameMismatch = Buffer.from(deflatedZip);
  nameMismatch.write("xxxxxxxx.txt", 30, "utf8");
  assert.throws(
    () => readZipEntryBytes(nameMismatch, deflatedEntry, { maxBytes: 1024 }),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.LOCAL_CENTRAL_NAME_MISMATCH,
  );

  // Compression ratio cap
  const highlyCompressible = makeZip([
    { name: "zeros.bin", data: Buffer.alloc(100_000, 0), method: 8 },
  ]);
  const zeroEntry = parseZipCentralDirectory(highlyCompressible).entries[0];
  assert.throws(
    () =>
      readZipEntryBytes(highlyCompressible, zeroEntry, {
        maxBytes: 200_000,
        maxCompressionRatio: 100,
      }),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.COMPRESSION_RATIO_EXCEEDED,
  );

  // Exact uncompressed size mismatch
  const badSizeZip = Buffer.from(deflatedZip);
  const badSizeEntry = { ...deflatedEntry, uncompressedSize: deflatedEntry.uncompressedSize + 5 };
  assert.throws(
    () => readZipEntryBytes(badSizeZip, badSizeEntry, { maxBytes: 1024 }),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.UNCOMPRESSED_SIZE_MISMATCH,
  );

  // Unsupported method
  const unsupportedMethodZip = Buffer.from(storedZip);
  unsupportedMethodZip.writeUInt16LE(99, 8);
  const unsupportedEntry = { ...storedEntry, method: 99 };
  assert.throws(
    () => readZipEntryBytes(unsupportedMethodZip, unsupportedEntry, { maxBytes: 1024 }),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.UNSUPPORTED_COMPRESSION_METHOD,
  );
});

test("readme.mjs and bytecode-scan.mjs enforce strict EOCD, multi-disk, ZIP64, and local header checks", () => {
  const readmeJar = makeZip([
    { name: "META-INF/turboism/readme/README.md", data: "# Hello\n", method: 8 },
  ]);

  // Baseline valid README extraction works
  const extracted = extractJarReadmes(readmeJar);
  assert.equal(extracted.en.content, "# Hello\n");

  // Trailing junk rejected by both extractJarReadmes and scanJarBytecode
  const withJunk = Buffer.concat([readmeJar, Buffer.from("TRAILING")]);
  assert.throws(() => extractJarReadmes(withJunk), /end-of-central-directory/);
  assert.throws(() => scanJarBytecode(withJunk), /end-of-central-directory/);

  // Multi-disk rejected by both
  const multiDisk = Buffer.from(readmeJar);
  multiDisk.writeUInt16LE(1, multiDisk.byteLength - ZIP_EOCD_SIZE + 4);
  assert.throws(() => extractJarReadmes(multiDisk), /multi-disk/);
  assert.throws(() => scanJarBytecode(multiDisk), /multi-disk/);

  // Local/central name mismatch rejected by extractJarReadmes
  const badLocalName = Buffer.from(readmeJar);
  badLocalName.write("META-INF/turboism/readme/EVIL__.md", 30, "utf8");
  assert.throws(() => extractJarReadmes(badLocalName), /names differ/);
});

test("ParsedArchiveContext parses once, caches path/symlink validation, enforces bounds on reuse, and reads lazily", () => {
  const zip = makeZip([
    { name: "plugin.json", data: '{"id":"com.example.ctx"}', method: 8 },
    { name: "assets/large.bin", data: "unused-payload".repeat(200), method: 8 },
    { name: "README.md", data: "# Context Test\n", method: 8 },
  ]);

  resetZipReaderMetricsForTest();
  const ctx = createParsedArchiveContext(zip, { maxBytes: 1024 * 1024, maxEntries: 100 });
  assert.equal(isParsedArchiveContext(ctx), true);
  assert.equal(isParsedArchiveContext(zip), false);
  assert.equal(ctx.entries.length, 3);
  assert.equal(ctx.getEntry("plugin.json")?.name, "plugin.json");
  assert.equal(ctx.getEntry("missing.txt"), undefined);
  assert.equal(ctx.safePathsValidated, false);
  assert.equal(ctx.symlinksValidated, false);

  // Reuse without re-parsing central directory
  const reused = resolveParsedArchiveContext(ctx, { maxBytes: 1024 * 1024, maxEntries: 10 });
  assert.equal(reused, ctx);
  assert.equal(getZipReaderMetricsForTest().parseCentralDirectoryCalls, 1);
  assert.equal(getZipReaderMetricsForTest().readEntryCalls, 0);

  // Bounds checks still apply on reused context
  assert.throws(
    () => resolveParsedArchiveContext(ctx, { maxBytes: 10 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.FILE_TOO_LARGE,
  );
  assert.throws(
    () => resolveParsedArchiveContext(ctx, { minBytes: zip.byteLength + 1 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.FILE_TOO_SMALL,
  );
  assert.throws(
    () => resolveParsedArchiveContext(ctx, { maxEntries: 2 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.TOO_MANY_ENTRIES,
  );

  // Lazy read touches only the requested entry
  const readmeBytes = ctx.readEntryBytes("README.md", { maxBytes: 1024 });
  assert.equal(readmeBytes.toString("utf8"), "# Context Test\n");
  assert.deepEqual(getZipReaderMetricsForTest().readEntryNames, ["README.md"]);

  // ensureSafePathsAndNoSymlinks caches validation
  ctx.ensureSafePathsAndNoSymlinks();
  assert.equal(ctx.safePathsValidated, true);
  assert.equal(ctx.symlinksValidated, true);
  assert.equal(extractJarReadmes(ctx).en.content, "# Context Test\n");
  assert.equal(getZipReaderMetricsForTest().parseCentralDirectoryCalls, 1);

  // Unsafe path and symlink rejection
  const traversalZip = makeZip([{ name: "../escape.txt", data: "x", method: 0 }]);
  const traversalCtx = createParsedArchiveContext(traversalZip);
  assert.throws(() => traversalCtx.ensureSafePathsAndNoSymlinks(), /Unsafe archive entry path/);

  const symlinkZip = Buffer.from(makeZip([{ name: "link.txt", data: "target", method: 0 }]));
  const symlinkEocd = findStrictZipEocd(symlinkZip);
  symlinkZip.writeUInt32LE((0o120777 << 16) >>> 0, symlinkEocd.cdOffset + 38);
  const symlinkCtx = createParsedArchiveContext(symlinkZip);
  assert.throws(() => symlinkCtx.ensureSafePathsAndNoSymlinks(), /Symbolic link entry/);
});

test("readZipEntryBytesAsync and ParsedArchiveContext.readEntryBytesAsync match sync validation and reuse preloadedEntryBytes", async () => {
  const payload = "async-deflate-payload-".repeat(120);
  const zip = makeZip([
    { name: "stored.txt", data: "stored-content", method: 0 },
    { name: "deflated.txt", data: payload, method: 8 },
  ]);
  const parsed = parseZipCentralDirectory(zip);
  const storedEntry = parsed.entries[0];
  const deflatedEntry = parsed.entries[1];

  // STORED & DEFLATE parity with sync readZipEntryBytes
  const storedSync = readZipEntryBytes(zip, storedEntry);
  const storedAsync = await readZipEntryBytesAsync(zip, storedEntry);
  assert.deepEqual(storedAsync, storedSync);

  const deflatedSync = readZipEntryBytes(zip, deflatedEntry);
  const deflatedAsync = await readZipEntryBytesAsync(zip, deflatedEntry);
  assert.deepEqual(deflatedAsync, deflatedSync);
  assert.equal(deflatedAsync.toString("utf8"), payload);

  // ParsedArchiveContext.readEntryBytesAsync reuses preloadedEntryBytes without re-inflating
  const preloadedBuf = Buffer.from(payload, "utf8");
  const preloadedCtx = createParsedArchiveContextFromEntries({
    bytes: zip,
    eocd: parsed.eocd,
    entries: parsed.entries,
    preloadedEntryBytes: new Map([["deflated.txt", preloadedBuf]]),
  });
  resetZipReaderMetricsForTest();
  const fromPreloaded = await preloadedCtx.readEntryBytesAsync("deflated.txt", {
    maxBytes: payload.length + 16,
  });
  assert.equal(fromPreloaded, preloadedBuf);
  assert.equal(getZipReaderMetricsForTest().readEntryCalls, 0);

  // Preloaded fast path still enforces maxBytes and uncompressedSize mismatch
  await assert.rejects(
    () => preloadedCtx.readEntryBytesAsync("deflated.txt", { maxBytes: 10 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.ENTRY_TOO_LARGE,
  );
  const badPreloadedCtx = createParsedArchiveContextFromEntries({
    bytes: zip,
    eocd: parsed.eocd,
    entries: parsed.entries,
    preloadedEntryBytes: new Map([["deflated.txt", Buffer.from("short")]]),
  });
  await assert.rejects(
    () => badPreloadedCtx.readEntryBytesAsync("deflated.txt"),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.UNCOMPRESSED_SIZE_MISMATCH,
  );

  // Missing entry in context throws INVALID_INPUT
  await assert.rejects(
    () => preloadedCtx.readEntryBytesAsync("does-not-exist.txt"),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.INVALID_INPUT,
  );

  // Corrupt DEFLATE stream throws DECOMPRESSION_FAILED matching sync
  const corruptZip = Buffer.from(zip);
  const corruptDataStart = deflatedEntry.localOffset + 30 + deflatedEntry.nameLen;
  corruptZip[corruptDataStart] ^= 0xff;
  corruptZip[corruptDataStart + 1] ^= 0xff;
  assert.throws(
    () => readZipEntryBytes(corruptZip, deflatedEntry),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.DECOMPRESSION_FAILED,
  );
  await assert.rejects(
    () => readZipEntryBytesAsync(corruptZip, deflatedEntry),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.DECOMPRESSION_FAILED,
  );

  // maxBytes cap throws ENTRY_TOO_LARGE matching sync
  assert.throws(
    () => readZipEntryBytes(zip, deflatedEntry, { maxBytes: 16 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.ENTRY_TOO_LARGE,
  );
  await assert.rejects(
    () => readZipEntryBytesAsync(zip, deflatedEntry, { maxBytes: 16 }),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.ENTRY_TOO_LARGE,
  );

  // Compression ratio cap throws COMPRESSION_RATIO_EXCEEDED matching sync
  assert.throws(
    () => readZipEntryBytes(zip, deflatedEntry, { maxCompressionRatio: 2 }),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.COMPRESSION_RATIO_EXCEEDED,
  );
  await assert.rejects(
    () => readZipEntryBytesAsync(zip, deflatedEntry, { maxCompressionRatio: 2 }),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.COMPRESSION_RATIO_EXCEEDED,
  );

  // Local/central header mismatch throws LOCAL_CENTRAL_MISMATCH matching sync
  const mismatchedMethodZip = Buffer.from(zip);
  mismatchedMethodZip.writeUInt16LE(0, deflatedEntry.localOffset + 8);
  assert.throws(
    () => readZipEntryBytes(mismatchedMethodZip, deflatedEntry),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.LOCAL_CENTRAL_MISMATCH,
  );
  await assert.rejects(
    () => readZipEntryBytesAsync(mismatchedMethodZip, deflatedEntry),
    (err) => err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.LOCAL_CENTRAL_MISMATCH,
  );

  // Local/central name mismatch throws LOCAL_CENTRAL_NAME_MISMATCH matching sync
  const mismatchedNameZip = Buffer.from(zip);
  mismatchedNameZip.write("XXXXXXXXXXXX", deflatedEntry.localOffset + 30, "utf8");
  assert.throws(
    () => readZipEntryBytes(mismatchedNameZip, deflatedEntry),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.LOCAL_CENTRAL_NAME_MISMATCH,
  );
  await assert.rejects(
    () => readZipEntryBytesAsync(mismatchedNameZip, deflatedEntry),
    (err) =>
      err instanceof ZipArchiveError && err.code === ZIP_ERROR_CODES.LOCAL_CENTRAL_NAME_MISMATCH,
  );
});
