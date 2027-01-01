import test from "node:test";
import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { makeZip, makeCatalog, makePlugin, makeRelease } from "../catalog-v2/fixtures.mjs";
import {
  DEFAULT_JWKS_REFRESH_COOLDOWN_MS,
  GITHUB_OIDC_ISSUER,
  GITHUB_OIDC_JWKS_URL,
  OIDC_ERROR_CODES,
  extractBearerToken,
  parseJobWorkflowRef,
  resetGitHubOidcCachesForTest,
  verifyGitHubOidcToken,
} from "../../lib/auth/github-oidc.mjs";
import {
  OWNERSHIP_FORMAT,
  OWNERSHIP_SCHEMA_VERSION,
  PUBLISHERS_MANIFEST_PATH,
  parsePublishersManifest,
  verifyRepositoryPublisher,
} from "../../lib/submissions/ownership.mjs";
import {
  LABEL_NEEDS_SECURITY_REVIEW,
  verifyRemoteRepositoryPublisher,
} from "../../lib/submissions/github-client.mjs";
import { handleSubmissionsCiRelease } from "../../lib/submissions/http.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_REPO_OWNER = "acme";
const TEST_REPO_NAME = "turboism-mesh-helper";
const TEST_REPO_FULL_NAME = `${TEST_REPO_OWNER}/${TEST_REPO_NAME}`;
const TEST_REPO_ID = 551001;
const TEST_REPO_URL = `https://github.com/${TEST_REPO_FULL_NAME}`;
const TEST_OWNER_ID = 777001;
const TEST_OWNER_LOGIN = "acme-maintainer";
const TEST_PLUGIN_ID = "com.acme.mesh-helper";
const TEST_PLUGIN_SLUG = "acme-maintainer-mesh-helper";
const TEST_TAG = "v1.1.0";
const TEST_ASSET_NAME = "mesh-helper-1.1.0.jar";
const TEST_SOURCE_SHA = "c".repeat(40);
const TEST_PUBLISHED_AT = "2026-10-10T08:30:00Z";
const FIXED_NOW_MS = Date.parse("2026-10-10T09:00:00Z");
const FIXED_NOW_SEC = Math.floor(FIXED_NOW_MS / 1000);

function makeOidcRsaKeyPair(kid = "gh-oidc-key-1") {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const jwk = publicKey.export({ format: "jwk" });
  return {
    kid,
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    jwk: {
      kty: "RSA",
      use: "sig",
      alg: "RS256",
      kid,
      n: jwk.n,
      e: jwk.e,
    },
  };
}

function makeAppRsaKeyPair() {
  return generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

function signOidcJwt(
  payload,
  privateKeyPem,
  { kid = "gh-oidc-key-1", alg = "RS256", typ = "JWT" } = {},
) {
  const header = { alg, kid, ...(typ !== undefined ? { typ } : {}) };
  const encodedHeader = Buffer.from(JSON.stringify(header), "utf8").toString("base64url");
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privateKeyPem).toString("base64url");
  return `${signingInput}.${signature}`;
}

let jtiCounter = 0;
function makeOidcPayload(overrides = {}) {
  jtiCounter += 1;
  return {
    jti: `jti-test-${jtiCounter}`,
    iss: GITHUB_OIDC_ISSUER,
    aud: PUBLIC_ORIGIN,
    iat: FIXED_NOW_SEC - 30,
    nbf: FIXED_NOW_SEC - 30,
    exp: FIXED_NOW_SEC + 300,
    repository: TEST_REPO_FULL_NAME,
    repository_id: String(TEST_REPO_ID),
    actor: TEST_OWNER_LOGIN,
    actor_id: String(TEST_OWNER_ID),
    job_workflow_ref: `${TEST_REPO_FULL_NAME}/.github/workflows/release.yml@refs/tags/${TEST_TAG}`,
    ref: `refs/tags/${TEST_TAG}`,
    sha: TEST_SOURCE_SHA,
    event_name: "push",
    ...overrides,
  };
}

function buildMinimalClassBytes({ includeExec = false } = {}) {
  const cpEntries = [];
  const addEntry = (buf) => {
    cpEntries.push(buf);
    return cpEntries.length;
  };
  const addUtf8 = (text) => {
    const strBuf = Buffer.from(text, "utf8");
    const header = Buffer.alloc(3);
    header.writeUInt8(1, 0);
    header.writeUInt16BE(strBuf.byteLength, 1);
    return addEntry(Buffer.concat([header, strBuf]));
  };
  const addClass = (internalName) => {
    const nameIdx = addUtf8(internalName);
    const buf = Buffer.alloc(3);
    buf.writeUInt8(7, 0);
    buf.writeUInt16BE(nameIdx, 1);
    return addEntry(buf);
  };
  const addNameAndType = (name, descriptor) => {
    const nameIdx = addUtf8(name);
    const descIdx = addUtf8(descriptor);
    const buf = Buffer.alloc(5);
    buf.writeUInt8(12, 0);
    buf.writeUInt16BE(nameIdx, 1);
    buf.writeUInt16BE(descIdx, 3);
    return addEntry(buf);
  };
  const addMethodRef = (owner, name, descriptor) => {
    const classIdx = addClass(owner);
    const natIdx = addNameAndType(name, descriptor);
    const buf = Buffer.alloc(5);
    buf.writeUInt8(10, 0);
    buf.writeUInt16BE(classIdx, 1);
    buf.writeUInt16BE(natIdx, 3);
    return addEntry(buf);
  };

  const thisClassIdx = addClass("com/acme/meshhelper/MeshHelperPlugin");
  const superClassIdx = addClass("java/lang/Object");
  addMethodRef("java/net/http/HttpClient", "newHttpClient", "()Ljava/net/http/HttpClient;");
  if (includeExec) {
    addMethodRef("java/lang/Runtime", "exec", "(Ljava/lang/String;)Ljava/lang/Process;");
  }

  const header = Buffer.alloc(10);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(65, 6);
  header.writeUInt16BE(cpEntries.length + 1, 8);

  const body = Buffer.alloc(14);
  body.writeUInt16BE(0x0021, 0);
  body.writeUInt16BE(thisClassIdx, 2);
  body.writeUInt16BE(superClassIdx, 4);
  return Buffer.concat([header, ...cpEntries, body]);
}

function buildTestPluginJar({ version = "1.1.0", includeExec = false } = {}) {
  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 3,
    id: TEST_PLUGIN_ID,
    name: "Mesh Helper",
    version,
    description: "Inspect and refine mesh weights.",
    entrypoints: ["com.acme.meshhelper.MeshHelperPlugin"],
    turboismApi: "[0.67.0,)",
    authors: [{ name: "Acme Studio" }],
    license: "MIT",
    website: TEST_REPO_URL,
    resources: ["assets/mesh-helper/"],
    i18n: {
      baseName: "assets/mesh-helper/messages",
      locales: ["zh_Hans"],
    },
    dependencies: [],
    permissions: [
      { id: "turboism.network.fetch", scope: "user", reason: "Fetch remote mesh presets." },
    ],
    environment: { requiresCubism: false, ui: "swing" },
    lifecycle: { hotReload: true },
    category: "modeling",
    tags: ["mesh", "helper"],
  };

  return makeZip([
    { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\n\r\n" },
    { name: "META-INF/turboism/plugin.json", data: JSON.stringify(descriptor) },
    {
      name: "com/acme/meshhelper/MeshHelperPlugin.class",
      data: buildMinimalClassBytes({ includeExec }),
    },
    {
      name: "assets/mesh-helper/messages.properties",
      data: "plugin.name=Mesh Helper\nplugin.description=Inspect and refine mesh weights.\n",
    },
    {
      name: "assets/mesh-helper/messages_zh_Hans.properties",
      data: "plugin.name=网格助手\nplugin.description=检查并优化网格权重。\n",
    },
    { name: "META-INF/turboism/readme/README.md", data: "# Mesh Helper\n\nSafe markdown docs.\n" },
  ]);
}

function makeClaimedCatalogAndOwnership({ repoId = TEST_REPO_ID } = {}) {
  const catalog = makeCatalog({
    plugins: [
      makePlugin({
        id: TEST_PLUGIN_ID,
        slug: TEST_PLUGIN_SLUG,
        name: "Mesh Helper",
        trust: "reviewed-third-party",
        repository: TEST_REPO_URL,
        releases: [
          makeRelease({
            version: "1.0.0",
            publishedAt: "2026-09-01T00:00:00Z",
          }),
        ],
      }),
    ],
  });
  const ownership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {
      [TEST_PLUGIN_ID]: {
        slug: TEST_PLUGIN_SLUG,
        ownerGithubId: TEST_OWNER_ID,
        ownerLogin: TEST_OWNER_LOGIN,
        repoId,
        repository: TEST_REPO_URL,
        claimedAt: "2026-09-01T00:00:00Z",
      },
    },
  };
  return { catalog, ownership };
}

function createCiReleaseMockFetch({
  oidcKey,
  jarBytes,
  publishersManifest = JSON.stringify({
    publishers: [TEST_OWNER_LOGIN],
    trustedWorkflows: [".github/workflows/release.yml"],
  }),
  repoId = TEST_REPO_ID,
  repoPrivate = false,
  tagName = TEST_TAG,
  assetName = TEST_ASSET_NAME,
  onPrCreate = null,
}) {
  const recordedCalls = [];
  const appliedLabels = [];
  const downloadUrl = `https://objects.githubusercontent.com/releases/${TEST_REPO_OWNER}/${TEST_REPO_NAME}/${tagName}/${assetName}`;

  const fetchImpl = async (url, init = {}) => {
    const urlStr = String(url);
    const method = (init.method ?? "GET").toUpperCase();
    recordedCalls.push({ method, url: urlStr });

    if (urlStr === GITHUB_OIDC_JWKS_URL) {
      return new Response(JSON.stringify({ keys: [oidcKey.jwk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (urlStr === `https://api.github.com/repos/${TEST_REPO_FULL_NAME}`) {
      return new Response(
        JSON.stringify({
          id: repoId,
          full_name: TEST_REPO_FULL_NAME,
          default_branch: "main",
          private: repoPrivate,
          archived: false,
          disabled: false,
          owner: { id: TEST_OWNER_ID, login: TEST_OWNER_LOGIN, type: "User" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (
      urlStr ===
      `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/contents/${PUBLISHERS_MANIFEST_PATH}?ref=main`
    ) {
      if (publishersManifest === null) {
        return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      }
      return new Response(publishersManifest, {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
    }

    if (
      urlStr ===
      `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/releases/tags/${encodeURIComponent(tagName)}`
    ) {
      return new Response(
        JSON.stringify({
          id: 9001,
          tag_name: tagName,
          name: `Release ${tagName}`,
          body: "Automated CI release.",
          html_url: `${TEST_REPO_URL}/releases/tag/${tagName}`,
          draft: false,
          prerelease: false,
          published_at: TEST_PUBLISHED_AT,
          assets: [
            {
              id: 8001,
              name: assetName,
              size: jarBytes.byteLength,
              content_type: "application/java-archive",
              browser_download_url: downloadUrl,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (
      urlStr ===
      `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/git/ref/tags/${encodeURIComponent(tagName)}`
    ) {
      return new Response(
        JSON.stringify({
          ref: `refs/tags/${tagName}`,
          object: { type: "commit", sha: TEST_SOURCE_SHA },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (urlStr === downloadUrl) {
      return new Response(jarBytes, {
        status: 200,
        headers: {
          "Content-Type": "application/java-archive",
          "Content-Length": String(jarBytes.byteLength),
        },
      });
    }

    // GitHub App installation token & directory PR endpoints
    if (
      method === "POST" &&
      urlStr.includes("/app/installations/") &&
      urlStr.endsWith("/access_tokens")
    ) {
      return new Response(
        JSON.stringify({
          token: "ghs_ci_test_installation_token",
          expires_at: "2026-10-10T10:00:00Z",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    if (urlStr.includes("/repos/turboism/turboism-plugin-directory/issues?")) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (urlStr.includes("/repos/turboism/turboism-plugin-directory/pulls?")) {
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (urlStr.endsWith("/repos/turboism/turboism-plugin-directory/git/ref/heads/main")) {
      return new Response(
        JSON.stringify({ ref: "refs/heads/main", object: { sha: "a".repeat(40) } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (
      method === "GET" &&
      urlStr.includes("/repos/turboism/turboism-plugin-directory/git/ref/heads/")
    ) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }

    if (
      method === "POST" &&
      urlStr.endsWith("/repos/turboism/turboism-plugin-directory/git/refs")
    ) {
      return new Response(JSON.stringify({ ref: "refs/heads/submission/test" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (
      method === "GET" &&
      urlStr.includes("/repos/turboism/turboism-plugin-directory/contents/catalog/v2/submissions/")
    ) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }

    if (
      method === "PUT" &&
      urlStr.includes("/repos/turboism/turboism-plugin-directory/contents/catalog/v2/submissions/")
    ) {
      return new Response(JSON.stringify({ commit: { sha: "d".repeat(40) } }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (method === "POST" && urlStr.endsWith("/repos/turboism/turboism-plugin-directory/pulls")) {
      const prBody = JSON.parse(init.body);
      if (onPrCreate) onPrCreate(prBody);
      return new Response(
        JSON.stringify({
          number: 42,
          html_url: "https://github.com/turboism/turboism-plugin-directory/pull/42",
          state: "open",
          head: { sha: "d".repeat(40) },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    if (
      method === "POST" &&
      urlStr.endsWith("/repos/turboism/turboism-plugin-directory/issues/42/labels")
    ) {
      const labelPayload = JSON.parse(init.body);
      if (Array.isArray(labelPayload?.labels)) {
        appliedLabels.push(...labelPayload.labels);
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (
      method === "PUT" &&
      urlStr.endsWith("/repos/turboism/turboism-plugin-directory/pulls/42/merge")
    ) {
      return new Response(JSON.stringify({ merged: true, sha: "e".repeat(40) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (
      method === "DELETE" &&
      urlStr.includes("/repos/turboism/turboism-plugin-directory/git/refs/heads/")
    ) {
      return new Response(null, { status: 204 });
    }

    throw new Error(`Unexpected mock fetch call: ${method} ${urlStr}`);
  };

  return { fetchImpl, recordedCalls, appliedLabels };
}

test("parsePublishersManifest preserves backward compatibility and strictly validates trustedWorkflows", () => {
  const legacy = parsePublishersManifest(JSON.stringify({ publishers: ["AliceDev", 12345] }));
  assert.equal(legacy.ok, true);
  assert.deepEqual(legacy.publishers, ["AliceDev", 12345]);
  assert.deepEqual(legacy.trustedWorkflows, []);

  const combined = parsePublishersManifest(
    JSON.stringify({
      publishers: ["AliceDev"],
      trustedWorkflows: [
        ".github/workflows/release.yml",
        { workflow: ".github/workflows/publish.yaml", environment: "production" },
      ],
    }),
  );
  assert.equal(combined.ok, true);
  assert.deepEqual(combined.trustedWorkflows, [
    { workflow: ".github/workflows/release.yml", environment: null },
    { workflow: ".github/workflows/publish.yaml", environment: "production" },
  ]);

  const ciOnly = parsePublishersManifest(
    JSON.stringify({
      trustedWorkflows: [{ workflow: ".github/workflows/release.yml" }],
    }),
  );
  assert.equal(ciOnly.ok, true);
  assert.deepEqual(ciOnly.publishers, []);
  assert.deepEqual(ciOnly.trustedWorkflows, [
    { workflow: ".github/workflows/release.yml", environment: null },
  ]);

  // Strict rejection cases
  assert.equal(parsePublishersManifest(JSON.stringify({})).ok, false);
  assert.equal(
    parsePublishersManifest(JSON.stringify({ publishers: ["a"], unknownKey: true })).ok,
    false,
  );
  assert.equal(parsePublishersManifest(JSON.stringify({ trustedWorkflows: [] })).ok, false);
  assert.equal(
    parsePublishersManifest(JSON.stringify({ trustedWorkflows: "release.yml" })).ok,
    false,
  );
  assert.equal(
    parsePublishersManifest(JSON.stringify({ trustedWorkflows: ["../release.yml"] })).ok,
    false,
  );
  assert.equal(
    parsePublishersManifest(
      JSON.stringify({ trustedWorkflows: [".github/workflows/sub/release.yml"] }),
    ).ok,
    false,
  );
  assert.equal(
    parsePublishersManifest(
      JSON.stringify({
        trustedWorkflows: [{ workflow: ".github/workflows/release.yml", extra: "bad" }],
      }),
    ).ok,
    false,
  );
  assert.equal(
    parsePublishersManifest(
      JSON.stringify({
        trustedWorkflows: [{ workflow: ".github/workflows/release.yml", environment: "" }],
      }),
    ).ok,
    false,
  );
  assert.equal(
    parsePublishersManifest(
      JSON.stringify({
        trustedWorkflows: [
          { workflow: ".github/workflows/release.yml", environment: "a".repeat(101) },
        ],
      }),
    ).ok,
    false,
  );
  const tooMany = Array.from({ length: 21 }, (_, idx) => `.github/workflows/w${idx}.yml`);
  assert.equal(parsePublishersManifest(JSON.stringify({ trustedWorkflows: tooMany })).ok, false);
});

test("verifyRepositoryPublisher and verifyRemoteRepositoryPublisher enforce trustedWorkflows for CI OIDC", async () => {
  const submitter = { githubId: TEST_OWNER_ID, login: TEST_OWNER_LOGIN, provider: "github" };
  const repo = {
    private: false,
    archived: false,
    disabled: false,
    owner: { id: TEST_OWNER_ID, type: "User" },
  };
  const manifest = JSON.stringify({
    trustedWorkflows: [{ workflow: ".github/workflows/release.yml", environment: "release" }],
  });

  // Matches workflow + environment
  const okRes = verifyRepositoryPublisher({
    submitter,
    repo,
    publishersFileContent: manifest,
    ciWorkflow: { workflowPath: ".github/workflows/release.yml", environment: "release" },
  });
  assert.deepEqual(okRes, { ok: true, reason: "trusted_ci_workflow" });

  // Wrong environment rejected even for repo owner
  const wrongEnv = verifyRepositoryPublisher({
    submitter,
    repo,
    publishersFileContent: manifest,
    ciWorkflow: { workflowPath: ".github/workflows/release.yml", environment: "staging" },
  });
  assert.equal(wrongEnv.ok, false);

  // Missing manifest rejected even for repo owner
  const missingManifest = verifyRepositoryPublisher({
    submitter,
    repo,
    publishersFileContent: null,
    ciWorkflow: { workflowPath: ".github/workflows/release.yml", environment: "release" },
  });
  assert.equal(missingManifest.ok, false);

  // Remote verification always reads default-branch manifest for CI OIDC
  const oidcKey = makeOidcRsaKeyPair();
  const { fetchImpl, recordedCalls } = createCiReleaseMockFetch({
    oidcKey,
    jarBytes: buildTestPluginJar(),
    publishersManifest: manifest,
  });
  const remoteRes = await verifyRemoteRepositoryPublisher({
    owner: TEST_REPO_OWNER,
    repo: TEST_REPO_NAME,
    submitter,
    ciWorkflow: { workflowPath: ".github/workflows/release.yml", environment: "release" },
    fetchImpl,
  });
  assert.equal(remoteRes.ok, true);
  assert.equal(remoteRes.reason, "trusted_ci_workflow");
  assert.ok(
    recordedCalls.some((c) => c.url.includes(`/contents/${PUBLISHERS_MANIFEST_PATH}?ref=main`)),
  );
});

test("verifyGitHubOidcToken validates RS256 signature, claims, expiry, aud/iss, PR/fork rejection, and jti replay", async () => {
  resetGitHubOidcCachesForTest();
  const oidcKey = makeOidcRsaKeyPair("key-v1");
  const jwksFetch = async (url) => {
    assert.equal(String(url), GITHUB_OIDC_JWKS_URL);
    return new Response(JSON.stringify({ keys: [oidcKey.jwk] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  assert.equal(extractBearerToken("Bearer abc.def.ghi"), "abc.def.ghi");
  assert.equal(extractBearerToken("Basic abc"), null);
  assert.deepEqual(
    parseJobWorkflowRef(`${TEST_REPO_FULL_NAME}/.github/workflows/release.yml@refs/tags/v1.1.0`),
    {
      repository: TEST_REPO_FULL_NAME,
      workflowPath: ".github/workflows/release.yml",
      workflowRef: "refs/tags/v1.1.0",
    },
  );

  // 1. Valid JWT
  const validPayload = makeOidcPayload({ environment: "release" });
  const validJwt = signOidcJwt(validPayload, oidcKey.privateKeyPem, { kid: oidcKey.kid });
  const okResult = await verifyGitHubOidcToken(validJwt, {
    expectedAudience: PUBLIC_ORIGIN,
    fetchImpl: jwksFetch,
    nowMs: FIXED_NOW_MS,
  });
  assert.equal(okResult.ok, true);
  assert.equal(okResult.claims.repositoryId, TEST_REPO_ID);
  assert.equal(okResult.claims.repository, TEST_REPO_FULL_NAME);
  assert.equal(okResult.claims.actorId, TEST_OWNER_ID);
  assert.equal(okResult.claims.workflowPath, ".github/workflows/release.yml");
  assert.equal(okResult.claims.environment, "release");

  // 2. jti replay rejected
  const replayed = await verifyGitHubOidcToken(validJwt, {
    expectedAudience: PUBLIC_ORIGIN,
    fetchImpl: jwksFetch,
    nowMs: FIXED_NOW_MS,
  });
  assert.equal(replayed.ok, false);
  assert.equal(replayed.code, OIDC_ERROR_CODES.TOKEN_REPLAYED);

  // 3. Expired JWT rejected
  const expiredJwt = signOidcJwt(
    makeOidcPayload({ exp: FIXED_NOW_SEC - 120 }),
    oidcKey.privateKeyPem,
    { kid: oidcKey.kid },
  );
  const expiredRes = await verifyGitHubOidcToken(expiredJwt, {
    expectedAudience: PUBLIC_ORIGIN,
    fetchImpl: jwksFetch,
    nowMs: FIXED_NOW_MS,
  });
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.code, OIDC_ERROR_CODES.TOKEN_EXPIRED);

  // 4. Wrong audience rejected
  const wrongAudJwt = signOidcJwt(
    makeOidcPayload({ aud: "https://evil.example" }),
    oidcKey.privateKeyPem,
    { kid: oidcKey.kid },
  );
  const wrongAudRes = await verifyGitHubOidcToken(wrongAudJwt, {
    expectedAudience: PUBLIC_ORIGIN,
    fetchImpl: jwksFetch,
    nowMs: FIXED_NOW_MS,
  });
  assert.equal(wrongAudRes.ok, false);
  assert.equal(wrongAudRes.code, OIDC_ERROR_CODES.INVALID_AUDIENCE);

  // 5. Wrong issuer rejected
  const wrongIssJwt = signOidcJwt(
    makeOidcPayload({ iss: "https://issuer.evil.example" }),
    oidcKey.privateKeyPem,
    { kid: oidcKey.kid },
  );
  const wrongIssRes = await verifyGitHubOidcToken(wrongIssJwt, {
    expectedAudience: PUBLIC_ORIGIN,
    fetchImpl: jwksFetch,
    nowMs: FIXED_NOW_MS,
  });
  assert.equal(wrongIssRes.ok, false);
  assert.equal(wrongIssRes.code, OIDC_ERROR_CODES.INVALID_ISSUER);

  // 6. Fork / PR contexts rejected
  const prEventJwt = signOidcJwt(
    makeOidcPayload({ event_name: "pull_request_target" }),
    oidcKey.privateKeyPem,
    { kid: oidcKey.kid },
  );
  const prEventRes = await verifyGitHubOidcToken(prEventJwt, {
    expectedAudience: PUBLIC_ORIGIN,
    fetchImpl: jwksFetch,
    nowMs: FIXED_NOW_MS,
  });
  assert.equal(prEventRes.ok, false);
  assert.equal(prEventRes.code, OIDC_ERROR_CODES.UNTRUSTED_CONTEXT);

  const prRefJwt = signOidcJwt(
    makeOidcPayload({ ref: "refs/pull/12/merge" }),
    oidcKey.privateKeyPem,
    { kid: oidcKey.kid },
  );
  const prRefRes = await verifyGitHubOidcToken(prRefJwt, {
    expectedAudience: PUBLIC_ORIGIN,
    fetchImpl: jwksFetch,
    nowMs: FIXED_NOW_MS,
  });
  assert.equal(prRefRes.ok, false);
  assert.equal(prRefRes.code, OIDC_ERROR_CODES.UNTRUSTED_CONTEXT);

  const crossRepoWorkflowJwt = signOidcJwt(
    makeOidcPayload({
      job_workflow_ref: `attacker/fork/.github/workflows/release.yml@refs/tags/${TEST_TAG}`,
    }),
    oidcKey.privateKeyPem,
    { kid: oidcKey.kid },
  );
  const crossRepoRes = await verifyGitHubOidcToken(crossRepoWorkflowJwt, {
    expectedAudience: PUBLIC_ORIGIN,
    fetchImpl: jwksFetch,
    nowMs: FIXED_NOW_MS,
  });
  assert.equal(crossRepoRes.ok, false);
  assert.equal(crossRepoRes.code, OIDC_ERROR_CODES.UNTRUSTED_CONTEXT);
});

test("verifyGitHubOidcToken coalesces concurrent JWKS fetches, enforces refresh cooldown, and recovers on key rotation", async () => {
  resetGitHubOidcCachesForTest();
  const keyV1 = makeOidcRsaKeyPair("key-v1");
  const keyV2 = makeOidcRsaKeyPair("key-v2");
  const keyV2Rotated = makeOidcRsaKeyPair("key-v2");
  const attackerKey = makeOidcRsaKeyPair("attacker-key");

  let activeJwks = [keyV1.jwk];
  let jwksFetchCount = 0;

  const delayedJwksFetch = async (url) => {
    assert.equal(String(url), GITHUB_OIDC_JWKS_URL);
    jwksFetchCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 25));
    return new Response(JSON.stringify({ keys: activeJwks }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  // 1. Cold cache: 10 concurrent valid requests coalesce into 1 JWKS fetch and all pass.
  const coldTokens = Array.from({ length: 10 }, () =>
    signOidcJwt(makeOidcPayload(), keyV1.privateKeyPem, { kid: keyV1.kid }),
  );
  const coldResults = await Promise.all(
    coldTokens.map((token) =>
      verifyGitHubOidcToken(token, {
        expectedAudience: PUBLIC_ORIGIN,
        fetchImpl: delayedJwksFetch,
        nowMs: FIXED_NOW_MS,
      }),
    ),
  );
  assert.equal(jwksFetchCount, 1);
  for (const res of coldResults) {
    assert.equal(res.ok, true);
  }

  // 2. Warm cache within cooldown: 10 unknown kid requests trigger 0 additional JWKS fetches.
  const withinCooldownNowMs = FIXED_NOW_MS + DEFAULT_JWKS_REFRESH_COOLDOWN_MS - 1;
  for (let i = 0; i < 10; i += 1) {
    const unknownKidToken = signOidcJwt(makeOidcPayload(), attackerKey.privateKeyPem, {
      kid: `unknown-kid-${i}`,
    });
    const res = await verifyGitHubOidcToken(unknownKidToken, {
      expectedAudience: PUBLIC_ORIGIN,
      fetchImpl: delayedJwksFetch,
      nowMs: withinCooldownNowMs,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 401);
    assert.equal(res.code, OIDC_ERROR_CODES.UNKNOWN_KEY_ID);
  }
  assert.equal(jwksFetchCount, 1);

  // 3. Warm cache within cooldown: 10 known kid forged signatures trigger 0 additional JWKS fetches.
  for (let i = 0; i < 10; i += 1) {
    const forgedSigToken = signOidcJwt(makeOidcPayload(), attackerKey.privateKeyPem, {
      kid: keyV1.kid,
    });
    const res = await verifyGitHubOidcToken(forgedSigToken, {
      expectedAudience: PUBLIC_ORIGIN,
      fetchImpl: delayedJwksFetch,
      nowMs: withinCooldownNowMs,
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 401);
    assert.equal(res.code, OIDC_ERROR_CODES.INVALID_SIGNATURE);
  }
  assert.equal(jwksFetchCount, 1);

  // 4. After cooldown elapses: concurrent requests with rotated new kid coalesce into 1 refresh and pass.
  activeJwks = [keyV1.jwk, keyV2.jwk];
  const afterFirstCooldownMs = FIXED_NOW_MS + DEFAULT_JWKS_REFRESH_COOLDOWN_MS;
  const rotatedNewKidTokens = Array.from({ length: 5 }, () =>
    signOidcJwt(makeOidcPayload(), keyV2.privateKeyPem, { kid: keyV2.kid }),
  );
  const rotatedNewKidResults = await Promise.all(
    rotatedNewKidTokens.map((token) =>
      verifyGitHubOidcToken(token, {
        expectedAudience: PUBLIC_ORIGIN,
        fetchImpl: delayedJwksFetch,
        nowMs: afterFirstCooldownMs,
      }),
    ),
  );
  assert.equal(jwksFetchCount, 2);
  for (const res of rotatedNewKidResults) {
    assert.equal(res.ok, true);
  }

  // 5. After another cooldown elapses: same-kid key material rotation triggers forceRefresh and passes.
  activeJwks = [keyV1.jwk, keyV2Rotated.jwk];
  const afterSecondCooldownMs = afterFirstCooldownMs + DEFAULT_JWKS_REFRESH_COOLDOWN_MS;
  const sameKidRotatedToken = signOidcJwt(makeOidcPayload(), keyV2Rotated.privateKeyPem, {
    kid: keyV2Rotated.kid,
  });
  const sameKidRotatedRes = await verifyGitHubOidcToken(sameKidRotatedToken, {
    expectedAudience: PUBLIC_ORIGIN,
    fetchImpl: delayedJwksFetch,
    nowMs: afterSecondCooldownMs,
  });
  assert.equal(sameKidRotatedRes.ok, true);
  assert.equal(jwksFetchCount, 3);
});

test("verifyGitHubOidcToken cleans up jwksInFlight on fetch failure and preserves unexpired cache", async () => {
  resetGitHubOidcCachesForTest();
  const keyV1 = makeOidcRsaKeyPair("key-v1");
  const keyV2 = makeOidcRsaKeyPair("key-v2");

  let shouldFail = true;
  let activeJwks = [keyV1.jwk];
  let jwksFetchCount = 0;

  const flakyJwksFetch = async (url) => {
    assert.equal(String(url), GITHUB_OIDC_JWKS_URL);
    jwksFetchCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (shouldFail) {
      return new Response("upstream unavailable", { status: 503 });
    }
    return new Response(JSON.stringify({ keys: activeJwks }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  // Cold-cache concurrent failure coalesces to 1 fetch and cleans up jwksInFlight.
  const failedTokens = Array.from({ length: 4 }, () =>
    signOidcJwt(makeOidcPayload(), keyV1.privateKeyPem, { kid: keyV1.kid }),
  );
  const failedResults = await Promise.all(
    failedTokens.map((token) =>
      verifyGitHubOidcToken(token, {
        expectedAudience: PUBLIC_ORIGIN,
        fetchImpl: flakyJwksFetch,
        nowMs: FIXED_NOW_MS,
      }),
    ),
  );
  assert.equal(jwksFetchCount, 1);
  for (const res of failedResults) {
    assert.equal(res.ok, false);
    assert.equal(res.status, 503);
    assert.equal(res.code, OIDC_ERROR_CODES.JWKS_FETCH_FAILED);
  }

  // Subsequent request after recovery retries cleanly and populates cache.
  shouldFail = false;
  const recoveredRes = await verifyGitHubOidcToken(
    signOidcJwt(makeOidcPayload(), keyV1.privateKeyPem, { kid: keyV1.kid }),
    {
      expectedAudience: PUBLIC_ORIGIN,
      fetchImpl: flakyJwksFetch,
      nowMs: FIXED_NOW_MS,
    },
  );
  assert.equal(recoveredRes.ok, true);
  assert.equal(jwksFetchCount, 2);

  // Failed refresh after cooldown expires does not clobber the unexpired key-v1 cache entry.
  shouldFail = true;
  const afterCooldownMs = FIXED_NOW_MS + DEFAULT_JWKS_REFRESH_COOLDOWN_MS;
  const failedRefreshRes = await verifyGitHubOidcToken(
    signOidcJwt(makeOidcPayload(), keyV2.privateKeyPem, { kid: keyV2.kid }),
    {
      expectedAudience: PUBLIC_ORIGIN,
      fetchImpl: flakyJwksFetch,
      nowMs: afterCooldownMs,
    },
  );
  assert.equal(failedRefreshRes.ok, false);
  assert.equal(failedRefreshRes.status, 503);
  assert.equal(failedRefreshRes.code, OIDC_ERROR_CODES.JWKS_FETCH_FAILED);
  assert.equal(jwksFetchCount, 3);

  // Unexpired key-v1 still verifies from cache with 0 additional fetches.
  const cachedStillValidRes = await verifyGitHubOidcToken(
    signOidcJwt(makeOidcPayload(), keyV1.privateKeyPem, { kid: keyV1.kid }),
    {
      expectedAudience: PUBLIC_ORIGIN,
      fetchImpl: flakyJwksFetch,
      nowMs: afterCooldownMs,
    },
  );
  assert.equal(cachedStillValidRes.ok, true);
  assert.equal(jwksFetchCount, 3);

  // Once upstream recovers, key-v2 triggers a fresh fetch and succeeds.
  shouldFail = false;
  activeJwks = [keyV1.jwk, keyV2.jwk];
  const keyV2RecoveredRes = await verifyGitHubOidcToken(
    signOidcJwt(makeOidcPayload(), keyV2.privateKeyPem, { kid: keyV2.kid }),
    {
      expectedAudience: PUBLIC_ORIGIN,
      fetchImpl: flakyJwksFetch,
      nowMs: afterCooldownMs,
    },
  );
  assert.equal(keyV2RecoveredRes.ok, true);
  assert.equal(jwksFetchCount, 4);
});

test("handleSubmissionsCiRelease rejects unclaimed repos, repoId mismatches, and unauthorized workflows before downloading JAR", async () => {
  resetGitHubOidcCachesForTest();
  const oidcKey = makeOidcRsaKeyPair();
  const jarBytes = buildTestPluginJar();

  // Unclaimed repo -> 403 repository_not_claimed, zero JAR downloads
  {
    const { fetchImpl, recordedCalls } = createCiReleaseMockFetch({ oidcKey, jarBytes });
    const jwt = signOidcJwt(makeOidcPayload(), oidcKey.privateKeyPem, { kid: oidcKey.kid });
    const req = new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/ci-release`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ repository: TEST_REPO_FULL_NAME, tag: TEST_TAG }),
    });
    const res = await handleSubmissionsCiRelease(req, {
      env: { PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN },
      fetchImpl,
      catalog: makeCatalog({ plugins: [] }),
      ownership: { format: OWNERSHIP_FORMAT, schemaVersion: OWNERSHIP_SCHEMA_VERSION, claims: {} },
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error.code, "repository_not_claimed");
    assert.equal(
      recordedCalls.some((c) => c.url.includes("objects.githubusercontent.com")),
      false,
    );
  }

  // repository_id mismatch -> 403 oidc_repository_id_mismatch, zero JAR downloads
  {
    const { catalog, ownership } = makeClaimedCatalogAndOwnership({ repoId: 999999 });
    const { fetchImpl, recordedCalls } = createCiReleaseMockFetch({ oidcKey, jarBytes });
    const jwt = signOidcJwt(makeOidcPayload(), oidcKey.privateKeyPem, { kid: oidcKey.kid });
    const req = new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/ci-release`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ repository: TEST_REPO_FULL_NAME, tag: TEST_TAG }),
    });
    const res = await handleSubmissionsCiRelease(req, {
      env: { PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN },
      fetchImpl,
      catalog,
      ownership,
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error.code, "oidc_repository_id_mismatch");
    assert.equal(
      recordedCalls.some((c) => c.url.includes("objects.githubusercontent.com")),
      false,
    );
  }

  // Missing trustedWorkflows -> 403 publisher_verification_failed, zero JAR downloads
  {
    const { catalog, ownership } = makeClaimedCatalogAndOwnership();
    const { fetchImpl, recordedCalls } = createCiReleaseMockFetch({
      oidcKey,
      jarBytes,
      publishersManifest: JSON.stringify({ publishers: [TEST_OWNER_LOGIN] }),
    });
    const jwt = signOidcJwt(makeOidcPayload(), oidcKey.privateKeyPem, { kid: oidcKey.kid });
    const req = new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/ci-release`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ repository: TEST_REPO_FULL_NAME, tag: TEST_TAG }),
    });
    const res = await handleSubmissionsCiRelease(req, {
      env: { PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN },
      fetchImpl,
      catalog,
      ownership,
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.error.code, "publisher_verification_failed");
    assert.equal(
      recordedCalls.some((c) => c.url.includes("objects.githubusercontent.com")),
      false,
    );
  }
});

test("handleSubmissionsCiRelease dryRun returns preflight & autoMerge without writing any PR", async () => {
  resetGitHubOidcCachesForTest();
  const oidcKey = makeOidcRsaKeyPair();
  const appKeys = makeAppRsaKeyPair();
  const jarBytes = buildTestPluginJar({ version: "1.1.0" });
  const { catalog, ownership } = makeClaimedCatalogAndOwnership();
  const { fetchImpl, recordedCalls } = createCiReleaseMockFetch({ oidcKey, jarBytes });

  const jwt = signOidcJwt(makeOidcPayload(), oidcKey.privateKeyPem, { kid: oidcKey.kid });
  const req = new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/ci-release`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${jwt}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      repository: TEST_REPO_FULL_NAME,
      tag: TEST_TAG,
      assetFileName: TEST_ASSET_NAME,
      dryRun: true,
    }),
  });

  const res = await handleSubmissionsCiRelease(req, {
    env: {
      PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
      GITHUB_SUBMISSION_APP_ID: "12345",
      GITHUB_SUBMISSION_INSTALLATION_ID: "67890",
      GITHUB_SUBMISSION_PRIVATE_KEY_PEM: appKeys.privateKey,
    },
    fetchImpl,
    catalog,
    ownership,
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-turboism-dry-run"), "true");
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.dryRun, true);
  assert.equal(body.autoMerge.eligible, true);
  assert.deepEqual(body.autoMerge.manualReviewReasons, []);
  assert.equal(body.manifest.plugin.id, TEST_PLUGIN_ID);
  assert.equal(body.manifest.release.version, "1.1.0");
  assert.equal(body.manifest.submitter.verificationReason, "trusted_ci_workflow");
  // Ensure zero write operations to directory repository
  assert.equal(
    recordedCalls.some((c) => c.url.includes("turboism/turboism-plugin-directory")),
    false,
  );
});

test("handleSubmissionsCiRelease creates/auto-merges clean PRs, holds high-risk PRs with needs-security-review, and returns 422 on preflight failure", async () => {
  resetGitHubOidcCachesForTest();
  const oidcKey = makeOidcRsaKeyPair();
  const appKeys = makeAppRsaKeyPair();
  const { catalog, ownership } = makeClaimedCatalogAndOwnership();
  const botEnv = {
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    GITHUB_SUBMISSION_APP_ID: "12345",
    GITHUB_SUBMISSION_INSTALLATION_ID: "67890",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: appKeys.privateKey,
  };

  // 1. Clean release -> 201 Created, auto-merged
  {
    const jarBytes = buildTestPluginJar({ version: "1.1.0", includeExec: false });
    const { fetchImpl, appliedLabels } = createCiReleaseMockFetch({ oidcKey, jarBytes });
    const jwt = signOidcJwt(makeOidcPayload(), oidcKey.privateKeyPem, { kid: oidcKey.kid });
    const req = new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/ci-release`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        repository: TEST_REPO_FULL_NAME,
        tag: TEST_TAG,
        assetFileName: TEST_ASSET_NAME,
      }),
    });
    const res = await handleSubmissionsCiRelease(req, {
      env: botEnv,
      fetchImpl,
      catalog,
      ownership,
      nowMs: FIXED_NOW_MS,
    });
    const body = await res.json();
    assert.equal(res.status, 201, JSON.stringify(body));
    assert.equal(body.ok, true);
    assert.equal(body.dryRun, false);
    assert.equal(body.autoMerge.eligible, true);
    assert.equal(body.pr.prNumber, 42);
    assert.equal(body.pr.action, "merged");
    assert.equal(body.pr.autoMerged, true);
    assert.equal(appliedLabels.includes(LABEL_NEEDS_SECURITY_REVIEW), false);
  }

  // 2. High-risk / undeclared Runtime.exec -> 201 Created, blocked from auto-merge with needs-security-review
  {
    const jarBytes = buildTestPluginJar({ version: "1.1.0", includeExec: true });
    const { fetchImpl, recordedCalls, appliedLabels } = createCiReleaseMockFetch({
      oidcKey,
      jarBytes,
    });
    const jwt = signOidcJwt(makeOidcPayload(), oidcKey.privateKeyPem, { kid: oidcKey.kid });
    const req = new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/ci-release`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        repository: TEST_REPO_FULL_NAME,
        tag: TEST_TAG,
      }),
    });
    const res = await handleSubmissionsCiRelease(req, {
      env: botEnv,
      fetchImpl,
      catalog,
      ownership,
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.autoMerge.eligible, false);
    assert.ok(body.autoMerge.manualReviewReasons.length > 0);
    assert.equal(body.pr.action, "created");
    assert.equal(body.pr.autoMerged, false);
    assert.ok(body.pr.manualReviewReasons.length > 0);
    assert.equal(appliedLabels.includes(LABEL_NEEDS_SECURITY_REVIEW), true);
    assert.equal(
      recordedCalls.some((c) => c.url.endsWith("/pulls/42/merge")),
      false,
    );
  }

  // 3. Non-incremented version (1.0.0 already published) -> 422 with structured issues
  {
    const jarBytes = buildTestPluginJar({ version: "1.0.0", includeExec: false });
    const { fetchImpl } = createCiReleaseMockFetch({ oidcKey, jarBytes });
    const jwt = signOidcJwt(makeOidcPayload(), oidcKey.privateKeyPem, { kid: oidcKey.kid });
    const req = new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/ci-release`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        repository: TEST_REPO_FULL_NAME,
        tag: TEST_TAG,
      }),
    });
    const res = await handleSubmissionsCiRelease(req, {
      env: botEnv,
      fetchImpl,
      catalog,
      ownership,
      nowMs: FIXED_NOW_MS,
    });
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.error.code, "preflight_failed");
    assert.ok(Array.isArray(body.error.details?.issues));
    assert.ok(body.error.details.issues.length > 0);
  }
});
