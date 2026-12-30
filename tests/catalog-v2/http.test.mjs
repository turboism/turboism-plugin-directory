import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createPublicKey } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CATALOG_CACHE_CONTROL,
  CATALOG_CONTENT_TYPE,
  NEGOTIATION_VARY,
  SEARCH_CACHE_CONTROL,
  SEARCH_CONTENT_TYPE,
  SIGNATURE_CONTENT_TYPE,
  getSearchResponseCacheStatsForTest,
  loadVerifiedCurrentGeneration,
  renderCatalogResponse,
  renderSearchResponse,
  renderSignatureResponse,
  resetSearchResponseCacheForTest,
  resetVerifiedGenerationCacheForTest,
  serveLiveCatalog,
  serveLiveSignature,
  serveLiveSearch,
} from "../../lib/catalog-v2/http.mjs";
import { verifyCatalogBytes } from "../../lib/catalog-v2/catalog.mjs";
import { deployPair, makeCatalog, makeKeyPair, makePlugin, makeRelease } from "./fixtures.mjs";
import { stringifyCanonical } from "../../lib/catalog-v2/catalog.mjs";

const BASE = "https://plugin.turboism.dev";

function tempDir() {
  return mkdtempSync(path.join(tmpdir(), "catalog-v2-http-"));
}

const request = (pathname, { method = "GET", headers = {} } = {}) =>
  new Request(`${BASE}${pathname}`, { method, headers });

const storageFor = (dir) => ({
  dir,
  trustedKeysFile: path.join(dir, "trusted-keys.json"),
  env: {},
});

test("without a provisioned pair every endpoint fails closed with 503 catalog_unavailable", async () => {
  const dir = tempDir();
  try {
    const storage = storageFor(dir);
    for (const [pathname, serve] of [
      ["/api/v2/catalog.json", serveLiveCatalog],
      ["/api/v2/catalog.json.sig", serveLiveSignature],
      ["/api/v2/plugins", serveLiveSearch],
    ]) {
      const response = await serve(request(pathname), storage);
      assert.equal(response.status, 503);
      const envelope = JSON.parse(await response.text());
      assert.equal(envelope.error.code, "catalog_unavailable");
      assert.equal(response.headers.get("content-type"), "application/json");
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.equal(response.headers.get("access-control-allow-origin"), "*");
      assert.equal(response.headers.get("cache-control"), null);
      assert.equal(response.headers.get("vary"), NEGOTIATION_VARY);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fail-closed errors never leak paths or stacks", async () => {
  const dir = tempDir();
  try {
    const response = await serveLiveCatalog(request("/api/v2/catalog.json"), storageFor(dir));
    const body = await response.text();
    assert.ok(!body.includes(dir));
    assert.ok(!body.includes("Error"));
    assert.ok(!body.includes("public"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("catalog endpoint serves exact identity bytes with v2 media type, ETag, and cache policy", async () => {
  const dir = tempDir();
  try {
    const deployed = deployPair(dir);
    const storage = storageFor(dir);
    const response = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
    assert.equal(response.status, 200);
    const body = Buffer.from(await response.arrayBuffer());
    assert.ok(body.equals(deployed.catalogBytes));
    assert.equal(response.headers.get("content-type"), CATALOG_CONTENT_TYPE);
    assert.equal(CATALOG_CACHE_CONTROL, "public, max-age=60, stale-while-revalidate=86400");
    assert.equal(response.headers.get("cache-control"), CATALOG_CACHE_CONTROL);
    assert.equal(
      response.headers.get("etag"),
      `"${createHash("sha256").update(deployed.catalogBytes).digest("hex")}"`,
    );
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("vary"), NEGOTIATION_VARY);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("signature endpoint serves exact envelope bytes", async () => {
  const dir = tempDir();
  try {
    deployPair(dir);
    const storage = storageFor(dir);
    const response = await serveLiveSignature(request("/api/v2/catalog.json.sig"), storage);
    assert.equal(response.status, 200);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(
      body.toString("utf8"),
      readFileSync(path.join(dir, "generations", "00000001", "catalog.json.sig"), "utf8"),
    );
    assert.equal(response.headers.get("content-type"), SIGNATURE_CONTENT_TYPE);
    assert.equal(response.headers.get("cache-control"), CATALOG_CACHE_CONTROL);
    assert.ok(response.headers.get("etag"));
    assert.equal(response.headers.get("vary"), NEGOTIATION_VARY);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HEAD returns the same headers with no body and a Content-Length", async () => {
  const dir = tempDir();
  try {
    const deployed = deployPair(dir);
    const storage = storageFor(dir);
    const get = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
    const head = await serveLiveCatalog(
      request("/api/v2/catalog.json", { method: "HEAD" }),
      storage,
      true,
    );
    assert.equal(head.status, 200);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    assert.equal(head.headers.get("etag"), get.headers.get("etag"));
    assert.equal(head.headers.get("vary"), NEGOTIATION_VARY);
    assert.equal(head.headers.get("content-length"), String(deployed.catalogBytes.byteLength));
    const searchHead = await serveLiveSearch(
      request("/api/v2/plugins", { method: "HEAD" }),
      storage,
      true,
    );
    assert.equal(searchHead.status, 200);
    assert.equal((await searchHead.arrayBuffer()).byteLength, 0);
    assert.ok(Number(searchHead.headers.get("content-length")) > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("If-None-Match returns 304 with no body on every endpoint", async () => {
  const dir = tempDir();
  try {
    deployPair(dir);
    const storage = storageFor(dir);
    for (const [pathname, serve] of [
      ["/api/v2/catalog.json", serveLiveCatalog],
      ["/api/v2/catalog.json.sig", serveLiveSignature],
      ["/api/v2/plugins", serveLiveSearch],
    ]) {
      const first = await serve(request(pathname), storage);
      const etag = first.headers.get("etag");
      const revalidated = await serve(
        request(pathname, { headers: { "If-None-Match": etag } }),
        storage,
      );
      assert.equal(revalidated.status, 304, pathname);
      assert.equal((await revalidated.arrayBuffer()).byteLength, 0);
      assert.equal(revalidated.headers.get("etag"), etag);
      assert.equal(revalidated.headers.get("vary"), NEGOTIATION_VARY);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("If-None-Match with a weak or star value also revalidates", async () => {
  const dir = tempDir();
  try {
    deployPair(dir);
    const storage = storageFor(dir);
    const etag = (await serveLiveCatalog(request("/api/v2/catalog.json"), storage)).headers.get(
      "etag",
    );
    assert.equal(
      (
        await serveLiveCatalog(
          request("/api/v2/catalog.json", { headers: { "If-None-Match": `W/${etag}` } }),
          storage,
        )
      ).status,
      304,
    );
    assert.equal(
      (
        await serveLiveCatalog(
          request("/api/v2/catalog.json", { headers: { "If-None-Match": "*" } }),
          storage,
        )
      ).status,
      304,
    );
    assert.equal(
      (
        await serveLiveCatalog(
          request("/api/v2/catalog.json", { headers: { "If-None-Match": '"not-the-tag"' } }),
          storage,
        )
      ).status,
      200,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Accept negotiation: version=1 and unrelated media types return 406 not_acceptable", async () => {
  const dir = tempDir();
  try {
    deployPair(dir);
    const storage = storageFor(dir);
    const versionOne = await serveLiveCatalog(
      request("/api/v2/catalog.json", {
        headers: { Accept: "application/vnd.turboism.plugin-catalog+json;version=1" },
      }),
      storage,
    );
    assert.equal(versionOne.status, 406);
    const envelope = JSON.parse(await versionOne.text());
    assert.equal(envelope.error.code, "not_acceptable");
    assert.equal(versionOne.headers.get("vary"), NEGOTIATION_VARY);
    const html = await serveLiveSearch(
      request("/api/v2/plugins", { headers: { Accept: "text/html" } }),
      storage,
    );
    assert.equal(html.status, 406);
    const json = await serveLiveSearch(
      request("/api/v2/plugins", { headers: { Accept: "application/json" } }),
      storage,
    );
    assert.equal(json.status, 200);
    const star = await serveLiveCatalog(
      request("/api/v2/catalog.json", { headers: { Accept: "*/*" } }),
      storage,
    );
    assert.equal(star.status, 200);
    const v2 = await serveLiveCatalog(
      request("/api/v2/catalog.json", {
        headers: { Accept: "application/vnd.turboism.plugin-catalog+json;version=2" },
      }),
      storage,
    );
    assert.equal(v2.status, 200);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("search endpoint returns the canonical discovery response and 400 invalid_query with field", async () => {
  const dir = tempDir();
  try {
    const plugins = [
      makePlugin({
        releases: [
          makeRelease({ version: "0.1.0", publishedAt: "2026-08-15T00:00:00Z" }),
          makeRelease({ version: "0.2.0", publishedAt: "2026-08-20T00:00:00Z" }),
        ],
      }),
      makePlugin({
        id: "dev.acme.plugin.palette-helper",
        slug: "palette-helper",
        name: "Palette Helper",
        trust: "reviewed-third-party",
        author: "Acme Studio",
        releases: [
          makeRelease({
            version: "0.1.0",
            channel: "stable",
            publishedAt: "2026-08-12T00:00:00Z",
            category: "rendering",
            tags: ["color", "palette"],
            requiresCubism: false,
            cubismVersions: [],
          }),
        ],
      }),
    ];
    deployPair(dir, { plugins });
    const storage = storageFor(dir);
    const response = await serveLiveSearch(
      request("/api/v2/plugins?q=palette&pageSize=1"),
      storage,
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), SEARCH_CONTENT_TYPE);
    assert.equal(response.headers.get("cache-control"), SEARCH_CACHE_CONTROL);
    assert.equal(response.headers.get("vary"), NEGOTIATION_VARY);
    const body = JSON.parse(await response.text());
    assert.equal(body.format, "turboism.plugin.search");
    assert.equal(body.schemaVersion, 2);
    assert.equal(body.query.q, "palette");
    assert.deepEqual(body.pagination, {
      page: 1,
      pageSize: 1,
      totalItems: 1,
      totalPages: 1,
      hasPrevious: false,
      hasNext: false,
    });
    assert.equal(body.items[0].id, "dev.acme.plugin.palette-helper");
    assert.equal(body.items[0].latestCompatibleRelease.category, "rendering");
    assert.ok(!("category" in body.items[0]));

    const invalid = await serveLiveSearch(request("/api/v2/plugins?unknown=1"), storage);
    assert.equal(invalid.status, 400);
    const errorEnvelope = JSON.parse(await invalid.text());
    assert.deepEqual(errorEnvelope.error, {
      code: "invalid_query",
      message: "unknown query parameter",
      field: "unknown",
    });
    assert.deepEqual(Object.keys(errorEnvelope), ["error"]);
    assert.equal(invalid.headers.get("vary"), NEGOTIATION_VARY);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tampered deployed catalog fails closed with 500 catalog_invalid", async () => {
  const dir = tempDir();
  try {
    deployPair(dir);
    const catalogFile = path.join(dir, "generations", "00000001", "catalog.json");
    const bytes = Buffer.from(readFileSync(catalogFile, "utf8"));
    bytes[bytes.length - 1] = bytes[bytes.length - 1] === 0x7d ? 0x7e : 0x7d;
    writeFileSync(catalogFile, bytes);
    const storage = storageFor(dir);
    for (const [pathname, serve] of [
      ["/api/v2/catalog.json", serveLiveCatalog],
      ["/api/v2/catalog.json.sig", serveLiveSignature],
      ["/api/v2/plugins", serveLiveSearch],
    ]) {
      const response = await serve(request(pathname), storage);
      assert.equal(response.status, 500);
      const envelope = JSON.parse(await response.text());
      assert.equal(envelope.error.code, "catalog_invalid");
      assert.equal(response.headers.get("vary"), NEGOTIATION_VARY);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a pair signed with a test-purpose key is rejected by production routes", async () => {
  const dir = tempDir();
  try {
    deployPair(dir, { purpose: "test" });
    const storage = storageFor(dir);
    const response = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
    assert.equal(response.status, 500);
    const envelope = JSON.parse(await response.text());
    assert.equal(envelope.error.code, "catalog_invalid");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the committed production allowlist carries exactly the reviewed turboism-official-v1 and v2 public keys", async () => {
  const allowlist = JSON.parse(
    readFileSync(path.join(process.cwd(), "lib", "catalog-v2", "trusted-keys.json"), "utf8"),
  );
  const expectedFingerprints = {
    "turboism-official-v1": {
      pemSha256: "7d143588b7402d233d374e6701b7dd818503c899f69aa28f7ae21461ef639718",
      derSha256: "53bcd1e36aa9d8af00de14be0619079136e3cfe0078dc5ad85d5d2328ed0eb83",
    },
    "turboism-official-v2": {
      pemSha256: "3cac2fc2af2a7431f4c26469451e4023f9894c5655d148a4bdcb0a8f49a43c2b",
      derSha256: "fe22e97c50d770b4776bdb0c1e6e957cab3cd10b4efa4b3f6715668089a1630e",
    },
  };
  assert.deepEqual(Object.keys(allowlist), Object.keys(expectedFingerprints));
  for (const [keyId, fingerprints] of Object.entries(expectedFingerprints)) {
    const entry = allowlist[keyId];
    assert.equal(entry.purpose, "production");
    assert.equal(typeof entry.pem, "string");
    // Public-only: no private-key marker may exist in the allowlist.
    assert.doesNotMatch(
      entry.pem,
      /PRIVATE KEY/,
      "the committed allowlist must never carry private-key material",
    );
    const publicKey = createPublicKey(entry.pem);
    assert.equal(publicKey.asymmetricKeyType, "ed25519");
    assert.equal(createHash("sha256").update(entry.pem).digest("hex"), fingerprints.pemSha256);
    const spkiDer = Buffer.from(
      entry.pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""),
      "base64",
    );
    assert.equal(createHash("sha256").update(spkiDer).digest("hex"), fingerprints.derSha256);
  }
});

test("served catalog and signature form a verifiable pair", async () => {
  const dir = tempDir();
  try {
    const deployed = deployPair(dir);
    const storage = storageFor(dir);
    const catalogResponse = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
    const sigResponse = await serveLiveSignature(request("/api/v2/catalog.json.sig"), storage);
    const verified = verifyCatalogBytes(
      Buffer.from(await catalogResponse.arrayBuffer()),
      Buffer.from(await sigResponse.arrayBuffer()),
      deployed.allowlist,
      { requireProduction: true },
    );
    assert.ok(verified.ok, JSON.stringify(verified.errors));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("search with a yanked-only catalog still serves a valid response", async () => {
  const dir = tempDir();
  try {
    deployPair(dir, { plugins: [] });
    const storage = storageFor(dir);
    const response = await serveLiveSearch(request("/api/v2/plugins"), storage);
    assert.equal(response.status, 200);
    const body = JSON.parse(await response.text());
    assert.deepEqual(body.items, []);
    assert.equal(body.pagination.totalPages, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("catalog key order in deployed bytes is canonical and deterministic", async () => {
  const dir = tempDir();
  try {
    const first = deployPair(dir);
    const second = deployPair(path.join(dir, "again"));
    assert.equal(first.catalogBytes.toString("utf8"), second.catalogBytes.toString("utf8"));
    const parsed = JSON.parse(first.catalogBytes.toString("utf8"));
    assert.deepEqual(Object.keys(parsed), [
      "format",
      "schemaVersion",
      "catalogVersion",
      "publishedAt",
      "plugins",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("hostile CATALOG_V2_* environment variables are NEVER consulted by routes", async () => {
  const provisionedDir = tempDir();
  try {
    // Distinguishable provisioned fixture: a catalog identity that can never
    // collide with the curated production catalog, so a route that consulted
    // the hostile env would return observably different bytes than the real
    // default production root.
    deployPair(provisionedDir, {
      catalog: makeCatalog({
        catalogVersion: 99,
        publishedAt: "2026-08-15T00:00:00Z",
        plugins: [
          makePlugin({
            id: "dev.turboism.plugin.hostile-decoy",
            slug: "hostile-decoy",
            name: "Hostile Decoy",
            summary: "hostile env decoy",
          }),
        ],
      }),
    });
    // The fixture is genuinely distinguishable from the default production
    // root: the explicit storage seam serves the decoy with 200, and its
    // bytes differ from the baseline bytes whatever the publication state
    // happens to be (provisioned 200 or unprovisioned 503).
    const decoyResponse = await serveLiveCatalog(
      request("/api/v2/catalog.json"),
      storageFor(provisionedDir),
    );
    assert.equal(decoyResponse.status, 200);
    const decoyBytes = Buffer.from(await decoyResponse.arrayBuffer());
    const decoySearch = await serveLiveSearch(
      request("/api/v2/plugins"),
      storageFor(provisionedDir),
    );
    assert.equal(decoySearch.status, 200);

    // Baseline: the real default storage with no hostile env. This captures
    // the production publication state at run time — provisioned (200) or
    // not (503) — deterministically instead of hard-coding either status.
    const baselineCatalog = await serveLiveCatalog(request("/api/v2/catalog.json"));
    const baselineSearch = await serveLiveSearch(request("/api/v2/plugins"));
    const baselineCatalogBytes = Buffer.from(await baselineCatalog.arrayBuffer());
    const baselineSearchBytes = Buffer.from(await baselineSearch.arrayBuffer());
    assert.ok(
      !baselineCatalogBytes.equals(decoyBytes),
      "hostile fixture must be distinguishable from the default production root",
    );

    const previousStorage = process.env.CATALOG_V2_STORAGE_DIR;
    const previousKeys = process.env.CATALOG_V2_TRUSTED_KEYS_FILE;
    process.env.CATALOG_V2_STORAGE_DIR = provisionedDir;
    process.env.CATALOG_V2_TRUSTED_KEYS_FILE = path.join(provisionedDir, "trusted-keys.json");
    try {
      // Default storage (no injected object) must ignore the hostile env and
      // read the real production root: catalog and search responses must equal
      // the baseline in status, relevant headers, and exact bytes, whether the
      // baseline is a provisioned 200 or an unprovisioned 503.
      const catalog = await serveLiveCatalog(request("/api/v2/catalog.json"));
      assert.equal(catalog.status, baselineCatalog.status);
      assert.equal(
        catalog.headers.get("content-type"),
        baselineCatalog.headers.get("content-type"),
      );
      assert.equal(
        catalog.headers.get("cache-control"),
        baselineCatalog.headers.get("cache-control"),
      );
      assert.equal(catalog.headers.get("etag"), baselineCatalog.headers.get("etag"));
      assert.equal(
        catalog.headers.get("access-control-allow-origin"),
        baselineCatalog.headers.get("access-control-allow-origin"),
      );
      assert.equal(
        catalog.headers.get("x-content-type-options"),
        baselineCatalog.headers.get("x-content-type-options"),
      );
      assert.ok(Buffer.from(await catalog.arrayBuffer()).equals(baselineCatalogBytes));

      const search = await serveLiveSearch(request("/api/v2/plugins"));
      assert.equal(search.status, baselineSearch.status);
      assert.equal(search.headers.get("content-type"), baselineSearch.headers.get("content-type"));
      assert.equal(
        search.headers.get("cache-control"),
        baselineSearch.headers.get("cache-control"),
      );
      assert.equal(search.headers.get("etag"), baselineSearch.headers.get("etag"));
      assert.equal(
        search.headers.get("access-control-allow-origin"),
        baselineSearch.headers.get("access-control-allow-origin"),
      );
      assert.equal(
        search.headers.get("x-content-type-options"),
        baselineSearch.headers.get("x-content-type-options"),
      );
      assert.ok(Buffer.from(await search.arrayBuffer()).equals(baselineSearchBytes));
    } finally {
      if (previousStorage === undefined) delete process.env.CATALOG_V2_STORAGE_DIR;
      else process.env.CATALOG_V2_STORAGE_DIR = previousStorage;
      if (previousKeys === undefined) delete process.env.CATALOG_V2_TRUSTED_KEYS_FILE;
      else process.env.CATALOG_V2_TRUSTED_KEYS_FILE = previousKeys;
    }
  } finally {
    rmSync(provisionedDir, { recursive: true, force: true });
  }
});

test("HEAD mirrors GET for error responses: same status, Content-Length, no body", async () => {
  const dir = tempDir();
  try {
    // 503: unprovisioned storage.
    const storage = storageFor(dir);
    const get = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
    assert.equal(get.status, 503);
    const getBody = await get.text();
    const head = await serveLiveCatalog(
      request("/api/v2/catalog.json", { method: "HEAD" }),
      storage,
      true,
    );
    assert.equal(head.status, 503);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    assert.equal(head.headers.get("content-length"), String(Buffer.byteLength(getBody)));
    // 400: provisioned storage with an invalid query.
    deployPair(dir);
    const getSearch = await serveLiveSearch(request("/api/v2/plugins?unknown=1"), storage);
    assert.equal(getSearch.status, 400);
    const headSearch = await serveLiveSearch(
      request("/api/v2/plugins?unknown=1", { method: "HEAD" }),
      storage,
      true,
    );
    assert.equal(headSearch.status, 400);
    assert.equal(
      headSearch.headers.get("content-length"),
      String(Buffer.byteLength(await getSearch.text())),
    );
    // 500: provisioned storage with a tampered catalog.
    const catalogFile = path.join(dir, "generations", "00000001", "catalog.json");
    const bytes = Buffer.from(readFileSync(catalogFile, "utf8"));
    bytes[bytes.length - 1] = bytes[bytes.length - 1] === 0x7d ? 0x7e : 0x7d;
    writeFileSync(catalogFile, bytes);
    const getBroken = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
    assert.equal(getBroken.status, 500);
    const headBroken = await serveLiveCatalog(
      request("/api/v2/catalog.json", { method: "HEAD" }),
      storage,
      true,
    );
    assert.equal(headBroken.status, 500);
    assert.equal(
      headBroken.headers.get("content-length"),
      String(Buffer.byteLength(await getBroken.text())),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Accept negotiation honors q=0, malformed qvalues, and requires vendor version=2", async () => {
  const dir = tempDir();
  try {
    deployPair(dir);
    const storage = storageFor(dir);
    const cases = [
      [{ Accept: "application/vnd.turboism.plugin-catalog+json;version=2;q=0" }, 406],
      [{ Accept: "application/json;q=0" }, 406],
      [{ Accept: "*/*;q=0" }, 406],
      [{ Accept: "application/*;q=0" }, 406],
      [{ Accept: "application/json;q=banana" }, 406],
      [{ Accept: "application/json;q=0.5" }, 200],
      [{ Accept: "application/vnd.turboism.plugin-catalog+json" }, 406], // vendor type requires version=2
      [{ Accept: "application/vnd.turboism.plugin-catalog+json;version=2;q=0.5" }, 200],
      [{ Accept: "text/html, application/json;q=0.8" }, 200],
      [{ Accept: "application/json;q=0, */*;q=0" }, 406],
      [{ Accept: "application/json; version=2" }, 200], // irrelevant params on generic types are fine
      [{ Accept: "application/json;q=1.000" }, 200],
      [{ Accept: "application/json;q=0.000" }, 406],
      [{ Accept: "application/vnd.turboism.plugin-catalog+json;version=1" }, 406],
      [{ Accept: "application/vnd.turboism.plugin-catalog+json;version=2;version=2" }, 406], // duplicate param
      [{ Accept: "application/vnd.turboism.plugin-catalog+json;version" }, 406], // missing value
      [{ Accept: "broken" }, 406],
    ];
    for (const [headers, expected] of cases) {
      const response = await serveLiveCatalog(
        request("/api/v2/catalog.json", { headers }),
        storage,
      );
      assert.equal(response.status, expected, JSON.stringify(headers));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("generation pointer: missing, torn, escaping, and symlinked pointers fail closed", async () => {
  const dir = tempDir();
  try {
    const { commitPointer, loadCurrentGeneration, POINTER_FILE } =
      await import("../../lib/catalog-v2/storage.mjs");
    deployPair(dir);
    const storage = storageFor(dir);
    assert.equal((await serveLiveCatalog(request("/api/v2/catalog.json"), storage)).status, 200);
    // Missing pointer -> 503.
    rmSync(path.join(dir, POINTER_FILE));
    assert.equal((await serveLiveCatalog(request("/api/v2/catalog.json"), storage)).status, 503);
    // Torn pointer (garbage) -> 503.
    writeFileSync(path.join(dir, POINTER_FILE), "00000002x!");
    assert.equal((await serveLiveCatalog(request("/api/v2/catalog.json"), storage)).status, 503);
    assert.equal(loadCurrentGeneration(dir).ok, false);
    // Escaping pointer -> 503 (traversal is rejected by the id grammar).
    writeFileSync(path.join(dir, POINTER_FILE), "../escape");
    assert.equal((await serveLiveCatalog(request("/api/v2/catalog.json"), storage)).status, 503);
    // Pointer to a missing generation -> 503.
    writeFileSync(path.join(dir, POINTER_FILE), "00000099");
    assert.equal((await serveLiveCatalog(request("/api/v2/catalog.json"), storage)).status, 503);
    // Pointer whose generation directory is a symlink -> 503 (symlink escape).
    const outside = tempDir();
    try {
      writeFileSync(path.join(dir, POINTER_FILE), "00000007");
      symlinkSync(outside, path.join(dir, "generations", "00000007"));
      const response = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
      assert.equal(response.status, 503);
      const envelope = JSON.parse(await response.text());
      assert.equal(envelope.error.code, "catalog_unavailable");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
    // Restore a valid pointer for subsequent assertions.
    const restored = commitPointer(dir, "00000001");
    assert.ok(restored.ok);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("replacement and rollback: the pointer is the single atomic switch", async () => {
  const dir = tempDir();
  try {
    const { commitPointer, stageGeneration } = await import("../../lib/catalog-v2/storage.mjs");
    const first = deployPair(dir);
    const storage = storageFor(dir);
    const firstResponse = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
    const firstBody = Buffer.from(await firstResponse.arrayBuffer());
    assert.ok(firstBody.equals(first.catalogBytes));
    // Publish a second generation with different bytes, signed with its own
    // key id; both keys stay in the allowlist so each generation verifies.
    const secondCatalog = makeCatalog({ catalogVersion: 2 });
    const secondBytes = Buffer.from(stringifyCanonical(secondCatalog, "catalog"));
    const secondKeys = makeKeyPair();
    const { signCatalogBytes } = await import("../../lib/catalog-v2/catalog.mjs");
    const signed = signCatalogBytes(secondBytes, secondKeys.privateKey, "turboism-test-v2-b");
    assert.ok(signed.ok);
    const secondSig = Buffer.from(stringifyCanonical(signed.envelope, "envelope"), "utf8");
    const combinedAllowlist = {
      ...first.allowlist,
      "turboism-test-v2-b": { pem: secondKeys.publicKey, purpose: "production" },
    };
    writeFileSync(path.join(dir, "trusted-keys.json"), JSON.stringify(combinedAllowlist));
    const staged = stageGeneration(dir, "00000002", secondBytes, secondSig);
    assert.ok(staged.ok);
    // Fault injection: the pointer was NOT committed; the old generation is served.
    const stillOld = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
    assert.ok(Buffer.from(await stillOld.arrayBuffer()).equals(first.catalogBytes));
    // Commit the pointer: the new generation is served atomically.
    assert.ok(commitPointer(dir, "00000002").ok);
    const nowNew = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
    const newBody = Buffer.from(await nowNew.arrayBuffer());
    assert.ok(newBody.equals(secondBytes));
    assert.equal(JSON.parse(newBody.toString("utf8")).catalogVersion, 2);
    // Rollback: point back at generation 1; the old pair is served again.
    assert.ok(commitPointer(dir, "00000001").ok);
    const rolledBack = await serveLiveCatalog(request("/api/v2/catalog.json"), storage);
    assert.ok(Buffer.from(await rolledBack.arrayBuffer()).equals(first.catalogBytes));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("publish staging refuses to overwrite an existing generation", async () => {
  const dir = tempDir();
  try {
    const { stageGeneration } = await import("../../lib/catalog-v2/storage.mjs");
    deployPair(dir);
    const staged = stageGeneration(dir, "00000001", Buffer.from("x"), Buffer.from("y"));
    assert.ok(!staged.ok);
    assert.ok(staged.message.includes("already exists"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadVerifiedCurrentGeneration precomputes immutable metadata and zero-copy responses preserve exact bytes", async () => {
  resetVerifiedGenerationCacheForTest();
  const dir = tempDir();
  try {
    const deployed = deployPair(dir);
    const storage = storageFor(dir);
    const loaded = loadVerifiedCurrentGeneration(storage.dir, storage.trustedKeysFile);
    assert.equal(loaded.ok, true);

    const expectedCatalogSha256 = createHash("sha256").update(deployed.catalogBytes).digest("hex");
    const expectedSigSha256 = createHash("sha256").update(deployed.sigBytes).digest("hex");
    assert.equal(loaded.catalogSha256, expectedCatalogSha256);
    assert.equal(loaded.catalogEtag, `"${expectedCatalogSha256}"`);
    assert.equal(loaded.sigSha256, expectedSigSha256);
    assert.equal(loaded.sigEtag, `"${expectedSigSha256}"`);
    assert.equal(loaded.envelopeValidated, true);

    const catalogSnapshotCopy = Buffer.from(loaded.catalogBytes);
    const sigSnapshotCopy = Buffer.from(loaded.sigBytes);

    // Repeated GET, HEAD, and 304 responses must return exact bytes and never mutate cached Buffers.
    for (let i = 0; i < 3; i += 1) {
      const catGet = renderCatalogResponse(request("/api/v2/catalog.json"), loaded, false);
      assert.equal(catGet.status, 200);
      assert.equal(catGet.headers.get("etag"), loaded.catalogEtag);
      assert.ok(Buffer.from(await catGet.arrayBuffer()).equals(catalogSnapshotCopy));

      const catHead = renderCatalogResponse(
        request("/api/v2/catalog.json", { method: "HEAD" }),
        loaded,
        true,
      );
      assert.equal(catHead.status, 200);
      assert.equal(catHead.headers.get("content-length"), String(catalogSnapshotCopy.byteLength));
      assert.equal((await catHead.arrayBuffer()).byteLength, 0);

      const cat304 = renderCatalogResponse(
        request("/api/v2/catalog.json", { headers: { "If-None-Match": loaded.catalogEtag } }),
        loaded,
        false,
      );
      assert.equal(cat304.status, 304);

      const sigGet = renderSignatureResponse(request("/api/v2/catalog.json.sig"), loaded, false);
      assert.equal(sigGet.status, 200);
      assert.equal(sigGet.headers.get("etag"), loaded.sigEtag);
      assert.ok(Buffer.from(await sigGet.arrayBuffer()).equals(sigSnapshotCopy));

      const sig304 = renderSignatureResponse(
        request("/api/v2/catalog.json.sig", { headers: { "If-None-Match": loaded.sigEtag } }),
        loaded,
        false,
      );
      assert.equal(sig304.status, 304);
    }

    assert.ok(loaded.catalogBytes.equals(catalogSnapshotCopy));
    assert.ok(loaded.sigBytes.equals(sigSnapshotCopy));
  } finally {
    resetVerifiedGenerationCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("legacy pairs without precomputed metadata fall back safely and reject malformed sigBytes with 500", async () => {
  resetSearchResponseCacheForTest();
  const dir = tempDir();
  try {
    const deployed = deployPair(dir);
    const catalogObj = JSON.parse(deployed.catalogBytes.toString("utf8"));
    const legacyPair = {
      catalogBytes: deployed.catalogBytes,
      sigBytes: deployed.sigBytes,
      catalog: catalogObj,
    };

    const catRes = renderCatalogResponse(request("/api/v2/catalog.json"), legacyPair, false);
    assert.equal(catRes.status, 200);
    assert.equal(
      catRes.headers.get("etag"),
      `"${createHash("sha256").update(deployed.catalogBytes).digest("hex")}"`,
    );
    assert.ok(Buffer.from(await catRes.arrayBuffer()).equals(deployed.catalogBytes));

    const sigRes = renderSignatureResponse(request("/api/v2/catalog.json.sig"), legacyPair, false);
    assert.equal(sigRes.status, 200);
    assert.equal(
      sigRes.headers.get("etag"),
      `"${createHash("sha256").update(deployed.sigBytes).digest("hex")}"`,
    );
    assert.ok(Buffer.from(await sigRes.arrayBuffer()).equals(deployed.sigBytes));

    // Legacy pair without catalogSha256/catalogEtag bypasses LRU cache cleanly.
    const searchRes = renderSearchResponse(request("/api/v2/plugins"), legacyPair, false);
    assert.equal(searchRes.status, 200);
    assert.equal(getSearchResponseCacheStatsForTest().entries, 0);

    // Malformed sigBytes without envelopeValidated === true fails closed with 500 catalog_invalid.
    const brokenSigRes = renderSignatureResponse(
      request("/api/v2/catalog.json.sig"),
      { ...legacyPair, sigBytes: Buffer.from("not-valid-envelope", "utf8") },
      false,
    );
    assert.equal(brokenSigRes.status, 500);
    const brokenEnvelope = JSON.parse(await brokenSigRes.text());
    assert.equal(brokenEnvelope.error.code, "catalog_invalid");
  } finally {
    resetSearchResponseCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("search LRU cache coalesces canonical queries, skips 400/406, evicts by entries and bytes, and invalidates on snapshot change", async () => {
  resetVerifiedGenerationCacheForTest();
  resetSearchResponseCacheForTest();
  const dir = tempDir();
  try {
    const { commitPointer, stageGeneration } = await import("../../lib/catalog-v2/storage.mjs");
    const { signCatalogBytes } = await import("../../lib/catalog-v2/catalog.mjs");

    const first = deployPair(dir, {
      catalog: makeCatalog({
        catalogVersion: 1,
        plugins: [
          makePlugin({ id: "dev.turboism.plugin.alpha", slug: "alpha", name: "Alpha" }),
          makePlugin({ id: "dev.turboism.plugin.beta", slug: "beta", name: "Beta" }),
        ],
      }),
    });
    const storage = storageFor(dir);

    // 406 and 400 requests must never populate the search cache.
    const badAccept = await serveLiveSearch(
      request("/api/v2/plugins", { headers: { Accept: "text/html" } }),
      storage,
    );
    assert.equal(badAccept.status, 406);
    const badQuery = await serveLiveSearch(request("/api/v2/plugins?unknownParam=1"), storage);
    assert.equal(badQuery.status, 400);
    assert.equal(getSearchResponseCacheStatsForTest().entries, 0);

    // Equivalent canonical queries share a single cache entry and ETag.
    const res1 = await serveLiveSearch(request("/api/v2/plugins"), storage);
    assert.equal(res1.status, 200);
    const body1 = await res1.text();
    const etag1 = res1.headers.get("etag");
    assert.equal(getSearchResponseCacheStatsForTest().entries, 1);

    const res2 = await serveLiveSearch(
      request("/api/v2/plugins?sort=published-desc&locale=en&page=1&pageSize=20"),
      storage,
    );
    assert.equal(res2.status, 200);
    assert.equal(res2.headers.get("etag"), etag1);
    assert.equal(await res2.text(), body1);
    assert.equal(getSearchResponseCacheStatsForTest().entries, 1);

    // 406 on a cached query still returns 406 (never bypassed by cache).
    const badAcceptAfterWarm = await serveLiveSearch(
      request("/api/v2/plugins", { headers: { Accept: "text/plain" } }),
      storage,
    );
    assert.equal(badAcceptAfterWarm.status, 406);

    // Conditional 304 and HEAD reuse the cached entry.
    const res304 = await serveLiveSearch(
      request("/api/v2/plugins", { headers: { "If-None-Match": etag1 } }),
      storage,
    );
    assert.equal(res304.status, 304);
    assert.equal(res304.headers.get("etag"), etag1);

    const resHead = await serveLiveSearch(
      request("/api/v2/plugins", { method: "HEAD" }),
      storage,
      true,
    );
    assert.equal(resHead.status, 200);
    assert.equal(resHead.headers.get("content-length"), String(Buffer.byteLength(body1, "utf8")));
    assert.equal(getSearchResponseCacheStatsForTest().entries, 1);

    // Entry-count LRU eviction: cap at 2 entries, access A then B then A (promoting A), insert C -> B is evicted.
    resetSearchResponseCacheForTest({ maxEntries: 2, maxBytes: 1024 * 1024 });
    const aRes = await serveLiveSearch(request("/api/v2/plugins?q=alpha"), storage);
    assert.equal(aRes.status, 200);
    const bRes = await serveLiveSearch(request("/api/v2/plugins?q=beta"), storage);
    assert.equal(bRes.status, 200);
    assert.equal(getSearchResponseCacheStatsForTest().entries, 2);

    // Touch A so B becomes least-recently-used.
    assert.equal((await serveLiveSearch(request("/api/v2/plugins?q=alpha"), storage)).status, 200);
    const cRes = await serveLiveSearch(request("/api/v2/plugins?q=gamma"), storage);
    assert.equal(cRes.status, 200);
    const statsAfterEntriesEvict = getSearchResponseCacheStatsForTest();
    assert.equal(statsAfterEntriesEvict.entries, 2);
    const expectedABytes = Buffer.byteLength(await aRes.text(), "utf8");
    const expectedCBytes = Buffer.byteLength(await cRes.text(), "utf8");
    assert.equal(statsAfterEntriesEvict.bytes, expectedABytes + expectedCBytes);

    // Byte-cap LRU eviction: allow at most 1 entry's worth of bytes.
    resetSearchResponseCacheForTest({ maxEntries: 10, maxBytes: expectedABytes + 10 });
    assert.equal((await serveLiveSearch(request("/api/v2/plugins?q=alpha"), storage)).status, 200);
    assert.equal(getSearchResponseCacheStatsForTest().entries, 1);
    assert.equal((await serveLiveSearch(request("/api/v2/plugins?q=beta"), storage)).status, 200);
    const statsAfterBytesEvict = getSearchResponseCacheStatsForTest();
    assert.equal(statsAfterBytesEvict.entries, 1);
    assert.ok(statsAfterBytesEvict.bytes <= expectedABytes + 10);

    // Oversized single entry (maxBytes smaller than body) is served cleanly without caching.
    resetSearchResponseCacheForTest({ maxEntries: 10, maxBytes: 16 });
    const uncachedRes = await serveLiveSearch(request("/api/v2/plugins?q=alpha"), storage);
    assert.equal(uncachedRes.status, 200);
    assert.equal(getSearchResponseCacheStatsForTest().entries, 0);
    assert.equal(getSearchResponseCacheStatsForTest().bytes, 0);

    // Snapshot switch invalidation: commit generation 2 and verify /api/v2/plugins immediately serves v2.
    resetSearchResponseCacheForTest();
    const v1Search = await serveLiveSearch(request("/api/v2/plugins"), storage);
    assert.equal(JSON.parse(await v1Search.text()).catalogVersion, 1);

    const v2Catalog = makeCatalog({
      catalogVersion: 2,
      plugins: [makePlugin({ id: "dev.turboism.plugin.v2only", slug: "v2only", name: "V2 Only" })],
    });
    const v2Bytes = Buffer.from(stringifyCanonical(v2Catalog, "catalog"), "utf8");
    const v2Signed = signCatalogBytes(v2Bytes, first.keys.privateKey, "turboism-test-v2");
    assert.equal(v2Signed.ok, true);
    const v2Sig = Buffer.from(stringifyCanonical(v2Signed.envelope, "envelope"), "utf8");
    assert.equal(stageGeneration(dir, "00000002", v2Bytes, v2Sig).ok, true);
    assert.equal(commitPointer(dir, "00000002").ok, true);

    const v2Search = await serveLiveSearch(request("/api/v2/plugins"), storage);
    assert.equal(v2Search.status, 200);
    const v2Parsed = JSON.parse(await v2Search.text());
    assert.equal(v2Parsed.catalogVersion, 2);
    assert.deepEqual(
      v2Parsed.items.map((item) => item.slug),
      ["v2only"],
    );
    assert.notEqual(v2Search.headers.get("etag"), v1Search.headers.get("etag"));
  } finally {
    resetVerifiedGenerationCacheForTest();
    resetSearchResponseCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});
