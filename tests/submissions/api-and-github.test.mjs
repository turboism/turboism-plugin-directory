import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createVerify, generateKeyPairSync } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { neonConfig } from "@neondatabase/serverless";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import {
  getValidateCatalogBytesCallCountForTest,
  resetValidateCatalogBytesCallCountForTest,
  stringifyCanonical,
  validateCatalogBytes,
} from "../../lib/catalog-v2/catalog.mjs";
import {
  OAUTH_FLOW_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  sealSession,
} from "../../lib/auth/session.mjs";
import {
  DEV_MOCK_REPO_FULL_NAME,
  DEV_MOCK_RELEASE_TAG,
} from "../../lib/submissions/dev-mock-fixtures.mjs";
import {
  ERROR_CODES,
  buildGitHubAuthorizeUrl,
  createGitHubAppJwt,
  createOrUpdateSubmissionPr,
  downloadGitHubReleaseJar,
  stageDirectUploadReleaseAsset,
  updatePluginMetadata,
  verifyRemoteRepositoryPublisher,
} from "../../lib/submissions/github-client.mjs";
import {
  deployPair,
  makeCatalog as makeV2Catalog,
  makePlugin as makeV2Plugin,
  makeRelease as makeV2Release,
} from "../catalog-v2/fixtures.mjs";
import {
  applyPluginMetadataToCatalog,
  normalizeMetadataEditInput,
} from "../../lib/submissions/metadata-edit.mjs";
import {
  handleGetPluginMetrics,
  handleRecordPluginDownload,
  handleTogglePluginLike,
} from "../../lib/metrics/http.mjs";
import {
  ensureNeonStoreInitialized,
  loadAuthorDashboardData,
  loadNeonOwnershipClaims,
  loadNeonSignedCatalog,
  loadPluginMetrics,
  loadPluginMetricsMap,
  recordPluginDownload,
  resetMemoryMetricsForTest,
  resetMemoryReviewsForTest,
  togglePluginLike,
  updateNeonPluginVisibility,
  upsertPluginReview,
  upsertPluginReviewReply,
} from "../../lib/storage/neon-store.mjs";
import {
  handleAuthGitHubCallback,
  handleAuthGitHubLogin,
  handleAuthLogout,
  handleAuthSession,
  handleSubmissionsMetadata,
  handleSubmissionsMine,
  handleSubmissionsPreflight,
  handleSubmissionsReleases,
  handleSubmissionsRepos,
  handleSubmissionsSubmit,
  handleSubmissionsVisibility,
  loadOwnershipRegistry,
  loadSourceCatalog,
  loadSourceCatalogAndOwnership,
  resetSubmissionSourceCacheForTest,
} from "../../lib/submissions/http.mjs";
import {
  OWNERSHIP_FORMAT,
  OWNERSHIP_SCHEMA_VERSION,
  parseOwnershipRegistry,
} from "../../lib/submissions/ownership.mjs";
import { runSubmissionPreflight } from "../../lib/submissions/preflight.mjs";
import { runIngestSubmission } from "../../scripts/catalog-v2/ingest-submission.mjs";
import { syncMergedSubmissions } from "../../scripts/catalog-v2/sync-merged-submissions.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "unit-test-session-secret-0123456789abcdef";
const TEST_REPO_OWNER = "acme";
const TEST_REPO_NAME = "turboism-mesh-helper";
const TEST_REPO_FULL_NAME = `${TEST_REPO_OWNER}/${TEST_REPO_NAME}`;
const TEST_REPO_ID = 551001;
const TEST_REPO_URL = `https://github.com/${TEST_REPO_FULL_NAME}`;
const TEST_TAG = "v1.0.0";
const TEST_ASSET_NAME = "mesh-helper-1.0.0.jar";
const TEST_SOURCE_SHA = "b".repeat(40);
const TEST_PUBLISHED_AT = "2026-10-05T08:30:00Z";
const TEST_USER = {
  githubId: 777001,
  login: "acme-maintainer",
  name: "Acme Maintainer",
  avatarUrl: "https://avatars.githubusercontent.com/u/777001",
};

function makeRsaKeyPair() {
  return generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

function buildMinimalClassBytes() {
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

function buildValidTestJarBytes() {
  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 3,
    id: "com.acme.mesh-helper",
    name: "Mesh Helper",
    version: "1.0.0",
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
    { name: "com/acme/meshhelper/MeshHelperPlugin.class", data: buildMinimalClassBytes() },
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

function makeBaseCatalog() {
  return {
    format: "turboism.plugin.catalog",
    schemaVersion: 2,
    catalogVersion: 1,
    publishedAt: "2026-09-01T00:00:00Z",
    plugins: [],
  };
}

function makeBaseOwnership() {
  return {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {},
  };
}

function extractCookiePairs(response) {
  const setCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie")].filter(Boolean);
  const map = {};
  for (const headerValue of setCookies) {
    const firstPart = headerValue.split(";")[0];
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx > 0) {
      const name = firstPart.slice(0, eqIdx).trim();
      const value = firstPart.slice(eqIdx + 1).trim();
      // A clearing header carries an empty value; keep the real value when both appear.
      if (value.length > 0 || map[name] === undefined) {
        map[name] = value;
      }
    }
  }
  return map;
}

test("buildGitHubAuthorizeUrl includes scope for Ov* OAuth Apps and omits scope for Iv* GitHub Apps", () => {
  const baseParams = {
    redirectUri: `${PUBLIC_ORIGIN}/plugins/api/auth/github/callback`,
    state: "state_token_123",
    codeChallenge: "pkce_challenge_456",
  };

  const oauthAppUrl = new URL(
    buildGitHubAuthorizeUrl({
      clientId: "Ov23liClassicOAuthApp",
      ...baseParams,
    }),
  );
  assert.equal(oauthAppUrl.origin, "https://github.com");
  assert.equal(oauthAppUrl.pathname, "/login/oauth/authorize");
  assert.equal(oauthAppUrl.searchParams.get("client_id"), "Ov23liClassicOAuthApp");
  assert.equal(oauthAppUrl.searchParams.get("redirect_uri"), baseParams.redirectUri);
  assert.equal(oauthAppUrl.searchParams.get("scope"), "read:user");
  assert.equal(oauthAppUrl.searchParams.get("state"), baseParams.state);
  assert.equal(oauthAppUrl.searchParams.get("code_challenge"), baseParams.codeChallenge);
  assert.equal(oauthAppUrl.searchParams.get("code_challenge_method"), "S256");

  for (const appClientId of ["Iv1.unifiedAppClient", "Iv23liUnifiedAppClient"]) {
    const githubAppUrl = new URL(
      buildGitHubAuthorizeUrl({
        clientId: appClientId,
        ...baseParams,
      }),
    );
    assert.equal(githubAppUrl.origin, "https://github.com");
    assert.equal(githubAppUrl.pathname, "/login/oauth/authorize");
    assert.equal(githubAppUrl.searchParams.get("client_id"), appClientId);
    assert.equal(githubAppUrl.searchParams.get("redirect_uri"), baseParams.redirectUri);
    assert.equal(githubAppUrl.searchParams.has("scope"), false);
    assert.equal(githubAppUrl.searchParams.get("state"), baseParams.state);
    assert.equal(githubAppUrl.searchParams.get("code_challenge"), baseParams.codeChallenge);
    assert.equal(githubAppUrl.searchParams.get("code_challenge_method"), "S256");
  }
});

test("createGitHubAppJwt signs valid RS256 token with clock-drift backdate and 9-minute expiry", () => {
  const { privateKey, publicKey } = makeRsaKeyPair();
  const nowSec = 1_760_000_000;
  const jwt = createGitHubAppJwt({
    appId: "123456",
    privateKeyPem: privateKey,
    nowSeconds: nowSec,
  });
  const parts = jwt.split(".");
  assert.equal(parts.length, 3);

  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  assert.deepEqual(header, { alg: "RS256", typ: "JWT" });
  assert.equal(claims.iss, "123456");
  assert.equal(claims.iat, nowSec - 60);
  assert.equal(claims.exp, nowSec + 540);

  const verifier = createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`, "utf8");
  assert.equal(verifier.verify(publicKey, Buffer.from(parts[2], "base64url")), true);
});

test("downloadGitHubReleaseJar follows allowlisted redirects, rejects untrusted hosts, and cleans up oversized files", async () => {
  const workDir = mkdtempSync(path.join(tmpdir(), "turboism-dl-test-"));
  try {
    const jarBytes = buildValidTestJarBytes();
    const validDest = path.join(workDir, "valid.jar");

    const okResult = await downloadGitHubReleaseJar({
      url: `https://github.com/${TEST_REPO_FULL_NAME}/releases/download/${TEST_TAG}/${TEST_ASSET_NAME}`,
      expectedSize: jarBytes.byteLength,
      destPath: validDest,
      fetchImpl: async (url) => {
        if (url.startsWith("https://github.com/")) {
          return new Response(null, {
            status: 302,
            headers: { location: "https://objects.githubusercontent.com/assets/mesh-helper.jar" },
          });
        }
        assert.equal(url, "https://objects.githubusercontent.com/assets/mesh-helper.jar");
        return new Response(jarBytes, {
          status: 200,
          headers: { "content-length": String(jarBytes.byteLength) },
        });
      },
    });
    assert.equal(okResult.size, jarBytes.byteLength);
    assert.equal(okResult.sha256, createHash("sha256").update(jarBytes).digest("hex"));
    assert.ok(existsSync(validDest));

    const blockedDest = path.join(workDir, "blocked.jar");
    await assert.rejects(
      () =>
        downloadGitHubReleaseJar({
          url: `https://github.com/${TEST_REPO_FULL_NAME}/releases/download/${TEST_TAG}/${TEST_ASSET_NAME}`,
          destPath: blockedDest,
          fetchImpl: async () =>
            new Response(null, {
              status: 302,
              headers: { location: "https://evil.example/malware.jar" },
            }),
        }),
      (error) => error.code === ERROR_CODES.UNTRUSTED_DOWNLOAD_HOST,
    );
    assert.equal(existsSync(blockedDest), false);

    const oversizeDest = path.join(workDir, "oversize.jar");
    await assert.rejects(
      () =>
        downloadGitHubReleaseJar({
          url: `https://github.com/${TEST_REPO_FULL_NAME}/releases/download/${TEST_TAG}/${TEST_ASSET_NAME}`,
          expectedSize: 16,
          destPath: oversizeDest,
          fetchImpl: async () =>
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(new Uint8Array(10));
                  controller.enqueue(new Uint8Array(20));
                  controller.close();
                },
              }),
              { status: 200 },
            ),
        }),
      (error) => error.code === ERROR_CODES.ARTIFACT_SIZE_INVALID,
    );
    assert.equal(existsSync(oversizeDest), false);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("createOrUpdateSubmissionPr enforces per-author open PR limit for new submissions", async () => {
  const jarBytes = buildValidTestJarBytes();
  const preflight = runSubmissionPreflight({
    jarPathOrBytes: jarBytes,
    slug: "mesh-helper",
    assetFileName: TEST_ASSET_NAME,
    artifactUrl: `${TEST_REPO_URL}/releases/download/${TEST_TAG}/${TEST_ASSET_NAME}`,
    releaseUrl: `${TEST_REPO_URL}/releases/tag/${TEST_TAG}`,
    publishedAt: TEST_PUBLISHED_AT,
    sourceRevision: TEST_SOURCE_SHA,
    submitter: { ...TEST_USER, verificationReason: "repo_owner" },
    repository: {
      id: TEST_REPO_ID,
      fullName: TEST_REPO_FULL_NAME,
      url: TEST_REPO_URL,
      defaultBranch: "main",
      releaseTag: TEST_TAG,
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });
  assert.equal(preflight.ok, true);

  const rateLimited = await createOrUpdateSubmissionPr({
    manifest: preflight.manifest,
    installationToken: "ghs_test_token",
    fetchImpl: async (url) => {
      if (url.includes("/pulls?state=open")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes("/issues?state=open")) {
        return new Response(
          JSON.stringify([
            { number: 1, pull_request: {} },
            { number: 2, pull_request: {} },
            { number: 3, pull_request: {} },
          ]),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  assert.equal(rateLimited.ok, false);
  assert.equal(rateLimited.code, ERROR_CODES.SUBMISSION_RATE_LIMITED);
});

test("OAuth login, callback, session, logout, state mismatch, CSRF guard, and dev mock switch", async () => {
  const oauthEnv = {
    NODE_ENV: "development",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    GITHUB_OAUTH_CLIENT_ID: "gh_client_123",
    GITHUB_OAUTH_CLIENT_SECRET: "gh_secret_456",
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
  };

  const loginRes = await handleAuthGitHubLogin(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/github/login?returnTo=/plugins/submit`),
    { env: oauthEnv },
  );
  assert.equal(loginRes.status, 302);
  const authRedirect = new URL(loginRes.headers.get("location"));
  assert.equal(authRedirect.origin, "https://github.com");
  assert.equal(authRedirect.searchParams.get("scope"), "read:user");
  assert.equal(authRedirect.searchParams.get("code_challenge_method"), "S256");
  const state = authRedirect.searchParams.get("state");
  const loginCookies = extractCookiePairs(loginRes);
  assert.ok(loginCookies[OAUTH_FLOW_COOKIE_NAME]);

  const badStateRes = await handleAuthGitHubCallback(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/github/callback?code=code_1&state=wrong_state`, {
      headers: { cookie: `${OAUTH_FLOW_COOKIE_NAME}=${loginCookies[OAUTH_FLOW_COOKIE_NAME]}` },
    }),
    { env: oauthEnv },
  );
  assert.equal(badStateRes.status, 400);
  const badStateClearedCookie = badStateRes.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${OAUTH_FLOW_COOKIE_NAME}=;`));
  assert.ok(badStateClearedCookie?.includes("Max-Age=0"));
  const badStateJson = await badStateRes.json();
  assert.equal(badStateJson.error.code, "oauth_state_mismatch");
  assert.equal(badStateJson.error.details, undefined);

  const browserDeniedRes = await handleAuthGitHubCallback(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/github/callback?error=access_denied`, {
      headers: {
        accept: "text/html,application/xhtml+xml",
        cookie: `${OAUTH_FLOW_COOKIE_NAME}=${loginCookies[OAUTH_FLOW_COOKIE_NAME]}`,
      },
    }),
    { env: oauthEnv },
  );
  assert.equal(browserDeniedRes.status, 302);
  assert.equal(browserDeniedRes.headers.get("cache-control"), "private, no-store");
  assert.equal(browserDeniedRes.headers.get("x-content-type-options"), "nosniff");
  assert.ok(
    browserDeniedRes.headers
      .getSetCookie()
      .some(
        (value) => value.startsWith(`${OAUTH_FLOW_COOKIE_NAME}=;`) && value.includes("Max-Age=0"),
      ),
  );
  assert.equal(
    browserDeniedRes.headers.get("location"),
    `${PUBLIC_ORIGIN}/plugins/submit?authError=oauth_access_denied&authProvider=github`,
  );

  const browserInvalidFlowRes = await handleAuthGitHubCallback(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/github/callback?code=code_1&state=any`, {
      headers: { "sec-fetch-mode": "navigate" },
    }),
    { env: oauthEnv },
  );
  assert.equal(browserInvalidFlowRes.status, 302);
  assert.equal(
    browserInvalidFlowRes.headers.get("location"),
    `${PUBLIC_ORIGIN}/plugins?authError=oauth_flow_invalid&authProvider=github`,
  );

  const browserExchangeFailRes = await handleAuthGitHubCallback(
    new Request(
      `${PUBLIC_ORIGIN}/plugins/api/auth/github/callback?code=code_bad&state=${encodeURIComponent(state)}`,
      {
        headers: {
          accept: "text/html",
          cookie: `${OAUTH_FLOW_COOKIE_NAME}=${loginCookies[OAUTH_FLOW_COOKIE_NAME]}`,
        },
      },
    ),
    {
      env: oauthEnv,
      fetchImpl: async () => new Response("upstream error", { status: 500 }),
    },
  );
  assert.equal(browserExchangeFailRes.status, 302);
  assert.equal(
    browserExchangeFailRes.headers.get("location"),
    `${PUBLIC_ORIGIN}/plugins/submit?authError=oauth_exchange_failed&authProvider=github`,
  );

  const callbackRes = await handleAuthGitHubCallback(
    new Request(
      `${PUBLIC_ORIGIN}/plugins/api/auth/github/callback?code=code_ok&state=${encodeURIComponent(state)}`,
      {
        headers: { cookie: `${OAUTH_FLOW_COOKIE_NAME}=${loginCookies[OAUTH_FLOW_COOKIE_NAME]}` },
      },
    ),
    {
      env: oauthEnv,
      fetchImpl: async (url) => {
        if (url === "https://github.com/login/oauth/access_token") {
          return new Response(
            JSON.stringify({ access_token: "gho_user_token", token_type: "bearer" }),
            { status: 200 },
          );
        }
        if (url === "https://api.github.com/user") {
          return new Response(
            JSON.stringify({
              id: TEST_USER.githubId,
              login: TEST_USER.login,
              name: TEST_USER.name,
              avatar_url: TEST_USER.avatarUrl,
            }),
            { status: 200 },
          );
        }
        throw new Error(`Unexpected OAuth fetch URL: ${url}`);
      },
    },
  );
  assert.equal(callbackRes.status, 302);
  assert.equal(callbackRes.headers.get("location"), `${PUBLIC_ORIGIN}/plugins/submit`);
  const callbackCookies = extractCookiePairs(callbackRes);
  const sessionCookieValue = callbackCookies[SESSION_COOKIE_NAME];
  assert.ok(sessionCookieValue);

  const sessionRes = await handleAuthSession(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/session`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionCookieValue}` },
    }),
    { env: oauthEnv },
  );
  assert.equal(sessionRes.status, 200);
  assert.equal(sessionRes.headers.get("cache-control"), "private, no-store");
  const sessionJson = await sessionRes.json();
  assert.equal(sessionJson.authenticated, true);
  assert.equal(sessionJson.user.githubId, TEST_USER.githubId);
  assert.equal(sessionJson.capabilities.oauthConfigured, true);

  const csrfBlockedRes = await handleAuthLogout(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/logout`, {
      method: "POST",
      headers: { origin: "https://evil.attacker.example" },
    }),
    { env: oauthEnv },
  );
  assert.equal(csrfBlockedRes.status, 403);
  assert.equal((await csrfBlockedRes.json()).error.code, "csrf_origin_mismatch");

  const logoutRes = await handleAuthLogout(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/logout`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionCookieValue}`,
      },
    }),
    { env: oauthEnv },
  );
  assert.equal(logoutRes.status, 200);
  const clearedCookies = extractCookiePairs(logoutRes);
  assert.equal(clearedCookies[SESSION_COOKIE_NAME], "");

  const prodMockEnv = {
    NODE_ENV: "production",
    ALLOW_DEV_MOCK_AUTH: "1",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
  };
  const prodSessionRes = await handleAuthSession(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/session`),
    { env: prodMockEnv },
  );
  assert.equal((await prodSessionRes.json()).capabilities.devMockEnabled, false);
});

test("preflight and submit routes verify JAR on server, block CSRF, and open submission PR", async () => {
  const { privateKey } = makeRsaKeyPair();
  const jarBytes = buildValidTestJarBytes();
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    GITHUB_OAUTH_CLIENT_ID: "gh_client",
    GITHUB_OAUTH_CLIENT_SECRET: "gh_secret",
    GITHUB_SUBMISSION_APP_ID: "998877",
    GITHUB_SUBMISSION_INSTALLATION_ID: "665544",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
    GITHUB_DIRECTORY_REPO: "turboism/turboism-plugin-directory",
    GITHUB_DIRECTORY_BASE_BRANCH: "main",
  };

  let createdBranch = null;
  let committedFile = null;
  let createdPr = null;
  let appliedLabels = null;

  const mockGitHubFetch = async (url, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    if (url.startsWith(`https://api.github.com/users/${TEST_USER.login}/repos`)) {
      return new Response(
        JSON.stringify([
          {
            id: TEST_REPO_ID,
            name: TEST_REPO_NAME,
            full_name: TEST_REPO_FULL_NAME,
            html_url: TEST_REPO_URL,
            default_branch: "main",
            private: false,
            archived: false,
            disabled: false,
            updated_at: TEST_PUBLISHED_AT,
            owner: { id: TEST_USER.githubId, login: TEST_USER.login, type: "User" },
          },
        ]),
        { status: 200 },
      );
    }
    if (url === `https://api.github.com/repos/${TEST_REPO_FULL_NAME}`) {
      return new Response(
        JSON.stringify({
          id: TEST_REPO_ID,
          full_name: TEST_REPO_FULL_NAME,
          default_branch: "main",
          private: false,
          archived: false,
          disabled: false,
          owner: { id: TEST_USER.githubId, login: TEST_USER.login, type: "User" },
        }),
        { status: 200 },
      );
    }
    const mockRelease = {
      id: 101,
      tag_name: TEST_TAG,
      name: "Mesh Helper 1.0.0",
      html_url: `${TEST_REPO_URL}/releases/tag/${TEST_TAG}`,
      draft: false,
      prerelease: false,
      published_at: TEST_PUBLISHED_AT,
      assets: [
        {
          id: 202,
          name: TEST_ASSET_NAME,
          size: jarBytes.byteLength,
          content_type: "application/java-archive",
          browser_download_url: `${TEST_REPO_URL}/releases/download/${TEST_TAG}/${TEST_ASSET_NAME}`,
        },
      ],
    };
    if (
      url ===
      `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/releases/tags/${encodeURIComponent(TEST_TAG)}`
    ) {
      return new Response(JSON.stringify(mockRelease), { status: 200 });
    }
    if (url.startsWith(`https://api.github.com/repos/${TEST_REPO_FULL_NAME}/releases`)) {
      return new Response(JSON.stringify([mockRelease]), { status: 200 });
    }
    if (url.startsWith(`https://api.github.com/repos/${TEST_REPO_FULL_NAME}/tags`)) {
      return new Response(JSON.stringify([{ name: TEST_TAG, commit: { sha: TEST_SOURCE_SHA } }]), {
        status: 200,
      });
    }
    if (
      url ===
      `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/git/ref/tags/${encodeURIComponent(TEST_TAG)}`
    ) {
      return new Response(JSON.stringify({ object: { type: "tag", sha: "c".repeat(40) } }), {
        status: 200,
      });
    }
    if (url === `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/git/tags/${"c".repeat(40)}`) {
      return new Response(JSON.stringify({ object: { type: "commit", sha: TEST_SOURCE_SHA } }), {
        status: 200,
      });
    }
    if (url === `${TEST_REPO_URL}/releases/download/${TEST_TAG}/${TEST_ASSET_NAME}`) {
      return new Response(jarBytes, {
        status: 200,
        headers: { "content-length": String(jarBytes.byteLength) },
      });
    }
    if (
      url === "https://api.github.com/app/installations/665544/access_tokens" &&
      method === "POST"
    ) {
      return new Response(
        JSON.stringify({ token: "ghs_install_tok", expires_at: "2026-10-05T09:30:00Z" }),
        { status: 201 },
      );
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls?state=open",
      )
    ) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/issues?state=open",
      )
    ) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/git/ref/heads/main"
    ) {
      return new Response(JSON.stringify({ object: { sha: "d".repeat(40) } }), { status: 200 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/git/ref/heads/submission/",
      )
    ) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/git/refs" &&
      method === "POST"
    ) {
      createdBranch = JSON.parse(init.body);
      return new Response(JSON.stringify({ ref: createdBranch.ref }), { status: 201 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/contents/catalog/v2/submissions/",
      ) &&
      method === "GET"
    ) {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/contents/catalog/v2/submissions/",
      ) &&
      method === "PUT"
    ) {
      committedFile = JSON.parse(init.body);
      return new Response(JSON.stringify({ content: { path: url } }), { status: 201 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls" &&
      method === "POST"
    ) {
      createdPr = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          number: 42,
          html_url: "https://github.com/turboism/turboism-plugin-directory/pull/42",
        }),
        { status: 201 },
      );
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/issues/42/labels" &&
      method === "POST"
    ) {
      appliedLabels = JSON.parse(init.body);
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (
      url === "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls/42/merge" &&
      method === "PUT"
    ) {
      return new Response(JSON.stringify({ sha: "a".repeat(40), merged: true }), { status: 200 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/git/refs/heads/submission/",
      ) &&
      method === "DELETE"
    ) {
      return new Response(null, { status: 204 });
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/issues?state=all",
      )
    ) {
      return new Response(
        JSON.stringify([
          {
            number: 42,
            title: createdPr?.title ?? "submission",
            html_url: "https://github.com/turboism/turboism-plugin-directory/pull/42",
            state: "open",
            created_at: TEST_PUBLISHED_AT,
            updated_at: TEST_PUBLISHED_AT,
            labels: [
              { name: "plugin-submission" },
              { name: `author-id:${TEST_USER.githubId}` },
              { name: "slug:mesh-helper" },
            ],
            pull_request: { merged_at: null },
          },
        ]),
        { status: 200 },
      );
    }
    throw new Error(`Unhandled fetch ${method} ${url}`);
  };

  const catalog = makeBaseCatalog();
  const ownership = makeBaseOwnership();

  const reposRes = await handleSubmissionsRepos(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/repos`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    }),
    { env, fetchImpl: mockGitHubFetch },
  );
  assert.equal(reposRes.status, 200);
  assert.equal((await reposRes.json()).repositories[0].fullName, TEST_REPO_FULL_NAME);

  const releasesRes = await handleSubmissionsReleases(
    new Request(
      `${PUBLIC_ORIGIN}/plugins/api/submissions/releases?repo=${encodeURIComponent(TEST_REPO_FULL_NAME)}`,
      {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      },
    ),
    { env, fetchImpl: mockGitHubFetch, catalog, ownership },
  );
  assert.equal(releasesRes.status, 200);
  const releasesJson = await releasesRes.json();
  assert.equal(releasesJson.releases[0].sourceRevision, TEST_SOURCE_SHA);

  const preflightRes = await handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        repository: TEST_REPO_FULL_NAME,
        tag: TEST_TAG,
      }),
    }),
    { env, fetchImpl: mockGitHubFetch, catalog, ownership },
  );
  assert.equal(preflightRes.status, 200);
  const preflightJson = await preflightRes.json();
  assert.equal(preflightJson.ok, true);
  assert.match(preflightJson.manifest.plugin.slug, /^[0-9a-z]{8}$/);
  assert.ok(
    preflightJson.preview.readmesHtml.en.includes('<h2 id="readme-mesh-helper">Mesh Helper</h2>'),
  );

  const submitRes = await handleSubmissionsSubmit(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/submit`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        repository: TEST_REPO_FULL_NAME,
        tag: TEST_TAG,
        // Tampered client field must be ignored because server re-runs full preflight.
        bytecodeAudit: { riskLevel: "low", findings: [] },
      }),
    }),
    { env, fetchImpl: mockGitHubFetch, catalog, ownership },
  );
  assert.equal(submitRes.status, 201);
  const submitJson = await submitRes.json();
  assert.equal(submitJson.pr.prNumber, 42);
  assert.match(createdBranch.ref, /^refs\/heads\/submission\/[0-9a-z]{8}-v1\.0\.0$/);
  const assignedSlug = createdBranch.ref.match(
    /^refs\/heads\/submission\/([0-9a-z]{8})-v1\.0\.0$/,
  )[1];
  assert.ok(committedFile.content);
  assert.ok(createdPr.body.includes("Turboism Directory App Bot"));
  assert.equal(submitJson.pr.action, "merged");
  assert.equal(submitJson.pr.autoMerged, true);
  assert.ok(createdPr.body.includes("### Bytecode Static Audit"));
  assert.deepEqual(appliedLabels.labels, [
    "plugin-submission",
    `author-id:${TEST_USER.githubId}`,
    `slug:${assignedSlug}`,
  ]);

  const mineRes = await handleSubmissionsMine(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    }),
    { env, fetchImpl: mockGitHubFetch, catalog, ownership },
  );
  assert.equal(mineRes.status, 200);
  const mineJson = await mineRes.json();
  assert.equal(mineJson.prIntegrationConfigured, true);
  assert.equal(mineJson.submissions[0].number, 42);
});

test("login clears the legacy /plugins session cookie so the host-wide session wins", async () => {
  const devEnv = {
    NODE_ENV: "development",
    ALLOW_DEV_MOCK_AUTH: "1",
    PUBLIC_APP_ORIGIN: "http://localhost:3000",
  };
  const loginRes = await handleAuthGitHubLogin(
    new Request("http://localhost:3000/plugins/api/auth/github/login?returnTo=/plugins/submit"),
    { env: devEnv },
  );
  assert.equal(loginRes.status, 302);
  const setCookies = loginRes.headers.getSetCookie();
  const legacyClear = setCookies.find(
    (value) => value.startsWith(`${SESSION_COOKIE_NAME}=;`) && value.includes("Path=/plugins;"),
  );
  assert.ok(legacyClear, "login must clear the pre-migration cookie scoped to /plugins");
  assert.ok(legacyClear.includes("Max-Age=0"));
  const hostWide = setCookies.find(
    (value) => value.startsWith(`${SESSION_COOKIE_NAME}=v1.`) && value.includes("Path=/;"),
  );
  assert.ok(hostWide, "login must issue the host-wide session cookie");
});

test("dev mock mode completes login, preflight, and simulated PR without GitHub secrets", async () => {
  const devEnv = {
    NODE_ENV: "development",
    ALLOW_DEV_MOCK_AUTH: "1",
    PUBLIC_APP_ORIGIN: "http://localhost:3000",
  };
  const loginRes = await handleAuthGitHubLogin(
    new Request("http://localhost:3000/plugins/api/auth/github/login?returnTo=/plugins/submit"),
    { env: devEnv },
  );
  assert.equal(loginRes.status, 302);
  const sessionCookie = extractCookiePairs(loginRes)[SESSION_COOKIE_NAME];
  assert.ok(sessionCookie);

  const submitRes = await handleSubmissionsSubmit(
    new Request("http://localhost:3000/plugins/api/submissions/submit", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        repository: DEV_MOCK_REPO_FULL_NAME,
        tag: DEV_MOCK_RELEASE_TAG,
      }),
    }),
    {
      env: devEnv,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
    },
  );
  assert.equal(submitRes.status, 200);
  const submitJson = await submitRes.json();
  assert.equal(submitJson.simulated, true);
  assert.match(submitJson.mockSimulatedPr.slug, /^[0-9a-z]{8}$/);
  assert.equal(
    submitJson.mockSimulatedPr.branchName,
    `submission/${submitJson.mockSimulatedPr.slug}-v1.0.0`,
  );
});

test("ingest-submission --dry-run and sync-merged-submissions verify remote JAR and merge idempotently", async () => {
  const workDir = mkdtempSync(path.join(tmpdir(), "turboism-sync-test-"));
  try {
    const jarBytes = buildValidTestJarBytes();
    const preflight = runSubmissionPreflight({
      jarPathOrBytes: jarBytes,
      slug: "mesh-helper",
      assetFileName: TEST_ASSET_NAME,
      artifactUrl: `${TEST_REPO_URL}/releases/download/${TEST_TAG}/${TEST_ASSET_NAME}`,
      releaseUrl: `${TEST_REPO_URL}/releases/tag/${TEST_TAG}`,
      publishedAt: TEST_PUBLISHED_AT,
      sourceRevision: TEST_SOURCE_SHA,
      submitter: { ...TEST_USER, verificationReason: "repo_owner" },
      repository: {
        id: TEST_REPO_ID,
        fullName: TEST_REPO_FULL_NAME,
        url: TEST_REPO_URL,
        defaultBranch: "main",
        releaseTag: TEST_TAG,
      },
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
    });
    assert.equal(preflight.ok, true);

    const submissionsDir = path.join(workDir, "submissions");
    const manifestPath = path.join(submissionsDir, "mesh-helper", "1.0.0.json");
    const catalogPath = path.join(workDir, "catalog.json");
    const ownershipPath = path.join(workDir, "ownership.json");
    const summaryPath = path.join(workDir, "summary.md");

    mkdirSync(path.dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, `${JSON.stringify(preflight.manifest, null, 2)}\n`, "utf8");
    writeFileSync(catalogPath, `${JSON.stringify(makeBaseCatalog(), null, 2)}\n`, "utf8");
    writeFileSync(ownershipPath, `${JSON.stringify(makeBaseOwnership(), null, 2)}\n`, "utf8");

    const remoteJarFetch = async (url) => {
      assert.equal(url, `${TEST_REPO_URL}/releases/download/${TEST_TAG}/${TEST_ASSET_NAME}`);
      return new Response(jarBytes, {
        status: 200,
        headers: { "content-length": String(jarBytes.byteLength) },
      });
    };

    const dryRunResult = await runIngestSubmission({
      manifestPath,
      catalogPath,
      ownershipPath,
      summaryOut: summaryPath,
      dryRun: true,
      fetchImpl: remoteJarFetch,
    });
    assert.equal(dryRunResult.dryRun, true);
    assert.equal(dryRunResult.catalog.catalogVersion, 2);
    const summaryText = readFileSync(summaryPath, "utf8");
    assert.ok(summaryText.includes("### Bytecode Static Audit"));
    assert.ok(summaryText.includes("com.acme.mesh-helper@1.0.0"));

    const firstSync = await syncMergedSubmissions({
      submissionsDir,
      catalogPath,
      ownershipPath,
      fetchImpl: remoteJarFetch,
    });
    assert.equal(firstSync.changed, true);
    assert.equal(firstSync.ingested.length, 1);
    assert.equal(firstSync.catalogVersion, 2);

    const catalogValidation = validateCatalogBytes(readFileSync(catalogPath));
    assert.equal(catalogValidation.ok, true);
    assert.equal(catalogValidation.catalog.plugins.length, 1);
    const ownershipValidation = parseOwnershipRegistry(readFileSync(ownershipPath));
    assert.equal(ownershipValidation.ok, true);
    assert.equal(
      ownershipValidation.registry.claims["com.acme.mesh-helper"].ownerGithubId,
      TEST_USER.githubId,
    );

    const secondSync = await syncMergedSubmissions({
      submissionsDir,
      catalogPath,
      ownershipPath,
      fetchImpl: () => {
        throw new Error("Idempotent sync should not re-download already cataloged JARs.");
      },
    });
    assert.equal(secondSync.changed, false);
    assert.equal(secondSync.ingested.length, 0);
    assert.equal(secondSync.skipped.length, 1);

    const hiddenOwnership = structuredClone(ownershipValidation.registry);
    hiddenOwnership.claims["com.acme.mesh-helper"].hidden = true;
    writeFileSync(ownershipPath, `${JSON.stringify(hiddenOwnership, null, 2)}\n`, "utf8");

    const hideSync = await syncMergedSubmissions({
      submissionsDir,
      catalogPath,
      ownershipPath,
      fetchImpl: () => {
        throw new Error("Visibility sync should not re-download JARs.");
      },
    });
    assert.equal(hideSync.changed, true);
    assert.equal(hideSync.catalogVersion, 3);
    const hiddenCatalog = validateCatalogBytes(readFileSync(catalogPath));
    assert.equal(hiddenCatalog.ok, true);
    assert.equal(hiddenCatalog.catalog.plugins[0].releases[0].status, "yanked");

    delete hiddenOwnership.claims["com.acme.mesh-helper"].hidden;
    writeFileSync(ownershipPath, `${JSON.stringify(hiddenOwnership, null, 2)}\n`, "utf8");
    const restoreSync = await syncMergedSubmissions({
      submissionsDir,
      catalogPath,
      ownershipPath,
      fetchImpl: () => {
        throw new Error("Visibility restore sync should not re-download JARs.");
      },
    });
    assert.equal(restoreSync.changed, true);
    assert.equal(restoreSync.catalogVersion, 4);
    const restoredCatalog = validateCatalogBytes(readFileSync(catalogPath));
    assert.equal(restoredCatalog.ok, true);
    assert.equal(restoredCatalog.catalog.plugins[0].releases[0].status, "active");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("handleSubmissionsVisibility enforces ownership and updates catalog/v2/ownership.json", async () => {
  const { privateKey } = makeRsaKeyPair();
  const ownerToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const otherToken = sealSession(
    { githubId: 999999, login: "other-user", name: "Other", avatarUrl: "" },
    TEST_SESSION_SECRET,
  );
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    GITHUB_SUBMISSION_APP_ID: "998877",
    GITHUB_SUBMISSION_INSTALLATION_ID: "665544",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
    GITHUB_DIRECTORY_REPO: "turboism/turboism-plugin-directory",
    GITHUB_DIRECTORY_BASE_BRANCH: "main",
  };

  let remoteOwnership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {
      "com.acme.mesh-helper": {
        slug: "mesh-helper",
        ownerGithubId: TEST_USER.githubId,
        ownerLogin: TEST_USER.login,
        repoId: TEST_REPO_ID,
        repository: TEST_REPO_URL,
        claimedAt: TEST_PUBLISHED_AT,
      },
    },
  };
  let committedPayload = null;

  const mockFetch = async (url, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    if (
      url === "https://api.github.com/app/installations/665544/access_tokens" &&
      method === "POST"
    ) {
      return new Response(
        JSON.stringify({ token: "ghs_install_tok", expires_at: "2026-10-05T09:30:00Z" }),
        {
          status: 201,
        },
      );
    }
    if (
      url ===
        "https://api.github.com/repos/turboism/turboism-plugin-directory/contents/catalog/v2/ownership.json?ref=main" &&
      method === "GET"
    ) {
      return new Response(
        JSON.stringify({
          sha: "sha_ownership_1",
          content: Buffer.from(JSON.stringify(remoteOwnership, null, 2), "utf8").toString("base64"),
        }),
        { status: 200 },
      );
    }
    if (
      url ===
        "https://api.github.com/repos/turboism/turboism-plugin-directory/contents/catalog/v2/ownership.json" &&
      method === "PUT"
    ) {
      committedPayload = JSON.parse(init.body);
      remoteOwnership = JSON.parse(
        Buffer.from(committedPayload.content, "base64").toString("utf8"),
      );
      return new Response(
        JSON.stringify({
          commit: {
            sha: "commit_vis_1",
            html_url: "https://github.com/turboism/turboism-plugin-directory/commit/commit_vis_1",
          },
        }),
        { status: 200 },
      );
    }
    if (
      url.startsWith(
        "https://api.github.com/repos/turboism/turboism-plugin-directory/issues?state=all",
      )
    ) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    throw new Error(`Unexpected visibility fetch: ${method} ${url}`);
  };

  const forbiddenOwnerRes = await handleSubmissionsVisibility(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/visibility`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${otherToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ pluginId: "com.acme.mesh-helper", hidden: true }),
    }),
    { env, catalog: makeBaseCatalog(), ownership: remoteOwnership, fetchImpl: mockFetch },
  );
  assert.equal(forbiddenOwnerRes.status, 403);
  assert.equal((await forbiddenOwnerRes.json()).error.code, "not_plugin_owner");

  const hideRes = await handleSubmissionsVisibility(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/visibility`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ pluginId: "com.acme.mesh-helper", hidden: true }),
    }),
    { env, catalog: makeBaseCatalog(), ownership: remoteOwnership, fetchImpl: mockFetch },
  );
  assert.equal(hideRes.status, 200);
  const hideJson = await hideRes.json();
  assert.equal(hideJson.ok, true);
  assert.equal(hideJson.hidden, true);
  assert.equal(hideJson.changed, true);
  assert.equal(remoteOwnership.claims["com.acme.mesh-helper"].hidden, true);
  assert.ok(committedPayload.message.includes("hide com.acme.mesh-helper"));

  const mineRes = await handleSubmissionsMine(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${ownerToken}` },
    }),
    { env, catalog: makeBaseCatalog(), ownership: makeBaseOwnership(), fetchImpl: mockFetch },
  );
  assert.equal(mineRes.status, 200);
  const mineJson = await mineRes.json();
  assert.equal(mineJson.catalogedPlugins.length, 1);
  assert.equal(mineJson.catalogedPlugins[0].hidden, true);
});

test("Neon Postgres store updates visibility and re-signs Ed25519 catalog instantaneously", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "neon-store-test-"));
  try {
    const catalog = makeV2Catalog({
      catalogVersion: 1,
      plugins: [
        makeV2Plugin({
          id: "com.acme.mesh-helper",
          slug: "mesh-helper",
          name: "Mesh Helper",
          summary: "Helper plugin for Neon instant visibility tests.",
          trust: "reviewed-third-party",
          author: "Acme Dev",
          license: "MIT",
          repository: "https://github.com/acme-dev/mesh-helper",
          support: "https://github.com/acme-dev/mesh-helper/issues",
          releases: [makeV2Release({ version: "1.0.0", channel: "stable", status: "active" })],
        }),
      ],
    });
    const provisioned = deployPair(dir, {
      catalog,
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const privateKeyPem = provisioned.keys.privateKey;

    const ownershipFile = path.join(dir, "ownership.json");
    writeFileSync(
      ownershipFile,
      JSON.stringify({
        format: "turboism.plugin.ownership",
        schemaVersion: 1,
        claims: {
          "com.acme.mesh-helper": {
            slug: "mesh-helper",
            ownerGithubId: 5001,
            ownerLogin: "acme-dev",
            repoId: 8801,
            repository: "https://github.com/acme-dev/mesh-helper",
            claimedAt: "2026-10-01T12:00:00Z",
          },
        },
      }),
      "utf8",
    );

    const visibilityRows = new Map();
    let snapshotRow = null;
    const auditRows = [];
    const mockSql = {
      async query(statement, params = []) {
        const sql = statement.trim();
        if (sql.startsWith("CREATE TABLE") || sql.startsWith("CREATE INDEX")) {
          return [];
        }
        if (sql.startsWith("INSERT INTO plugin_visibility")) {
          for (let i = 0; i < params.length; i += 8) {
            const [
              pluginId,
              slug,
              ownerGithubId,
              ownerLogin,
              repoId,
              repository,
              claimedAt,
              hidden,
            ] = params.slice(i, i + 8);
            if (!visibilityRows.has(pluginId)) {
              visibilityRows.set(pluginId, {
                plugin_id: pluginId,
                slug,
                owner_github_id: ownerGithubId,
                owner_login: ownerLogin,
                repo_id: repoId,
                repository,
                claimed_at: claimedAt,
                hidden,
              });
            }
          }
          return [];
        }
        if (sql.startsWith("SELECT catalog_version FROM catalog_snapshots")) {
          return snapshotRow ? [{ catalog_version: snapshotRow.catalog_version }] : [];
        }
        if (sql.startsWith("INSERT INTO catalog_snapshots")) {
          const [, generationId, catalogVersion, catalogJson, signatureJson] = params;
          const conditionalUpdate = sql.includes(
            "WHERE catalog_snapshots.catalog_version < EXCLUDED.catalog_version",
          );
          if (!conditionalUpdate || !snapshotRow || snapshotRow.catalog_version < catalogVersion) {
            snapshotRow = {
              generation_id: generationId,
              catalog_version: catalogVersion,
              catalog_json: catalogJson,
              signature_json: signatureJson,
            };
          }
          return [];
        }
        if (sql.startsWith("SELECT plugin_id, owner_github_id, hidden")) {
          const row = visibilityRows.get(params[0]);
          return row ? [row] : [];
        }
        if (sql.startsWith("SELECT plugin_id, slug, owner_github_id")) {
          return [...visibilityRows.values()];
        }
        if (sql.startsWith("SELECT generation_id, catalog_version")) {
          return snapshotRow ? [snapshotRow] : [];
        }
        if (sql.startsWith("UPDATE plugin_visibility")) {
          const row = visibilityRows.get(params[0]);
          if (row) row.hidden = params[1];
          return [];
        }
        if (sql.startsWith("INSERT INTO store_audit_log")) {
          auditRows.push(params);
          return [];
        }
        throw new Error(`Unexpected SQL in test: ${sql}`);
      },
    };

    const env = {
      DATABASE_URL: "postgres://mock@localhost/test",
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: privateKeyPem,
    };

    await assert.rejects(
      () =>
        updateNeonPluginVisibility({
          pluginId: "com.acme.mesh-helper",
          hidden: true,
          ownerGithubId: 9999,
          env,
          sqlImpl: mockSql,
          dir,
          trustedKeysFile,
          ownershipFile,
        }),
      (err) => err?.code === "not_plugin_owner",
    );

    const hideResult = await updateNeonPluginVisibility({
      pluginId: "com.acme.mesh-helper",
      hidden: true,
      ownerGithubId: 5001,
      env,
      sqlImpl: mockSql,
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(hideResult.ok, true);
    assert.equal(hideResult.changed, true);
    assert.equal(hideResult.hidden, true);
    assert.equal(hideResult.signed, true);
    assert.equal(hideResult.catalogVersion, 2);
    assert.equal(auditRows.length, 1);

    const claimsAfterHide = await loadNeonOwnershipClaims({
      env,
      sqlImpl: mockSql,
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(claimsAfterHide["com.acme.mesh-helper"].hidden, true);

    const signedAfterHide = await loadNeonSignedCatalog({
      env,
      sqlImpl: mockSql,
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(signedAfterHide.catalogVersion, 2);
    assert.equal(signedAfterHide.catalog.plugins[0].releases[0].status, "yanked");

    const showResult = await updateNeonPluginVisibility({
      pluginId: "com.acme.mesh-helper",
      hidden: false,
      ownerGithubId: 5001,
      env,
      sqlImpl: mockSql,
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(showResult.ok, true);
    assert.equal(showResult.changed, true);
    assert.equal(showResult.hidden, false);
    assert.equal(showResult.signed, true);
    assert.equal(showResult.catalogVersion, 3);

    const signedAfterShow = await loadNeonSignedCatalog({
      env,
      sqlImpl: mockSql,
      dir,
      trustedKeysFile,
      ownershipFile,
    });
    assert.equal(signedAfterShow.catalogVersion, 3);
    assert.equal(signedAfterShow.catalog.plugins[0].releases[0].status, "active");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("plugin metrics endpoints track downloads and toggle likes across web and desktop client", async () => {
  resetMemoryMetricsForTest();
  try {
    const env = {};
    const badDownload = await handleRecordPluginDownload(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/download`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pluginId: "invalid" }),
      }),
      { env },
    );
    assert.equal(badDownload.status, 400);

    const dlWeb = await handleRecordPluginDownload(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/download`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pluginId: "com.acme.mesh-helper", source: "web" }),
      }),
      { env },
    );
    assert.equal(dlWeb.status, 200);
    assert.equal((await dlWeb.json()).downloads, 1);

    const dlClient = await handleRecordPluginDownload(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/download`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pluginId: "com.acme.mesh-helper", source: "client" }),
      }),
      { env },
    );
    assert.equal(dlClient.status, 200);
    assert.equal((await dlClient.json()).downloads, 2);

    const like1 = await handleTogglePluginLike(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/like`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-turboism-client-id": "desktop-install-001",
        },
        body: JSON.stringify({ pluginId: "com.acme.mesh-helper" }),
      }),
      { env },
    );
    assert.equal(like1.status, 200);
    const like1Json = await like1.json();
    assert.equal(like1Json.liked, true);
    assert.equal(like1Json.likes, 1);

    const getMetrics = await handleGetPluginMetrics(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics`, {
        headers: { "x-turboism-client-id": "desktop-install-001" },
      }),
      { env },
    );
    assert.equal(getMetrics.status, 200);
    const metricsJson = await getMetrics.json();
    assert.deepEqual(metricsJson.metrics["com.acme.mesh-helper"], {
      downloads: 2,
      likes: 1,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(metricsJson.likedIds, ["com.acme.mesh-helper"]);

    const unlike = await handleTogglePluginLike(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/like`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-turboism-client-id": "desktop-install-001",
        },
        body: JSON.stringify({ pluginId: "com.acme.mesh-helper" }),
      }),
      { env },
    );
    assert.equal(unlike.status, 200);
    const unlikeJson = await unlike.json();
    assert.equal(unlikeJson.liked, false);
    assert.equal(unlikeJson.likes, 0);
  } finally {
    resetMemoryMetricsForTest();
  }
});

test("plugin download metrics count each actor and plugin version at most once", async () => {
  resetMemoryMetricsForTest();
  try {
    const env = {};
    const postDownload = (body, headers = {}) =>
      handleRecordPluginDownload(
        new Request(`${PUBLIC_ORIGIN}/plugins/api/v2/metrics/download`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(body),
        }),
        { env },
      );

    const first = await postDownload(
      { pluginId: "com.acme.mesh-helper", source: "client", version: "1.0.0" },
      { "x-turboism-client-id": "desktop-install-dedupe-a" },
    );
    assert.equal(first.status, 200);
    assert.equal((await first.json()).downloads, 1);

    const repeat = await postDownload(
      { pluginId: "com.acme.mesh-helper", source: "client", version: "1.0.0" },
      { "x-turboism-client-id": "desktop-install-dedupe-a" },
    );
    const repeatJson = await repeat.json();
    assert.equal(repeatJson.downloads, 1);
    assert.equal(repeatJson.counted, false);

    const newerVersion = await postDownload(
      { pluginId: "com.acme.mesh-helper", source: "client", version: "1.0.1" },
      { "x-turboism-client-id": "desktop-install-dedupe-a" },
    );
    const newerJson = await newerVersion.json();
    assert.equal(newerJson.downloads, 2);
    assert.equal(newerJson.counted, true);

    const secondActor = await postDownload(
      { pluginId: "com.acme.mesh-helper", source: "client", version: "1.0.0" },
      { "x-turboism-client-id": "desktop-install-dedupe-b" },
    );
    assert.equal((await secondActor.json()).downloads, 3);

    const legacyFirst = await postDownload({
      pluginId: "com.acme.mesh-helper",
      source: "client",
    });
    assert.equal((await legacyFirst.json()).downloads, 4);
    const legacyRepeat = await postDownload({
      pluginId: "com.acme.mesh-helper",
      source: "client",
    });
    const legacyRepeatJson = await legacyRepeat.json();
    assert.equal(legacyRepeatJson.downloads, 4);
    assert.equal(legacyRepeatJson.counted, false);
  } finally {
    resetMemoryMetricsForTest();
  }
});

test("loadPluginMetrics queries a single plugin_id row in Neon and reads memory fallback without mutation", async () => {
  resetMemoryMetricsForTest();
  try {
    // Empty, whitespace, or non-string IDs return zero counts without touching SQL or memory.
    let sqlCalls = 0;
    const guardSql = {
      async query() {
        sqlCalls += 1;
        return [];
      },
    };
    assert.deepEqual(await loadPluginMetrics("", { sqlImpl: guardSql }), {
      downloads: 0,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(await loadPluginMetrics("   ", { sqlImpl: guardSql }), {
      downloads: 0,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(await loadPluginMetrics(null, { sqlImpl: guardSql }), {
      downloads: 0,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.equal(sqlCalls, 0);

    // Memory fallback: missing plugin returns zeros without inserting into memoryMetrics.
    assert.deepEqual(await loadPluginMetrics("com.acme.missing", { env: {} }), {
      downloads: 0,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(await loadPluginMetricsMap({ env: {} }), {});

    await recordPluginDownload({ pluginId: "com.acme.mesh-helper", env: {} });
    await recordPluginDownload({ pluginId: "com.acme.mesh-helper", env: {} });
    await togglePluginLike({ pluginId: "com.acme.mesh-helper", actorKey: "u:1", env: {} });

    const memMetric = await loadPluginMetrics("com.acme.mesh-helper", { env: {} });
    assert.deepEqual(memMetric, {
      downloads: 2,
      likes: 1,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    // Returned object must be a copy so caller mutation cannot corrupt memoryMetrics.
    memMetric.downloads = 999;
    assert.deepEqual(await loadPluginMetrics("com.acme.mesh-helper", { env: {} }), {
      downloads: 2,
      likes: 1,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(await loadPluginMetrics("com.acme.other", { env: {} }), {
      downloads: 0,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });
    assert.deepEqual(Object.keys(await loadPluginMetricsMap({ env: {} })), [
      "com.acme.mesh-helper",
    ]);

    // Neon mock sqlImpl: executes parameterized single-row primary-key query.
    const metricRows = new Map([
      ["com.acme.mesh-helper", { downloads: "42", likes: "7" }],
      ["com.acme.other", { downloads: "100", likes: "25" }],
    ]);
    const metricQueries = [];
    const mockSql = {
      async query(statement, params = []) {
        const sql = statement.trim();
        if (
          sql.startsWith("CREATE TABLE") ||
          sql.startsWith("CREATE INDEX") ||
          sql.startsWith("INSERT INTO plugin_visibility") ||
          sql.startsWith("SELECT catalog_version FROM catalog_snapshots") ||
          sql.startsWith("INSERT INTO catalog_snapshots")
        ) {
          return [];
        }
        if (
          sql.startsWith(
            "SELECT downloads, likes, rating_count, rating_sum FROM plugin_metrics WHERE plugin_id = $1",
          )
        ) {
          metricQueries.push({ sql, params });
          const row = metricRows.get(params[0]);
          return row ? [row] : [];
        }
        throw new Error(`Unexpected SQL in loadPluginMetrics test: ${sql}`);
      },
    };

    const existing = await loadPluginMetrics("com.acme.mesh-helper", {
      env: { DATABASE_URL: "postgres://mock@localhost/test" },
      sqlImpl: mockSql,
    });
    assert.deepEqual(existing, {
      downloads: 42,
      likes: 7,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });

    const missing = await loadPluginMetrics("com.acme.does-not-exist", {
      env: { DATABASE_URL: "postgres://mock@localhost/test" },
      sqlImpl: mockSql,
    });
    assert.deepEqual(missing, {
      downloads: 0,
      likes: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });

    assert.equal(metricQueries.length, 2);
    assert.deepEqual(metricQueries[0].params, ["com.acme.mesh-helper"]);
    assert.deepEqual(metricQueries[1].params, ["com.acme.does-not-exist"]);
  } finally {
    resetMemoryMetricsForTest();
  }
});

test("detail page caches primitive-argument lookups per request and queries single-row plugin metrics", async () => {
  // Static contract check on app/[...slug]/page.tsx:
  // ensures React.cache wraps primitive string params (not the segments array) and uses loadPluginMetrics.
  const pageSource = readFileSync(path.join(process.cwd(), "app", "[...slug]", "page.tsx"), "utf8");
  assert.match(pageSource, /import\s+\{\s*cache\s*\}\s+from\s+"react"/);
  assert.match(pageSource, /loadPluginMetrics\b/);
  assert.doesNotMatch(pageSource, /loadPluginMetricsMap\b/);
  assert.match(pageSource, /cache\(\(slug:\s*string\)\s*=>\s*getLivePluginDetail\(slug\)\)/);
  assert.match(
    pageSource,
    /cache\(\(owner:\s*string,\s*slug:\s*string\)\s*=>[\s\S]*?getLivePluginDetailByOwnerAndSlug\(owner,\s*slug\)/,
  );
  assert.doesNotMatch(pageSource, /cache\(\s*\(?\s*segments/);

  // Behavioral regression test: simulate generateMetadata + PluginDetailPage within one request
  // using React.cache-equivalent Object.is positional argument memoization against a Neon mock.
  const dir = mkdtempSync(path.join(tmpdir(), "detail-cache-regression-"));
  try {
    const catalog = makeV2Catalog({
      catalogVersion: 1,
      plugins: [
        makeV2Plugin({
          id: "com.acme.mesh-helper",
          slug: "mesh-helper",
          name: "Mesh Helper",
          summary: "Detail lookup regression test plugin.",
          trust: "reviewed-third-party",
          author: "Acme Dev",
          license: "MIT",
          repository: "https://github.com/acme-dev/mesh-helper",
          support: "https://github.com/acme-dev/mesh-helper/issues",
          releases: [makeV2Release({ version: "1.0.0", channel: "stable", status: "active" })],
        }),
      ],
    });
    deployPair(dir, {
      catalog,
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const trustedKeysFile = path.join(dir, "trusted-keys.json");
    const ownershipFile = path.join(dir, "ownership.json");
    writeFileSync(
      ownershipFile,
      JSON.stringify({
        format: "turboism.plugin.ownership",
        schemaVersion: 1,
        claims: {
          "com.acme.mesh-helper": {
            slug: "mesh-helper",
            ownerGithubId: 5001,
            ownerLogin: "acme-dev",
            repoId: 8801,
            repository: "https://github.com/acme-dev/mesh-helper",
            claimedAt: "2026-10-01T12:00:00Z",
          },
        },
      }),
      "utf8",
    );

    const visibilityRows = new Map();
    let snapshotRow = null;
    const metricsRows = new Map([
      ["com.acme.mesh-helper", { downloads: 15, likes: 4 }],
      ["com.acme.other-1", { downloads: 9, likes: 2 }],
      ["com.acme.other-2", { downloads: 30, likes: 8 }],
    ]);
    const queryCounts = {
      catalogSnapshots: 0,
      pluginVisibility: 0,
      pluginMetricsSingle: 0,
      pluginMetricsFullScan: 0,
    };
    const mockSql = {
      async query(statement, params = []) {
        const sql = statement.trim();
        if (sql.startsWith("CREATE TABLE") || sql.startsWith("CREATE INDEX")) {
          return [];
        }
        if (sql.startsWith("INSERT INTO plugin_visibility")) {
          const [pluginId, slug, ownerGithubId, ownerLogin, repoId, repository, claimedAt, hidden] =
            params;
          if (!visibilityRows.has(pluginId)) {
            visibilityRows.set(pluginId, {
              plugin_id: pluginId,
              slug,
              owner_github_id: ownerGithubId,
              owner_login: ownerLogin,
              repo_id: repoId,
              repository,
              claimed_at: claimedAt,
              hidden,
            });
          }
          return [];
        }
        if (sql.startsWith("SELECT catalog_version FROM catalog_snapshots")) {
          return snapshotRow ? [{ catalog_version: snapshotRow.catalog_version }] : [];
        }
        if (sql.startsWith("INSERT INTO catalog_snapshots")) {
          const [, generationId, catalogVersion, catalogJson, signatureJson] = params;
          snapshotRow = {
            generation_id: generationId,
            catalog_version: catalogVersion,
            catalog_json: catalogJson,
            signature_json: signatureJson,
          };
          return [];
        }
        if (sql.startsWith("SELECT plugin_id, slug, owner_github_id")) {
          queryCounts.pluginVisibility += 1;
          return [...visibilityRows.values()];
        }
        if (sql.startsWith("SELECT generation_id, catalog_version")) {
          queryCounts.catalogSnapshots += 1;
          return snapshotRow ? [snapshotRow] : [];
        }
        if (
          sql.startsWith(
            "SELECT downloads, likes, rating_count, rating_sum FROM plugin_metrics WHERE plugin_id = $1",
          )
        ) {
          queryCounts.pluginMetricsSingle += 1;
          const row = metricsRows.get(params[0]);
          return row ? [row] : [];
        }
        if (
          sql.startsWith(
            "SELECT plugin_id, downloads, likes, rating_count, rating_sum FROM plugin_metrics",
          )
        ) {
          queryCounts.pluginMetricsFullScan += 1;
          return [...metricsRows.entries()].map(([plugin_id, counts]) => ({
            plugin_id,
            ...counts,
          }));
        }
        throw new Error(`Unexpected SQL in detail regression test: ${sql}`);
      },
    };

    const neonOptions = {
      env: { DATABASE_URL: "postgres://mock@localhost/test" },
      sqlImpl: mockSql,
      dir,
      trustedKeysFile,
      ownershipFile,
    };

    // React.cache()-equivalent positional Object.is memoizer scoped to a single SSR request.
    const createRequestCache = (fn) => {
      const root = new Map();
      return (...args) => {
        let node = root;
        for (const arg of args) {
          let next = node.get(arg);
          if (!next) {
            next = new Map();
            node.set(arg, next);
          }
          node = next;
        }
        if (!node.has("__result__")) {
          node.set("__result__", fn(...args));
        }
        return node.get("__result__");
      };
    };

    const loadDetailUncached = async (slug) => {
      const [claims, signed] = await Promise.all([
        loadNeonOwnershipClaims(neonOptions),
        loadNeonSignedCatalog(neonOptions),
      ]);
      const plugin = signed?.catalog.plugins.find((p) => p.slug === slug);
      if (!plugin || claims?.[plugin.id]?.hidden === true) return null;
      return { plugin, verifiedOwnerLogin: claims?.[plugin.id]?.ownerLogin ?? null };
    };

    const cachedSingle = createRequestCache((slug) => loadDetailUncached(slug));
    const resolveDetail = (segments) => {
      if (segments.length === 1) return cachedSingle(segments[0]);
      return Promise.resolve(null);
    };

    // Pass two distinct array instances with identical segment values (as Next.js does
    // across generateMetadata and PluginDetailPage).
    const metadataDetail = await resolveDetail(["mesh-helper"]);
    const pageDetail = await resolveDetail(["mesh-helper"]);
    assert.ok(metadataDetail);
    assert.strictEqual(metadataDetail, pageDetail);

    const metric = await loadPluginMetrics(pageDetail.plugin.id, neonOptions);
    assert.deepEqual(metric, {
      downloads: 15,
      likes: 4,
      ratingCount: 0,
      ratingSum: 0,
      ratingAverage: null,
    });

    assert.equal(queryCounts.catalogSnapshots, 1);
    assert.equal(queryCounts.pluginVisibility, 1);
    assert.equal(queryCounts.pluginMetricsSingle, 1);
    assert.equal(queryCounts.pluginMetricsFullScan, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function writeBundledOwnershipFixture(ownershipFile, count) {
  const claims = {};
  for (let i = 0; i < count; i += 1) {
    const id = `com.acme.plugin-${String(i + 1).padStart(4, "0")}`;
    claims[id] = {
      slug: `plugin-${String(i + 1).padStart(4, "0")}`,
      ownerGithubId: 5000 + i + 1,
      ownerLogin: `acme-dev-${i + 1}`,
      repoId: 8000 + i + 1,
      repository: `https://github.com/acme-dev/plugin-${i + 1}`,
      claimedAt: "2026-10-01T12:00:00Z",
    };
  }
  writeFileSync(
    ownershipFile,
    JSON.stringify({
      format: OWNERSHIP_FORMAT,
      schemaVersion: OWNERSHIP_SCHEMA_VERSION,
      claims,
    }),
    "utf8",
  );
}

function provisionNeonColdStartFixture(dir, claimCount) {
  const catalog = makeV2Catalog({
    catalogVersion: 1,
    plugins: [
      makeV2Plugin({
        id: "com.acme.plugin-0001",
        slug: "plugin-0001",
        name: "Plugin 0001",
        summary: "Fixture plugin for Neon cold-start batching tests.",
        trust: "reviewed-third-party",
        author: "Acme Dev",
        license: "MIT",
        repository: "https://github.com/acme-dev/plugin-1",
        support: "https://github.com/acme-dev/plugin-1/issues",
        releases: [makeV2Release({ version: "1.0.0", channel: "stable", status: "active" })],
      }),
    ],
  });
  deployPair(dir, {
    catalog,
    keyId: "turboism-official-v1",
    purpose: "production",
    generationId: "00000001",
  });
  const trustedKeysFile = path.join(dir, "trusted-keys.json");
  const ownershipFile = path.join(dir, `ownership-${claimCount}.json`);
  writeBundledOwnershipFixture(ownershipFile, claimCount);
  return { dir, trustedKeysFile, ownershipFile };
}

test("Neon cold-start initialization coalesces concurrent callers and batches queries into one HTTP round trip", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cold-start-bench-"));
  const previousFetch = neonConfig.fetchFunction;
  try {
    const fixture2 = provisionNeonColdStartFixture(dir, 2);
    const ownershipFile25 = path.join(dir, "ownership-25.json");
    writeBundledOwnershipFixture(ownershipFile25, 25);

    const runConcurrentBenchmark = async ({ claimCount, ownershipFile, callers, connSuffix }) => {
      const httpRequests = [];
      neonConfig.fetchFunction = async (_url, init) => {
        const body = JSON.parse(String(init.body));
        httpRequests.push(body);
        const queryCount = Array.isArray(body.queries) ? body.queries.length : 1;
        const payload = Array.isArray(body.queries)
          ? {
              results: Array.from({ length: queryCount }, () => ({
                command: "INSERT",
                rowCount: 0,
                rows: [],
                fields: [],
              })),
            }
          : { command: "SELECT", rowCount: 0, rows: [], fields: [] };
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };

      const env = {
        DATABASE_URL: `postgres://user:pass@ep-bench-${connSuffix}-${Date.now()}.us-east-1.aws.neon.tech/neondb`,
      };
      const results = await Promise.all(
        Array.from({ length: callers }, () =>
          ensureNeonStoreInitialized({
            env,
            dir: fixture2.dir,
            trustedKeysFile: fixture2.trustedKeysFile,
            ownershipFile,
          }),
        ),
      );
      assert.deepEqual(
        results,
        Array.from({ length: callers }, () => true),
      );

      // Baseline sequential formula was C * (8 + N) to C * (9 + N) HTTP requests.
      const baselineMinHttpRequests = callers * (9 + claimCount);
      assert.equal(httpRequests.length, 1);
      assert.ok(httpRequests.length < baselineMinHttpRequests);

      const batchQueries = httpRequests[0].queries;
      assert.ok(Array.isArray(batchQueries), "expected sql.transaction HTTP batch payload");
      const ddlQueries = batchQueries.filter(
        (q) =>
          q.query.trim().startsWith("CREATE TABLE") || q.query.trim().startsWith("CREATE INDEX"),
      );
      const ownershipInserts = batchQueries.filter((q) =>
        q.query.trim().startsWith("INSERT INTO plugin_visibility"),
      );
      const catalogUpserts = batchQueries.filter((q) =>
        q.query.trim().startsWith("INSERT INTO catalog_snapshots"),
      );
      const catalogSelects = batchQueries.filter((q) =>
        q.query.trim().startsWith("SELECT catalog_version FROM catalog_snapshots"),
      );

      assert.equal(ddlQueries.length, 9);
      assert.equal(ownershipInserts.length, 1);
      assert.equal(ownershipInserts[0].params.length, claimCount * 8);
      assert.equal(catalogSelects.length, 0);
      assert.equal(catalogUpserts.length, 1);
      assert.match(
        catalogUpserts[0].query,
        /WHERE catalog_snapshots\.catalog_version < EXCLUDED\.catalog_version/,
      );
      assert.equal(batchQueries.length, 11);

      // Subsequent call on the same connection string reuses the cached promise.
      const repeat = await ensureNeonStoreInitialized({
        env,
        dir: fixture2.dir,
        trustedKeysFile: fixture2.trustedKeysFile,
        ownershipFile,
      });
      assert.equal(repeat, true);
      assert.equal(httpRequests.length, 1);

      // Forced reseed still executes initialization in 1 HTTP round trip.
      const forced = await ensureNeonStoreInitialized({
        env,
        dir: fixture2.dir,
        trustedKeysFile: fixture2.trustedKeysFile,
        ownershipFile,
        force: true,
      });
      assert.equal(forced, true);
      assert.equal(httpRequests.length, 2);

      return {
        callers,
        claimCount,
        baselineMinHttpRequests,
        postFixHttpRequests: 1,
        statementsInBatch: batchQueries.length,
      };
    };

    const benchN2 = await runConcurrentBenchmark({
      claimCount: 2,
      ownershipFile: fixture2.ownershipFile,
      callers: 3,
      connSuffix: "n2",
    });
    assert.equal(benchN2.baselineMinHttpRequests, 33);
    assert.equal(benchN2.postFixHttpRequests, 1);

    const benchN25 = await runConcurrentBenchmark({
      claimCount: 25,
      ownershipFile: ownershipFile25,
      callers: 3,
      connSuffix: "n25",
    });
    assert.equal(benchN25.baselineMinHttpRequests, 102);
    assert.equal(benchN25.postFixHttpRequests, 1);
  } finally {
    neonConfig.fetchFunction = previousFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Neon cold-start initialization clears rejected promise cache and recovers on retry", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cold-start-retry-"));
  const previousFetch = neonConfig.fetchFunction;
  try {
    const fixture = provisionNeonColdStartFixture(dir, 2);
    let attempt = 0;
    neonConfig.fetchFunction = async (_url, init) => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error("Simulated transient Neon network error");
      }
      const body = JSON.parse(String(init.body));
      const queryCount = Array.isArray(body.queries) ? body.queries.length : 1;
      return new Response(
        JSON.stringify({
          results: Array.from({ length: queryCount }, () => ({
            command: "INSERT",
            rowCount: 0,
            rows: [],
            fields: [],
          })),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const env = {
      DATABASE_URL: `postgres://user:pass@ep-retry-${Date.now()}.us-east-1.aws.neon.tech/neondb`,
    };
    const options = {
      env,
      dir: fixture.dir,
      trustedKeysFile: fixture.trustedKeysFile,
      ownershipFile: fixture.ownershipFile,
    };

    const firstRound = await Promise.allSettled([
      ensureNeonStoreInitialized(options),
      ensureNeonStoreInitialized(options),
      ensureNeonStoreInitialized(options),
    ]);
    assert.equal(attempt, 1);
    for (const outcome of firstRound) {
      assert.equal(outcome.status, "rejected");
    }

    // Next call retries cleanly after the transient error clears.
    const recovered = await ensureNeonStoreInitialized(options);
    assert.equal(recovered, true);
    assert.equal(attempt, 2);

    // Subsequent call after recovery reuses the resolved promise.
    const cached = await ensureNeonStoreInitialized(options);
    assert.equal(cached, true);
    assert.equal(attempt, 2);
  } finally {
    neonConfig.fetchFunction = previousFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Neon cold-start initialization chunks ownership inserts over 1000 rows and supports query-only sqlImpl fallback", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "neon-cold-start-chunk-"));
  try {
    const fixture = provisionNeonColdStartFixture(dir, 25);
    const ownershipFile1001 = path.join(dir, "ownership-1001.json");
    writeBundledOwnershipFixture(ownershipFile1001, 1001);

    // 1) sqlImpl with only query() falls back cleanly and still batches ownership + catalog upsert.
    const queryLog = [];
    const queryOnlyMock = {
      async query(statement, params = []) {
        queryLog.push({ statement: statement.trim(), params });
        return [];
      },
    };
    const fallbackOk = await ensureNeonStoreInitialized({
      sqlImpl: queryOnlyMock,
      dir: fixture.dir,
      trustedKeysFile: fixture.trustedKeysFile,
      ownershipFile: fixture.ownershipFile,
    });
    assert.equal(fallbackOk, true);
    assert.equal(queryLog.length, 11);
    assert.ok(
      queryLog.some((q) => q.statement.includes("idx_plugin_visibility_owner_github_id")),
      "Cold-start schema init must create idx_plugin_visibility_owner_github_id",
    );
    const fallbackOwnership = queryLog.filter((q) =>
      q.statement.startsWith("INSERT INTO plugin_visibility"),
    );
    assert.equal(fallbackOwnership.length, 1);
    assert.equal(fallbackOwnership[0].params.length, 25 * 8);
    assert.equal(
      queryLog.filter((q) => q.statement.startsWith("SELECT catalog_version")).length,
      0,
    );

    // 2) >1000 bundled claims chunk into multiple parameterized INSERT statements within 1 transaction.
    let transactionCalls = 0;
    let transactionStatements = [];
    const txMock = {
      async query() {
        throw new Error("Expected sql.transaction to be used when available");
      },
      async transaction(fn) {
        transactionCalls += 1;
        const captured = [];
        const txn = {
          query(statement, params = []) {
            const entry = { statement: statement.trim(), params };
            captured.push(entry);
            return entry;
          },
        };
        fn(txn);
        transactionStatements = captured;
        return captured.map(() => []);
      },
    };
    const chunkedOk = await ensureNeonStoreInitialized({
      sqlImpl: txMock,
      dir: fixture.dir,
      trustedKeysFile: fixture.trustedKeysFile,
      ownershipFile: ownershipFile1001,
    });
    assert.equal(chunkedOk, true);
    assert.equal(transactionCalls, 1);
    const chunkedOwnership = transactionStatements.filter((q) =>
      q.statement.startsWith("INSERT INTO plugin_visibility"),
    );
    assert.equal(chunkedOwnership.length, 2);
    assert.equal(chunkedOwnership[0].params.length, 1000 * 8);
    assert.equal(chunkedOwnership[1].params.length, 1 * 8);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("GitHub repository endpoints and verifyRemoteRepositoryPublisher reject Google and Discord sessions", async () => {
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
  };
  const emptyCatalog = { plugins: [] };
  const emptyOwnership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {},
  };

  const googleSessionCookie = sealSession(
    {
      githubId: 9001001,
      login: "g-alice",
      name: "Alice",
      avatarUrl: "",
      provider: "google",
      googleId: "google-sub-1",
    },
    TEST_SESSION_SECRET,
  );
  const discordSessionCookie = sealSession(
    {
      githubId: 9002002,
      login: "dc-bob",
      name: "Bob",
      avatarUrl: "",
      provider: "discord",
      discordId: "discord-id-1",
    },
    TEST_SESSION_SECRET,
  );

  let fetchCalls = 0;
  const mockGitHubFetch = async (url) => {
    fetchCalls += 1;
    if (url.endsWith("/repos/acme-org/target-plugin")) {
      return new Response(
        JSON.stringify({
          id: 5001,
          full_name: "acme-org/target-plugin",
          private: false,
          archived: false,
          disabled: false,
          default_branch: "main",
          owner: { id: 8001, login: "acme-org", type: "Organization" },
        }),
        { status: 200 },
      );
    }
    if (url.endsWith("/orgs/acme-org/public_members/g-alice")) {
      return new Response(null, { status: 204 });
    }
    if (url.endsWith("/repos/victim-user/target-plugin")) {
      return new Response(
        JSON.stringify({
          id: 5002,
          full_name: "victim-user/target-plugin",
          private: false,
          archived: false,
          disabled: false,
          default_branch: "main",
          owner: { id: 8002, login: "victim-user", type: "User" },
        }),
        { status: 200 },
      );
    }
    if (url.includes("/contents/.github/turboism-publishers.json")) {
      return new Response(JSON.stringify({ publishers: ["dc-bob"] }), { status: 200 });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const remoteGoogle = await verifyRemoteRepositoryPublisher({
    owner: "acme-org",
    repo: "target-plugin",
    submitter: { githubId: 9001001, login: "g-alice", provider: "google" },
    fetchImpl: mockGitHubFetch,
  });
  assert.equal(remoteGoogle.ok, false);

  const remoteDiscord = await verifyRemoteRepositoryPublisher({
    owner: "victim-user",
    repo: "target-plugin",
    submitter: { githubId: 9002002, login: "dc-bob", provider: "discord" },
    fetchImpl: mockGitHubFetch,
  });
  assert.equal(remoteDiscord.ok, false);

  const googleReposRes = await handleSubmissionsRepos(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/repos`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${googleSessionCookie}` },
    }),
    { env, fetchImpl: mockGitHubFetch },
  );
  assert.equal(googleReposRes.status, 403);
  assert.equal((await googleReposRes.json()).error.code, "github_auth_required");

  const discordReposRes = await handleSubmissionsRepos(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/repos`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${discordSessionCookie}` },
    }),
    { env, fetchImpl: mockGitHubFetch },
  );
  assert.equal(discordReposRes.status, 403);
  assert.equal((await discordReposRes.json()).error.code, "github_auth_required");

  const orgReleasesRes = await handleSubmissionsReleases(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/releases?repo=acme-org/target-plugin`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${googleSessionCookie}` },
    }),
    { env, fetchImpl: mockGitHubFetch, catalog: emptyCatalog, ownership: emptyOwnership },
  );
  assert.equal(orgReleasesRes.status, 403);
  assert.equal((await orgReleasesRes.json()).error.code, "github_auth_required");

  const manifestReleasesRes = await handleSubmissionsReleases(
    new Request(
      `${PUBLIC_ORIGIN}/plugins/api/submissions/releases?repo=victim-user/target-plugin`,
      {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${discordSessionCookie}` },
      },
    ),
    { env, fetchImpl: mockGitHubFetch, catalog: emptyCatalog, ownership: emptyOwnership },
  );
  assert.equal(manifestReleasesRes.status, 403);
  assert.equal((await manifestReleasesRes.json()).error.code, "github_auth_required");

  const googlePreflightRes = await handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        "content-type": "application/json",
        cookie: `${SESSION_COOKIE_NAME}=${googleSessionCookie}`,
      },
      body: JSON.stringify({ repository: "acme-org/target-plugin", tag: "v1.0.0" }),
    }),
    { env, fetchImpl: mockGitHubFetch, catalog: emptyCatalog, ownership: emptyOwnership },
  );
  assert.equal(googlePreflightRes.status, 403);
  assert.equal((await googlePreflightRes.json()).error.code, "github_auth_required");

  const discordSubmitRes = await handleSubmissionsSubmit(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/submit`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        "content-type": "application/json",
        cookie: `${SESSION_COOKIE_NAME}=${discordSessionCookie}`,
      },
      body: JSON.stringify({ repository: "victim-user/target-plugin", tag: "v1.0.0" }),
    }),
    { env, fetchImpl: mockGitHubFetch, catalog: emptyCatalog, ownership: emptyOwnership },
  );
  assert.equal(discordSubmitRes.status, 403);
  assert.equal((await discordSubmitRes.json()).error.code, "github_auth_required");

  assert.equal(
    fetchCalls,
    0,
    "Non-GitHub sessions must be rejected before any outbound GitHub API calls",
  );
});

test("submission source catalog and ownership caches reuse unchanged files, invalidate on stat change, evict oldest, and fail closed", async () => {
  resetSubmissionSourceCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "submissions-source-cache-"));
  try {
    const catalogPath = path.join(dir, "catalog.json");
    const ownershipPath = path.join(dir, "ownership.json");
    const baseCatalog = makeBaseCatalog();
    const baseOwnership = makeBaseOwnership();
    writeFileSync(catalogPath, JSON.stringify(baseCatalog, null, 2), "utf8");
    writeFileSync(ownershipPath, JSON.stringify(baseOwnership, null, 2), "utf8");

    // 1. Cache hit reuse on unchanged stat fingerprints.
    const first = loadSourceCatalogAndOwnership({ catalogPath, ownershipPath });
    const second = loadSourceCatalogAndOwnership({ catalogPath, ownershipPath });
    assert.equal(
      second.catalog,
      first.catalog,
      "Unchanged catalog.json should reuse cached object reference",
    );
    assert.equal(
      second.ownership,
      first.ownership,
      "Unchanged ownership.json should reuse cached object reference",
    );

    // 2. Updating catalog.json invalidates only the catalog cache entry.
    const updatedCatalog = { ...baseCatalog, catalogVersion: 2 };
    writeFileSync(catalogPath, JSON.stringify(updatedCatalog, null, 2) + "\n", "utf8");
    const futureTime = new Date(Date.now() + 5_000);
    utimesSync(catalogPath, futureTime, futureTime);

    const third = loadSourceCatalogAndOwnership({ catalogPath, ownershipPath });
    assert.notEqual(
      third.catalog,
      first.catalog,
      "Modified catalog.json should trigger fresh validation",
    );
    assert.equal(third.catalog.catalogVersion, 2);
    assert.equal(
      third.ownership,
      first.ownership,
      "Unchanged ownership.json should stay cached when catalog changes",
    );

    // 3. Updating ownership.json invalidates only the ownership cache entry.
    const updatedOwnership = {
      ...baseOwnership,
      claims: {
        "com.acme.mesh-helper": {
          slug: "mesh-helper",
          ownerGithubId: TEST_USER.githubId,
          ownerLogin: TEST_USER.login,
          repoId: TEST_REPO_ID,
          repository: TEST_REPO_URL,
          claimedAt: TEST_PUBLISHED_AT,
        },
      },
    };
    writeFileSync(ownershipPath, JSON.stringify(updatedOwnership, null, 2), "utf8");
    const laterTime = new Date(Date.now() + 10_000);
    utimesSync(ownershipPath, laterTime, laterTime);

    const fourth = loadSourceCatalogAndOwnership({ catalogPath, ownershipPath });
    assert.equal(
      fourth.catalog,
      third.catalog,
      "Unchanged catalog.json should stay cached when ownership changes",
    );
    assert.notEqual(
      fourth.ownership,
      first.ownership,
      "Modified ownership.json should trigger fresh parse",
    );
    assert.equal(fourth.ownership.claims["com.acme.mesh-helper"].slug, "mesh-helper");

    // 4. Explicit catalog/ownership overrides bypass disk reads completely.
    const missingPath = path.join(dir, "missing.json");
    const overridden = loadSourceCatalogAndOwnership({
      catalog: baseCatalog,
      ownership: baseOwnership,
      catalogPath: missingPath,
      ownershipPath: missingPath,
    });
    assert.equal(overridden.catalog, baseCatalog);
    assert.equal(overridden.ownership, baseOwnership);

    // 5. Fail-closed on corrupt file without caching errors, and evict stale valid entry.
    writeFileSync(catalogPath, "{corrupt json", "utf8");
    const corruptTime = new Date(Date.now() + 15_000);
    utimesSync(catalogPath, corruptTime, corruptTime);
    assert.throws(
      () => loadSourceCatalog({ catalogPath }),
      /Source catalog failed schema validation\./,
    );

    const token = sealSession(TEST_USER, TEST_SESSION_SECRET);
    const env = {
      NODE_ENV: "production",
      PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
      AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    };
    const corruptRes = await handleSubmissionsMine(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      }),
      { env, catalogPath, ownershipPath },
    );
    assert.equal(corruptRes.status, 500);
    assert.equal((await corruptRes.json()).error.code, "catalog_load_failed");

    // Recover cleanly once file is repaired.
    writeFileSync(catalogPath, JSON.stringify(updatedCatalog, null, 2), "utf8");
    const repairedTime = new Date(Date.now() + 20_000);
    utimesSync(catalogPath, repairedTime, repairedTime);
    const recovered = loadSourceCatalog({ catalogPath });
    assert.equal(recovered.catalogVersion, 2);

    // 6. Fail-closed on symlink replacement (evicts previously cached regular file).
    const symlinkTarget = path.join(dir, "real-catalog.json");
    writeFileSync(symlinkTarget, JSON.stringify(updatedCatalog, null, 2), "utf8");
    rmSync(catalogPath);
    symlinkSync(symlinkTarget, catalogPath);
    assert.throws(
      () => loadSourceCatalog({ catalogPath }),
      /source catalog must be a regular non-symlink file\./,
    );

    // 7. Fail-closed on unreadable/missing ownership file.
    assert.throws(
      () => loadOwnershipRegistry({ ownershipPath: missingPath }),
      /ownership registry is not readable\./,
    );

    // 8. Bounded cache capacity (8 entries) evicts the oldest entry.
    resetSubmissionSourceCacheForTest();
    const paths = [];
    const loadedRefs = [];
    for (let i = 0; i < 10; i += 1) {
      const p = path.join(dir, `catalog-${i}.json`);
      writeFileSync(p, JSON.stringify({ ...baseCatalog, catalogVersion: i + 1 }), "utf8");
      paths.push(p);
      loadedRefs.push(loadSourceCatalog({ catalogPath: p }));
    }
    const reloadedOldest = loadSourceCatalog({ catalogPath: paths[0] });
    assert.notEqual(
      reloadedOldest,
      loadedRefs[0],
      "Oldest entry beyond bounded cache capacity should be evicted",
    );
    const reloadedNewest = loadSourceCatalog({ catalogPath: paths[9] });
    assert.equal(reloadedNewest, loadedRefs[9], "Most recent entry should remain cached");
  } finally {
    resetSubmissionSourceCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("handleSubmissionsVisibility skips catalog reads in all modes and skips local ownership reads when Neon or GitHub bot is configured", async () => {
  resetSubmissionSourceCacheForTest();
  const dir = mkdtempSync(path.join(tmpdir(), "submissions-visibility-noread-"));
  try {
    const missingCatalogPath = path.join(dir, "nonexistent-catalog.json");
    const missingOwnershipPath = path.join(dir, "nonexistent-ownership.json");
    const validOwnershipPath = path.join(dir, "ownership.json");
    const ownerToken = sealSession(TEST_USER, TEST_SESSION_SECRET);

    const localOwnership = {
      format: OWNERSHIP_FORMAT,
      schemaVersion: OWNERSHIP_SCHEMA_VERSION,
      claims: {
        "com.acme.mesh-helper": {
          slug: "mesh-helper",
          ownerGithubId: TEST_USER.githubId,
          ownerLogin: TEST_USER.login,
          repoId: TEST_REPO_ID,
          repository: TEST_REPO_URL,
          claimedAt: TEST_PUBLISHED_AT,
          hidden: false,
        },
      },
    };
    writeFileSync(validOwnershipPath, JSON.stringify(localOwnership, null, 2), "utf8");

    const makeVisibilityRequest = (hidden = true) =>
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/visibility`, {
        method: "POST",
        headers: {
          origin: PUBLIC_ORIGIN,
          cookie: `${SESSION_COOKIE_NAME}=${ownerToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ pluginId: "com.acme.mesh-helper", hidden }),
      });

    // 1. GitHub submission bot mode: neither catalogPath nor ownershipPath is read.
    const { privateKey } = makeRsaKeyPair();
    const botEnv = {
      NODE_ENV: "production",
      PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
      AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
      GITHUB_SUBMISSION_APP_ID: "998877",
      GITHUB_SUBMISSION_INSTALLATION_ID: "665544",
      GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
      GITHUB_DIRECTORY_REPO: "turboism/turboism-plugin-directory",
      GITHUB_DIRECTORY_BASE_BRANCH: "main",
    };
    let remoteOwnership = structuredClone(localOwnership);
    const mockBotFetch = async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      if (
        url === "https://api.github.com/app/installations/665544/access_tokens" &&
        method === "POST"
      ) {
        return new Response(
          JSON.stringify({ token: "ghs_vis_tok", expires_at: "2026-10-05T09:30:00Z" }),
          {
            status: 201,
          },
        );
      }
      if (
        url ===
          "https://api.github.com/repos/turboism/turboism-plugin-directory/contents/catalog/v2/ownership.json?ref=main" &&
        method === "GET"
      ) {
        return new Response(
          JSON.stringify({
            sha: "sha_ownership_bot",
            content: Buffer.from(JSON.stringify(remoteOwnership, null, 2), "utf8").toString(
              "base64",
            ),
          }),
          { status: 200 },
        );
      }
      if (
        url ===
          "https://api.github.com/repos/turboism/turboism-plugin-directory/contents/catalog/v2/ownership.json" &&
        method === "PUT"
      ) {
        const committed = JSON.parse(init.body);
        remoteOwnership = JSON.parse(Buffer.from(committed.content, "base64").toString("utf8"));
        return new Response(
          JSON.stringify({
            commit: {
              sha: "commit_vis_noread",
              html_url:
                "https://github.com/turboism/turboism-plugin-directory/commit/commit_vis_noread",
            },
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    };

    const botRes = await handleSubmissionsVisibility(makeVisibilityRequest(true), {
      env: botEnv,
      catalogPath: missingCatalogPath,
      ownershipPath: missingOwnershipPath,
      fetchImpl: mockBotFetch,
    });
    assert.equal(botRes.status, 200);
    const botJson = await botRes.json();
    assert.equal(botJson.ok, true);
    assert.equal(botJson.simulated, false);
    assert.equal(botJson.hidden, true);
    assert.equal(botJson.changed, true);

    // 2. Neon mode: neither catalogPath nor ownershipPath is read by handleSubmissionsVisibility.
    const neonClaims = new Map([
      [
        "com.acme.mesh-helper",
        {
          plugin_id: "com.acme.mesh-helper",
          slug: "mesh-helper",
          owner_github_id: TEST_USER.githubId,
          owner_login: TEST_USER.login,
          repo_id: TEST_REPO_ID,
          repository: TEST_REPO_URL,
          claimed_at: TEST_PUBLISHED_AT,
          hidden: false,
        },
      ],
    ]);
    const mockSql = {
      query: async (sqlText, params = []) => {
        if (/SELECT\s+COUNT\(\*\)/i.test(sqlText) && /plugin_visibility/i.test(sqlText)) {
          return [{ cnt: String(neonClaims.size) }];
        }
        if (
          /SELECT\s+plugin_id,\s*owner_github_id,\s*hidden\s+FROM\s+plugin_visibility/i.test(
            sqlText,
          )
        ) {
          const row = neonClaims.get(params[0]);
          return row
            ? [
                {
                  plugin_id: row.plugin_id,
                  owner_github_id: String(row.owner_github_id),
                  hidden: row.hidden,
                },
              ]
            : [];
        }
        if (/UPDATE\s+plugin_visibility\s+SET\s+hidden/i.test(sqlText)) {
          const row = neonClaims.get(params[1]);
          if (row) row.hidden = Boolean(params[0]);
          return [];
        }
        return [];
      },
    };
    const neonEnv = {
      NODE_ENV: "production",
      PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
      AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
      DATABASE_URL: `postgres://user:pass@ep-visibility-noread-${Date.now()}.neon.tech/neondb`,
    };
    const neonRes = await handleSubmissionsVisibility(makeVisibilityRequest(true), {
      env: neonEnv,
      sqlImpl: mockSql,
      catalogPath: missingCatalogPath,
      ownershipPath: missingOwnershipPath,
    });
    assert.equal(neonRes.status, 200);
    const neonJson = await neonRes.json();
    assert.equal(neonJson.ok, true);
    assert.equal(neonJson.simulated, false);
    assert.equal(neonJson.hidden, true);
    assert.equal(neonJson.changed, true);

    // 3. devMockEnabled mode: skips catalogPath, reads local ownershipPath, and fails closed if ownershipPath is missing.
    const devMockEnv = {
      NODE_ENV: "development",
      ALLOW_DEV_MOCK_AUTH: "1",
      PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
      AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    };
    const devMockRes = await handleSubmissionsVisibility(makeVisibilityRequest(true), {
      env: devMockEnv,
      catalogPath: missingCatalogPath,
      ownershipPath: validOwnershipPath,
    });
    assert.equal(devMockRes.status, 200);
    const devMockJson = await devMockRes.json();
    assert.equal(devMockJson.ok, true);
    assert.equal(devMockJson.simulated, true);
    assert.equal(devMockJson.hidden, true);
    assert.equal(devMockJson.changed, true);

    const devMockMissingOwnershipRes = await handleSubmissionsVisibility(
      makeVisibilityRequest(true),
      {
        env: devMockEnv,
        catalogPath: missingCatalogPath,
        ownershipPath: missingOwnershipPath,
      },
    );
    assert.equal(devMockMissingOwnershipRes.status, 500);
    assert.equal((await devMockMissingOwnershipRes.json()).error.code, "catalog_load_failed");

    // 4. Unconfigured mode: returns 503 without reading catalogPath or ownershipPath.
    const unconfiguredEnv = {
      NODE_ENV: "production",
      PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
      AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    };
    const unconfiguredRes = await handleSubmissionsVisibility(makeVisibilityRequest(true), {
      env: unconfiguredEnv,
      catalogPath: missingCatalogPath,
      ownershipPath: missingOwnershipPath,
    });
    assert.equal(unconfiguredRes.status, 503);
    assert.equal((await unconfiguredRes.json()).error.code, ERROR_CODES.GITHUB_APP_CONFIG_MISSING);
  } finally {
    resetSubmissionSourceCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("metadata-edit validates editable upload fields and patches catalog canonically", () => {
  const valid = normalizeMetadataEditInput({
    pluginId: "com.acme.mesh-helper",
    author: "Studio Aria",
    category: "workflow",
    tags: "Rigging, Symmetry, rigging",
    homepageUrl: "https://example.com/mesh-helper",
    supportUrl: "https://example.com/mesh-helper/issues",
    summaryOverrides: {
      en: "Updated English summary",
      zh: "更新后的中文简介",
      ja: "",
      ko: "업데이트된 한국어 요약",
    },
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.metadata.tags, ["rigging", "symmetry"]);
  assert.equal(valid.metadata.summaryOverrides["zh-Hans"], "更新后的中文简介");
  assert.equal(valid.metadata.summaryOverrides.ja, "");

  const invalid = normalizeMetadataEditInput({
    pluginId: "com.acme.mesh-helper",
    author: "Turboism Official",
    homepageUrl: "http://localhost:3000/test",
    supportUrl: "javascript:alert(1)",
    category: "nonexistent",
    tags: ["BAD_TAG!"],
    summaryOverrides: { en: "   " },
  });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.length >= 5);

  const catalog = makeV2Catalog({
    plugins: [
      makeV2Plugin({
        id: "com.acme.mesh-helper",
        slug: "mesh-helper",
        name: "Mesh Helper",
        trust: "reviewed-third-party",
        author: "Old Author",
        summary: "Old summary",
        repository: "https://github.com/acme/mesh-helper",
        support: "https://github.com/acme/mesh-helper/issues",
        localizations: {
          "zh-Hans": { name: "网格助手", summary: "旧中文简介" },
          ja: { name: "Mesh Helper", summary: "古い日本語説明" },
        },
        releases: [makeV2Release({ version: "1.0.0", category: "modeling", tags: ["mesh"] })],
      }),
    ],
  });

  const applied = applyPluginMetadataToCatalog(catalog, "com.acme.mesh-helper", valid.metadata);
  assert.equal(applied.ok, true);
  assert.equal(applied.changed, true);
  assert.equal(applied.plugin.author, "Studio Aria");
  assert.equal(applied.plugin.repository, "https://example.com/mesh-helper");
  assert.equal(applied.plugin.support, "https://example.com/mesh-helper/issues");
  assert.equal(applied.plugin.summary, "Updated English summary");
  assert.deepEqual(applied.plugin.localizations, {
    "zh-Hans": { name: "网格助手", summary: "更新后的中文简介" },
    ko: { name: "Mesh Helper", summary: "업데이트된 한국어 요약" },
  });
  assert.equal(applied.plugin.releases[0].category, "workflow");
  assert.deepEqual(applied.plugin.releases[0].tags, ["rigging", "symmetry"]);
});

test("applyPluginMetadataToCatalog validates by default and GitHub updatePluginMetadata validates once after fetch", async () => {
  const catalog = makeV2Catalog({
    catalogVersion: 7,
    plugins: [
      makeV2Plugin({
        id: "com.acme.mesh-helper",
        slug: "mesh-helper",
        name: "Mesh Helper",
        trust: "reviewed-third-party",
        author: "Old Author",
        summary: "Old summary",
        repository: "https://github.com/acme/mesh-helper",
        support: "https://github.com/acme/mesh-helper/issues",
        releases: [makeV2Release({ version: "1.0.0", category: "modeling", tags: ["mesh"] })],
      }),
    ],
  });

  // Standalone default retains full validation
  resetValidateCatalogBytesCallCountForTest();
  const defaultApplied = applyPluginMetadataToCatalog(catalog, "com.acme.mesh-helper", {
    author: "Validated Author",
  });
  assert.equal(defaultApplied.ok, true);
  assert.equal(getValidateCatalogBytesCallCountForTest(), 1);

  // Opt-out skips intermediate validation
  resetValidateCatalogBytesCallCountForTest();
  const skippedApplied = applyPluginMetadataToCatalog(
    catalog,
    "com.acme.mesh-helper",
    { author: "Deferred Author" },
    { validate: false },
  );
  assert.equal(skippedApplied.ok, true);
  assert.equal(getValidateCatalogBytesCallCountForTest(), 0);

  // GitHub fallback updatePluginMetadata validates once on remote fetch + once after version bump (2 total)
  const ownershipPayload = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {
      "com.acme.mesh-helper": {
        slug: "mesh-helper",
        ownerGithubId: 4242,
        ownerLogin: "acme-owner",
        repoId: 9001,
        repository: "https://github.com/acme/mesh-helper",
        claimedAt: "2026-10-01T12:00:00Z",
      },
    },
  };
  const ownershipB64 = Buffer.from(JSON.stringify(ownershipPayload), "utf8").toString("base64");
  const catalogB64 = Buffer.from(stringifyCanonical(catalog, "catalog"), "utf8").toString("base64");

  let committedCatalog = null;
  const mockFetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    if (method === "PUT") {
      const body = JSON.parse(init.body);
      committedCatalog = JSON.parse(Buffer.from(body.content, "base64").toString("utf8"));
      return new Response(
        JSON.stringify({
          commit: { sha: "deadbeef", html_url: "https://github.com/turboism/test/commit/deadbeef" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (String(url).includes("ownership.json")) {
      return new Response(JSON.stringify({ content: ownershipB64, sha: "own-sha" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ content: catalogB64, sha: "cat-sha" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  resetValidateCatalogBytesCallCountForTest();
  const result = await updatePluginMetadata({
    pluginId: "com.acme.mesh-helper",
    metadata: { author: "GitHub Fallback Author" },
    ownerGithubId: 4242,
    installationToken: "ghs_test",
    fetchImpl: mockFetch,
  });
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(committedCatalog.catalogVersion, 8);
  assert.equal(committedCatalog.plugins[0].author, "GitHub Fallback Author");
  assert.equal(getValidateCatalogBytesCallCountForTest(), 2);
});

test("handleSubmissionsMetadata enforces auth/ownership and updates signed Neon catalog + mine listing", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "turboism-meta-edit-"));
  const ownershipPath = path.join(dir, "ownership.json");

  try {
    const initialCatalog = makeV2Catalog({
      catalogVersion: 3,
      plugins: [
        makeV2Plugin({
          id: "com.acme.mesh-helper",
          slug: "mesh-helper",
          name: "Mesh Helper",
          trust: "reviewed-third-party",
          author: "Old Author",
          summary: "Old summary",
          repository: "https://github.com/acme/mesh-helper",
          support: "https://github.com/acme/mesh-helper/issues",
          releases: [makeV2Release({ version: "1.0.0", category: "modeling", tags: ["mesh"] })],
        }),
      ],
    });
    const deployed = deployPair(dir, {
      catalog: initialCatalog,
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000003",
    });
    const pubDir = deployed.dir;
    const keysFile = path.join(deployed.dir, "trusted-keys.json");
    const privatePem = deployed.keys.privateKey;

    const ownershipObj = {
      format: "turboism.plugin.ownership",
      schemaVersion: 1,
      claims: {
        "com.acme.mesh-helper": {
          slug: "mesh-helper",
          ownerGithubId: TEST_USER.githubId,
          ownerLogin: TEST_USER.login,
          repoId: TEST_REPO_ID,
          repository: TEST_REPO_URL,
          claimedAt: TEST_PUBLISHED_AT,
        },
      },
    };
    writeFileSync(ownershipPath, JSON.stringify(ownershipObj, null, 2), "utf8");

    let storedSnapshot = {
      generation_id: deployed.generationId,
      catalog_version: initialCatalog.catalogVersion,
      catalog_json: deployed.catalogBytes.toString("utf8"),
      signature_json: deployed.sigBytes.toString("utf8"),
      updated_at: "2026-12-23T00:00:00Z",
    };
    const auditRows = [];
    const mockSql = {
      query: async (sqlText, params = []) => {
        if (/FROM\s+plugin_visibility\s+WHERE\s+plugin_id/i.test(sqlText)) {
          if (params[0] === "com.acme.mesh-helper") {
            return [
              {
                plugin_id: "com.acme.mesh-helper",
                owner_github_id: String(TEST_USER.githubId),
                hidden: false,
              },
            ];
          }
          return [];
        }
        if (
          /FROM\s+plugin_visibility\s+ORDER\s+BY/i.test(sqlText) ||
          /FROM\s+plugin_visibility\s+WHERE\s+owner_github_id\s*=\s*\$1/i.test(sqlText)
        ) {
          return [
            {
              plugin_id: "com.acme.mesh-helper",
              slug: "mesh-helper",
              owner_github_id: String(TEST_USER.githubId),
              owner_login: TEST_USER.login,
              repo_id: String(TEST_REPO_ID),
              repository: TEST_REPO_URL,
              claimed_at: TEST_PUBLISHED_AT,
              hidden: false,
              downloads: "0",
              likes: "0",
              rating_count: "0",
              rating_sum: "0",
              media_items: [],
              review_count: "0",
              unreplied_review_count: "0",
              latest_review_at: null,
            },
          ];
        }
        if (/FROM\s+catalog_snapshots\s+WHERE\s+id/i.test(sqlText)) {
          return [storedSnapshot];
        }
        if (/INSERT\s+INTO\s+catalog_snapshots/i.test(sqlText)) {
          const incomingVersion = Number(params[2]);
          if (
            !/WHERE\s+catalog_snapshots\.catalog_version\s*</i.test(sqlText) ||
            storedSnapshot.catalog_version < incomingVersion
          ) {
            storedSnapshot = {
              generation_id: String(params[1]),
              catalog_version: incomingVersion,
              catalog_json: String(params[3]),
              signature_json: String(params[4]),
              updated_at: "2026-12-23T01:00:00Z",
            };
          }
          return [];
        }
        if (/INSERT\s+INTO\s+store_audit_log/i.test(sqlText)) {
          auditRows.push({ actor: params[0], action: params[1], pluginId: params[2] });
          return [];
        }
        return [];
      },
    };

    const ownerCookie = `${SESSION_COOKIE_NAME}=${sealSession(TEST_USER, TEST_SESSION_SECRET)}`;
    const otherCookie = `${SESSION_COOKIE_NAME}=${sealSession({ ...TEST_USER, githubId: 999999, login: "other" }, TEST_SESSION_SECRET)}`;
    const neonEnv = {
      NODE_ENV: "production",
      PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
      AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
      DATABASE_URL: `postgres://user:pass@ep-metadata-edit-${Date.now()}.neon.tech/neondb`,
      PLUGIN_CATALOG_ED25519_PRIVATE_KEY_PEM: privatePem,
      PLUGIN_CATALOG_SIGNING_KEY_ID: "turboism-official-v1",
    };

    const makeReq = (payload, cookie = ownerCookie, origin = PUBLIC_ORIGIN) =>
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/metadata`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(origin ? { Origin: origin } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify(payload),
      });

    // Rejects cross-origin, unauthenticated, and non-owner callers.
    const csrfRes = await handleSubmissionsMetadata(
      makeReq(
        { pluginId: "com.acme.mesh-helper", author: "New Studio" },
        ownerCookie,
        "https://evil.example",
      ),
      { env: neonEnv, sqlImpl: mockSql, dir: pubDir, trustedKeysFile: keysFile, ownershipPath },
    );
    assert.equal(csrfRes.status, 403);

    const unauthRes = await handleSubmissionsMetadata(
      makeReq({ pluginId: "com.acme.mesh-helper", author: "New Studio" }, ""),
      { env: neonEnv, sqlImpl: mockSql, dir: pubDir, trustedKeysFile: keysFile, ownershipPath },
    );
    assert.equal(unauthRes.status, 401);

    const forbiddenRes = await handleSubmissionsMetadata(
      makeReq({ pluginId: "com.acme.mesh-helper", author: "New Studio" }, otherCookie),
      { env: neonEnv, sqlImpl: mockSql, dir: pubDir, trustedKeysFile: keysFile, ownershipPath },
    );
    assert.equal(forbiddenRes.status, 403);
    assert.equal((await forbiddenRes.json()).error.code, ERROR_CODES.NOT_PLUGIN_OWNER);

    // Owner update succeeds, re-signs catalog snapshot, and records audit log.
    const updateRes = await handleSubmissionsMetadata(
      makeReq({
        pluginId: "com.acme.mesh-helper",
        author: "New Studio",
        category: "analysis",
        tags: ["mesh", "inspect"],
        homepageUrl: "https://studio.example/mesh",
        supportUrl: "https://studio.example/support",
        summaryOverrides: { en: "Refined summary", zh: "精简中文简介" },
      }),
      { env: neonEnv, sqlImpl: mockSql, dir: pubDir, trustedKeysFile: keysFile, ownershipPath },
    );
    assert.equal(updateRes.status, 200);
    const updateJson = await updateRes.json();
    assert.equal(updateJson.ok, true);
    assert.equal(updateJson.changed, true);
    assert.equal(updateJson.signed, true);
    assert.equal(updateJson.catalogVersion, 4);
    assert.equal(updateJson.metadata.author, "New Studio");
    assert.equal(updateJson.metadata.category, "analysis");
    assert.deepEqual(updateJson.metadata.tags, ["mesh", "inspect"]);
    assert.equal(updateJson.metadata.repository, "https://studio.example/mesh");
    assert.equal(updateJson.metadata.support, "https://studio.example/support");
    assert.equal(updateJson.metadata.summary, "Refined summary");
    assert.equal(updateJson.metadata.localizations["zh-Hans"].summary, "精简中文简介");
    assert.equal(auditRows.length, 1);
    assert.equal(auditRows[0].action, "metadata.update");

    // Verify re-signed Neon snapshot loads cleanly and /api/submissions/mine reflects edits.
    const verifiedSnapshot = await loadNeonSignedCatalog({
      env: neonEnv,
      sqlImpl: mockSql,
      dir: pubDir,
      trustedKeysFile: keysFile,
      ownershipFile: ownershipPath,
    });
    assert.equal(verifiedSnapshot.catalogVersion, 4);
    assert.equal(verifiedSnapshot.catalog.plugins[0].author, "New Studio");

    const mineRes = await handleSubmissionsMine(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
        method: "GET",
        headers: { Cookie: ownerCookie },
      }),
      {
        env: neonEnv,
        sqlImpl: mockSql,
        ownership: ownershipObj,
        ownershipPath,
        catalog: verifiedSnapshot.catalog,
      },
    );
    assert.equal(mineRes.status, 200);
    const mineJson = await mineRes.json();
    assert.equal(mineJson.catalogedPlugins[0].author, "New Studio");
    assert.equal(mineJson.catalogedPlugins[0].category, "analysis");
    assert.deepEqual(mineJson.catalogedPlugins[0].tags, ["mesh", "inspect"]);
    assert.equal(mineJson.catalogedPlugins[0].support, "https://studio.example/support");
    assert.equal(mineJson.catalogedPlugins[0].summary, "Refined summary");
  } finally {
    resetSubmissionSourceCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeNeonSelectResponse(rows, fields = []) {
  return new Response(
    JSON.stringify({
      command: "SELECT",
      rowCount: rows.length,
      rows,
      fields,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

const NEON_PLUGIN_VISIBILITY_FIELDS = [
  { name: "plugin_id", dataTypeID: 25 },
  { name: "slug", dataTypeID: 25 },
  { name: "owner_github_id", dataTypeID: 20 },
  { name: "owner_login", dataTypeID: 25 },
  { name: "repo_id", dataTypeID: 20 },
  { name: "repository", dataTypeID: 25 },
  { name: "claimed_at", dataTypeID: 25 },
  { name: "hidden", dataTypeID: 16 },
];

const NEON_AUTHOR_DASHBOARD_FIELDS = [
  ...NEON_PLUGIN_VISIBILITY_FIELDS,
  { name: "downloads", dataTypeID: 20 },
  { name: "likes", dataTypeID: 20 },
  { name: "rating_count", dataTypeID: 20 },
  { name: "rating_sum", dataTypeID: 20 },
  { name: "media_items", dataTypeID: 114 },
  { name: "review_count", dataTypeID: 20 },
  { name: "unreplied_review_count", dataTypeID: 20 },
  { name: "latest_review_at", dataTypeID: 1184 },
];

test(
  "handleSubmissionsMine overlaps author-scoped Neon CTE query with token creation and issues fetch without fetching remote ownership.json",
  { timeout: 15_000 },
  async () => {
    const previousFetch = neonConfig.fetchFunction;
    const { privateKey } = makeRsaKeyPair();
    const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
    const env = {
      NODE_ENV: "production",
      PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
      AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
      DATABASE_URL: `postgres://user:pass@ep-mine-barrier-${Date.now()}.us-east-1.aws.neon.tech/neondb`,
      GITHUB_SUBMISSION_APP_ID: "12345",
      GITHUB_SUBMISSION_INSTALLATION_ID: "67890",
      GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
    };
    const bundledOwnership = {
      format: OWNERSHIP_FORMAT,
      schemaVersion: OWNERSHIP_SCHEMA_VERSION,
      claims: {
        "com.acme.mesh-helper": {
          slug: "mesh-helper",
          ownerGithubId: TEST_USER.githubId,
          ownerLogin: TEST_USER.login,
          repoId: TEST_REPO_ID,
          repository: TEST_REPO_URL,
          claimedAt: TEST_PUBLISHED_AT,
          hidden: false,
        },
      },
    };

    try {
      // Warm all Neon schemas (core, media, reviews) once so steady-state request queries are measured cleanly.
      neonConfig.fetchFunction = async (_url, init) => {
        const body = JSON.parse(String(init.body));
        if (Array.isArray(body.queries)) {
          return new Response(
            JSON.stringify({
              results: body.queries.map(() => ({
                command: "INSERT",
                rowCount: 0,
                rows: [],
                fields: [],
              })),
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return makeNeonSelectResponse([]);
      };
      await loadAuthorDashboardData(TEST_USER.githubId, { env });

      const barriers = {
        token: { started: createDeferred(), release: createDeferred() },
        neonCatalog: { started: createDeferred(), release: createDeferred() },
        neonDashboard: { started: createDeferred(), release: createDeferred() },
        issues: { started: createDeferred(), release: createDeferred() },
      };
      let ownershipFetchCount = 0;

      neonConfig.fetchFunction = async (_url, init) => {
        const body = JSON.parse(String(init.body));
        const sql = String(body.query ?? "");
        if (sql.includes("FROM catalog_snapshots")) {
          barriers.neonCatalog.started.resolve();
          await barriers.neonCatalog.release.promise;
          return makeNeonSelectResponse([]);
        }
        if (sql.includes("FROM plugin_visibility") && sql.includes("WHERE owner_github_id = $1")) {
          barriers.neonDashboard.started.resolve();
          await barriers.neonDashboard.release.promise;
          return makeNeonSelectResponse(
            [
              [
                "com.acme.mesh-helper",
                "mesh-helper",
                String(TEST_USER.githubId),
                TEST_USER.login,
                String(TEST_REPO_ID),
                TEST_REPO_URL,
                TEST_PUBLISHED_AT,
                "t",
                "10",
                "2",
                "1",
                "5",
                "[]",
                "1",
                "1",
                TEST_PUBLISHED_AT,
              ],
            ],
            NEON_AUTHOR_DASHBOARD_FIELDS,
          );
        }
        throw new Error(`Unexpected steady-state Neon SQL: ${sql}`);
      };

      const fetchImpl = async (url) => {
        const urlStr = String(url);
        if (urlStr.includes("/access_tokens")) {
          barriers.token.started.resolve();
          await barriers.token.release.promise;
          return new Response(
            JSON.stringify({ token: "ghs_barrier_token", expires_at: "2099-01-01T00:00:00Z" }),
            { status: 201, headers: { "content-type": "application/json" } },
          );
        }
        if (urlStr.includes("/contents/catalog/v2/ownership.json")) {
          ownershipFetchCount += 1;
          throw new Error("Should not fetch remote ownership.json when Neon is available");
        }
        if (urlStr.includes("/issues?")) {
          barriers.issues.started.resolve();
          await barriers.issues.release.promise;
          return new Response(
            JSON.stringify([
              {
                number: 42,
                title: "Add mesh-helper",
                html_url: "https://github.com/turboism/turboism-plugin-directory/pull/42",
                state: "open",
                pull_request: { merged_at: null },
                created_at: TEST_PUBLISHED_AT,
                updated_at: TEST_PUBLISHED_AT,
                labels: [{ name: "slug:mesh-helper" }],
              },
            ]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        throw new Error(`Unexpected URL: ${urlStr}`);
      };

      const responsePromise = handleSubmissionsMine(
        new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
          headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
        }),
        { env, fetchImpl, ownership: bundledOwnership },
      );

      // Stage 1: token, neonCatalog, and neonDashboard CTE must all be in flight before any resolves.
      await Promise.all([
        barriers.token.started.promise,
        barriers.neonCatalog.started.promise,
        barriers.neonDashboard.started.promise,
      ]);

      // Release only the installation token while both Neon queries remain blocked.
      barriers.token.release.resolve();

      // Stage 2: GitHub issues must start without waiting on Neon queries.
      await barriers.issues.started.promise;

      // Now release all remaining barriers.
      barriers.issues.release.resolve();
      barriers.neonCatalog.release.resolve();
      barriers.neonDashboard.release.resolve();

      const res = await responsePromise;
      assert.equal(res.status, 200);
      assert.equal(ownershipFetchCount, 0);
      const json = await res.json();
      assert.equal(json.prIntegrationConfigured, true);
      assert.equal(json.submissions.length, 1);
      assert.equal(json.submissions[0].number, 42);
      assert.equal(json.catalogedPlugins.length, 1);
      assert.equal(json.catalogedPlugins[0].hidden, true);
      assert.equal(json.catalogedPlugins[0].downloads, 10);
      assert.equal(json.catalogedPlugins[0].unrepliedReviewCount, 1);
      assert.equal(json.user.githubId, TEST_USER.githubId);
    } finally {
      neonConfig.fetchFunction = previousFetch;
      resetSubmissionSourceCacheForTest();
    }
  },
);

test("handleSubmissionsMine starts Neon queries before the token resolves and skips remote ownership.json", async () => {
  const previousFetch = neonConfig.fetchFunction;
  const { privateKey } = makeRsaKeyPair();
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const stageDelayMs = 40;
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    DATABASE_URL: `postgres://user:pass@ep-mine-latency-${Date.now()}.us-east-1.aws.neon.tech/neondb`,
    GITHUB_SUBMISSION_APP_ID: "12345",
    GITHUB_SUBMISSION_INSTALLATION_ID: "67890",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
  };
  const ownership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {
      "com.acme.mesh-helper": {
        slug: "mesh-helper",
        ownerGithubId: TEST_USER.githubId,
        ownerLogin: TEST_USER.login,
        repoId: TEST_REPO_ID,
        repository: TEST_REPO_URL,
        claimedAt: TEST_PUBLISHED_AT,
        hidden: false,
      },
    },
  };

  try {
    let order = 0;
    const nextOrder = () => ++order;
    const timings = {};
    let ownershipFetchCount = 0;

    neonConfig.fetchFunction = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      if (Array.isArray(body.queries)) {
        return new Response(
          JSON.stringify({
            results: body.queries.map(() => ({
              command: "INSERT",
              rowCount: 0,
              rows: [],
              fields: [],
            })),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return makeNeonSelectResponse([]);
    };
    await loadAuthorDashboardData(TEST_USER.githubId, { env });

    neonConfig.fetchFunction = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      const sql = String(body.query ?? "");
      if (sql.includes("FROM catalog_snapshots")) {
        const start = nextOrder();
        await delay(stageDelayMs);
        timings.neonCatalog = { start, end: nextOrder() };
        return makeNeonSelectResponse([]);
      }
      if (sql.includes("FROM plugin_visibility") && sql.includes("WHERE owner_github_id = $1")) {
        const start = nextOrder();
        await delay(stageDelayMs);
        timings.neonDashboard = { start, end: nextOrder() };
        return makeNeonSelectResponse(
          [
            [
              "com.acme.mesh-helper",
              "mesh-helper",
              String(TEST_USER.githubId),
              TEST_USER.login,
              String(TEST_REPO_ID),
              TEST_REPO_URL,
              TEST_PUBLISHED_AT,
              "t",
              "0",
              "0",
              "0",
              "0",
              "[]",
              "0",
              "0",
              null,
            ],
          ],
          NEON_AUTHOR_DASHBOARD_FIELDS,
        );
      }
      throw new Error(`Unexpected steady-state Neon SQL: ${sql}`);
    };

    const fetchImpl = async (url) => {
      const urlStr = String(url);
      const start = nextOrder();
      await delay(stageDelayMs);
      const end = nextOrder();
      if (urlStr.includes("/access_tokens")) {
        timings.token = { start, end };
        return new Response(
          JSON.stringify({ token: "ghs_bench_token", expires_at: "2099-01-01T00:00:00Z" }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (urlStr.includes("/contents/catalog/v2/ownership.json")) {
        ownershipFetchCount += 1;
        throw new Error("Should not fetch remote ownership.json when Neon is available");
      }
      if (urlStr.includes("/issues?")) {
        timings.issues = { start, end };
        return new Response(
          JSON.stringify([
            {
              number: 42,
              title: "Add mesh-helper",
              html_url: "https://github.com/turboism/turboism-plugin-directory/pull/42",
              state: "open",
              pull_request: { merged_at: null },
              created_at: TEST_PUBLISHED_AT,
              updated_at: TEST_PUBLISHED_AT,
              labels: [{ name: "slug:mesh-helper" }],
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    // Warm bundled source catalog cache before exercising the steady-state handler path.
    loadSourceCatalogAndOwnership({ ownership });

    const res = await handleSubmissionsMine(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env, fetchImpl, ownership },
    );

    assert.equal(res.status, 200);
    assert.equal(ownershipFetchCount, 0);
    const json = await res.json();
    assert.equal(json.prIntegrationConfigured, true);
    assert.equal(json.submissions[0].number, 42);
    assert.equal(json.catalogedPlugins[0].hidden, true);

    assert.ok(
      timings.neonCatalog.start < timings.token.end,
      "loadNeonSignedCatalog must start before token creation finishes",
    );
    assert.ok(
      timings.neonDashboard.start < timings.token.end,
      "loadAuthorDashboardData must start before token creation finishes",
    );
    assert.ok(timings.issues, "GitHub issues fetch must complete");
  } finally {
    neonConfig.fetchFunction = previousFetch;
    resetSubmissionSourceCacheForTest();
  }
});

test("handleSubmissionsMine preserves optional fallbacks, required 503 errors, and avoids unhandled rejections", async () => {
  const previousFetch = neonConfig.fetchFunction;
  const { privateKey } = makeRsaKeyPair();
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const unhandledRejections = [];
  const onUnhandledRejection = (reason) => {
    unhandledRejections.push(reason);
  };
  process.on("unhandledRejection", onUnhandledRejection);

  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
    DATABASE_URL: `postgres://user:pass@ep-mine-fallback-${Date.now()}.us-east-1.aws.neon.tech/neondb`,
    GITHUB_SUBMISSION_APP_ID: "12345",
    GITHUB_SUBMISSION_INSTALLATION_ID: "67890",
    GITHUB_SUBMISSION_PRIVATE_KEY_PEM: privateKey,
  };
  const bundledOwnership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {
      "com.acme.mesh-helper": {
        slug: "mesh-helper",
        ownerGithubId: TEST_USER.githubId,
        ownerLogin: TEST_USER.login,
        repoId: TEST_REPO_ID,
        repository: TEST_REPO_URL,
        claimedAt: TEST_PUBLISHED_AT,
        hidden: true,
      },
    },
  };

  try {
    neonConfig.fetchFunction = async (_url, init) => {
      const body = JSON.parse(String(init.body));
      if (Array.isArray(body.queries)) {
        return new Response(
          JSON.stringify({
            results: body.queries.map(() => ({
              command: "INSERT",
              rowCount: 0,
              rows: [],
              fields: [],
            })),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return makeNeonSelectResponse([]);
    };
    await ensureNeonStoreInitialized({ env });

    // 1. Optional Neon and remote ownership failures fall back cleanly to bundled data.
    neonConfig.fetchFunction = async () => {
      throw new Error("Simulated Neon outage");
    };
    const fallbackFetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes("/access_tokens")) {
        return new Response(
          JSON.stringify({ token: "ghs_fallback_token", expires_at: "2099-01-01T00:00:00Z" }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (urlStr.includes("/contents/catalog/v2/ownership.json")) {
        throw new Error("Simulated remote ownership outage");
      }
      if (urlStr.includes("/issues?")) {
        return new Response(
          JSON.stringify([
            {
              number: 99,
              title: "Fallback test PR",
              html_url: "https://github.com/turboism/turboism-plugin-directory/pull/99",
              state: "open",
              pull_request: { merged_at: null },
              created_at: TEST_PUBLISHED_AT,
              updated_at: TEST_PUBLISHED_AT,
              labels: [{ name: "slug:mesh-helper" }],
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const fallbackRes = await handleSubmissionsMine(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env, fetchImpl: fallbackFetch, ownership: bundledOwnership },
    );
    assert.equal(fallbackRes.status, 200);
    const fallbackJson = await fallbackRes.json();
    assert.equal(fallbackJson.prIntegrationConfigured, true);
    assert.equal(fallbackJson.submissions[0].number, 99);
    assert.equal(fallbackJson.catalogedPlugins.length, 1);
    assert.equal(fallbackJson.catalogedPlugins[0].hidden, true);

    // 2. Token failure returns 503 while delayed Neon rejections do not trigger unhandledRejection.
    const neonRejectDelay = () =>
      new Promise((_resolve, reject) =>
        setTimeout(() => reject(new Error("Delayed Neon rejection")), 20),
      );
    neonConfig.fetchFunction = neonRejectDelay;
    const tokenFailFetch = async () =>
      new Response(JSON.stringify({ message: "Bad credentials" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });

    const tokenFailRes = await handleSubmissionsMine(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env, fetchImpl: tokenFailFetch, ownership: bundledOwnership },
    );
    assert.equal(tokenFailRes.status, 503);
    const tokenFailJson = await tokenFailRes.json();
    assert.equal(tokenFailJson.error.code, ERROR_CODES.GITHUB_API_ERROR);
    assert.match(tokenFailJson.error.message, /Bad credentials|401/);

    // 3. GitHub Issues failure returns 503 while delayed ownership & Neon rejections stay handled.
    const issuesFailFetch = async (url) => {
      const urlStr = String(url);
      if (urlStr.includes("/access_tokens")) {
        return new Response(
          JSON.stringify({ token: "ghs_issues_fail_token", expires_at: "2099-01-01T00:00:00Z" }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      if (urlStr.includes("/contents/catalog/v2/ownership.json")) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        throw new Error("Delayed ownership rejection");
      }
      if (urlStr.includes("/issues?")) {
        return new Response(JSON.stringify({ message: "GitHub Issues unavailable" }), {
          status: 502,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected URL: ${urlStr}`);
    };

    const issuesFailRes = await handleSubmissionsMine(
      new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      }),
      { env, fetchImpl: issuesFailFetch, ownership: bundledOwnership },
    );
    assert.equal(issuesFailRes.status, 503);
    const issuesFailJson = await issuesFailRes.json();
    assert.equal(issuesFailJson.error.code, ERROR_CODES.GITHUB_API_ERROR);
    assert.match(issuesFailJson.error.message, /GitHub Issues unavailable|502/);

    // Allow delayed rejections to settle so any unhandledRejection would surface.
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(unhandledRejections, []);
  } finally {
    process.off("unhandledRejection", onUnhandledRejection);
    neonConfig.fetchFunction = previousFetch;
    resetSubmissionSourceCacheForTest();
  }
});

test("stageDirectUploadReleaseAsset runs pre-checks concurrently, reuses artifactSha256, and skips tag lookup only on new releases", async () => {
  const jarBytes = buildValidTestJarBytes();
  const baseSha = "a".repeat(40);
  const existingTagSha = "f".repeat(40);
  const precomputedSha256 = createHash("sha256").update(jarBytes).digest("hex");
  const api = "https://api.github.com/repos/turboism/turboism-plugin-directory";

  let inFlight = 0;
  let maxInFlight = 0;
  let tagRefCalls = 0;

  const makeMockFetch =
    (existingRelease) =>
    async (rawUrl, init = {}) => {
      const url = String(rawUrl);
      const method = (init.method ?? "GET").toUpperCase();
      if (method === "GET") {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
      }
      try {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (
          url.startsWith(`${api}/pulls?state=open`) ||
          url.startsWith(`${api}/issues?state=open`)
        ) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url === api && method === "GET") {
          return new Response(JSON.stringify({ id: 555123 }), { status: 200 });
        }
        if (url === `${api}/git/ref/heads/main`) {
          return new Response(JSON.stringify({ object: { sha: baseSha } }), { status: 200 });
        }
        if (url.startsWith(`${api}/releases/tags/`) && method === "GET") {
          if (existingRelease) {
            return new Response(
              JSON.stringify({
                id: 801,
                tag_name: "third-party-mesh-helper-v1.0.0",
                body: [
                  `- **Submitted By**: @${TEST_USER.login} (<!-- submitter-github-id:${TEST_USER.githubId} --> \`${TEST_USER.githubId}\`)`,
                  `- **JAR SHA-256**: \`${precomputedSha256}\` (${jarBytes.byteLength} bytes)`,
                ].join("\n"),
                published_at: TEST_PUBLISHED_AT,
                upload_url:
                  "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/801/assets{?name,label}",
                assets: [{ id: 802, name: TEST_ASSET_NAME, size: jarBytes.byteLength }],
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        if (url === `${api}/releases` && method === "POST") {
          const body = JSON.parse(init.body);
          assert.ok(body.body.includes(precomputedSha256));
          return new Response(
            JSON.stringify({
              id: 801,
              tag_name: body.tag_name,
              published_at: TEST_PUBLISHED_AT,
              upload_url:
                "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/801/assets{?name,label}",
              assets: [],
            }),
            { status: 201 },
          );
        }
        if (
          url.startsWith(
            "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/801/assets?name=",
          )
        ) {
          return new Response(
            JSON.stringify({ id: 802, name: TEST_ASSET_NAME, size: jarBytes.byteLength }),
            { status: 201 },
          );
        }
        if (url.startsWith(`${api}/git/ref/tags/`)) {
          tagRefCalls += 1;
          return new Response(JSON.stringify({ object: { type: "commit", sha: existingTagSha } }), {
            status: 200,
          });
        }
        throw new Error(`Unexpected fetch ${method} ${url}`);
      } finally {
        if (method === "GET") {
          inFlight -= 1;
        }
      }
    };

  // New release: parallel pre-checks, reuses artifactSha256, skips resolveReleaseTagCommitSha
  const newReleaseResult = await stageDirectUploadReleaseAsset({
    slug: "mesh-helper",
    pluginId: "com.acme.mesh-helper",
    pluginName: "Mesh Helper",
    version: "1.0.0",
    channel: "stable",
    assetFileName: TEST_ASSET_NAME,
    jarBytes,
    artifactSha256: precomputedSha256,
    submitter: { githubId: TEST_USER.githubId, login: TEST_USER.login },
    installationToken: "ghs_test_token",
    fetchImpl: makeMockFetch(false),
  });
  assert.equal(newReleaseResult.ok, true);
  assert.ok(maxInFlight >= 4, `expected concurrent pre-checks (>=4), got ${maxInFlight}`);
  assert.equal(tagRefCalls, 0);
  assert.equal(newReleaseResult.sourceRevision, baseSha);
  assert.equal(newReleaseResult.sha256, precomputedSha256);
  assert.deepEqual(newReleaseResult.precheckContext, {
    existingPr: null,
    baseSha,
    slugCollisionVerified: true,
    rateLimitChecked: true,
  });

  // Existing release: calls resolveReleaseTagCommitSha to get existing tag's commit SHA
  const reusedReleaseResult = await stageDirectUploadReleaseAsset({
    slug: "mesh-helper",
    pluginId: "com.acme.mesh-helper",
    pluginName: "Mesh Helper",
    version: "1.0.0",
    channel: "stable",
    assetFileName: TEST_ASSET_NAME,
    jarBytes,
    artifactSha256: precomputedSha256,
    submitter: { githubId: TEST_USER.githubId, login: TEST_USER.login },
    installationToken: "ghs_test_token",
    fetchImpl: makeMockFetch(true),
  });
  assert.equal(reusedReleaseResult.ok, true);
  assert.equal(tagRefCalls, 1);
  assert.equal(reusedReleaseResult.sourceRevision, existingTagSha);
});

test("stageDirectUploadReleaseAsset rejects an artifactSha256 that does not match the archive bytes", async () => {
  const jarBytes = buildValidTestJarBytes();
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    throw new Error("stageDirectUploadReleaseAsset must reject before any network call");
  };

  await assert.rejects(
    () =>
      stageDirectUploadReleaseAsset({
        slug: "mesh-helper",
        pluginId: "com.acme.mesh-helper",
        pluginName: "Mesh Helper",
        version: "1.0.0",
        channel: "stable",
        assetFileName: TEST_ASSET_NAME,
        jarBytes,
        artifactSha256: "1".repeat(64),
        submitter: { githubId: TEST_USER.githubId, login: TEST_USER.login },
        installationToken: "ghs_test_token",
        fetchImpl,
      }),
    (error) => error.code === "artifact_hash_conflict",
  );
  assert.equal(fetchCalls, 0, "mismatched artifactSha256 must fail before any GitHub call");
});

test("stageDirectUploadReleaseAsset enforces exact submitter ID matching and rejects missing or non-string markers", async () => {
  const jarBytes = buildValidTestJarBytes();
  const baseSha = "b".repeat(40);
  const existingTagSha = "c".repeat(40);
  const api = "https://api.github.com/repos/turboism/turboism-plugin-directory";
  const uploadPrefix =
    "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/901/assets";

  const makeExistingReleaseFetch = ({ releaseBody, assets = [], onUpload }) => {
    return async (rawUrl, init = {}) => {
      const url = String(rawUrl);
      const method = (init.method ?? "GET").toUpperCase();
      if (url.startsWith(`${api}/pulls?state=open`) || url.startsWith(`${api}/issues?state=open`)) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url === api && method === "GET") {
        return new Response(JSON.stringify({ id: 555123 }), { status: 200 });
      }
      if (url === `${api}/git/ref/heads/main`) {
        return new Response(JSON.stringify({ object: { sha: baseSha } }), { status: 200 });
      }
      if (url.startsWith(`${api}/releases/tags/`) && method === "GET") {
        return new Response(
          JSON.stringify({
            id: 901,
            tag_name: "third-party-demo-v1.0.0",
            body: releaseBody,
            published_at: TEST_PUBLISHED_AT,
            upload_url: `${uploadPrefix}{?name,label}`,
            assets,
          }),
          { status: 200 },
        );
      }
      if (url.startsWith(`${uploadPrefix}?name=`) && method === "POST") {
        onUpload?.();
        return new Response(
          JSON.stringify({ id: 902, name: "inert-canary.jar", size: jarBytes.byteLength }),
          { status: 201 },
        );
      }
      if (url.startsWith(`${api}/git/ref/tags/`)) {
        return new Response(JSON.stringify({ object: { type: "commit", sha: existingTagSha } }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected fetch ${method} ${url}`);
    };
  };

  const victimBody =
    "- **Submitted By**: @victim-dev (<!-- submitter-github-id:123456 --> `123456`)";

  // 1. Prefix githubId (123 against 123456) must be rejected with 0 upload POSTs
  let prefixUploads = 0;
  await assert.rejects(
    () =>
      stageDirectUploadReleaseAsset({
        slug: "demo",
        pluginId: "com.acme.demo",
        pluginName: "Demo",
        version: "1.0.0",
        channel: "stable",
        assetFileName: "inert-canary.jar",
        jarBytes,
        submitter: { githubId: 123, login: "prefix-user" },
        installationToken: "ghs_test_token",
        fetchImpl: makeExistingReleaseFetch({
          releaseBody: victimBody,
          onUpload: () => {
            prefixUploads += 1;
          },
        }),
      }),
    (error) => error.code === "artifact_hash_conflict",
  );
  assert.equal(prefixUploads, 0);

  // 2. Release body missing the submitter-github-id marker must be rejected with 0 upload POSTs
  let markerlessUploads = 0;
  await assert.rejects(
    () =>
      stageDirectUploadReleaseAsset({
        slug: "demo",
        pluginId: "com.acme.demo",
        pluginName: "Demo",
        version: "1.0.0",
        channel: "stable",
        assetFileName: "inert-canary.jar",
        jarBytes,
        submitter: { githubId: 999, login: "other-user" },
        installationToken: "ghs_test_token",
        fetchImpl: makeExistingReleaseFetch({
          releaseBody: "Legacy release without owner metadata",
          onUpload: () => {
            markerlessUploads += 1;
          },
        }),
      }),
    (error) => error.code === "artifact_hash_conflict",
  );
  assert.equal(markerlessUploads, 0);

  // 3. Non-string (null) release body must also fail closed with 0 upload POSTs
  let nullBodyUploads = 0;
  await assert.rejects(
    () =>
      stageDirectUploadReleaseAsset({
        slug: "demo",
        pluginId: "com.acme.demo",
        pluginName: "Demo",
        version: "1.0.0",
        channel: "stable",
        assetFileName: "inert-canary.jar",
        jarBytes,
        submitter: { githubId: 123456, login: "victim-dev" },
        installationToken: "ghs_test_token",
        fetchImpl: makeExistingReleaseFetch({
          releaseBody: null,
          onUpload: () => {
            nullBodyUploads += 1;
          },
        }),
      }),
    (error) => error.code === "artifact_hash_conflict",
  );
  assert.equal(nullBodyUploads, 0);

  // 4. Exact owner (123456) succeeds and uploads the asset
  let ownerUploads = 0;
  const ownerResult = await stageDirectUploadReleaseAsset({
    slug: "demo",
    pluginId: "com.acme.demo",
    pluginName: "Demo",
    version: "1.0.0",
    channel: "stable",
    assetFileName: "inert-canary.jar",
    jarBytes,
    submitter: { githubId: 123456, login: "victim-dev" },
    installationToken: "ghs_test_token",
    fetchImpl: makeExistingReleaseFetch({
      releaseBody: victimBody,
      onUpload: () => {
        ownerUploads += 1;
      },
    }),
  });
  assert.equal(ownerResult.ok, true);
  assert.equal(ownerUploads, 1);
  assert.equal(ownerResult.sourceRevision, existingTagSha);
});

test("stageDirectUploadReleaseAsset verifies recorded JAR SHA-256 when reusing an existing asset", async () => {
  const jarBytes = buildValidTestJarBytes();
  const baseSha = "d".repeat(40);
  const api = "https://api.github.com/repos/turboism/turboism-plugin-directory";
  let postCalls = 0;

  const makeReuseFetch =
    (releaseBody) =>
    async (rawUrl, init = {}) => {
      const url = String(rawUrl);
      const method = (init.method ?? "GET").toUpperCase();
      if (method === "POST") {
        postCalls += 1;
      }
      if (url.startsWith(`${api}/pulls?state=open`) || url.startsWith(`${api}/issues?state=open`)) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url === api && method === "GET") {
        return new Response(JSON.stringify({ id: 555123 }), { status: 200 });
      }
      if (url === `${api}/git/ref/heads/main`) {
        return new Response(JSON.stringify({ object: { sha: baseSha } }), { status: 200 });
      }
      if (url.startsWith(`${api}/releases/tags/`) && method === "GET") {
        return new Response(
          JSON.stringify({
            id: 905,
            tag_name: "third-party-demo-v1.0.0",
            body: releaseBody,
            published_at: TEST_PUBLISHED_AT,
            upload_url:
              "https://uploads.github.com/repos/turboism/turboism-plugin-directory/releases/905/assets{?name,label}",
            assets: [{ id: 906, name: "demo-1.0.0.jar", size: jarBytes.byteLength }],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch ${method} ${url}`);
    };

  // Same byte size, same owner, but different recorded JAR SHA-256 -> artifact_hash_conflict
  await assert.rejects(
    () =>
      stageDirectUploadReleaseAsset({
        slug: "demo",
        pluginId: "com.acme.demo",
        pluginName: "Demo",
        version: "1.0.0",
        channel: "stable",
        assetFileName: "demo-1.0.0.jar",
        jarBytes,
        submitter: { githubId: 123456, login: "victim-dev" },
        installationToken: "ghs_test_token",
        fetchImpl: makeReuseFetch(
          [
            "- **Submitted By**: @victim-dev (<!-- submitter-github-id:123456 --> `123456`)",
            `- **JAR SHA-256**: \`${"0".repeat(64)}\` (${jarBytes.byteLength} bytes)`,
          ].join("\n"),
        ),
      }),
    (error) => error.code === "artifact_hash_conflict",
  );
  assert.equal(postCalls, 0);
});

test("stageDirectUploadReleaseAsset fails closed when cross-author slug collision check errors", async () => {
  const jarBytes = buildValidTestJarBytes();
  const baseSha = "e".repeat(40);
  const api = "https://api.github.com/repos/turboism/turboism-plugin-directory";
  let mutationCalls = 0;

  const fetchImpl = async (rawUrl, init = {}) => {
    const url = String(rawUrl);
    const method = (init.method ?? "GET").toUpperCase();
    if (method !== "GET") {
      mutationCalls += 1;
    }
    if (url.startsWith(`${api}/issues?state=open`) && url.includes("slug%3Ademo")) {
      return new Response(JSON.stringify({ message: "Internal Server Error" }), { status: 500 });
    }
    if (url.startsWith(`${api}/pulls?state=open`) || url.startsWith(`${api}/issues?state=open`)) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url === api && method === "GET") {
      return new Response(JSON.stringify({ id: 555123 }), { status: 200 });
    }
    if (url === `${api}/git/ref/heads/main`) {
      return new Response(JSON.stringify({ object: { sha: baseSha } }), { status: 200 });
    }
    if (url.startsWith(`${api}/releases/tags/`) && method === "GET") {
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    }
    throw new Error(`Unexpected fetch ${method} ${url}`);
  };

  await assert.rejects(
    () =>
      stageDirectUploadReleaseAsset({
        slug: "demo",
        pluginId: "com.acme.demo",
        pluginName: "Demo",
        version: "1.0.0",
        channel: "stable",
        assetFileName: "demo-1.0.0.jar",
        jarBytes,
        submitter: { githubId: 123456, login: "victim-dev" },
        installationToken: "ghs_test_token",
        fetchImpl,
      }),
    (error) => error.code === "github_api_error",
  );
  assert.equal(
    mutationCalls,
    0,
    "failed slug collision check must block release staging mutations",
  );
});

test("handleSubmissionsMine aggregates author-scoped metrics, weighted rating, and unreplied reviews", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
  };

  const pluginA = "com.acme.alpha";
  const pluginB = "com.acme.beta";
  const pluginOther = "com.other.secret";

  const catalog = makeV2Catalog({
    plugins: [
      makeV2Plugin({
        id: pluginA,
        slug: "alpha",
        name: "Alpha Tool",
        trust: "reviewed-third-party",
        releases: [makeV2Release({ version: "1.0.0" })],
      }),
      makeV2Plugin({
        id: pluginB,
        slug: "beta",
        name: "Beta Tool",
        trust: "reviewed-third-party",
        releases: [makeV2Release({ version: "2.0.0" })],
      }),
      makeV2Plugin({
        id: pluginOther,
        slug: "secret",
        name: "Other Author Plugin",
        trust: "reviewed-third-party",
        releases: [makeV2Release({ version: "1.0.0" })],
      }),
    ],
  });
  const ownership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {
      [pluginA]: {
        slug: "alpha",
        ownerGithubId: TEST_USER.githubId,
        ownerLogin: TEST_USER.login,
        repoId: TEST_REPO_ID,
        repository: TEST_REPO_URL,
        claimedAt: TEST_PUBLISHED_AT,
        hidden: false,
      },
      [pluginB]: {
        slug: "beta",
        ownerGithubId: TEST_USER.githubId,
        ownerLogin: TEST_USER.login,
        repoId: TEST_REPO_ID + 1,
        repository: "https://github.com/acme/beta",
        claimedAt: TEST_PUBLISHED_AT,
        hidden: false,
      },
      [pluginOther]: {
        slug: "secret",
        ownerGithubId: TEST_USER.githubId + 999,
        ownerLogin: "someone-else",
        repoId: TEST_REPO_ID + 2,
        repository: "https://github.com/someone-else/secret",
        claimedAt: TEST_PUBLISHED_AT,
        hidden: false,
      },
    },
  };

  // Seed downloads, likes, and reviews for author's plugins and another author's plugin.
  await recordPluginDownload({ pluginId: pluginA, env });
  await recordPluginDownload({ pluginId: pluginA, env });
  await recordPluginDownload({ pluginId: pluginB, env });
  await recordPluginDownload({ pluginId: pluginOther, env });
  await togglePluginLike({ pluginId: pluginA, actorKey: "actor:1", env });
  await togglePluginLike({ pluginId: pluginOther, actorKey: "actor:2", env });

  const revA1 = await upsertPluginReview({
    pluginId: pluginA,
    authorKey: "u:github:1",
    authorGithubId: 1,
    authorLogin: "u1",
    rating: 5,
    body: "Awesome",
    pluginVersion: "1.0.0",
    env,
  });
  await upsertPluginReview({
    pluginId: pluginA,
    authorKey: "u:github:2",
    authorGithubId: 2,
    authorLogin: "u2",
    rating: 3,
    body: "Good",
    pluginVersion: "1.0.0",
    env,
  });
  await upsertPluginReviewReply({
    pluginId: pluginA,
    reviewId: revA1.review.reviewId,
    authorGithubId: TEST_USER.githubId,
    authorLogin: TEST_USER.login,
    body: "Thanks!",
    env,
  });
  await upsertPluginReview({
    pluginId: pluginB,
    authorKey: "u:github:3",
    authorGithubId: 3,
    authorLogin: "u3",
    rating: 4,
    body: "Nice",
    pluginVersion: "2.0.0",
    env,
  });
  await upsertPluginReview({
    pluginId: pluginOther,
    authorKey: "u:github:4",
    authorGithubId: 4,
    authorLogin: "u4",
    rating: 1,
    body: "Should never leak",
    pluginVersion: "1.0.0",
    env,
  });

  const res = await handleSubmissionsMine(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    }),
    { env, catalog, ownership },
  );
  assert.equal(res.status, 200);
  const json = await res.json();

  assert.equal(json.catalogedPlugins.length, 2);
  const alpha = json.catalogedPlugins.find((p) => p.pluginId === pluginA);
  const beta = json.catalogedPlugins.find((p) => p.pluginId === pluginB);
  assert.ok(alpha && beta);
  assert.equal(
    json.catalogedPlugins.some((p) => p.pluginId === pluginOther),
    false,
  );

  assert.equal(alpha.downloads, 2);
  assert.equal(alpha.likes, 1);
  assert.equal(alpha.ratingCount, 2);
  assert.equal(alpha.ratingAverage, 4);
  assert.equal(alpha.unrepliedReviewCount, 1);
  assert.equal(typeof alpha.latestReviewAt, "string");

  assert.equal(beta.downloads, 1);
  assert.equal(beta.likes, 0);
  assert.equal(beta.ratingCount, 1);
  assert.equal(beta.ratingAverage, 4);
  assert.equal(beta.unrepliedReviewCount, 1);
  assert.equal(typeof beta.latestReviewAt, "string");

  // Weighted average across (5 + 3 + 4) / 3 = 4.0, excluding pluginOther's 1-star review & download.
  assert.deepEqual(json.summary, {
    totalDownloads: 3,
    totalLikes: 1,
    totalRatingCount: 3,
    weightedRatingAverage: 4,
    totalUnrepliedReviewCount: 2,
    hiddenUnrepliedReviewCount: 0,
    metricsAvailable: true,
    reviewStatsAvailable: true,
  });
});

test("handleSubmissionsMine degrades gracefully when metrics and review stats SQL queries fail", async () => {
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
  };
  const pluginA = "com.acme.degrade";
  const catalog = makeV2Catalog({
    plugins: [
      makeV2Plugin({
        id: pluginA,
        slug: "degrade",
        name: "Degrade Test",
        trust: "reviewed-third-party",
        releases: [makeV2Release({ version: "1.0.0" })],
      }),
    ],
  });
  const ownership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {
      [pluginA]: {
        slug: "degrade",
        ownerGithubId: TEST_USER.githubId,
        ownerLogin: TEST_USER.login,
        repoId: TEST_REPO_ID,
        repository: TEST_REPO_URL,
        claimedAt: TEST_PUBLISHED_AT,
        hidden: false,
      },
    },
  };

  const failingSql = {
    async query(statement) {
      if (statement.includes("plugin_metrics") || statement.includes("plugin_reviews")) {
        throw new Error("Simulated metrics/reviews DB outage");
      }
      return [];
    },
  };

  const res = await handleSubmissionsMine(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    }),
    { env, catalog, ownership, sqlImpl: failingSql },
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.catalogedPlugins.length, 1);
  assert.equal(json.catalogedPlugins[0].downloads, 0);
  assert.equal(json.catalogedPlugins[0].likes, 0);
  assert.equal(json.catalogedPlugins[0].ratingCount, 0);
  assert.equal(json.catalogedPlugins[0].ratingAverage, null);
  assert.equal(json.catalogedPlugins[0].unrepliedReviewCount, 0);
  assert.equal(json.catalogedPlugins[0].latestReviewAt, null);
  assert.deepEqual(json.summary, {
    totalDownloads: 0,
    totalLikes: 0,
    totalRatingCount: 0,
    weightedRatingAverage: null,
    totalUnrepliedReviewCount: 0,
    hiddenUnrepliedReviewCount: 0,
    metricsAvailable: false,
    reviewStatsAvailable: false,
  });
});

test("handleSubmissionsMine separates visible totalUnrepliedReviewCount from hiddenUnrepliedReviewCount", async () => {
  resetMemoryMetricsForTest();
  resetMemoryReviewsForTest();

  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
  };
  const visiblePlugin = "com.acme.visible-unreplied";
  const hiddenPlugin = "com.acme.hidden-unreplied";

  const catalog = makeV2Catalog({
    plugins: [
      makeV2Plugin({
        id: visiblePlugin,
        slug: "visible-unreplied",
        name: "Visible Plugin",
        trust: "reviewed-third-party",
        releases: [makeV2Release({ version: "1.0.0" })],
      }),
      makeV2Plugin({
        id: hiddenPlugin,
        slug: "hidden-unreplied",
        name: "Hidden Plugin",
        trust: "reviewed-third-party",
        releases: [makeV2Release({ version: "1.0.0" })],
      }),
    ],
  });
  const ownership = {
    format: OWNERSHIP_FORMAT,
    schemaVersion: OWNERSHIP_SCHEMA_VERSION,
    claims: {
      [visiblePlugin]: {
        slug: "visible-unreplied",
        ownerGithubId: TEST_USER.githubId,
        ownerLogin: TEST_USER.login,
        repoId: TEST_REPO_ID,
        repository: TEST_REPO_URL,
        claimedAt: TEST_PUBLISHED_AT,
        hidden: false,
      },
      [hiddenPlugin]: {
        slug: "hidden-unreplied",
        ownerGithubId: TEST_USER.githubId,
        ownerLogin: TEST_USER.login,
        repoId: TEST_REPO_ID + 1,
        repository: "https://github.com/alice/hidden-unreplied",
        claimedAt: TEST_PUBLISHED_AT,
        hidden: true,
      },
    },
  };

  await upsertPluginReview({
    pluginId: visiblePlugin,
    authorKey: "u:github:601",
    authorGithubId: 601,
    authorLogin: "u601",
    rating: 5,
    body: "Visible pending",
    pluginVersion: "1.0.0",
    env,
  });
  await upsertPluginReview({
    pluginId: hiddenPlugin,
    authorKey: "u:github:602",
    authorGithubId: 602,
    authorLogin: "u602",
    rating: 4,
    body: "Hidden pending 1",
    pluginVersion: "1.0.0",
    env,
  });
  await upsertPluginReview({
    pluginId: hiddenPlugin,
    authorKey: "u:github:603",
    authorGithubId: 603,
    authorLogin: "u603",
    rating: 3,
    body: "Hidden pending 2",
    pluginVersion: "1.0.0",
    env,
  });

  const res = await handleSubmissionsMine(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/mine`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    }),
    { env, catalog, ownership },
  );
  assert.equal(res.status, 200);
  const json = await res.json();

  const visibleEntry = json.catalogedPlugins.find((p) => p.pluginId === visiblePlugin);
  const hiddenEntry = json.catalogedPlugins.find((p) => p.pluginId === hiddenPlugin);
  assert.equal(visibleEntry.hidden, false);
  assert.equal(visibleEntry.unrepliedReviewCount, 1);
  assert.equal(hiddenEntry.hidden, true);
  assert.equal(hiddenEntry.unrepliedReviewCount, 2);

  assert.equal(json.summary.totalUnrepliedReviewCount, 1);
  assert.equal(json.summary.hiddenUnrepliedReviewCount, 2);
  assert.equal(json.summary.reviewStatsAvailable, true);
});
