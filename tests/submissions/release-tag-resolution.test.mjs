import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { performance } from "node:perf_hooks";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import {
  ERROR_CODES,
  getEligibleRepositoryReleaseByTag,
  listEligibleRepositoryReleases,
} from "../../lib/submissions/github-client.mjs";
import {
  handleSubmissionsPreflight,
  handleSubmissionsReleases,
  handleSubmissionsSubmit,
} from "../../lib/submissions/http.mjs";
import { OWNERSHIP_FORMAT, OWNERSHIP_SCHEMA_VERSION } from "../../lib/submissions/ownership.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "release-tag-bench-secret-0123456789abcdef";
const TEST_REPO_OWNER = "acme";
const TEST_REPO_NAME = "turboism-mesh-helper";
const TEST_REPO_FULL_NAME = `${TEST_REPO_OWNER}/${TEST_REPO_NAME}`;
const TEST_REPO_ID = 551099;
const TEST_REPO_URL = `https://github.com/${TEST_REPO_FULL_NAME}`;
const TEST_USER = {
  githubId: 777099,
  login: "acme-maintainer",
  name: "Acme Maintainer",
  avatarUrl: "https://avatars.githubusercontent.com/u/777099",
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

  const thisClassIdx = addClass("com/acme/meshhelper/MeshHelperPlugin");
  const superClassIdx = addClass("java/lang/Object");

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

function buildValidTestJarBytes(version = "1.0.30") {
  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 3,
    id: "com.acme.mesh-helper",
    name: "Mesh Helper",
    version,
    description: "Inspect and refine mesh weights.",
    entrypoints: ["com.acme.meshhelper.MeshHelperPlugin"],
    turboismApi: "[0.67.0,)",
    authors: [{ name: "Acme Studio" }],
    license: "MIT",
    website: TEST_REPO_URL,
    resources: [],
    dependencies: [],
    permissions: [],
    environment: { requiresCubism: false, ui: "swing" },
    lifecycle: { hotReload: true },
    category: "modeling",
    tags: ["mesh", "helper"],
  };
  return makeZip([
    { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\n\r\n" },
    { name: "META-INF/turboism/plugin.json", data: JSON.stringify(descriptor, null, 2) },
    { name: "com/acme/meshhelper/MeshHelperPlugin.class", data: buildMinimalClassBytes() },
    { name: "META-INF/turboism/readme/README.md", data: "# Mesh Helper\n\nBenchmarked plugin.\n" },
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

function makeAnnotatedReleaseFixtures(count, jarByteLength) {
  const items = [];
  for (let i = 0; i < count; i += 1) {
    const versionNum = count - i;
    const tag = `v1.0.${versionNum}`;
    const assetName = `mesh-helper-1.0.${versionNum}.jar`;
    const tagObjectSha = `c${String(versionNum).padStart(39, "0")}`;
    const commitSha = `a${String(versionNum).padStart(39, "0")}`;
    items.push({
      tag,
      tagObjectSha,
      commitSha,
      release: {
        id: 1000 + versionNum,
        tag_name: tag,
        name: `Mesh Helper 1.0.${versionNum}`,
        html_url: `${TEST_REPO_URL}/releases/tag/${tag}`,
        target_commitish: "main",
        draft: false,
        prerelease: false,
        published_at: `2026-10-05T08:${String(versionNum).padStart(2, "0")}:00Z`,
        assets: [
          {
            id: 2000 + versionNum,
            name: assetName,
            size: jarByteLength,
            content_type: "application/java-archive",
            browser_download_url: `${TEST_REPO_URL}/releases/download/${tag}/${assetName}`,
          },
        ],
      },
    });
  }
  return items;
}

function createBenchmarkHarness({
  fixtures,
  jarBytes,
  latencyMs = 0,
  tagsResponseMode = "all",
  invalidTagShaSet = new Set(),
  unresolvableTags = new Set(),
}) {
  const byTag = new Map(fixtures.map((item) => [item.tag, item]));
  const tagObjToCommit = new Map(fixtures.map((item) => [item.tagObjectSha, item.commitSha]));

  const stats = {
    totalCalls: 0,
    releaseAndTagApiCalls: 0,
    listReleasesCalls: 0,
    releaseByTagCalls: 0,
    batchTagsCalls: 0,
    gitRefTagCalls: 0,
    gitTagObjectCalls: 0,
    inFlightTagResolutions: 0,
    peakTagResolutionConcurrency: 0,
    urls: [],
  };

  const sleep = (ms) =>
    ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

  const fetchImpl = async (url, init = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    stats.totalCalls += 1;
    stats.urls.push(`${method} ${url}`);

    const isGitRefTag = url.startsWith(
      `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/git/ref/tags/`,
    );
    const isGitTagObj = url.startsWith(
      `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/git/tags/`,
    );
    const isTagResolutionCall = isGitRefTag || isGitTagObj;

    if (isTagResolutionCall) {
      stats.inFlightTagResolutions += 1;
      if (stats.inFlightTagResolutions > stats.peakTagResolutionConcurrency) {
        stats.peakTagResolutionConcurrency = stats.inFlightTagResolutions;
      }
    }

    try {
      await sleep(latencyMs);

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

      if (url === `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/releases?per_page=30`) {
        stats.listReleasesCalls += 1;
        stats.releaseAndTagApiCalls += 1;
        return new Response(JSON.stringify(fixtures.map((item) => item.release)), { status: 200 });
      }

      if (url.startsWith(`https://api.github.com/repos/${TEST_REPO_FULL_NAME}/releases/tags/`)) {
        stats.releaseByTagCalls += 1;
        stats.releaseAndTagApiCalls += 1;
        const tag = decodeURIComponent(url.split("/releases/tags/")[1]);
        const entry = byTag.get(tag);
        if (!entry) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        return new Response(JSON.stringify(entry.release), { status: 200 });
      }

      if (url === `https://api.github.com/repos/${TEST_REPO_FULL_NAME}/tags?per_page=100`) {
        stats.batchTagsCalls += 1;
        stats.releaseAndTagApiCalls += 1;
        if (tagsResponseMode === "error") {
          return new Response(JSON.stringify({ message: "Internal Server Error" }), {
            status: 500,
          });
        }
        if (tagsResponseMode === "empty") {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        const subset = tagsResponseMode === "partial" ? fixtures.slice(0, 10) : fixtures;
        return new Response(
          JSON.stringify(
            subset.map((item) => ({
              name: item.tag,
              commit: {
                sha: invalidTagShaSet.has(item.tag) ? "not-a-40-char-sha" : item.commitSha,
              },
            })),
          ),
          { status: 200 },
        );
      }

      if (isGitRefTag) {
        stats.gitRefTagCalls += 1;
        stats.releaseAndTagApiCalls += 1;
        const tag = decodeURIComponent(url.split("/git/ref/tags/")[1]);
        if (unresolvableTags.has(tag)) {
          return new Response(JSON.stringify({ object: { type: "tree", sha: "f".repeat(40) } }), {
            status: 200,
          });
        }
        const entry = byTag.get(tag);
        if (!entry) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        return new Response(JSON.stringify({ object: { type: "tag", sha: entry.tagObjectSha } }), {
          status: 200,
        });
      }

      if (isGitTagObj) {
        stats.gitTagObjectCalls += 1;
        stats.releaseAndTagApiCalls += 1;
        const sha = decodeURIComponent(url.split("/git/tags/")[1]);
        const commitSha = tagObjToCommit.get(sha);
        if (!commitSha) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        return new Response(JSON.stringify({ object: { type: "commit", sha: commitSha } }), {
          status: 200,
        });
      }

      if (url.startsWith(`${TEST_REPO_URL}/releases/download/`)) {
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
        const body = JSON.parse(init.body);
        return new Response(JSON.stringify({ ref: body.ref }), { status: 201 });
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
        return new Response(JSON.stringify({ content: { path: url } }), { status: 201 });
      }
      if (
        url === "https://api.github.com/repos/turboism/turboism-plugin-directory/pulls" &&
        method === "POST"
      ) {
        return new Response(
          JSON.stringify({
            number: 42,
            html_url: "https://github.com/turboism/turboism-plugin-directory/pull/42",
          }),
          { status: 201 },
        );
      }
      if (
        url ===
          "https://api.github.com/repos/turboism/turboism-plugin-directory/issues/42/labels" &&
        method === "POST"
      ) {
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

      throw new Error(`Unhandled fetch ${method} ${url}`);
    } finally {
      if (isTagResolutionCall) {
        stats.inFlightTagResolutions -= 1;
      }
    }
  };

  return { fetchImpl, stats };
}

test("listEligibleRepositoryReleases resolves 30 releases in 2 GitHub API calls preserving order and sourceRevision", async () => {
  const jarBytes = buildValidTestJarBytes();
  const fixtures = makeAnnotatedReleaseFixtures(30, jarBytes.byteLength);
  const { fetchImpl, stats } = createBenchmarkHarness({
    fixtures,
    jarBytes,
    latencyMs: 20,
    tagsResponseMode: "all",
  });

  const startedAt = performance.now();
  const releases = await listEligibleRepositoryReleases({
    owner: TEST_REPO_OWNER,
    repo: TEST_REPO_NAME,
    fetchImpl,
  });
  const elapsedMs = performance.now() - startedAt;

  assert.equal(releases.length, 30);
  assert.equal(stats.releaseAndTagApiCalls, 2);
  assert.equal(stats.listReleasesCalls, 1);
  assert.equal(stats.batchTagsCalls, 1);
  assert.equal(stats.gitRefTagCalls, 0);
  assert.equal(stats.gitTagObjectCalls, 0);
  assert.ok(
    elapsedMs < 300,
    `Expected batch listing to finish quickly (~40ms), took ${elapsedMs.toFixed(1)}ms`,
  );

  for (let i = 0; i < fixtures.length; i += 1) {
    assert.equal(releases[i].tagName, fixtures[i].tag);
    assert.equal(releases[i].sourceRevision, fixtures[i].commitSha);
    assert.equal(releases[i].assets.length, 1);
  }
});

test("listEligibleRepositoryReleases ignores /tags result when no releases are eligible", async () => {
  const calledUrls = [];
  const releases = await listEligibleRepositoryReleases({
    owner: TEST_REPO_OWNER,
    repo: TEST_REPO_NAME,
    fetchImpl: async (url) => {
      calledUrls.push(url);
      if (url.endsWith("/tags?per_page=100")) {
        return new Response(JSON.stringify({ message: "Internal Server Error" }), { status: 500 });
      }
      return new Response(
        JSON.stringify([
          {
            id: 1,
            tag_name: "v0.1.0",
            draft: true,
            published_at: "2026-10-05T08:00:00Z",
            assets: [],
          },
          {
            id: 2,
            tag_name: "v0.2.0",
            draft: false,
            published_at: "2026-10-05T08:00:00Z",
            assets: [
              {
                id: 10,
                name: "readme.txt",
                size: 12,
                browser_download_url: "https://github.com/a/b/releases/download/v0.2.0/readme.txt",
              },
            ],
          },
        ]),
        { status: 200 },
      );
    },
  });

  assert.deepEqual(releases, []);
  assert.equal(calledUrls.length, 2);
  assert.ok(calledUrls.some((url) => url.endsWith("/releases?per_page=30")));
  assert.ok(calledUrls.some((url) => url.endsWith("/tags?per_page=100")));
});

test("listEligibleRepositoryReleases falls back to bounded parallel tag resolution (concurrency <= 6) when tags are unmatched or invalid", async () => {
  const jarBytes = buildValidTestJarBytes();
  const fixtures = makeAnnotatedReleaseFixtures(30, jarBytes.byteLength);

  // Case 1: 30 unmatched tags (empty /tags response) with 20ms latency.
  const unmatchedHarness = createBenchmarkHarness({
    fixtures,
    jarBytes,
    latencyMs: 20,
    tagsResponseMode: "empty",
  });
  const t0 = performance.now();
  const unmatchedReleases = await listEligibleRepositoryReleases({
    owner: TEST_REPO_OWNER,
    repo: TEST_REPO_NAME,
    fetchImpl: unmatchedHarness.fetchImpl,
  });
  const unmatchedElapsedMs = performance.now() - t0;

  assert.equal(unmatchedReleases.length, 30);
  assert.equal(unmatchedHarness.stats.listReleasesCalls, 1);
  assert.equal(unmatchedHarness.stats.batchTagsCalls, 1);
  assert.equal(unmatchedHarness.stats.gitRefTagCalls, 30);
  assert.equal(unmatchedHarness.stats.gitTagObjectCalls, 30);
  assert.ok(
    unmatchedHarness.stats.peakTagResolutionConcurrency > 1,
    `Expected parallel fallback resolution, observed peak concurrency=${unmatchedHarness.stats.peakTagResolutionConcurrency}`,
  );
  assert.ok(
    unmatchedHarness.stats.peakTagResolutionConcurrency <= 6,
    `Expected bounded concurrency <= 6, observed peak concurrency=${unmatchedHarness.stats.peakTagResolutionConcurrency}`,
  );
  assert.ok(
    unmatchedElapsedMs < 700,
    `Expected bounded parallel fallback (~240ms) to beat sequential (~1220ms), took ${unmatchedElapsedMs.toFixed(1)}ms`,
  );
  for (let i = 0; i < fixtures.length; i += 1) {
    assert.equal(unmatchedReleases[i].tagName, fixtures[i].tag);
    assert.equal(unmatchedReleases[i].sourceRevision, fixtures[i].commitSha);
  }

  // Case 2: Partial /tags match plus an invalid SHA entry in /tags.
  const partialHarness = createBenchmarkHarness({
    fixtures,
    jarBytes,
    latencyMs: 5,
    tagsResponseMode: "partial",
    invalidTagShaSet: new Set([fixtures[0].tag]),
  });
  const partialReleases = await listEligibleRepositoryReleases({
    owner: TEST_REPO_OWNER,
    repo: TEST_REPO_NAME,
    fetchImpl: partialHarness.fetchImpl,
  });
  assert.equal(partialReleases.length, 30);
  // 10 returned in /tags, 1 had invalid SHA -> 21 tags must fall back.
  assert.equal(partialHarness.stats.gitRefTagCalls, 21);
  assert.equal(partialHarness.stats.gitTagObjectCalls, 21);
  assert.equal(partialReleases[0].sourceRevision, fixtures[0].commitSha);

  // Case 3: /tags returns HTTP 500 -> falls back cleanly instead of failing.
  const errorHarness = createBenchmarkHarness({
    fixtures: fixtures.slice(0, 8),
    jarBytes,
    latencyMs: 5,
    tagsResponseMode: "error",
  });
  const recoveredReleases = await listEligibleRepositoryReleases({
    owner: TEST_REPO_OWNER,
    repo: TEST_REPO_NAME,
    fetchImpl: errorHarness.fetchImpl,
  });
  assert.equal(recoveredReleases.length, 8);
  assert.equal(errorHarness.stats.gitRefTagCalls, 8);
  assert.ok(errorHarness.stats.peakTagResolutionConcurrency <= 6);
});

test("listEligibleRepositoryReleases fails with TAG_RESOLUTION_FAILED when a fallback tag cannot resolve", async () => {
  const jarBytes = buildValidTestJarBytes();
  const fixtures = makeAnnotatedReleaseFixtures(12, jarBytes.byteLength);
  const { fetchImpl } = createBenchmarkHarness({
    fixtures,
    jarBytes,
    latencyMs: 2,
    tagsResponseMode: "empty",
    unresolvableTags: new Set([fixtures[5].tag]),
  });

  await assert.rejects(
    () =>
      listEligibleRepositoryReleases({
        owner: TEST_REPO_OWNER,
        repo: TEST_REPO_NAME,
        fetchImpl,
      }),
    (error) => error.code === ERROR_CODES.TAG_RESOLUTION_FAILED,
  );
});

test("getEligibleRepositoryReleaseByTag handles 404, ineligible releases, non-404 errors, and single-tag resolution", async () => {
  const jarBytes = buildValidTestJarBytes();
  const fixtures = makeAnnotatedReleaseFixtures(3, jarBytes.byteLength);

  // Valid tag
  const okHarness = createBenchmarkHarness({ fixtures, jarBytes, latencyMs: 0 });
  const found = await getEligibleRepositoryReleaseByTag({
    owner: TEST_REPO_OWNER,
    repo: TEST_REPO_NAME,
    tagName: fixtures[0].tag,
    fetchImpl: okHarness.fetchImpl,
  });
  assert.ok(found);
  assert.equal(found.tagName, fixtures[0].tag);
  assert.equal(found.sourceRevision, fixtures[0].commitSha);
  assert.equal(okHarness.stats.releaseByTagCalls, 1);
  assert.equal(okHarness.stats.gitRefTagCalls, 1);
  assert.equal(okHarness.stats.gitTagObjectCalls, 1);
  assert.equal(okHarness.stats.listReleasesCalls, 0);
  assert.equal(okHarness.stats.batchTagsCalls, 0);

  // Missing tag -> 404 -> null
  const missing = await getEligibleRepositoryReleaseByTag({
    owner: TEST_REPO_OWNER,
    repo: TEST_REPO_NAME,
    tagName: "v9.9.9",
    fetchImpl: okHarness.fetchImpl,
  });
  assert.equal(missing, null);

  // Draft release -> null even when concurrent resolveReleaseTagCommitSha fails
  let tagResolutionAttempted = false;
  const draftResult = await getEligibleRepositoryReleaseByTag({
    owner: TEST_REPO_OWNER,
    repo: TEST_REPO_NAME,
    tagName: "v1.0.0-draft",
    fetchImpl: async (url) => {
      if (url.includes("/git/ref/tags/")) {
        tagResolutionAttempted = true;
        return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      }
      return new Response(
        JSON.stringify({ ...fixtures[0].release, tag_name: "v1.0.0-draft", draft: true }),
        { status: 200 },
      );
    },
  });
  assert.equal(draftResult, null);
  assert.equal(tagResolutionAttempted, true);

  // Non-404 GitHub API error -> rethrown
  await assert.rejects(
    () =>
      getEligibleRepositoryReleaseByTag({
        owner: TEST_REPO_OWNER,
        repo: TEST_REPO_NAME,
        tagName: "v1.0.0",
        fetchImpl: async () =>
          new Response(JSON.stringify({ message: "Server Error" }), { status: 502 }),
      }),
    (error) => error.code === ERROR_CODES.GITHUB_API_ERROR && error.status === 502,
  );
});

test("HTTP releases, preflight, and submit endpoints meet GitHub API call budgets and return 404 on missing tag", async () => {
  const { privateKey } = makeRsaKeyPair();
  const jarBytes = buildValidTestJarBytes("1.0.30");
  const fixtures = makeAnnotatedReleaseFixtures(30, jarBytes.byteLength);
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
  const catalog = makeBaseCatalog();
  const ownership = makeBaseOwnership();

  // 1. GET /api/submissions/releases (30 releases, 20ms latency -> 2 release/tag GitHub API calls)
  const releasesHarness = createBenchmarkHarness({
    fixtures,
    jarBytes,
    latencyMs: 20,
    tagsResponseMode: "all",
  });
  const tReleases = performance.now();
  const releasesRes = await handleSubmissionsReleases(
    new Request(
      `${PUBLIC_ORIGIN}/plugins/api/submissions/releases?repo=${encodeURIComponent(TEST_REPO_FULL_NAME)}`,
      {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      },
    ),
    { env, fetchImpl: releasesHarness.fetchImpl, catalog, ownership },
  );
  const releasesElapsedMs = performance.now() - tReleases;
  assert.equal(releasesRes.status, 200);
  const releasesJson = await releasesRes.json();
  assert.equal(releasesJson.releases.length, 30);
  assert.equal(releasesJson.releases[0].sourceRevision, fixtures[0].commitSha);
  assert.ok(
    releasesHarness.stats.releaseAndTagApiCalls <= 2,
    `Expected <= 2 release/tag API calls, got ${releasesHarness.stats.releaseAndTagApiCalls}`,
  );
  assert.ok(
    releasesElapsedMs < 350,
    `Expected fast releases listing, took ${releasesElapsedMs.toFixed(1)}ms`,
  );

  // 2. POST /api/submissions/preflight (30 releases in repo, 20ms latency -> <= 3 release/tag GitHub API calls)
  const preflightHarness = createBenchmarkHarness({
    fixtures,
    jarBytes,
    latencyMs: 20,
    tagsResponseMode: "all",
  });
  const tPreflight = performance.now();
  const preflightRes = await handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ repository: TEST_REPO_FULL_NAME, tag: "v1.0.30" }),
    }),
    { env, fetchImpl: preflightHarness.fetchImpl, catalog, ownership },
  );
  const preflightElapsedMs = performance.now() - tPreflight;
  assert.equal(preflightRes.status, 200);
  const preflightJson = await preflightRes.json();
  assert.equal(preflightJson.ok, true);
  assert.equal(preflightJson.manifest.release.sourceRevision, fixtures[0].commitSha);
  assert.equal(preflightHarness.stats.listReleasesCalls, 0);
  assert.equal(preflightHarness.stats.batchTagsCalls, 0);
  assert.equal(preflightHarness.stats.releaseByTagCalls, 1);
  assert.equal(preflightHarness.stats.gitRefTagCalls, 1);
  assert.ok(
    preflightHarness.stats.releaseAndTagApiCalls <= 3,
    `Expected <= 3 release/tag API calls, got ${preflightHarness.stats.releaseAndTagApiCalls}`,
  );
  assert.ok(
    preflightElapsedMs < 400,
    `Expected fast preflight, took ${preflightElapsedMs.toFixed(1)}ms`,
  );

  // 3. POST /api/submissions/submit (30 releases in repo, 20ms latency -> <= 3 release/tag GitHub API calls)
  const submitHarness = createBenchmarkHarness({
    fixtures,
    jarBytes,
    latencyMs: 20,
    tagsResponseMode: "all",
  });
  const tSubmit = performance.now();
  const submitRes = await handleSubmissionsSubmit(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/submit`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ repository: TEST_REPO_FULL_NAME, tag: "v1.0.30" }),
    }),
    { env, fetchImpl: submitHarness.fetchImpl, catalog, ownership },
  );
  const submitElapsedMs = performance.now() - tSubmit;
  assert.equal(submitRes.status, 201);
  assert.equal(submitHarness.stats.listReleasesCalls, 0);
  assert.equal(submitHarness.stats.batchTagsCalls, 0);
  assert.equal(submitHarness.stats.releaseByTagCalls, 1);
  assert.equal(submitHarness.stats.gitRefTagCalls, 1);
  assert.ok(
    submitHarness.stats.releaseAndTagApiCalls <= 3,
    `Expected <= 3 release/tag API calls, got ${submitHarness.stats.releaseAndTagApiCalls}`,
  );
  assert.ok(submitElapsedMs < 700, `Expected fast submit, took ${submitElapsedMs.toFixed(1)}ms`);

  // 4. Missing tag on preflight returns HTTP 404 release_not_found
  const notFoundHarness = createBenchmarkHarness({ fixtures, jarBytes, latencyMs: 0 });
  const notFoundRes = await handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ repository: TEST_REPO_FULL_NAME, tag: "v9.9.9" }),
    }),
    { env, fetchImpl: notFoundHarness.fetchImpl, catalog, ownership },
  );
  assert.equal(notFoundRes.status, 404);
  const notFoundJson = await notFoundRes.json();
  assert.equal(notFoundJson.error.code, "release_not_found");
  assert.equal(notFoundHarness.stats.releaseByTagCalls, 1);
  assert.equal(notFoundHarness.stats.gitRefTagCalls, 1);
  assert.equal(notFoundHarness.stats.gitTagObjectCalls, 0);
});
