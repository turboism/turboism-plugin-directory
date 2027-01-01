import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  PERMISSION_TAXONOMY,
  SYSTEM_PERMISSION_NAMESPACES,
} from "../../lib/permissions/taxonomy.mjs";
import { NO_STORE_CACHE } from "../../lib/http/v2-json.mjs";
import {
  CATALOG_LOCALES,
  DIRECTORY_PAGE_SIZE,
  DIRECTORY_SORT_ALIASES,
  DIRECTORY_SORT_OPTIONS,
  PERMISSION_ACCESS_FILTERS,
} from "../../lib/directory-view.mjs";
import { MAX_JSON_BODY_BYTES } from "../../lib/submissions/http.mjs";
import { OIDC_ERROR_CODES } from "../../lib/auth/github-oidc.mjs";
import { ERROR_CODES as SUBMISSION_ERROR_CODES } from "../../lib/submissions/github-client.mjs";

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
  assert.equal(
    contract.desktopCatalogVerifierMaxBytesByChannel.stable.maxArtifactBytes,
    16 * 1024 * 1024,
  );
  assert.equal(
    contract.desktopCatalogVerifierMaxBytesByChannel.beta.maxArtifactBytes,
    spec.components.schemas.Artifact.properties.size.maximum,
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

  // 5 OpenAPI locales must be documented in docs/plugin-directory-api-v2.md
  for (const locale of spec.components.schemas.Locale.enum) {
    assert.ok(
      apiDoc.includes(locale),
      `docs/plugin-directory-api-v2.md missing OpenAPI locale "${locale}"`,
    );
  }
  assert.match(apiDoc, /en\s*\/\s*zh-Hans\s*\/\s*zh-Hant\s*\/\s*ja\s*\/\s*ko/);

  // Section 5.2 must document requiresPython
  const section52Match = apiDoc.match(/### 5\.2[\s\S]*?(?=### 5\.3)/);
  assert.ok(section52Match, "Expected Section 5.2 in docs/plugin-directory-api-v2.md");
  assert.ok(
    section52Match[0].includes("`requiresPython`"),
    "Section 5.2 of docs/plugin-directory-api-v2.md must document requiresPython",
  );

  // Reject stale schema-v3-only wording
  assert.doesNotMatch(apiDoc, /Require plugin metadata schema v3(?![–-]\s*v?5)\b/);
  assert.doesNotMatch(apiDoc, /any release descriptor is not schema v3\b/);
  assert.doesNotMatch(apiDoc, /schema-v3 descriptor-bound/);

  // Section 3 must document companion /api/v2/metrics, /api/v2/reviews, and /api/v2/reviews/reply contracts
  const section3Match = apiDoc.match(/## 3\.[\s\S]*?(?=## 4\.)/);
  assert.ok(section3Match, "Expected Section 3 in docs/plugin-directory-api-v2.md");
  const section3 = section3Match[0];
  assert.ok(
    section3.includes("/api/v2/metrics"),
    "Section 3 of docs/plugin-directory-api-v2.md must document /api/v2/metrics",
  );
  assert.match(
    section3,
    /\bpluginId\b/,
    "Section 3 must document the optional pluginId query parameter on GET /api/v2/metrics",
  );
  assert.match(
    section3,
    /\b400\b[\s\S]{0,40}\binvalid_plugin_id\b|\binvalid_plugin_id\b[\s\S]{0,40}\b400\b/,
    "Section 3 must document HTTP 400 invalid_plugin_id for invalid pluginId values",
  );
  assert.match(
    section3,
    /public,\s*s-maxage=30,\s*stale-while-revalidate=60/,
    "Section 3 must document anonymous public cache headers for GET /api/v2/metrics",
  );
  assert.match(
    section3,
    /Vary:\s*Cookie,\s*X-Turboism-Client-Id/,
    "Section 3 must document Vary: Cookie, X-Turboism-Client-Id for anonymous metrics responses",
  );
  assert.match(
    section3,
    /private,\s*no-store/,
    "Section 3 must document private, no-store caching for credentialed GET /api/v2/metrics requests",
  );
  assert.match(
    section3,
    /\btb_visitor_id\b/,
    "Section 3 must document tb_visitor_id as an identity-bearing visitor cookie",
  );
  assert.match(
    section3,
    /\b403\b[\s\S]{0,40}\bcross_origin_rejected\b|\bcross_origin_rejected\b[\s\S]{0,40}\b403\b/,
    "Section 3 must document HTTP 403 cross_origin_rejected for cross-origin review/reply writes",
  );
  assert.match(
    section3,
    /\b415\b[\s\S]{0,40}\bunsupported_media_type\b|\bunsupported_media_type\b[\s\S]{0,40}\b415\b/,
    "Section 3 must document HTTP 415 unsupported_media_type for non-JSON review/reply write bodies",
  );
  assert.match(
    section3,
    /Content-Type:\s*application\/json/i,
    "Section 3 must document Content-Type: application/json requirement for JSON write bodies",
  );
  assert.match(
    section3,
    /Access-Control-Allow-Methods:\s*GET,\s*OPTIONS/,
    "Section 3 must document read-only GET, OPTIONS CORS preflight on review endpoints",
  );
  assert.match(
    section3,
    /X-Content-Type-Options:\s*nosniff/,
    "Section 3 must document X-Content-Type-Options: nosniff on review/reply write responses",
  );
  assert.match(
    section3,
    /Access-Control-Allow-Origin/,
    "Section 3 must note that review/reply write responses omit Access-Control-Allow-Origin",
  );
  // Reject stale unconditional public-cache wording for GET /api/v2/metrics
  assert.doesNotMatch(
    section3,
    /It uses short-lived cache headers\s*\(`?public,\s*s-maxage=30,\s*stale-while-revalidate=60`?/i,
    "Section 3 must not claim GET /api/v2/metrics unconditionally uses public caching",
  );

  // Section 3 must document GET /api/v2/reviews query params, error codes, identity-split caching, and response shape
  const reviewsGetMatch = section3.match(/`?GET \/api\/v2\/reviews`?[\s\S]*?(?=\n\n|$)/);
  assert.ok(
    reviewsGetMatch,
    "Section 3 of docs/plugin-directory-api-v2.md must include a GET /api/v2/reviews contract paragraph",
  );
  const reviewsGetDoc = reviewsGetMatch[0];
  for (const param of [
    "pluginId",
    "page",
    "pageSize",
    "sort",
    "rating",
    "pluginVersion",
    "cubismVersion",
    "unreplied",
  ]) {
    assert.match(
      reviewsGetDoc,
      new RegExp(`\\b${param}\\b`),
      `GET /api/v2/reviews docs in Section 3 must document query parameter "${param}"`,
    );
  }
  for (const sortValue of ["newest", "rating-desc", "rating-asc"]) {
    assert.ok(
      reviewsGetDoc.includes(sortValue),
      `GET /api/v2/reviews docs in Section 3 must document sort value "${sortValue}"`,
    );
  }
  for (const [status, code] of [
    ["400", "invalid_plugin_id"],
    ["400", "invalid_rating_filter"],
    ["400", "invalid_plugin_version"],
    ["400", "invalid_cubism_version"],
    ["400", "invalid_unreplied_filter"],
    ["503", "reviews_unavailable"],
  ]) {
    assert.match(
      reviewsGetDoc,
      new RegExp(
        `\\b${status}\\b[\\s\\S]{0,40}\\b${code}\\b|\\b${code}\\b[\\s\\S]{0,40}\\b${status}\\b`,
      ),
      `GET /api/v2/reviews docs in Section 3 must document HTTP ${status} ${code}`,
    );
  }
  assert.match(
    reviewsGetDoc,
    /public,\s*s-maxage=30,\s*stale-while-revalidate=60/,
    "GET /api/v2/reviews docs in Section 3 must document anonymous public cache headers",
  );
  assert.match(
    reviewsGetDoc,
    /Vary:\s*Cookie(?![,\s]*X-Turboism-Client-Id)/,
    "GET /api/v2/reviews docs in Section 3 must document Vary: Cookie (without X-Turboism-Client-Id)",
  );
  assert.match(
    reviewsGetDoc,
    /private,\s*no-store/,
    "GET /api/v2/reviews docs in Section 3 must document private, no-store caching for cookie-bearing requests",
  );
  for (const field of [
    "summary",
    "reviews",
    "pagination",
    "filters",
    "viewer",
    "authenticated",
    "canReply",
    "ownReview",
  ]) {
    assert.match(
      reviewsGetDoc,
      new RegExp(`\\b${field}\\b`),
      `GET /api/v2/reviews docs in Section 3 must document response field "${field}"`,
    );
  }

  // Section 2 and Section 3 must document GET /api/submissions/mine companion endpoint, auth, stats, and degradation flags
  assert.ok(
    section3.includes("/api/submissions/mine"),
    "Section 3 of docs/plugin-directory-api-v2.md must document /api/submissions/mine",
  );
  const submissionsMineMatch = section3.match(/`?GET \/api\/submissions\/mine`?[\s\S]*?(?=\n\n|$)/);
  assert.ok(
    submissionsMineMatch,
    "Section 3 of docs/plugin-directory-api-v2.md must include a GET /api/submissions/mine contract paragraph",
  );
  const submissionsMineDoc = submissionsMineMatch[0];
  assert.match(
    submissionsMineDoc,
    /\b401\b[\s\S]{0,40}\bunauthorized\b|\bunauthorized\b[\s\S]{0,40}\b401\b/,
    "GET /api/submissions/mine docs in Section 3 must document HTTP 401 unauthorized",
  );
  for (const field of [
    "totalUnrepliedReviewCount",
    "hiddenUnrepliedReviewCount",
    "metricsAvailable",
    "reviewStatsAvailable",
    "catalogedPlugins",
    "downloads",
    "likes",
    "ratingCount",
    "ratingAverage",
    "unrepliedReviewCount",
    "latestReviewAt",
  ]) {
    assert.match(
      submissionsMineDoc,
      new RegExp(`\\b${field}\\b`),
      `GET /api/submissions/mine docs in Section 3 must document field "${field}"`,
    );
  }

  // Section 6 must document every query parameter defined in OpenAPI for GET /api/v2/plugins
  const section6Match = apiDoc.match(/## 6\.[\s\S]*?(?=## 7\.)/);
  assert.ok(section6Match, "Expected Section 6 in docs/plugin-directory-api-v2.md");
  const openApiQueryParams = spec.paths["/api/v2/plugins"].get.parameters
    .filter((param) => param.in === "query")
    .map((param) => param.name);
  assert.ok(openApiQueryParams.length > 0, "Expected OpenAPI query parameters for /api/v2/plugins");
  for (const paramName of openApiQueryParams) {
    assert.match(
      section6Match[0],
      new RegExp(`\\|\\s*\`${paramName}\`\\s*\\|`),
      `Section 6 query parameter table in docs/plugin-directory-api-v2.md missing OpenAPI parameter "${paramName}"`,
    );
  }

  // Reject stale Non-goals wording that contradicts live submission, auth, media, and metrics routes
  assert.doesNotMatch(apiDoc, /Uploading JARs to this service\./i);
  assert.doesNotMatch(apiDoc, /self-service publication/i);
  const nonGoalsMatch = apiDoc.match(/### Non-goals[\s\S]*?(?=## 3\.)/);
  assert.ok(nonGoalsMatch, "Expected Non-goals subsection in docs/plugin-directory-api-v2.md");
  assert.ok(
    nonGoalsMatch[0].includes("/api/submissions/mine"),
    "Section 2 Non-goals companion endpoints list must include /api/submissions/mine",
  );
  assert.doesNotMatch(
    nonGoalsMatch[0],
    /User accounts,\s*ratings,\s*download counts,\s*recommendations/i,
  );

  // Reject stale empty-catalog / provisioning-gated claims
  assert.doesNotMatch(apiDoc, /remains intentionally empty/i);
  assert.doesNotMatch(apiDoc, /activation remains provisioning-gated/i);

  // README.md must not claim the live directory is still in an initial empty state
  const readme = readFileSync(path.join(process.cwd(), "README.md"), "utf8");
  assert.doesNotMatch(readme, /honest empty state/i);
  assert.doesNotMatch(readme, /intentionally empty/i);
});

test("every live app/api route is documented or explicitly allowlisted, companion contracts are complete, and OpenAPI info.description avoids schema-v3-only wording", () => {
  const apiDoc = readFileSync(
    path.join(process.cwd(), "docs", "plugin-directory-api-v2.md"),
    "utf8",
  );

  // Recursively discover all live app/api/**/route.ts endpoints
  const apiRoot = path.join(process.cwd(), "app", "api");
  const discoveredRoutes = [];
  const walkRoutes = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkRoutes(fullPath, `${prefix}/${entry.name}`);
      } else if (entry.isFile() && entry.name === "route.ts") {
        discoveredRoutes.push(prefix);
      }
    }
  };
  walkRoutes(apiRoot, "/api");
  discoveredRoutes.sort();

  // Documented OAuth wildcard prefixes in docs/plugin-directory-api-v2.md
  const documentedWildcardPrefixes = [
    "/api/auth/github/",
    "/api/auth/discord/",
    "/api/auth/google/",
  ];
  for (const wildcardPrefix of documentedWildcardPrefixes) {
    assert.ok(
      apiDoc.includes(`\`${wildcardPrefix}*\``),
      `docs/plugin-directory-api-v2.md must document wildcard prefix "${wildcardPrefix}*"`,
    );
  }

  // Reviewed internal auxiliary and legacy routes intentionally omitted from the public API contract table.
  // Adding a new user-facing or external companion route MUST be documented in docs/plugin-directory-api-v2.md
  // rather than added here without review.
  const internalOrLegacyAllowlist = new Set([
    // Internal submission wizard intermediate endpoints (driven by /plugins/submit UI)
    "/api/submissions/metadata",
    "/api/submissions/preflight",
    "/api/submissions/releases",
    "/api/submissions/repos",
    "/api/submissions/submit",
    "/api/submissions/visibility",
    // Internal media asset retrieval route paired with /api/media/upload
    "/api/media/[mediaId]",
    // Legacy read-only /api/plugins route retained for backwards web compatibility
    "/api/plugins",
  ]);

  const discoveredV2Routes = discoveredRoutes.filter((r) => r.startsWith("/api/v2/"));
  assert.ok(discoveredV2Routes.length >= 8, "Expected at least 8 live /api/v2 routes");
  assert.ok(discoveredRoutes.length >= 29, "Expected at least 29 live /api routes");

  for (const allowlistedRoute of internalOrLegacyAllowlist) {
    assert.ok(
      discoveredRoutes.includes(allowlistedRoute),
      `Stale internal/legacy allowlist entry "${allowlistedRoute}" does not exist under app/api`,
    );
  }

  const undocumentedRoutes = [];
  for (const routePath of discoveredRoutes) {
    const isExplicitlyDocumented = apiDoc.includes(`\`${routePath}\``);
    if (routePath.startsWith("/api/v2/")) {
      assert.ok(
        isExplicitlyDocumented,
        `docs/plugin-directory-api-v2.md must explicitly document live /api/v2 route "${routePath}"`,
      );
      continue;
    }
    const matchesWildcard = documentedWildcardPrefixes.some((prefix) =>
      routePath.startsWith(prefix),
    );
    const isAllowlisted = internalOrLegacyAllowlist.has(routePath);
    if (!isExplicitlyDocumented && !matchesWildcard && !isAllowlisted) {
      undocumentedRoutes.push(routePath);
    }
  }
  assert.deepEqual(
    undocumentedRoutes,
    [],
    `Undocumented live API routes found under app/api: ${undocumentedRoutes.join(", ")}. Document them in docs/plugin-directory-api-v2.md or add reviewed internal routes to internalOrLegacyAllowlist.`,
  );

  // Verify Section 2 Non-goals lists /api/profile and /api/rendered-doc
  const nonGoalsMatch = apiDoc.match(/### Non-goals[\s\S]*?(?=## 3\.)/);
  assert.ok(nonGoalsMatch, "Expected Non-goals subsection in docs/plugin-directory-api-v2.md");
  for (const routePath of ["/api/profile", "/api/rendered-doc"]) {
    assert.ok(
      nonGoalsMatch[0].includes(`\`${routePath}\``),
      `Section 2 Non-goals must list companion route "${routePath}"`,
    );
  }

  // Verify Section 3 documents /api/profile, /api/rendered-doc, and POST/PUT /api/v2/reviews contracts
  const section3Match = apiDoc.match(/## 3\.[\s\S]*?(?=## 4\.)/);
  assert.ok(section3Match, "Expected Section 3 in docs/plugin-directory-api-v2.md");
  const section3 = section3Match[0];

  // /api/profile contract assertions
  const profileMatch = section3.match(/`GET`, `PUT`, and `POST \/api\/profile`[\s\S]*?(?=\n\n|$)/);
  assert.ok(profileMatch, "Section 3 must include a /api/profile contract paragraph");
  const profileDoc = profileMatch[0];
  for (const token of [
    "Cache-Control: no-store",
    "X-Content-Type-Options: nosniff",
    "4,096",
    "MAX_NICKNAME_LENGTH = 60",
    "MAX_WEBSITE_LENGTH = 200",
    "MAX_EMAIL_LENGTH = 120",
    "http://",
    "https://",
    "updatedAt",
    "403",
    "cross_origin_rejected",
    "Content-Type: application/json",
    "415",
    "unsupported_media_type",
    "auth_required",
    "invalid_request",
    "invalid_nickname",
    "invalid_website",
    "invalid_email",
    "413",
    "profile_unavailable",
  ]) {
    assert.ok(
      profileDoc.includes(token),
      `/api/profile contract in Section 3 must document "${token}"`,
    );
  }

  // /api/rendered-doc contract assertions
  const renderedDocMatch = section3.match(/`GET` and `HEAD \/api\/rendered-doc`[\s\S]*?(?=\n\n|$)/);
  assert.ok(renderedDocMatch, "Section 3 must include a /api/rendered-doc contract paragraph");
  const renderedDoc = renderedDocMatch[0];
  for (const token of [
    "`kind`",
    "`generationId`",
    "`pluginId`",
    "`version`",
    "`locale`",
    "`idPrefix`",
    "readme-",
    "changelog-",
    "changelog-recommended-",
    "history-changelog-<version>-",
    "application/json; charset=utf-8",
    "{ html, locale }",
    "X-Content-Type-Options: nosniff",
    "public, max-age=31536000, immutable",
    "CATALOG_CACHE_CONTROL",
    "public, max-age=60, stale-while-revalidate=300",
    "invalid_request",
    "invalid_kind",
    "invalid_generation",
    "invalid_plugin_id",
    "invalid_version",
    "invalid_locale",
    "invalid_id_prefix",
    "not_found",
  ]) {
    assert.ok(
      renderedDoc.includes(token),
      `/api/rendered-doc contract in Section 3 must document "${token}"`,
    );
  }

  // POST/PUT /api/v2/reviews write contract assertions
  const reviewsWriteMatch = section3.match(/`POST` and `PUT \/api\/v2\/reviews`[\s\S]*?(?=\n\n|$)/);
  assert.ok(
    reviewsWriteMatch,
    "Section 3 must include a POST/PUT /api/v2/reviews write contract paragraph",
  );
  const reviewsWriteDoc = reviewsWriteMatch[0];
  for (const token of [
    "`pluginId`",
    "`rating`",
    "`pluginVersion`",
    "`cubismVersion`",
    "`body`",
    "required: false",
    "omits `body`",
    "omitting `body`",
    "`null`/`undefined`",
    "preserves any existing review body",
    '`""`',
    "overwrites or clears",
    "2,000",
    "16,384",
    "`15`",
    "`60`",
    "429",
    "rate_limited",
    "Retry-After",
    "auth_required",
    "invalid_rating",
    "invalid_plugin_version",
    "invalid_cubism_version",
    "invalid_review_body",
    "plugin_not_found",
    "413",
    "reviews_unavailable",
  ]) {
    assert.ok(
      reviewsWriteDoc.includes(token),
      `POST/PUT /api/v2/reviews contract in Section 3 must document "${token}"`,
    );
  }
  assert.doesNotMatch(
    reviewsWriteDoc,
    /submits\s+`?body:\s*""`?\s+by default/i,
    'POST/PUT /api/v2/reviews contract must not claim the web UI submits body: "" by default',
  );

  // GET /api/directory contract assertions (driven by runtime constants)
  const directoryMatch = section3.match(/`GET \/api\/directory`[\s\S]*?(?=\n\n|$)/);
  assert.ok(directoryMatch, "Section 3 must include a GET /api/directory contract paragraph");
  const directoryDoc = directoryMatch[0];
  for (const token of [
    `DIRECTORY_PAGE_SIZE = ${DIRECTORY_PAGE_SIZE}`,
    "X-Content-Type-Options: nosniff",
    "Cache-Control: public, s-maxage=30, stale-while-revalidate=60",
    `Cache-Control: ${NO_STORE_CACHE}`,
    "Vary: Cookie, X-Turboism-Client-Id",
    ...PERMISSION_ACCESS_FILTERS.map((value) => `\`${value}\``),
    ...SYSTEM_PERMISSION_NAMESPACES.map((value) => `\`${value}\``),
    ...DIRECTORY_SORT_OPTIONS.map((value) => `\`${value}\``),
    ...Object.entries(DIRECTORY_SORT_ALIASES).map(
      ([alias, target]) => `\`${alias}\` → \`${target}\``,
    ),
    ...CATALOG_LOCALES.map((locale) => `\`${locale}\``),
  ]) {
    assert.ok(
      directoryDoc.includes(token),
      `GET /api/directory contract in Section 3 must document "${token}"`,
    );
  }
  assert.doesNotMatch(
    directoryDoc,
    /Cache-Control:\s*no-store\b/i,
    `GET /api/directory contract must document "Cache-Control: ${NO_STORE_CACHE}" rather than bare "Cache-Control: no-store"`,
  );

  // POST /api/submissions/ci-release contract assertions (driven by runtime constants)
  const ciReleaseMatch = section3.match(/`POST \/api\/submissions\/ci-release`[\s\S]*?(?=\n\n|$)/);
  assert.ok(
    ciReleaseMatch,
    "Section 3 must include a POST /api/submissions/ci-release contract paragraph",
  );
  const ciReleaseDoc = ciReleaseMatch[0];
  const ciReleaseMaxKiB = MAX_JSON_BODY_BYTES / 1024;
  const ciReleaseMaxBytesFormatted = MAX_JSON_BODY_BYTES.toLocaleString("en-US");
  for (const token of [
    `Cache-Control: ${NO_STORE_CACHE}`,
    "X-Content-Type-Options: nosniff",
    `\`${ciReleaseMaxKiB} KiB\``,
    `\`${ciReleaseMaxBytesFormatted}\``,
    "`MAX_JSON_BODY_BYTES`",
    "X-Turboism-Dry-Run: true",
    "200 OK",
    "201 Created",
    "HTTP `400`",
    "HTTP `401`",
    "HTTP `403`",
    "HTTP `422`",
    "HTTP `429`",
    "HTTP `503`",
    "`unauthorized`",
    "`invalid_ci_release_request`",
    "`invalid_repository`",
    "`invalid_release_tag`",
    "`oidc_repository_mismatch`",
    "`repository_not_claimed`",
    "`oidc_repository_id_mismatch`",
    ...Object.values(OIDC_ERROR_CODES).map((code) => `\`${code}\``),
    `\`${SUBMISSION_ERROR_CODES.ARTIFACT_HASH_CONFLICT}\``,
    `\`${SUBMISSION_ERROR_CODES.SLUG_COLLISION}\``,
    `\`${SUBMISSION_ERROR_CODES.SUBMISSION_RATE_LIMITED}\``,
    `\`${SUBMISSION_ERROR_CODES.GITHUB_APP_CONFIG_MISSING}\``,
    `\`${SUBMISSION_ERROR_CODES.GITHUB_API_ERROR}\``,
  ]) {
    assert.ok(
      ciReleaseDoc.includes(token),
      `POST /api/submissions/ci-release contract in Section 3 must document "${token}"`,
    );
  }
  assert.doesNotMatch(
    ciReleaseDoc,
    /\b413\b/,
    "POST /api/submissions/ci-release contract must document HTTP 400 invalid_ci_release_request rather than HTTP 413 for oversized bodies",
  );

  for (const token of [
    "POST /api/v2/metrics/download",
    "POST /api/v2/metrics/like",
    "ratingCount",
    "ratingSum",
    "ratingAverage",
    "/api/auth/discord/*",
    "/api/auth/google/*",
  ]) {
    assert.ok(apiDoc.includes(token), `docs/plugin-directory-api-v2.md must document "${token}"`);
  }

  // OpenAPI info.description must not claim schema-v3-only binding
  assert.doesNotMatch(
    spec.info.description,
    /bound to a schema-v3 plugin descriptor/i,
    "OpenAPI info.description must not claim releases are bound only to schema-v3",
  );
  assert.match(spec.info.description, /Java schema v3[–-]v5/i);
  assert.match(spec.info.description, /Python schema v2[–-]v5/i);
});

test("canonical permission taxonomy matches lib/permissions/permission-ids.txt", () => {
  const rawIds = readFileSync(
    path.join(process.cwd(), "lib", "permissions", "permission-ids.txt"),
    "utf8",
  );
  const filePermissionIds = rawIds
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const taxonomyIds = Object.keys(PERMISSION_TAXONOMY);

  assert.equal(
    filePermissionIds.length,
    85,
    "Expected 85 canonical SDK permissions in permission-ids.txt",
  );
  assert.equal(
    taxonomyIds.length,
    filePermissionIds.length,
    "PERMISSION_TAXONOMY count must match lib/permissions/permission-ids.txt",
  );
  assert.deepEqual(
    [...taxonomyIds].sort(),
    [...filePermissionIds].sort(),
    "PERMISSION_TAXONOMY keys must match lib/permissions/permission-ids.txt",
  );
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
    assert.ok(
      hint.includes("Stable") && hint.includes("0.70.16"),
      `directDropzoneHint must scope 16 MiB recommendation to Stable (<= 0.70.16): ${hint}`,
    );
    assert.ok(
      hint.includes("Beta") && hint.includes("0.70.19-beta.1"),
      `directDropzoneHint must note Beta (>= 0.70.19-beta.1) supports 32 MiB: ${hint}`,
    );
  }

  const eligibilityLimitItems = [
    ...submitWizardI18n.matchAll(/eligibilityItems:\s*\[\s*\n\s*"[^"]+",\s*\n\s*"([^"]+)"/g),
  ].map((m) => m[1]);
  assert.equal(
    eligibilityLimitItems.length,
    4,
    "Expected 4 localized eligibilityItems size-limit entries",
  );
  for (const item of eligibilityLimitItems) {
    assert.ok(!item.includes("100 MiB"), `eligibilityItems still mentions 100 MiB: ${item}`);
    assert.ok(item.includes("32 MiB"), `eligibilityItems missing 32 MiB: ${item}`);
    assert.ok(item.includes("128 MiB"), `eligibilityItems missing 128 MiB: ${item}`);
    assert.ok(item.includes("16 MiB"), `eligibilityItems missing 16 MiB: ${item}`);
    assert.ok(
      item.includes("Stable") && item.includes("0.70.16"),
      `eligibilityItems must scope 16 MiB recommendation to Stable (<= 0.70.16): ${item}`,
    );
    assert.ok(
      item.includes("Beta") && item.includes("0.70.19-beta.1"),
      `eligibilityItems must note Beta (>= 0.70.19-beta.1) supports 32 MiB: ${item}`,
    );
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
