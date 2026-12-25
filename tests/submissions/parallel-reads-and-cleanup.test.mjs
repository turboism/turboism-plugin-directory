import test from "node:test";
import assert from "node:assert/strict";
import { makeZip } from "../catalog-v2/fixtures.mjs";
import { SESSION_COOKIE_NAME, sealSession } from "../../lib/auth/session.mjs";
import {
  ERROR_CODES,
  createOrUpdateSubmissionPr,
  getEligibleRepositoryReleaseByTag,
  listEligibleRepositoryReleases,
  verifyRemoteRepositoryPublisher,
} from "../../lib/submissions/github-client.mjs";
import {
  handleSubmissionsPreflight,
  handleSubmissionsReleases,
  handleSubmissionsSubmit,
} from "../../lib/submissions/http.mjs";
import { OWNERSHIP_FORMAT, OWNERSHIP_SCHEMA_VERSION } from "../../lib/submissions/ownership.mjs";
import { runSubmissionPreflight } from "../../lib/submissions/preflight.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "parallel-reads-secret-0123456789abcdef";
const TEST_USER = {
  githubId: 888001,
  login: "alice-dev",
  name: "Alice Dev",
  avatarUrl: "https://avatars.githubusercontent.com/u/888001",
};
const COMMIT_SHA = "a".repeat(40);
const BASE_SHA = "d".repeat(40);

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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
  const thisClassIdx = addClass("com/acme/parallel/ParallelPlugin");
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

function buildTestJarBytes(version = "1.0.0") {
  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 3,
    id: "com.acme.parallel-plugin",
    name: "Parallel Plugin",
    version,
    description: "Tests concurrent read orchestration and post-response cleanup.",
    entrypoints: ["com.acme.parallel.ParallelPlugin"],
    turboismApi: "[0.67.0,)",
    authors: [{ name: "Alice Dev" }],
    license: "MIT",
    website: "https://github.com/acme-org/parallel-plugin",
    resources: [],
    dependencies: [],
    permissions: [],
    environment: { requiresCubism: false, ui: "swing" },
    lifecycle: { hotReload: true },
    category: "modeling",
    tags: ["parallel"],
  };
  return makeZip([
    { name: "META-INF/MANIFEST.MF", data: "Manifest-Version: 1.0\r\n\r\n" },
    { name: "META-INF/turboism/plugin.json", data: JSON.stringify(descriptor) },
    { name: "com/acme/parallel/ParallelPlugin.class", data: buildMinimalClassBytes() },
    { name: "META-INF/turboism/readme/README.md", data: "# Parallel Plugin\n" },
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

function makeEligibleRelease(tag = "v1.0.0", jarSize = 1024) {
  return {
    id: 501,
    tag_name: tag,
    name: `Release ${tag}`,
    html_url: `https://github.com/acme-org/parallel-plugin/releases/tag/${tag}`,
    draft: false,
    prerelease: false,
    published_at: "2026-10-05T08:00:00Z",
    assets: [
      {
        id: 601,
        name: `parallel-plugin-${tag.replace(/^v/, "")}.jar`,
        size: jarSize,
        content_type: "application/java-archive",
        browser_download_url: `https://github.com/acme-org/parallel-plugin/releases/download/${tag}/parallel-plugin-${tag.replace(/^v/, "")}.jar`,
      },
    ],
  };
}

function makeManifestForPr(jarBytes) {
  const preflight = runSubmissionPreflight({
    jarPathOrBytes: jarBytes,
    slug: "parallel-plugin",
    assetFileName: "parallel-plugin-1.0.0.jar",
    artifactUrl:
      "https://github.com/acme-org/parallel-plugin/releases/download/v1.0.0/parallel-plugin-1.0.0.jar",
    releaseUrl: "https://github.com/acme-org/parallel-plugin/releases/tag/v1.0.0",
    publishedAt: "2026-10-05T08:00:00Z",
    sourceRevision: COMMIT_SHA,
    submitter: { ...TEST_USER, verificationReason: "repo_owner" },
    repository: {
      id: 77701,
      fullName: "acme-org/parallel-plugin",
      url: "https://github.com/acme-org/parallel-plugin",
      defaultBranch: "main",
      releaseTag: "v1.0.0",
    },
    catalog: makeBaseCatalog(),
    ownership: makeBaseOwnership(),
  });
  assert.equal(preflight.ok, true);
  return preflight.manifest;
}

test("listEligibleRepositoryReleases dispatches /releases and /tags in the same event-loop batch", async () => {
  const releasesGate = createDeferred();
  const tagsGate = createDeferred();
  const started = [];

  const resultPromise = listEligibleRepositoryReleases({
    owner: "acme-org",
    repo: "parallel-plugin",
    fetchImpl: async (url) => {
      started.push(url);
      if (url.includes("/releases?per_page=")) {
        await releasesGate.promise;
        return new Response(JSON.stringify([makeEligibleRelease("v1.0.0")]), { status: 200 });
      }
      if (url.includes("/tags?per_page=")) {
        await tagsGate.promise;
        return new Response(JSON.stringify([{ name: "v1.0.0", commit: { sha: COMMIT_SHA } }]), {
          status: 200,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  // Both requests must be dispatched before either response resolves.
  await Promise.resolve();
  assert.equal(started.length, 2);
  assert.ok(started.some((u) => u.includes("/releases?per_page=")));
  assert.ok(started.some((u) => u.includes("/tags?per_page=")));

  releasesGate.resolve();
  tagsGate.resolve();
  const releases = await resultPromise;
  assert.equal(releases.length, 1);
  assert.equal(releases[0].tagName, "v1.0.0");
  assert.equal(releases[0].sourceRevision, COMMIT_SHA);
});

test("getEligibleRepositoryReleaseByTag dispatches release and tag SHA lookup concurrently and swallows tag errors on 404", async () => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);

  try {
    // 1. Concurrent dispatch on happy path
    const releaseGate = createDeferred();
    const refGate = createDeferred();
    const started = [];

    const okPromise = getEligibleRepositoryReleaseByTag({
      owner: "acme-org",
      repo: "parallel-plugin",
      tagName: "v1.0.0",
      fetchImpl: async (url) => {
        started.push(url);
        if (url.includes("/releases/tags/v1.0.0")) {
          await releaseGate.promise;
          return new Response(JSON.stringify(makeEligibleRelease("v1.0.0")), { status: 200 });
        }
        if (url.includes("/git/ref/tags/v1.0.0")) {
          await refGate.promise;
          return new Response(JSON.stringify({ object: { type: "commit", sha: COMMIT_SHA } }), {
            status: 200,
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    await Promise.resolve();
    assert.equal(started.length, 2);
    assert.ok(started.some((u) => u.includes("/releases/tags/v1.0.0")));
    assert.ok(started.some((u) => u.includes("/git/ref/tags/v1.0.0")));

    releaseGate.resolve();
    refGate.resolve();
    const found = await okPromise;
    assert.ok(found);
    assert.equal(found.sourceRevision, COMMIT_SHA);

    // 2. Release 404 returns null and swallows concurrent tag-resolution 500 without unhandledRejection
    const missing = await getEligibleRepositoryReleaseByTag({
      owner: "acme-org",
      repo: "parallel-plugin",
      tagName: "v9.9.9",
      fetchImpl: async (url) => {
        if (url.includes("/releases/tags/v9.9.9")) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        if (url.includes("/git/ref/tags/v9.9.9")) {
          return new Response(JSON.stringify({ message: "Server Error" }), { status: 500 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });
    assert.equal(missing, null);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(unhandled.length, 0);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("verifyRemoteRepositoryPublisher dispatches org public_members and publishers manifest concurrently", async () => {
  const memberGate = createDeferred();
  const manifestGate = createDeferred();
  const secondStageUrls = [];

  const verificationPromise = verifyRemoteRepositoryPublisher({
    owner: "acme-org",
    repo: "parallel-plugin",
    submitter: TEST_USER,
    fetchImpl: async (url) => {
      if (url === "https://api.github.com/repos/acme-org/parallel-plugin") {
        return new Response(
          JSON.stringify({
            id: 77701,
            full_name: "acme-org/parallel-plugin",
            default_branch: "main",
            private: false,
            archived: false,
            disabled: false,
            owner: { id: 9001, login: "acme-org", type: "Organization" },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/orgs/acme-org/public_members/alice-dev")) {
        secondStageUrls.push("public_members");
        await memberGate.promise;
        return new Response(null, { status: 404 });
      }
      if (url.includes("/contents/.github/turboism-publishers.json")) {
        secondStageUrls.push("publishers_manifest");
        await manifestGate.promise;
        return new Response(JSON.stringify({ publishers: ["alice-dev"] }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  // Wait for /repos to settle and second-stage requests to launch concurrently
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(secondStageUrls.length, 2);
  assert.ok(secondStageUrls.includes("public_members"));
  assert.ok(secondStageUrls.includes("publishers_manifest"));

  memberGate.resolve();
  manifestGate.resolve();
  const result = await verificationPromise;
  assert.equal(result.ok, true);
  assert.equal(result.reason, "publishers_manifest");

  // When public_members returns 204, manifest errors are ignored and org_public_member succeeds
  const orgMemberResult = await verifyRemoteRepositoryPublisher({
    owner: "acme-org",
    repo: "parallel-plugin",
    submitter: TEST_USER,
    fetchImpl: async (url) => {
      if (url === "https://api.github.com/repos/acme-org/parallel-plugin") {
        return new Response(
          JSON.stringify({
            id: 77701,
            full_name: "acme-org/parallel-plugin",
            default_branch: "main",
            private: false,
            archived: false,
            disabled: false,
            owner: { id: 9001, login: "acme-org", type: "Organization" },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/orgs/acme-org/public_members/alice-dev")) {
        return new Response(null, { status: 204 });
      }
      if (url.includes("/contents/.github/turboism-publishers.json")) {
        throw new Error("Transient manifest failure");
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  assert.equal(orgMemberResult.ok, true);
  assert.equal(orgMemberResult.reason, "org_public_member");
});

test("handleSubmissionsReleases and handleSubmissionsPreflight overlap verification with release reads and never leak release data on 403", async () => {
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
    AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
  };
  const catalog = makeBaseCatalog();
  const ownership = makeBaseOwnership();

  // 1. Releases endpoint: unauthorized submitter -> 403 with zero release data leaked, even though /releases ran concurrently
  const releasesWave = [];
  const repoGate1 = createDeferred();
  const relGate1 = createDeferred();
  const unauthorizedReleasesPromise = handleSubmissionsReleases(
    new Request(
      `${PUBLIC_ORIGIN}/plugins/api/submissions/releases?repo=other-user%2Fsecret-plugin`,
      {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
      },
    ),
    {
      env,
      catalog,
      ownership,
      fetchImpl: async (url) => {
        releasesWave.push(url);
        if (url === "https://api.github.com/repos/other-user/secret-plugin") {
          await repoGate1.promise;
          return new Response(
            JSON.stringify({
              id: 9991,
              full_name: "other-user/secret-plugin",
              default_branch: "main",
              private: false,
              archived: false,
              disabled: false,
              owner: { id: 12345, login: "other-user", type: "User" },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/contents/.github/turboism-publishers.json")) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        if (url.includes("/releases?per_page=")) {
          await relGate1.promise;
          return new Response(JSON.stringify([makeEligibleRelease("v1.0.0")]), { status: 200 });
        }
        if (url.includes("/tags?per_page=")) {
          return new Response(JSON.stringify([{ name: "v1.0.0", commit: { sha: COMMIT_SHA } }]), {
            status: 200,
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    },
  );

  await Promise.resolve();
  assert.ok(
    releasesWave.some((u) => u === "https://api.github.com/repos/other-user/secret-plugin"),
  );
  assert.ok(releasesWave.some((u) => u.includes("/releases?per_page=")));
  assert.ok(releasesWave.some((u) => u.includes("/tags?per_page=")));

  repoGate1.resolve();
  relGate1.resolve();
  const releasesRes = await unauthorizedReleasesPromise;
  assert.equal(releasesRes.status, 403);
  const releasesBodyText = await releasesRes.text();
  const releasesJson = JSON.parse(releasesBodyText);
  assert.equal(releasesJson.error.code, "publisher_verification_failed");
  assert.equal("releases" in releasesJson, false);
  assert.equal(releasesBodyText.includes("parallel-plugin-1.0.0.jar"), false);

  // 2. Preflight endpoint: unauthorized submitter -> 403 with zero release data leaked, and repo + release + tag SHA overlap
  const preflightWave = [];
  const repoGate2 = createDeferred();
  const releaseByTagGate = createDeferred();
  const tagRefGate = createDeferred();
  const unauthorizedPreflightPromise = handleSubmissionsPreflight(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/preflight`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ repository: "other-user/secret-plugin", tag: "v1.0.0" }),
    }),
    {
      env,
      catalog,
      ownership,
      fetchImpl: async (url) => {
        preflightWave.push(url);
        if (url === "https://api.github.com/repos/other-user/secret-plugin") {
          await repoGate2.promise;
          return new Response(
            JSON.stringify({
              id: 9991,
              full_name: "other-user/secret-plugin",
              default_branch: "main",
              private: true,
              archived: false,
              disabled: false,
              owner: { id: TEST_USER.githubId, login: TEST_USER.login, type: "User" },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/releases/tags/v1.0.0")) {
          await releaseByTagGate.promise;
          return new Response(JSON.stringify(makeEligibleRelease("v1.0.0")), { status: 200 });
        }
        if (url.includes("/git/ref/tags/v1.0.0")) {
          await tagRefGate.promise;
          return new Response(JSON.stringify({ object: { type: "commit", sha: COMMIT_SHA } }), {
            status: 200,
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    },
  );

  for (let i = 0; i < 20 && preflightWave.length < 3; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.ok(
    preflightWave.some((u) => u === "https://api.github.com/repos/other-user/secret-plugin"),
  );
  assert.ok(preflightWave.some((u) => u.includes("/releases/tags/v1.0.0")));
  assert.ok(preflightWave.some((u) => u.includes("/git/ref/tags/v1.0.0")));

  repoGate2.resolve();
  releaseByTagGate.resolve();
  tagRefGate.resolve();
  const preflightRes = await unauthorizedPreflightPromise;
  assert.equal(preflightRes.status, 403);
  const preflightBodyText = await preflightRes.text();
  const preflightJson = JSON.parse(preflightBodyText);
  assert.equal(preflightJson.error.code, "publisher_verification_failed");
  assert.equal(preflightBodyText.includes("parallel-plugin-1.0.0.jar"), false);
});

test("createOrUpdateSubmissionPr skips redundant GET /contents on new branch, parallelizes labels+merge, and defers DELETE via scheduleAfter", async () => {
  const jarBytes = buildTestJarBytes("1.0.0");
  const manifest = makeManifestForPr(jarBytes);

  const getContentsCalls = [];
  const labelMergeWave = [];
  const labelGate = createDeferred();
  const mergeGate = createDeferred();
  const deleteGate = createDeferred();
  let deleteStarted = false;
  let deleteFinished = false;
  const scheduledTasks = [];

  const prPromise = createOrUpdateSubmissionPr({
    manifest,
    installationToken: "ghs_test_token",
    precheckContext: {
      existingPr: null,
      baseSha: BASE_SHA,
      slugCollisionVerified: true,
      rateLimitChecked: true,
    },
    scheduleAfter: (task) => {
      scheduledTasks.push(task);
    },
    fetchImpl: async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      if (method === "GET" && url.includes("/git/ref/heads/submission/")) {
        return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      }
      if (method === "POST" && url.endsWith("/git/refs")) {
        return new Response(
          JSON.stringify({ ref: "refs/heads/submission/parallel-plugin-v1.0.0" }),
          {
            status: 201,
          },
        );
      }
      if (method === "GET" && url.includes("/contents/catalog/v2/submissions/")) {
        getContentsCalls.push(url);
        return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      }
      if (method === "PUT" && url.includes("/contents/catalog/v2/submissions/")) {
        const body = JSON.parse(init.body);
        assert.equal("sha" in body, false);
        return new Response(JSON.stringify({ content: { path: url } }), { status: 201 });
      }
      if (method === "POST" && url.endsWith("/pulls")) {
        return new Response(
          JSON.stringify({
            number: 77,
            html_url: "https://github.com/turboism/turboism-plugin-directory/pull/77",
          }),
          { status: 201 },
        );
      }
      if (method === "POST" && url.endsWith("/issues/77/labels")) {
        labelMergeWave.push("labels");
        await labelGate.promise;
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (method === "PUT" && url.endsWith("/pulls/77/merge")) {
        labelMergeWave.push("merge");
        await mergeGate.promise;
        return new Response(JSON.stringify({ sha: COMMIT_SHA, merged: true }), { status: 200 });
      }
      if (method === "DELETE" && url.includes("/git/refs/heads/submission/")) {
        deleteStarted = true;
        await deleteGate.promise;
        deleteFinished = true;
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch ${method} ${url}`);
    },
  });

  // Wait until POST /issues/77/labels and PUT /pulls/77/merge are both in flight
  for (let i = 0; i < 20 && labelMergeWave.length < 2; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.deepEqual(labelMergeWave.sort(), ["labels", "merge"]);

  labelGate.resolve();
  mergeGate.resolve();

  const result = await prPromise;
  assert.equal(result.ok, true);
  assert.equal(result.action, "merged");
  assert.equal(result.autoMerged, true);
  assert.equal(result.labelsApplied, true);
  assert.equal(result.prNumber, 77);

  // No redundant GET /contents on newly created branch
  assert.equal(getContentsCalls.length, 0);

  // Branch deletion was deferred to scheduleAfter and did not block response
  assert.equal(scheduledTasks.length, 1);
  assert.equal(deleteStarted, false);
  assert.equal(deleteFinished, false);

  // Execute scheduled post-response cleanup task
  const cleanupPromise = scheduledTasks[0]();
  await Promise.resolve();
  assert.equal(deleteStarted, true);
  assert.equal(deleteFinished, false);
  deleteGate.resolve();
  await cleanupPromise;
  assert.equal(deleteFinished, true);
});

test("createOrUpdateSubmissionPr retains GET /contents SHA and SLUG_COLLISION checks on existing branches and does not await DELETE without scheduleAfter", async () => {
  const jarBytes = buildTestJarBytes("1.0.0");
  const manifest = makeManifestForPr(jarBytes);

  // 1. Existing branch owned by another author -> SLUG_COLLISION
  await assert.rejects(
    () =>
      createOrUpdateSubmissionPr({
        manifest,
        installationToken: "ghs_test_token",
        precheckContext: {
          existingPr: { number: 88 },
          baseSha: BASE_SHA,
          slugCollisionVerified: true,
          rateLimitChecked: true,
        },
        fetchImpl: async (url, init = {}) => {
          const method = (init.method ?? "GET").toUpperCase();
          if (method === "GET" && url.includes("/git/ref/heads/submission/")) {
            return new Response(JSON.stringify({ object: { sha: BASE_SHA } }), { status: 200 });
          }
          if (method === "GET" && url.includes("/contents/catalog/v2/submissions/")) {
            const otherManifest = { submitter: { githubId: 999999 } };
            return new Response(
              JSON.stringify({
                sha: "existing-file-sha-1",
                content: Buffer.from(JSON.stringify(otherManifest), "utf8").toString("base64"),
              }),
              { status: 200 },
            );
          }
          throw new Error(`Unexpected fetch ${method} ${url}`);
        },
      }),
    (err) => err?.code === ERROR_CODES.SLUG_COLLISION,
  );

  // 2. Existing branch owned by same author -> passes existingFileSha to PUT /contents and returns before DELETE settles
  let putBody = null;
  const deleteGate = createDeferred();
  let deleteStarted = false;
  let deleteFinished = false;

  const updateResult = await createOrUpdateSubmissionPr({
    manifest,
    installationToken: "ghs_test_token",
    precheckContext: {
      existingPr: { number: 88 },
      baseSha: BASE_SHA,
      slugCollisionVerified: true,
      rateLimitChecked: true,
    },
    fetchImpl: async (url, init = {}) => {
      const method = (init.method ?? "GET").toUpperCase();
      if (method === "GET" && url.includes("/git/ref/heads/submission/")) {
        return new Response(JSON.stringify({ object: { sha: BASE_SHA } }), { status: 200 });
      }
      if (method === "GET" && url.includes("/contents/catalog/v2/submissions/")) {
        const sameManifest = { submitter: { githubId: TEST_USER.githubId } };
        return new Response(
          JSON.stringify({
            sha: "existing-file-sha-2",
            content: Buffer.from(JSON.stringify(sameManifest), "utf8").toString("base64"),
          }),
          { status: 200 },
        );
      }
      if (method === "PUT" && url.includes("/contents/catalog/v2/submissions/")) {
        putBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ content: { path: url } }), { status: 200 });
      }
      if (method === "PATCH" && url.endsWith("/pulls/88")) {
        return new Response(
          JSON.stringify({
            number: 88,
            html_url: "https://github.com/turboism/turboism-plugin-directory/pull/88",
          }),
          { status: 200 },
        );
      }
      if (method === "POST" && url.endsWith("/issues/88/labels")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (method === "PUT" && url.endsWith("/pulls/88/merge")) {
        return new Response(JSON.stringify({ sha: COMMIT_SHA, merged: true }), { status: 200 });
      }
      if (method === "DELETE" && url.includes("/git/refs/heads/submission/")) {
        deleteStarted = true;
        await deleteGate.promise;
        deleteFinished = true;
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch ${method} ${url}`);
    },
  });

  assert.equal(updateResult.ok, true);
  assert.equal(updateResult.autoMerged, true);
  assert.equal(putBody?.sha, "existing-file-sha-2");
  assert.equal(deleteStarted, true);
  assert.equal(deleteFinished, false);

  // Release deferred DELETE so no handles remain open
  deleteGate.resolve();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(deleteFinished, true);
});

test("handleSubmissionsSubmit forwards scheduleAfter option to defer branch cleanup", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const jarBytes = buildTestJarBytes("1.0.0");
  const sessionToken = sealSession(TEST_USER, TEST_SESSION_SECRET);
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
  const scheduled = [];
  let deleteCalled = false;

  const res = await handleSubmissionsSubmit(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/submissions/submit`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ repository: "acme-org/parallel-plugin", tag: "v1.0.0" }),
    }),
    {
      env,
      catalog: makeBaseCatalog(),
      ownership: makeBaseOwnership(),
      scheduleAfter: (task) => {
        scheduled.push(task);
      },
      fetchImpl: async (url, init = {}) => {
        const method = (init.method ?? "GET").toUpperCase();
        if (url === "https://api.github.com/repos/acme-org/parallel-plugin") {
          return new Response(
            JSON.stringify({
              id: 77701,
              full_name: "acme-org/parallel-plugin",
              default_branch: "main",
              private: false,
              archived: false,
              disabled: false,
              owner: { id: TEST_USER.githubId, login: TEST_USER.login, type: "User" },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/releases/tags/v1.0.0")) {
          return new Response(JSON.stringify(makeEligibleRelease("v1.0.0", jarBytes.byteLength)), {
            status: 200,
          });
        }
        if (url.includes("/git/ref/tags/v1.0.0")) {
          return new Response(JSON.stringify({ object: { type: "commit", sha: COMMIT_SHA } }), {
            status: 200,
          });
        }
        if (url.includes("/releases/download/v1.0.0/")) {
          return new Response(jarBytes, {
            status: 200,
            headers: { "content-length": String(jarBytes.byteLength) },
          });
        }
        if (method === "POST" && url.includes("/access_tokens")) {
          return new Response(
            JSON.stringify({ token: "ghs_tok", expires_at: "2026-10-05T09:30:00Z" }),
            { status: 201 },
          );
        }
        if (url.includes("/pulls?state=open") || url.includes("/issues?state=open")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.endsWith("/git/ref/heads/main")) {
          return new Response(JSON.stringify({ object: { sha: BASE_SHA } }), { status: 200 });
        }
        if (method === "GET" && url.includes("/git/ref/heads/submission/")) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        if (method === "POST" && url.endsWith("/git/refs")) {
          return new Response(JSON.stringify({ ref: "refs/heads/submission/test" }), {
            status: 201,
          });
        }
        if (method === "PUT" && url.includes("/contents/catalog/v2/submissions/")) {
          return new Response(JSON.stringify({ content: { path: url } }), { status: 201 });
        }
        if (method === "POST" && url.endsWith("/pulls")) {
          return new Response(
            JSON.stringify({
              number: 99,
              html_url: "https://github.com/turboism/turboism-plugin-directory/pull/99",
            }),
            { status: 201 },
          );
        }
        if (method === "POST" && url.endsWith("/issues/99/labels")) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (method === "PUT" && url.endsWith("/pulls/99/merge")) {
          return new Response(JSON.stringify({ sha: COMMIT_SHA, merged: true }), { status: 200 });
        }
        if (method === "DELETE" && url.includes("/git/refs/heads/submission/")) {
          deleteCalled = true;
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected fetch ${method} ${url}`);
      },
    },
  );

  assert.equal(res.status, 201);
  assert.equal(scheduled.length, 1);
  assert.equal(deleteCalled, false);
  await scheduled[0]();
  assert.equal(deleteCalled, true);
});
