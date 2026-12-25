import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const specPath = path.join(process.cwd(), "docs", "openapi", "plugin-directory-v2.openapi.json");
const spec = JSON.parse(readFileSync(specPath, "utf8"));

test("OpenAPI parses as 3.1 with the v2 title and server", () => {
  assert.equal(spec.openapi, "3.1.0");
  assert.equal(spec.info.title, "Turboism Plugin Directory API");
  assert.equal(spec.info.version, "2.0.0");
  assert.deepEqual(spec.servers, [{ url: "https://plugin.turboism.dev" }]);
});

test("every local $ref resolves", () => {
  const refs = [];
  const walk = (node, where) => {
    if (node === null || typeof node !== "object") return;
    if (typeof node.$ref === "string") {
      refs.push({ ref: node.$ref, where });
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      walk(value, `${where}.${key}`);
    }
  };
  walk(spec, "spec");
  assert.ok(refs.length > 0, "expected at least one $ref");
  for (const { ref, where } of refs) {
    assert.ok(ref.startsWith("#/components/"), `external ref at ${where}: ${ref}`);
    const target = ref
      .slice("#/components/".length)
      .split("/")
      .reduce((acc, part) => acc && acc[part], spec.components);
    assert.ok(target !== undefined, `unresolved ref ${ref} at ${where}`);
  }
});

test("v2 endpoints exist with GET and HEAD and no v1 paths", () => {
  for (const p of ["/api/v2/catalog.json", "/api/v2/catalog.json.sig", "/api/v2/plugins"]) {
    assert.ok(spec.paths[p], `missing path ${p}`);
    assert.ok(spec.paths[p].get, `missing GET ${p}`);
    assert.ok(spec.paths[p].head, `missing HEAD ${p}`);
  }
  assert.ok(!spec.paths["/api/v1/plugins"], "v1 path must not exist");
});

test("media types are the exact v2 vendor types", () => {
  const catalog200 = spec.paths["/api/v2/catalog.json"].get.responses["200"].content;
  assert.ok(catalog200["application/vnd.turboism.plugin-catalog+json;version=2"]);
  assert.ok(catalog200["application/json"]);
  const sig200 = spec.paths["/api/v2/catalog.json.sig"].get.responses["200"].content;
  assert.ok(sig200["application/vnd.turboism.plugin-catalog-signature+json;version=2"]);
  const search200 = spec.paths["/api/v2/plugins"].get.responses["200"].content;
  assert.ok(search200["application/vnd.turboism.plugin-search+json;version=2"]);
});

test("error envelope codes match the contract", () => {
  const error = spec.components.schemas.Error;
  assert.deepEqual(error.properties.code.enum, [
    "invalid_query",
    "not_acceptable",
    "catalog_invalid",
    "catalog_unavailable",
  ]);
  assert.deepEqual(Object.keys(error.properties), ["code", "message", "field"]);
  assert.equal(error.additionalProperties, false);
});

test("strict objects forbid additional properties", () => {
  for (const name of [
    "PluginCatalog",
    "Plugin",
    "PluginRelease",
    "Artifact",
    "PluginDependency",
    "PluginPermission",
    "LocalizedMetadata",
    "Localizations",
    "CatalogSignature",
    "SearchResponse",
    "NormalizedQuery",
    "Pagination",
    "SearchItem",
    "Error",
    "ErrorEnvelope",
  ]) {
    assert.equal(
      spec.components.schemas[name].additionalProperties,
      false,
      `${name} must be strict`,
    );
  }
});

test("release classification is release-owned: no top-level category/tags on Plugin", () => {
  const plugin = spec.components.schemas.Plugin;
  assert.ok(!("category" in plugin.properties));
  assert.ok(!("tags" in plugin.properties));
  const release = spec.components.schemas.PluginRelease;
  assert.ok("category" in release.properties);
  assert.ok("tags" in release.properties);
  assert.equal(release.properties.tags.maxItems, 12);
  assert.equal(release.properties.tags.uniqueItems, true);
});

test("limits in the OpenAPI match the implementation", () => {
  assert.equal(spec.components.schemas.PluginCatalog.properties.plugins.maxItems, 10000);
  assert.equal(spec.components.schemas.Plugin.properties.releases.maxItems, 100);
  assert.equal(spec.components.schemas.Artifact.properties.size.maximum, 33554432);
  assert.equal(spec.components.schemas.SearchResponse.properties.items.maxItems, 100);
  assert.equal(spec.components.schemas.Pagination.properties.pageSize.maximum, 100);
  assert.equal(spec.components.schemas.NormalizedQuery.properties.q.maxLength, 200);
  assert.deepEqual(spec.components.schemas.Locale.enum, ["en", "zh-Hans", "zh-Hant", "ja", "ko"]);
  assert.deepEqual(Object.keys(spec.components.schemas.Localizations.properties), [
    "zh-Hans",
    "zh-Hant",
    "ja",
    "ko",
  ]);
});

test("Artifact schema allows both .jar and .zip filenames and media types", () => {
  const artifact = spec.components.schemas.Artifact.properties;
  const fileNameRe = new RegExp(artifact.fileName.pattern);
  assert.ok(fileNameRe.test("demo-1.0.0.jar"));
  assert.ok(fileNameRe.test("demo-1.0.0.zip"));
  assert.ok(!fileNameRe.test("demo-1.0.0.tar.gz"));
  assert.deepEqual(artifact.mediaType.enum, ["application/java-archive", "application/zip"]);
});

test("docs/plugin-directory-api-v2.md aligns with publish-contract.json and OpenAPI", () => {
  const contract = JSON.parse(
    readFileSync(path.join(process.cwd(), "lib", "submissions", "publish-contract.json"), "utf8"),
  );
  const apiDoc = readFileSync(
    path.join(process.cwd(), "docs", "plugin-directory-api-v2.md"),
    "utf8",
  );

  assert.equal(
    spec.components.schemas.Artifact.properties.size.maximum,
    contract.artifacts.java.maxCompressedBytes,
  );
  assert.deepEqual(spec.components.schemas.Artifact.properties.mediaType.enum, [
    contract.artifacts.java.mediaType,
    contract.artifacts.python.mediaType,
  ]);

  assert.ok(apiDoc.includes("application/java-archive"));
  assert.ok(apiDoc.includes("application/zip"));
  assert.ok(!apiDoc.includes("100 MiB"));
  assert.ok(apiDoc.includes("32 MiB"));
  assert.ok(apiDoc.includes("128 MiB"));
  assert.ok(apiDoc.includes("2,048"));
  assert.ok(apiDoc.includes("64 KiB"));
  assert.ok(apiDoc.includes("META-INF/turboism/plugin.json"));
  assert.ok(apiDoc.includes("`plugin.json`"));
  assert.match(apiDoc, /schemaVersion`?\s+2,\s*3,\s*4,\s*or\s*5/);
  assert.match(apiDoc, /schemaVersion`?\s+3,\s*4,\s*or\s*5/);
  assert.doesNotMatch(
    apiDoc,
    /`artifact\.fileName`\s+ends\s+in\s+`\.jar`,\s+media\s+type\s+is\s+exactly\s+`application\/java-archive`/,
  );
  assert.doesNotMatch(apiDoc, /Every release is backed by a JAR whose/);
});

test("lib/i18n/submit-wizard.ts and lib/i18n/submission-errors.ts wizard copy aligns with publish-contract.json across all 4 locales", () => {
  const submitWizardI18n = readFileSync(
    path.join(process.cwd(), "lib", "i18n", "submit-wizard.ts"),
    "utf8",
  );
  const submissionErrorsI18n = readFileSync(
    path.join(process.cwd(), "lib", "i18n", "submission-errors.ts"),
    "utf8",
  );

  assert.doesNotMatch(
    submitWizardI18n,
    /Python Schema v2(?!\/v3\/v4\/v5)/,
    "submit-wizard.ts must document Python Schema v2/v3/v4/v5 across all locales",
  );

  const dropzoneHints = [
    ...submitWizardI18n.matchAll(/directDropzoneHint:\s*\n?\s*"([^"]+)"/g),
  ].map((m) => m[1]);
  assert.equal(dropzoneHints.length, 4, "Expected 4 localized directDropzoneHint entries");
  for (const hint of dropzoneHints) {
    assert.ok(hint.includes("128 MiB"), `directDropzoneHint missing 128 MiB: ${hint}`);
    assert.ok(!hint.includes("100 MiB"), `directDropzoneHint still mentions 100 MiB: ${hint}`);
    assert.ok(hint.includes("32 MiB"), `directDropzoneHint missing 32 MiB: ${hint}`);
    assert.ok(hint.includes("2,048"), `directDropzoneHint missing 2,048: ${hint}`);
    assert.ok(hint.includes("16 MiB"), `directDropzoneHint missing 16 MiB: ${hint}`);
  }

  const tooLargeMsgs = [
    ...submissionErrorsI18n.matchAll(/package_too_large:\s*\n?\s*"([^"]+)"/g),
  ].map((m) => m[1]);
  assert.equal(tooLargeMsgs.length, 4, "Expected 4 localized package_too_large entries");
  for (const msg of tooLargeMsgs) {
    assert.ok(!msg.includes("100 MiB"), `package_too_large still mentions 100 MiB: ${msg}`);
    assert.ok(msg.includes("32 MiB"), `package_too_large missing 32 MiB: ${msg}`);
    assert.ok(msg.includes("128 MiB"), `package_too_large missing 128 MiB: ${msg}`);
    assert.ok(msg.includes("2,048"), `package_too_large missing 2,048: ${msg}`);
    assert.ok(msg.includes("64 KiB"), `package_too_large missing 64 KiB: ${msg}`);
  }
});
