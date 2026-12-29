import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PUBLISH_MAX_ARTIFACT_SIZE,
  DEFAULT_PUBLISH_MAX_CUBISM_VERSIONS,
  MAX_ARTIFACT_SIZE,
  MAX_CATALOG_BYTES,
  MAX_CUBISM_VERSIONS,
  MAX_SIGNATURE_BYTES,
  OFFICIAL_CATEGORIES,
  decodeUtf8Fatal,
  loadTrustedKeys,
  parseStrictJson,
  parseStrictJsonBytes,
  resolvePublishMaxArtifactSize,
  resolvePublishMaxCubismVersions,
  validateCatalogBytes,
  validateEnvelopeBytes,
  validateParsedCatalog,
} from "../../lib/catalog-v2/catalog.mjs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeCatalog, makeKeyPair, makePlugin, makeRelease } from "./fixtures.mjs";

const ok = (bytes) => {
  const result = validateCatalogBytes(bytes);
  assert.ok(result.ok, `expected valid catalog: ${JSON.stringify(result.errors ?? null)}`);
  return result.catalog;
};

const invalid = (bytes) => {
  const result = validateCatalogBytes(bytes);
  assert.ok(!result.ok, "expected catalog to be rejected");
  return result.errors;
};

test("empty catalog from the contract example validates", () => {
  const catalog = ok(
    Buffer.from(
      JSON.stringify({
        format: "turboism.plugin.catalog",
        schemaVersion: 2,
        catalogVersion: 1,
        publishedAt: "2026-08-15T00:00:00Z",
        plugins: [],
      }),
    ),
  );
  assert.equal(catalog.plugins.length, 0);
});

test("populated catalog with official category validates and preserves tag order", () => {
  const catalog = ok(Buffer.from(JSON.stringify(makeCatalog())));
  assert.equal(catalog.plugins[0].releases[0].tags[0], "project");
});

test("catalog localizations accept optional zh-Hant and ko in canonical order", () => {
  const localizations = {
    "zh-Hans": { name: "项目检查器", summary: "检查当前 Cubism 项目与工作区。" },
    "zh-Hant": { name: "專案檢查器", summary: "檢查目前 Cubism 專案與工作區。" },
    ja: {
      name: "プロジェクトインスペクター",
      summary: "アクティブな Cubism プロジェクトを検査します。",
    },
    ko: { name: "프로젝트 인스펙터", summary: "활성 Cubism 프로젝트와 작업 공간을 검사합니다." },
  };
  const catalog = ok(
    Buffer.from(JSON.stringify(makeCatalog({ plugins: [makePlugin({ localizations })] }))),
  );
  assert.deepEqual(Object.keys(catalog.plugins[0].localizations), [
    "zh-Hans",
    "zh-Hant",
    "ja",
    "ko",
  ]);
  invalid(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [makePlugin({ localizations: { ko: { name: "", summary: "b" } } })],
        }),
      ),
    ),
  );
  invalid(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [makePlugin({ localizations: { "zh-Hant": { name: "a", summary: "" } } })],
        }),
      ),
    ),
  );
});

test("unknown fields reject at every object level", () => {
  const cases = [
    makeCatalog({ extra: true }),
    makeCatalog({ plugins: [makePlugin({ extra: true })] }),
    makeCatalog({ plugins: [makePlugin({ releases: [makeRelease({ extra: true })] })] }),
    makeCatalog({
      plugins: [
        makePlugin({
          releases: [makeRelease({ artifact: { ...makeRelease().artifact, extra: true } })],
        }),
      ],
    }),
    makeCatalog({
      plugins: [
        makePlugin({
          releases: [
            makeRelease({ dependencies: [{ ...makeRelease().dependencies[0], extra: true }] }),
          ],
        }),
      ],
    }),
    makeCatalog({
      plugins: [
        makePlugin({ localizations: { "zh-Hans": { name: "a", summary: "b", extra: true } } }),
      ],
    }),
  ];
  for (const catalog of cases) {
    const errors = invalid(Buffer.from(JSON.stringify(catalog)));
    assert.ok(
      errors.some((issue) => issue.message.includes("unknown field")),
      `expected unknown-field issue in ${JSON.stringify(errors)}`,
    );
  }
});

test("canonical key order is enforced", () => {
  const catalog = makeCatalog();
  const reordered = {
    format: catalog.format,
    catalogVersion: catalog.catalogVersion,
    schemaVersion: catalog.schemaVersion,
    publishedAt: catalog.publishedAt,
    plugins: catalog.plugins,
  };
  const errors = invalid(Buffer.from(JSON.stringify(reordered)));
  assert.ok(errors.some((issue) => issue.message.includes("out of canonical key order")));
});

test("missing required fields reject", () => {
  const catalog = makeCatalog();
  delete catalog.plugins;
  const errors = invalid(Buffer.from(JSON.stringify(catalog)));
  assert.ok(errors.some((issue) => issue.message.includes('missing required field "plugins"')));
});

test("wrong format and schema version reject", () => {
  invalid(Buffer.from(JSON.stringify(makeCatalog({ format: "turboism.plugin.catalog.v2" }))));
  invalid(Buffer.from(JSON.stringify(makeCatalog({ schemaVersion: 1 }))));
  const sig = {
    format: "turboism.plugin.catalog.signature",
    schemaVersion: 1,
    algorithm: "Ed25519",
    keyId: "a-b",
    catalogSha256: "0".repeat(64),
    signature: "A".repeat(88),
  };
  const envelopeCheck = validateEnvelopeBytes(Buffer.from(JSON.stringify(sig)));
  assert.ok(!envelopeCheck.ok);
  assert.ok(envelopeCheck.errors.some((issue) => issue.path === "signature.schemaVersion"));
});

test("duplicate plugin ids, slugs, and release versions reject", () => {
  const plugin = makePlugin();
  const duplicateId = makePlugin({ id: "dev.turboism.plugin.other" });
  duplicateId.id = plugin.id;
  invalid(Buffer.from(JSON.stringify(makeCatalog({ plugins: [plugin, duplicateId] }))));
  const duplicateSlug = makePlugin({ slug: "project-inspector" });
  invalid(Buffer.from(JSON.stringify(makeCatalog({ plugins: [plugin, duplicateSlug] }))));
  const releases = [makeRelease(), makeRelease({ version: "0.1.0" })];
  const errors = invalid(
    Buffer.from(JSON.stringify(makeCatalog({ plugins: [makePlugin({ releases })] }))),
  );
  assert.ok(errors.some((issue) => issue.message.includes("duplicate release version")));
});

test("release versions must be strictly ascending", () => {
  const releases = [
    makeRelease({ version: "0.2.0", publishedAt: "2026-08-16T00:00:00Z" }),
    makeRelease({ version: "0.1.0", publishedAt: "2026-08-15T00:00:00Z" }),
  ];
  const errors = invalid(
    Buffer.from(JSON.stringify(makeCatalog({ plugins: [makePlugin({ releases })] }))),
  );
  assert.ok(errors.some((issue) => issue.message.includes("strictly ascending")));
});

test("version grammar rejects prerelease and leading zeros", () => {
  for (const version of ["0.1.0-beta", "01.0.0", "1.0", "1.0.0.1", "v1.0.0"]) {
    invalid(
      Buffer.from(
        JSON.stringify(
          makeCatalog({ plugins: [makePlugin({ releases: [makeRelease({ version })] })] }),
        ),
      ),
    );
  }
});

test("catalog body cap: 5 MiB", () => {
  const catalog = makeCatalog();
  const big = makePlugin({ summary: "x".repeat(500), name: "y".repeat(120) });
  catalog.plugins = [];
  while (Buffer.byteLength(JSON.stringify(catalog)) < MAX_CATALOG_BYTES + 1024) {
    catalog.plugins.push(big);
  }
  const errors = invalid(Buffer.from(JSON.stringify(catalog)));
  assert.ok(errors.some((issue) => issue.message.includes("at most")));
});

test("plugin count cap: 10,000 (unreachable through bytes; checked on the parsed object)", () => {
  const plugin = makePlugin();
  const plugins = [];
  for (let i = 0; i < 10001; i += 1) {
    plugins.push(plugin);
  }
  const errors = validateParsedCatalog(makeCatalog({ plugins }));
  assert.ok(!errors.ok);
  assert.ok(errors.errors.some((issue) => issue.message.includes("between 0 and 10000 items")));
});

test("release count cap: 100 per plugin", () => {
  const releases = [];
  for (let i = 0; i < 101; i += 1) {
    releases.push(
      makeRelease({ version: `0.1.${i}`, publishedAt: `2026-08-15T00:00:0${i % 10}Z` }),
    );
  }
  const errors = invalid(
    Buffer.from(JSON.stringify(makeCatalog({ plugins: [makePlugin({ releases })] }))),
  );
  assert.ok(errors.some((issue) => issue.message.includes("between 1 and 100 items")));
});

test("tag bounds: count, length, duplicate, grammar; empty tags are valid", () => {
  ok(
    Buffer.from(
      JSON.stringify(
        makeCatalog({ plugins: [makePlugin({ releases: [makeRelease({ tags: [] })] })] }),
      ),
    ),
  );
  const tagCases = [
    { tags: ["a"] },
    { tags: ["x".repeat(33)] },
    { tags: ["project", "project"] },
    { tags: ["Project"] },
    { tags: Array.from({ length: 13 }, (_, i) => `tag-${i}`) },
  ];
  for (const overrides of tagCases) {
    invalid(
      Buffer.from(
        JSON.stringify(
          makeCatalog({ plugins: [makePlugin({ releases: [makeRelease(overrides)] })] }),
        ),
      ),
    );
  }
});

test("category bounds and grammar", () => {
  for (const category of ["a", "x".repeat(33), "Development", "dev tools"]) {
    invalid(
      Buffer.from(
        JSON.stringify(
          makeCatalog({ plugins: [makePlugin({ releases: [makeRelease({ category })] })] }),
        ),
      ),
    );
  }
});

test("official trust requires a registered category; reviewed third-party accepts unknown valid tokens", () => {
  for (const category of OFFICIAL_CATEGORIES) {
    ok(
      Buffer.from(
        JSON.stringify(
          makeCatalog({ plugins: [makePlugin({ releases: [makeRelease({ category })] })] }),
        ),
      ),
    );
  }
  const outside = invalid(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [makePlugin({ releases: [makeRelease({ category: "rendering" })] })],
        }),
      ),
    ),
  );
  assert.ok(outside.some((issue) => issue.message.includes("reviewed registry")));
  ok(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [
            makePlugin({
              trust: "reviewed-third-party",
              releases: [makeRelease({ category: "rendering" })],
            }),
          ],
        }),
      ),
    ),
  );
});

test("requiresCubism / cubismVersions agreement", () => {
  invalid(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [
            makePlugin({ releases: [makeRelease({ requiresCubism: true, cubismVersions: [] })] }),
          ],
        }),
      ),
    ),
  );
  invalid(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [
            makePlugin({
              releases: [makeRelease({ requiresCubism: false, cubismVersions: ["5.3.02"] })],
            }),
          ],
        }),
      ),
    ),
  );
  invalid(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [
            makePlugin({ releases: [makeRelease({ cubismVersions: ["5.3.02", "5.3.02"] })] }),
          ],
        }),
      ),
    ),
  );
  ok(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [
            makePlugin({ releases: [makeRelease({ requiresCubism: false, cubismVersions: [] })] }),
          ],
        }),
      ),
    ),
  );
});

test("artifact bounds: hashes, size, media type, file name, URL scheme", () => {
  const base = makeRelease().artifact;
  const cases = [
    { sha256: "A".repeat(64) },
    { sha256: "abc" },
    { descriptorSha256: "f".repeat(63) },
    { size: 0 },
    { size: MAX_ARTIFACT_SIZE + 1 },
    { size: 1.5 },
    { mediaType: "application/zip" },
    { fileName: "plugin.zip" },
    { fileName: "x.jar.tmp" },
    { url: "http://example.com/plugin.jar" },
    { url: "https://" },
  ];
  for (const artifact of cases) {
    const errors = invalid(
      Buffer.from(
        JSON.stringify(
          makeCatalog({
            plugins: [
              makePlugin({ releases: [makeRelease({ artifact: { ...base, ...artifact } })] }),
            ],
          }),
        ),
      ),
    );
    assert.ok(errors.length > 0, `expected rejection for ${JSON.stringify(artifact)}`);
  }
});

test("artifact size contract is unified at 32 MiB with optional lower publish gate", () => {
  const sixteenMiB = 16 * 1024 * 1024;
  const thirtyTwoMiB = 32 * 1024 * 1024;
  assert.equal(MAX_ARTIFACT_SIZE, thirtyTwoMiB);
  assert.equal(DEFAULT_PUBLISH_MAX_ARTIFACT_SIZE, thirtyTwoMiB);

  // resolvePublishMaxArtifactSize defaults to 32 MiB (aligned with preflight & validate:directory),
  // allows lowering to e.g. 16 MiB, and rejects >32 MiB or invalid inputs.
  assert.deepEqual(resolvePublishMaxArtifactSize(undefined), { ok: true, maxBytes: thirtyTwoMiB });
  assert.deepEqual(resolvePublishMaxArtifactSize(""), { ok: true, maxBytes: thirtyTwoMiB });
  assert.deepEqual(resolvePublishMaxArtifactSize(String(sixteenMiB)), {
    ok: true,
    maxBytes: sixteenMiB,
  });
  assert.deepEqual(resolvePublishMaxArtifactSize(String(thirtyTwoMiB)), {
    ok: true,
    maxBytes: thirtyTwoMiB,
  });
  assert.equal(resolvePublishMaxArtifactSize(String(thirtyTwoMiB + 1)).ok, false);
  assert.equal(resolvePublishMaxArtifactSize("0").ok, false);
  assert.equal(resolvePublishMaxArtifactSize("abc").ok, false);

  const base = makeRelease().artifact;
  const makeSizedBytes = (size) =>
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [makePlugin({ releases: [makeRelease({ artifact: { ...base, size } })] })],
        }),
      ),
    );

  // Default catalog validation accepts 16 MiB and 32 MiB, rejects 32 MiB + 1.
  assert.equal(validateCatalogBytes(makeSizedBytes(sixteenMiB)).ok, true);
  assert.equal(validateCatalogBytes(makeSizedBytes(thirtyTwoMiB)).ok, true);
  assert.equal(validateCatalogBytes(makeSizedBytes(thirtyTwoMiB + 1)).ok, false);

  // Phased 16 MiB publish gate accepts 16 MiB and rejects 16 MiB + 1.
  assert.equal(
    validateCatalogBytes(makeSizedBytes(sixteenMiB), { maxArtifactSize: sixteenMiB }).ok,
    true,
  );
  assert.equal(
    validateCatalogBytes(makeSizedBytes(sixteenMiB + 1), { maxArtifactSize: sixteenMiB }).ok,
    false,
  );
});

test("cubismVersions cap is 256 by default and supports phased publish maxCubismVersions gate", () => {
  assert.equal(MAX_CUBISM_VERSIONS, 256);
  assert.equal(DEFAULT_PUBLISH_MAX_CUBISM_VERSIONS, 256);

  assert.deepEqual(resolvePublishMaxCubismVersions(undefined), {
    ok: true,
    maxCubismVersions: 256,
  });
  assert.deepEqual(resolvePublishMaxCubismVersions(""), { ok: true, maxCubismVersions: 256 });
  assert.deepEqual(resolvePublishMaxCubismVersions("100"), { ok: true, maxCubismVersions: 100 });
  assert.deepEqual(resolvePublishMaxCubismVersions("256"), { ok: true, maxCubismVersions: 256 });
  assert.equal(resolvePublishMaxCubismVersions("257").ok, false);
  assert.equal(resolvePublishMaxCubismVersions("0").ok, false);
  assert.equal(resolvePublishMaxCubismVersions("abc").ok, false);

  const makeCubismBytes = (count) => {
    const versions = Array.from(
      { length: count },
      (_, i) => `5.${Math.floor(i / 100)}.${String(i % 100).padStart(2, "0")}`,
    );
    return Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [
            makePlugin({
              releases: [makeRelease({ requiresCubism: true, cubismVersions: versions })],
            }),
          ],
        }),
      ),
    );
  };

  // Default catalog validation accepts 101 and 256, rejects 257.
  assert.equal(validateCatalogBytes(makeCubismBytes(101)).ok, true);
  assert.equal(validateCatalogBytes(makeCubismBytes(256)).ok, true);
  assert.equal(validateCatalogBytes(makeCubismBytes(257)).ok, false);

  // Phased 100 publish gate accepts 100 and rejects 101.
  assert.equal(validateCatalogBytes(makeCubismBytes(100), { maxCubismVersions: 100 }).ok, true);
  assert.equal(validateCatalogBytes(makeCubismBytes(101), { maxCubismVersions: 100 }).ok, false);
});

test("publishedAt rejects rollover, non-UTC, and garbage", () => {
  for (const publishedAt of [
    "2026-02-30T00:00:00Z",
    "2026-08-15T00:00:00",
    "garbage",
    "2026-13-01T00:00:00Z",
    "2026-08-15T24:00:00Z",
  ]) {
    invalid(
      Buffer.from(
        JSON.stringify(
          makeCatalog({ plugins: [makePlugin({ releases: [makeRelease({ publishedAt })] })] }),
        ),
      ),
    );
  }
});

test("version range must be exact, bounded [a,b) with a < b, or unbounded [a,)", () => {
  ok(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [makePlugin({ releases: [makeRelease({ turboismApi: "[0.67.0,)" })] })],
        }),
      ),
    ),
  );
  for (const turboismApi of [
    "[1.0.0,1.0.0)",
    "[2.0.0,1.0.0)",
    "1.0",
    "(1.0.0,2.0.0)",
    "[1.0.0,2.0.0]",
    "[,1.0.0)",
    "[01.0.0,)",
  ]) {
    invalid(
      Buffer.from(
        JSON.stringify(
          makeCatalog({ plugins: [makePlugin({ releases: [makeRelease({ turboismApi })] })] }),
        ),
      ),
    );
  }
});

test("duplicate dependency and permission ids reject", () => {
  const dependencies = [
    { id: "dev.turboism.plugin.core", version: "0.1.0", type: "required", ordering: "none" },
    { id: "dev.turboism.plugin.core", version: "0.2.0", type: "optional", ordering: "after" },
  ];
  const permissions = [
    { id: "dev.turboism.plugin.core", scope: "application", reason: "r1" },
    { id: "dev.turboism.plugin.core", scope: "user", reason: "r2" },
  ];
  const errors = invalid(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [makePlugin({ releases: [makeRelease({ dependencies, permissions })] })],
        }),
      ),
    ),
  );
  assert.ok(errors.some((issue) => issue.message.includes("duplicate dependency id")));
  assert.ok(errors.some((issue) => issue.message.includes("duplicate permission id")));
});

test("malformed JSON and non-object roots reject without throwing", () => {
  assert.ok(!validateCatalogBytes(Buffer.from("not json")).ok);
  assert.ok(!validateCatalogBytes(Buffer.from("[1,2]")).ok);
  assert.ok(!validateCatalogBytes(Buffer.from("null")).ok);
});

test("signature envelope: 16 KiB cap", () => {
  const over = Buffer.concat([Buffer.from("{}"), Buffer.alloc(MAX_SIGNATURE_BYTES + 1)]);
  assert.ok(!validateEnvelopeBytes(over).ok);
});

test("signature envelope: unknown fields and bad signature bytes reject", () => {
  const valid = {
    format: "turboism.plugin.catalog.signature",
    schemaVersion: 2,
    algorithm: "Ed25519",
    keyId: "turboism-official-v1",
    catalogSha256: "0".repeat(64),
    signature: Buffer.alloc(64).toString("base64"),
  };
  assert.ok(validateEnvelopeBytes(Buffer.from(JSON.stringify(valid))).ok);
  const extra = { ...valid, extra: 1 };
  assert.ok(!validateEnvelopeBytes(Buffer.from(JSON.stringify(extra))).ok);
  const badSignature = { ...valid, signature: "A".repeat(44) };
  assert.ok(!validateEnvelopeBytes(Buffer.from(JSON.stringify(badSignature))).ok);
  const badKeyId = { ...valid, keyId: "Turboism!" };
  assert.ok(!validateEnvelopeBytes(Buffer.from(JSON.stringify(badKeyId))).ok);
});

test("strict JSON: duplicate object keys reject at every nesting level", () => {
  const catalog = makeCatalog();
  const duplicated = `{"format":"turboism.plugin.catalog","format":"turboism.plugin.catalog",${JSON.stringify(catalog).slice(1)}`;
  const errors = invalid(Buffer.from(duplicated));
  assert.ok(errors.some((issue) => issue.message.includes("duplicate object key")));
  // Inject a duplicate key at the byte level (JSON.parse would collapse it).
  const withDupVersion = JSON.stringify(makeCatalog()).replace(
    '"version":"0.1.0"',
    '"version":"0.1.0","version":"0.1.0"',
  );
  const dupErrors = invalid(Buffer.from(withDupVersion));
  assert.ok(dupErrors.some((issue) => issue.message.includes("duplicate object key")));
  const valid = {
    format: "turboism.plugin.catalog.signature",
    schemaVersion: 2,
    algorithm: "Ed25519",
    keyId: "turboism-official-v1",
    catalogSha256: "0".repeat(64),
    signature: Buffer.alloc(64).toString("base64"),
  };
  const dupEnvelope = `{"format":"turboism.plugin.catalog.signature","format":"turboism.plugin.catalog.signature",${JSON.stringify(valid).slice(1)}`;
  const envelopeCheck = validateEnvelopeBytes(Buffer.from(dupEnvelope));
  assert.ok(!envelopeCheck.ok);
  assert.ok(envelopeCheck.errors.some((issue) => issue.message.includes("duplicate object key")));
});

test("fatal UTF-8: invalid byte sequences reject instead of being replaced", () => {
  const catalog = makeCatalog();
  const bytes = Buffer.from(JSON.stringify(catalog), "utf8");
  const corrupted = Buffer.concat([
    bytes.subarray(0, 40),
    Buffer.from([0xc3, 0x28]),
    bytes.subarray(40),
  ]);
  const errors = invalid(corrupted);
  assert.ok(errors.some((issue) => issue.message.includes("valid UTF-8")));
  const envelope = Buffer.from(
    '{"format":"turboism.plugin.catalog.signature","schemaVersion":2,"algorithm":"Ed25519","keyId":"a","catalogSha256":"' +
      "0".repeat(64) +
      '","signature":"' +
      Buffer.alloc(64).toString("base64") +
      '"}',
  );
  const badEnvelope = Buffer.concat([
    envelope.subarray(0, 20),
    Buffer.from([0xff]),
    envelope.subarray(20),
  ]);
  const envelopeCheck = validateEnvelopeBytes(badEnvelope);
  assert.ok(!envelopeCheck.ok);
});

test("caps are enforced BEFORE parsing: oversized non-JSON reports the cap", () => {
  const junk = Buffer.alloc(MAX_CATALOG_BYTES + 1, 0x61);
  const errors = invalid(junk);
  assert.ok(errors.some((issue) => issue.message.includes("at most")));
});

test("artifact URL must be an exact GitHub releases download URL matching fileName", () => {
  const base = makeRelease().artifact;
  const cases = [
    { url: "https://example.com/turboism/turboism-releases/releases/download/v0.1.0/plugin.jar" },
    { url: "https://github.com/turboism/turboism-releases/releases/tag/v0.1.0" },
    { url: "https://github.com/turboism/turboism-releases/releases/download/v0.1.0/plugin.zip" },
    { url: "https://github.com/turboism/turboism-releases/releases/download/v0.1.0/other.jar" },
    {
      url: "https://github.com/turboism/turboism-releases/releases/download/v0.1.0/plugin.jar?download=1",
    },
    {
      url: "https://github.com/turboism/turboism-releases/releases/download/v0.1.0/plugin.jar#frag",
    },
    {
      url: "https://user:pass@github.com/turboism/turboism-releases/releases/download/v0.1.0/plugin.jar",
    },
    { url: "http://github.com/turboism/turboism-releases/releases/download/v0.1.0/plugin.jar" },
  ];
  for (const artifact of cases) {
    const errors = invalid(
      Buffer.from(
        JSON.stringify(
          makeCatalog({
            plugins: [
              makePlugin({ releases: [makeRelease({ artifact: { ...base, ...artifact } })] }),
            ],
          }),
        ),
      ),
    );
    assert.ok(errors.length > 0, `expected rejection for ${artifact.url}`);
  }
  // Matching fileName in the URL is required and accepted.
  ok(
    Buffer.from(
      JSON.stringify(
        makeCatalog({
          plugins: [
            makePlugin({
              releases: [
                makeRelease({
                  artifact: {
                    ...base,
                    fileName: "plugin.jar",
                    url: "https://github.com/turboism/turboism-releases/releases/download/v0.1.0/plugin.jar",
                  },
                }),
              ],
            }),
          ],
        }),
      ),
    ),
  );
});

test("trusted-keys manifest: mandatory purpose, bounds, duplicate keys, and strict JSON", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "catalog-v2-keys-"));
  try {
    const publicKey = makeKeyPair().publicKey;
    const write = (name, content) => writeFileSync(path.join(dir, name), content);
    // Missing purpose is rejected (never defaults to production).
    write("no-purpose.json", JSON.stringify({ "turboism-test-v2": { pem: publicKey } }));
    assert.ok(!loadTrustedKeys(path.join(dir, "no-purpose.json")).ok);
    // Explicit test purpose is accepted.
    write(
      "test-purpose.json",
      JSON.stringify({ "turboism-test-v2": { pem: publicKey, purpose: "test" } }),
    );
    assert.ok(loadTrustedKeys(path.join(dir, "test-purpose.json")).ok);
    // Duplicate keys reject.
    write(
      "dup.json",
      `{"turboism-test-v2":${JSON.stringify({ pem: publicKey, purpose: "test" })},\n"turboism-test-v2":${JSON.stringify({ pem: publicKey, purpose: "test" })}}`,
    );
    assert.ok(!loadTrustedKeys(path.join(dir, "dup.json")).ok);
    // Invalid purpose rejects.
    write(
      "bad-purpose.json",
      JSON.stringify({ "turboism-test-v2": { pem: publicKey, purpose: "preview" } }),
    );
    assert.ok(!loadTrustedKeys(path.join(dir, "bad-purpose.json")).ok);
    // Invalid key id rejects.
    write("bad-id.json", JSON.stringify({ "Turboism!": { pem: publicKey, purpose: "test" } }));
    assert.ok(!loadTrustedKeys(path.join(dir, "bad-id.json")).ok);
    // Non-JSON rejects.
    write("junk.json", "not json");
    assert.ok(!loadTrustedKeys(path.join(dir, "junk.json")).ok);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("strict JSON: escaped duplicate keys and __proto__ keys", () => {
  assert.throws(
    () => parseStrictJson('{"a":1,"\\u0061":2}'),
    /strict JSON: duplicate object key "a" at offset/,
  );
  assert.throws(
    () => parseStrictJson('{"nested":{"\\u0061":1,"a":2}}'),
    /strict JSON: duplicate object key "a" at offset/,
  );
  assert.throws(
    () => parseStrictJson('{"\\uD83D\\uDE80":1,"🚀":2}'),
    /strict JSON: duplicate object key "🚀" at offset/,
  );
  assert.throws(
    () => parseStrictJson('{"__proto__":1,"__proto__":2}'),
    /strict JSON: duplicate object key "__proto__" at offset/,
  );
  assert.throws(
    () => parseStrictJson('{"__proto__":1,"\\u005f_proto__":2}'),
    /strict JSON: duplicate object key "__proto__" at offset/,
  );
  // Single "__proto__" is parsed as an own data property without polluting Object.prototype,
  // and catalog validation rejects it via the checkKeys allowlist.
  const parsed = parseStrictJson('{"__proto__":{"polluted":true}}');
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, "__proto__"), true);
  const protoCatalog = `{"__proto__":{},${JSON.stringify(makeCatalog()).slice(1)}`;
  const protoErrors = invalid(Buffer.from(protoCatalog));
  assert.ok(protoErrors.some((issue) => issue.message.includes('unknown field "__proto__"')));
});

test("strict JSON: nesting depth boundary at 128 vs 129", () => {
  const depth128Array = "[".repeat(128) + "]".repeat(128);
  assert.ok(Array.isArray(parseStrictJson(depth128Array)));
  const depth129Array = "[".repeat(129) + "]".repeat(129);
  assert.throws(() => parseStrictJson(depth129Array), /strict JSON: nesting too deep at offset/);

  const depth128Object = '{"a":'.repeat(128) + "1" + "}".repeat(128);
  assert.equal(typeof parseStrictJson(depth128Object), "object");
  const depth129Object = '{"a":'.repeat(129) + "1" + "}".repeat(129);
  assert.throws(() => parseStrictJson(depth129Object), /strict JSON: nesting too deep at offset/);
});

test("strict JSON: surrogates, unescaped control chars, overflow numbers, and trailing content", () => {
  // Valid surrogate pairs in both keys and string values.
  assert.deepEqual(parseStrictJson('{"\\uD83D\\uDE80":"\\uD83D\\uDE80"}'), { "🚀": "🚀" });

  // Lone high/low surrogates and invalid low surrogates reject in keys and values.
  for (const input of [
    '"\\uD800"',
    '{"\\uD800":1}',
    '"\\uD800abc"',
    '"\\uD800\\u0041"',
    '{"\\uD800\\u0041":1}',
    '"\\uDC00"',
    '{"\\uDC00":1}',
    '"\\u123G"',
    '"\\x"',
  ]) {
    assert.throws(() => parseStrictJson(input), /strict JSON:/, `expected rejection for ${input}`);
  }

  // Unescaped control characters (< 0x20) reject in keys and values.
  assert.throws(
    () => parseStrictJson('{"a":"hello\nworld"}'),
    /strict JSON: unescaped control character in string at offset/,
  );
  assert.throws(
    () => parseStrictJson('{"a\t":1}'),
    /strict JSON: unescaped control character in string at offset/,
  );
  assert.throws(
    () => parseStrictJson('"\u0000"'),
    /strict JSON: unescaped control character in string at offset/,
  );

  // Finite large numbers succeed; overflowing numbers reject.
  assert.equal(parseStrictJson("1e308"), 1e308);
  assert.equal(parseStrictJson("-1.7976931348623157e308"), -Number.MAX_VALUE);
  assert.equal(parseStrictJson("1" + "0".repeat(308)), 1e308);
  assert.throws(() => parseStrictJson("1e309"), /strict JSON: number out of range at offset/);
  assert.throws(() => parseStrictJson("-1e309"), /strict JSON: number out of range at offset/);
  assert.throws(
    () => parseStrictJson("2" + "0".repeat(308)),
    /strict JSON: number out of range at offset/,
  );

  // Trailing non-whitespace content rejects; trailing whitespace is allowed.
  assert.deepEqual(parseStrictJson('{"a":1} \t\r\n'), { a: 1 });
  assert.throws(
    () => parseStrictJson('{"a":1} trailing'),
    /strict JSON: trailing content after JSON value at offset/,
  );
  assert.throws(
    () => parseStrictJson("123 456"),
    /strict JSON: trailing content after JSON value at offset/,
  );
});

test("decodeUtf8Fatal singleton resets cleanly after fatal decode error", () => {
  assert.throws(() => decodeUtf8Fatal(Buffer.from([0xc3, 0x28])));
  assert.equal(decodeUtf8Fatal(Buffer.from('{"ok":true}', "utf8")), '{"ok":true}');
  const bad = parseStrictJsonBytes(Buffer.from([0xff]));
  assert.deepEqual(bad, { ok: false, message: "must be valid UTF-8" });
  const good = parseStrictJsonBytes(Buffer.from('{"ok":true}', "utf8"));
  assert.deepEqual(good, { ok: true, value: { ok: true } });
});

test("codePointLength matches spread code-point count for emojis and lone surrogates", () => {
  const cases = [
    // Exact 120 code points (valid): UTF-16 length 240 via surrogate pairs.
    { name: "🚀".repeat(120), expectedOk: true },
    // 121 code points (invalid).
    { name: "🚀".repeat(121), expectedOk: false },
    // Trailing lone high surrogate: 119 + 1 = 120 (valid), 120 + 1 = 121 (invalid).
    { name: "a".repeat(119) + "\ud800", expectedOk: true },
    { name: "a".repeat(120) + "\ud800", expectedOk: false },
    // Lone low surrogate: 119 + 1 = 120 (valid), 120 + 1 = 121 (invalid).
    { name: "a".repeat(119) + "\udc00", expectedOk: true },
    { name: "a".repeat(120) + "\udc00", expectedOk: false },
    // Lone high surrogate immediately before a valid surrogate pair: 118 + 1 + 1 = 120 vs 121.
    { name: "a".repeat(118) + "\ud800\ud83d\ude80", expectedOk: true },
    { name: "a".repeat(119) + "\ud800\ud83d\ude80", expectedOk: false },
    // Reversed surrogate pair (low then high = 2 code points): 118 + 2 = 120 vs 121.
    { name: "a".repeat(118) + "\udc00\ud800", expectedOk: true },
    { name: "a".repeat(119) + "\udc00\ud800", expectedOk: false },
  ];

  for (const { name, expectedOk } of cases) {
    assert.equal(
      [...name].length <= 120,
      expectedOk,
      "test fixture must match [...name].length expectation",
    );
    const result = validateParsedCatalog(makeCatalog({ plugins: [makePlugin({ name })] }));
    assert.equal(
      result.ok,
      expectedOk,
      `expected validateParsedCatalog ok=${expectedOk} for code point count ${[...name].length}`,
    );
  }
});

test("catalog validatePermission accepts newly added canonical SDK permissions and rejects unknown IDs", () => {
  const accepted = validateParsedCatalog(
    makeCatalog({
      plugins: [
        makePlugin({
          releases: [
            makeRelease({
              permissions: [
                {
                  id: "turboism.cubism.project.intercept",
                  scope: "application",
                  reason: "Intercept project lifecycle.",
                },
                {
                  id: "turboism.ui.dialog.automate",
                  scope: "application",
                  reason: "Automate confirmation dialog.",
                },
                {
                  id: "turboism.action.invocation.observe",
                  scope: "application",
                  reason: "Observe action invocations.",
                },
              ],
            }),
          ],
        }),
      ],
    }),
  );
  assert.equal(accepted.ok, true, JSON.stringify(accepted.errors));

  const rejected = validateParsedCatalog(
    makeCatalog({
      plugins: [
        makePlugin({
          releases: [
            makeRelease({
              permissions: [
                {
                  id: "turboism.cubism.unknown.read",
                  scope: "application",
                  reason: "Unknown permission.",
                },
              ],
            }),
          ],
        }),
      ],
    }),
  );
  assert.equal(rejected.ok, false);
  assert.ok(
    rejected.errors.some(
      (issue) =>
        issue.path.endsWith(".permissions[0].id") &&
        issue.message.includes("turboism.cubism.unknown.read"),
    ),
    JSON.stringify(rejected.errors),
  );
});
