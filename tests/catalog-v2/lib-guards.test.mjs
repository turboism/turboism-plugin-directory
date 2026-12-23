import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  isPlainObject,
  loadOwnershipRegistry,
  loadSubmissionManifest,
  loadValidatedCatalog,
  readBoundedRegularFile,
  runCliIfMain,
  writeFileAtomic,
} from "../../scripts/catalog-v2/lib/fs-guards.mjs";
import {
  allowedRequestHosts,
  downloadTarget,
  fail,
  fetchBounded,
  parseFlags,
  readResponseBounded,
  requireFlag,
  uploadTarget,
  usageError,
} from "../../scripts/catalog-v2/lib/http-guards.mjs";
import {
  allowedRequestHosts as migrateAllowedRequestHosts,
  downloadTarget as migrateDownloadTarget,
  fetchBounded as migrateFetchBounded,
  parseFlags as migrateParseFlags,
  requireFlag as migrateRequireFlag,
} from "../../scripts/catalog-v2/migrate-combined-release.mjs";
import { stringifyCanonical } from "../../lib/catalog-v2/catalog.mjs";
import {
  OWNERSHIP_FORMAT,
  OWNERSHIP_SCHEMA_VERSION,
  serializeOwnershipRegistry,
} from "../../lib/submissions/ownership.mjs";

function makeTempDir() {
  return mkdtempSync(path.join(tmpdir(), "catalog-v2-lib-guards-"));
}

function makeMockResponse({
  ok = true,
  status = 200,
  statusText = "OK",
  contentLength = null,
  chunks = [],
  nullBody = false,
  streamError = null,
} = {}) {
  let cancelled = false;
  let readerCancelled = false;
  const headers = new Headers();
  if (contentLength !== null) headers.set("content-length", String(contentLength));

  let body = null;
  if (!nullBody) {
    let idx = 0;
    body = {
      async cancel() {
        cancelled = true;
      },
      getReader() {
        return {
          async read() {
            if (idx < chunks.length) {
              const value = chunks[idx];
              idx += 1;
              return { done: false, value: new Uint8Array(value) };
            }
            if (streamError) {
              throw streamError;
            }
            return { done: true, value: undefined };
          },
          async cancel() {
            readerCancelled = true;
          },
        };
      },
    };
  }

  return {
    response: { ok, status, statusText, headers, body },
    wasCancelled: () => cancelled,
    wasReaderCancelled: () => readerCancelled,
  };
}

// ---------------------------------------------------------------------------
// fs-guards.mjs
// ---------------------------------------------------------------------------

test("fs-guards: isPlainObject distinguishes plain objects from arrays, null, and primitives", () => {
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject({ a: 1 }), true);
  assert.equal(isPlainObject(Object.create(null)), true);
  assert.equal(isPlainObject(null), false);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject("str"), false);
  assert.equal(isPlainObject(42), false);
  assert.equal(isPlainObject(undefined), false);
});

test("fs-guards: readBoundedRegularFile reads valid files and rejects missing, symlink, directory, and oversize files", () => {
  const dir = makeTempDir();
  try {
    const regularFile = path.join(dir, "sample.json");
    writeFileSync(regularFile, "hello", "utf8");
    const linkFile = path.join(dir, "link.json");
    symlinkSync(regularFile, linkFile);
    const subDir = path.join(dir, "subdir");
    mkdirSync(subDir);

    assert.equal(readBoundedRegularFile(regularFile, 10, "sample").toString("utf8"), "hello");
    assert.throws(
      () => readBoundedRegularFile(path.join(dir, "missing.json"), 10, "sample"),
      /sample ".*" is not readable\./,
    );
    assert.throws(
      () => readBoundedRegularFile(linkFile, 10, "sample"),
      /sample ".*" must be a regular non-symlink file\./,
    );
    assert.throws(
      () => readBoundedRegularFile(subDir, 10, "sample"),
      /sample ".*" must be a regular non-symlink file\./,
    );
    assert.throws(
      () => readBoundedRegularFile(regularFile, 4, "sample"),
      /sample ".*" exceeds 4 bytes\./,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fs-guards: writeFileAtomic writes with 0o600, overwrites atomically, and cleans up temp files on failure", () => {
  const dir = makeTempDir();
  try {
    const target = path.join(dir, "nested", "out.json");
    writeFileAtomic(target, Buffer.from("first", "utf8"));
    assert.equal(readFileSync(target, "utf8"), "first");
    assert.equal(statSync(target).mode & 0o777, 0o600);

    writeFileAtomic(target, Buffer.from("second", "utf8"));
    assert.equal(readFileSync(target, "utf8"), "second");
    assert.deepEqual(readdirSync(path.dirname(target)), ["out.json"]);

    // Attempting to overwrite a directory triggers rename failure and must clean up the temp file.
    const dirTarget = path.join(dir, "existing-dir");
    mkdirSync(dirTarget);
    assert.throws(() => writeFileAtomic(dirTarget, Buffer.from("fail", "utf8")));
    const leftoverTemps = readdirSync(dir).filter((name) => name.includes(".tmp-"));
    assert.deepEqual(leftoverTemps, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fs-guards: catalog, ownership, and submission manifest loaders validate and format errors", () => {
  const dir = makeTempDir();
  try {
    const validCatalogPath = path.join(dir, "catalog.json");
    const validCatalog = {
      format: "turboism.plugin.catalog",
      schemaVersion: 2,
      catalogVersion: 1,
      publishedAt: "2026-08-16T09:00:00Z",
      plugins: [],
    };
    writeFileSync(validCatalogPath, stringifyCanonical(validCatalog, "catalog"), "utf8");
    const loadedCatalog = loadValidatedCatalog(validCatalogPath);
    assert.equal(loadedCatalog.catalogVersion, 1);

    const badCatalogPath = path.join(dir, "bad-catalog.json");
    writeFileSync(badCatalogPath, JSON.stringify({ format: "wrong" }), "utf8");
    assert.throws(() => loadValidatedCatalog(badCatalogPath), /Invalid source catalog:/);

    const validOwnershipPath = path.join(dir, "ownership.json");
    const ownershipDoc = {
      format: OWNERSHIP_FORMAT,
      schemaVersion: OWNERSHIP_SCHEMA_VERSION,
      claims: {},
    };
    writeFileSync(validOwnershipPath, serializeOwnershipRegistry(ownershipDoc), "utf8");
    const loadedOwnership = loadOwnershipRegistry(validOwnershipPath);
    assert.deepEqual(loadedOwnership.claims, {});

    const badOwnershipPath = path.join(dir, "bad-ownership.json");
    writeFileSync(badOwnershipPath, JSON.stringify({ format: "wrong" }), "utf8");
    assert.throws(() => loadOwnershipRegistry(badOwnershipPath), /Invalid ownership registry:/);

    const nonObjectManifest = path.join(dir, "array-manifest.json");
    writeFileSync(nonObjectManifest, "[]", "utf8");
    assert.throws(
      () => loadSubmissionManifest(nonObjectManifest),
      /Invalid submission manifest JSON: must be an object/,
    );
    assert.throws(
      () =>
        loadSubmissionManifest(nonObjectManifest, {
          jsonErrorPrefix: `Invalid JSON in "${nonObjectManifest}"`,
        }),
      /Invalid JSON in ".*": must be an object/,
    );

    const invalidStructManifest = path.join(dir, "bad-manifest.json");
    writeFileSync(invalidStructManifest, JSON.stringify({}), "utf8");
    assert.throws(
      () => loadSubmissionManifest(invalidStructManifest),
      /Invalid submission manifest structure:/,
    );
    assert.throws(
      () =>
        loadSubmissionManifest(invalidStructManifest, {
          validationErrorPrefix: `Invalid submission manifest "${invalidStructManifest}"`,
        }),
      /Invalid submission manifest ".*":/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fs-guards: runCliIfMain invokes mainFn only when argv[1] resolves to metaUrl", async () => {
  let called = 0;
  const fakeScript = path.resolve("/tmp/fake-cli-entry.mjs");
  const metaUrl = pathToFileURL(fakeScript).href;

  assert.equal(
    runCliIfMain(metaUrl, async () => {
      called += 1;
    }, ["node"]),
    false,
  );
  assert.equal(
    runCliIfMain(metaUrl, async () => {
      called += 1;
    }, ["node", "/tmp/other.mjs"]),
    false,
  );
  assert.equal(called, 0);

  const ran = runCliIfMain(metaUrl, async () => {
    called += 1;
  }, ["node", fakeScript]);
  assert.equal(ran, true);
  assert.equal(called, 1);
});

// ---------------------------------------------------------------------------
// http-guards.mjs
// ---------------------------------------------------------------------------

test("http-guards: fail and usageError set expected error markers", () => {
  assert.throws(
    () => fail("boom"),
    (error) => error instanceof Error && error.message === "boom" && error.exited === true,
  );
  assert.throws(
    () => usageError("bad args"),
    (error) => error instanceof Error && error.message === "bad args" && error.usage === true,
  );
});

test("http-guards: parseFlags and requireFlag enforce strict flag validation", () => {
  const flags = parseFlags(["--catalog", "a.json", "--dry-run"], {
    strings: ["catalog"],
    booleans: ["dry-run"],
  });
  assert.deepEqual(flags, { catalog: "a.json", "dry-run": true });
  assert.equal(requireFlag(flags, "catalog"), "a.json");
  assert.equal(requireFlag(flags, "catalog", { requireString: true }), "a.json");

  // Default requireFlag allows non-string truthy values; requireString rejects them.
  assert.equal(requireFlag({ count: 5 }, "count"), 5);
  assert.throws(
    () => requireFlag({ count: 5 }, "count", { requireString: true }),
    (error) => error.usage === true && /missing required flag --count/.test(error.message),
  );
  assert.throws(
    () => requireFlag({ catalog: "" }, "catalog"),
    (error) => error.usage === true && /missing required flag --catalog/.test(error.message),
  );
  assert.throws(
    () => parseFlags(["positional"], { strings: ["catalog"] }),
    (error) => error.usage === true && /unexpected positional argument/.test(error.message),
  );
  assert.throws(
    () => parseFlags(["--unknown", "1"], { strings: ["catalog"] }),
    (error) => error.usage === true && /unknown flag --unknown/.test(error.message),
  );
  assert.throws(
    () => parseFlags(["--catalog"], { strings: ["catalog"] }),
    (error) => error.usage === true && /flag --catalog requires a value/.test(error.message),
  );
});

test("http-guards: allowedRequestHosts enforces HTTPS and localhost-only HTTP without credentials", () => {
  const httpsNet = allowedRequestHosts("https://api.github.com", "https://uploads.github.com");
  assert.equal(httpsNet.allowHttp, false);
  assert.deepEqual([...httpsNet.hosts], ["api.github.com", "uploads.github.com"]);

  const localNet = allowedRequestHosts("http://127.0.0.1:4123", "http://localhost:4124");
  assert.equal(localNet.allowHttp, true);
  assert.deepEqual([...localNet.hosts], ["127.0.0.1:4123", "localhost:4124"]);

  assert.throws(
    () => allowedRequestHosts("http://example.com"),
    (error) => error.usage === true && /local test endpoint/.test(error.message),
  );
  assert.throws(
    () => allowedRequestHosts("https://user:pass@api.github.com"),
    (error) => error.usage === true && /must not contain credentials/.test(error.message),
  );
  assert.throws(
    () => allowedRequestHosts("ftp://example.com"),
    (error) => error.usage === true && /must use HTTP or HTTPS/.test(error.message),
  );
  assert.throws(
    () => allowedRequestHosts("not-a-url"),
    (error) => error.usage === true && /must be absolute/.test(error.message),
  );
});

test("http-guards: uploadTarget and downloadTarget validate hosts and remapping", () => {
  assert.equal(
    uploadTarget(
      "https://uploads.github.com/repos/turboism/repo/releases/42/assets{?name,label}",
      "turboism",
      "repo",
      "demo 1.jar",
      "https://api.github.com",
    ),
    "https://uploads.github.com/repos/turboism/repo/releases/42/assets?name=demo%201.jar",
  );
  assert.equal(
    uploadTarget(
      "http://127.0.0.1:9000/repos/turboism/repo/releases/42/assets{?name,label}",
      "turboism",
      "repo",
      "demo.jar",
      "http://127.0.0.1:9000",
    ),
    "http://127.0.0.1:9000/repos/turboism/repo/releases/42/assets?name=demo.jar",
  );
  assert.throws(
    () =>
      uploadTarget(
        "https://evil.example.com/repos/turboism/repo/releases/42/assets",
        "turboism",
        "repo",
        "demo.jar",
        "https://api.github.com",
      ),
    (error) => error.exited === true && /not the approved upload host/.test(error.message),
  );
  assert.throws(
    () =>
      uploadTarget(
        "http://uploads.github.com/repos/turboism/repo/releases/42/assets",
        "turboism",
        "repo",
        "demo.jar",
        "https://api.github.com",
        { invalidEndpointLabel: "valid upload endpoint" },
      ),
    (error) => error.exited === true && /is not a valid upload endpoint/.test(error.message),
  );

  assert.equal(
    downloadTarget(
      "https://github.com/turboism/repo/releases/download/v1/a.jar",
      "https://github.com",
    ),
    "https://github.com/turboism/repo/releases/download/v1/a.jar",
  );
  assert.equal(
    downloadTarget(
      "https://github.com/turboism/repo/releases/download/v1/a.jar",
      "http://127.0.0.1:8080",
    ),
    "http://127.0.0.1:8080/turboism/repo/releases/download/v1/a.jar",
  );
  assert.throws(
    () => downloadTarget("http://127.0.0.1:8080/turboism/repo/a.jar", "http://127.0.0.1:8080"),
    (error) => error.exited === true && /cannot remap download URL/.test(error.message),
  );
  assert.equal(
    downloadTarget("http://127.0.0.1:8080/turboism/repo/a.jar", "http://127.0.0.1:8080", {
      allowAlreadyRemapped: true,
    }),
    "http://127.0.0.1:8080/turboism/repo/a.jar",
  );
});

test("http-guards: readResponseBounded enforces Content-Length, stream caps, null-body, and error modes", async () => {
  const okMock = makeMockResponse({
    contentLength: 5,
    chunks: [Buffer.from("he"), Buffer.from("llo")],
  });
  const okBytes = await readResponseBounded(okMock.response, 10, "https://example.com/ok");
  assert.equal(okBytes.toString("utf8"), "hello");

  const badLenMock = makeMockResponse({ contentLength: "-1" });
  await assert.rejects(
    () => readResponseBounded(badLenMock.response, 10, "https://example.com/bad-len"),
    (error) => error.exited === true && /invalid Content-Length/.test(error.message),
  );
  assert.equal(badLenMock.wasCancelled(), true);

  const declaredOverMock = makeMockResponse({ contentLength: 100 });
  await assert.rejects(
    () => readResponseBounded(declaredOverMock.response, 10, "https://example.com/big"),
    (error) =>
      error.exited === true && /declares 100 bytes, exceeding the 10-byte cap/.test(error.message),
  );
  assert.equal(declaredOverMock.wasCancelled(), true);

  const streamOverMock = makeMockResponse({
    chunks: [Buffer.from("123456"), Buffer.from("78901")],
  });
  await assert.rejects(
    () => readResponseBounded(streamOverMock.response, 10, "https://example.com/stream-big"),
    (error) => error.exited === true && /exceeded the 10-byte cap/.test(error.message),
  );
  assert.equal(streamOverMock.wasReaderCancelled(), true);

  const nullBodyMock = makeMockResponse({ nullBody: true });
  assert.equal(
    (await readResponseBounded(nullBodyMock.response, 10, "https://example.com/empty")).byteLength,
    0,
  );
  await assert.rejects(
    () =>
      readResponseBounded(nullBodyMock.response, 10, "https://example.com/empty", {
        allowNullBody: false,
      }),
    (error) => error.exited === true && /response body is missing/.test(error.message),
  );

  const rawErr = new Error("socket reset");
  const wrappedErrMock = makeMockResponse({ streamError: rawErr });
  await assert.rejects(
    () => readResponseBounded(wrappedErrMock.response, 10, "https://example.com/err"),
    (error) => error.exited === true && /failed mid-stream: socket reset/.test(error.message),
  );
  assert.equal(wrappedErrMock.wasReaderCancelled(), true);

  const rawErrMock = makeMockResponse({ streamError: rawErr });
  await assert.rejects(
    () =>
      readResponseBounded(rawErrMock.response, 10, "https://example.com/err", {
        wrapStreamError: false,
      }),
    (error) => error === rawErr,
  );
  assert.equal(rawErrMock.wasReaderCancelled(), true);
});

test("http-guards: fetchBounded uses injectable fetch transport and cancels body on non-OK status", async () => {
  const seen = [];
  const okMock = makeMockResponse({ chunks: [Buffer.from("payload")] });
  const bytes = await fetchBounded("https://api.github.com/test", 16, {
    fetchImpl: async (url, opts) => {
      seen.push({ url, opts });
      return okMock.response;
    },
    approvedHosts: new Set(["api.github.com"]),
    allowHttp: false,
  });
  assert.equal(bytes.toString("utf8"), "payload");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://api.github.com/test");
  assert.equal(seen[0].opts.allowHttp, false);

  const errMock = makeMockResponse({ ok: false, status: 503, statusText: "Service Unavailable" });
  await assert.rejects(
    () =>
      fetchBounded("https://api.github.com/fail", 16, {
        fetchImpl: async () => errMock.response,
      }),
    (error) =>
      error.exited === true && /download failed: 503 Service Unavailable/.test(error.message),
  );
  assert.equal(errMock.wasCancelled(), true);
});

test("migrate-combined-release re-exports preserve signatures and behavior", () => {
  assert.equal(migrateParseFlags, parseFlags);
  assert.equal(migrateRequireFlag, requireFlag);
  assert.equal(migrateAllowedRequestHosts, allowedRequestHosts);
  assert.equal(
    migrateDownloadTarget("http://127.0.0.1:8080/a.jar", "http://127.0.0.1:8080"),
    "http://127.0.0.1:8080/a.jar",
  );
  assert.equal(typeof migrateFetchBounded, "function");
});
