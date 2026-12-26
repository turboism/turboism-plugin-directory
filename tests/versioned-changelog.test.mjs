import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildChangelogCacheKey,
  changelogLocaleOf,
  loadVersionedChangelog,
} from "../lib/versioned-changelog-loader.mjs";
import { MAX_CHANGELOG_BYTES } from "../lib/catalog-v2/changelog.mjs";
import { buildDeterministicJarBytes } from "../lib/submissions/archive-normalizer.mjs";
import {
  getDevMockReleases,
  getDevMockRepositories,
} from "../lib/submissions/dev-mock-fixtures.mjs";
import { runSubmissionPreflight } from "../lib/submissions/preflight.mjs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("changelogLocaleOf maps catalog locales and region tags to changelog locales", () => {
  assert.equal(changelogLocaleOf("ko"), "ko");
  assert.equal(changelogLocaleOf("ko-KR"), "ko");
  assert.equal(changelogLocaleOf("zh"), "zh");
  assert.equal(changelogLocaleOf("zh-Hans"), "zh");
  assert.equal(changelogLocaleOf("ja"), "ja");
  assert.equal(changelogLocaleOf("ja-JP"), "ja");
  assert.equal(changelogLocaleOf("en"), "en");
  assert.equal(changelogLocaleOf("en-US"), "en");
  assert.equal(changelogLocaleOf("de-DE"), "en");
});

test("buildChangelogCacheKey scopes entries by plugin base path, version, and locale", () => {
  assert.notEqual(
    buildChangelogCacheKey("/plugins/api/changelogs/a", "1.0.0", "ko"),
    buildChangelogCacheKey("/plugins/api/changelogs/a", "1.0.0", "en"),
  );
  assert.notEqual(
    buildChangelogCacheKey("/plugins/api/changelogs/a", "1.0.0", "ko"),
    buildChangelogCacheKey("/plugins/api/changelogs/a", "2.0.0", "ko"),
  );
  assert.notEqual(
    buildChangelogCacheKey("/plugins/api/changelogs/a", "1.0.0", "ko"),
    buildChangelogCacheKey("/plugins/api/changelogs/b", "1.0.0", "ko"),
  );
});

test("loadVersionedChangelog fetches requested locale first and skips English when found", async () => {
  const requestedUrls = [];
  const result = await loadVersionedChangelog({
    changelogBasePath: "/plugins/api/changelogs/sample",
    version: "1.2.0",
    locale: "ko",
    signal: new AbortController().signal,
    fetchImpl: async (url, init) => {
      requestedUrls.push({ url, hasSignal: Boolean(init?.signal) });
      return {
        ok: true,
        status: 200,
        text: async () => "## v1.2.0\n- 한국어 변경 로그",
      };
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.resolvedLocale, "ko");
  assert.deepEqual(result.changelogs, { ko: "## v1.2.0\n- 한국어 변경 로그" });
  assert.equal(result.englishContent, null);
  assert.deepEqual(requestedUrls, [
    { url: "/plugins/api/changelogs/sample/1.2.0/CHANGELOG_ko.md", hasSignal: true },
  ]);
});

test("loadVersionedChangelog falls back to English and reuses cached English on subsequent locale switches", async () => {
  const firstUrls = [];
  const firstResult = await loadVersionedChangelog({
    changelogBasePath: "/plugins/api/changelogs/sample",
    version: "1.2.0",
    locale: "ko",
    signal: new AbortController().signal,
    fetchImpl: async (url) => {
      firstUrls.push(url);
      if (url.endsWith("CHANGELOG_ko.md")) {
        return { ok: false, status: 404, text: async () => "" };
      }
      return { ok: true, status: 200, text: async () => "## v1.2.0\n- English notes" };
    },
  });

  assert.equal(firstResult.ok, true);
  assert.equal(firstResult.resolvedLocale, "en");
  assert.equal(firstResult.englishContent, "## v1.2.0\n- English notes");
  assert.deepEqual(firstUrls, [
    "/plugins/api/changelogs/sample/1.2.0/CHANGELOG_ko.md",
    "/plugins/api/changelogs/sample/1.2.0/CHANGELOG.md",
  ]);

  const secondUrls = [];
  const secondResult = await loadVersionedChangelog({
    changelogBasePath: "/plugins/api/changelogs/sample",
    version: "1.2.0",
    locale: "ja",
    cachedEnglish: firstResult.englishContent,
    signal: new AbortController().signal,
    fetchImpl: async (url) => {
      secondUrls.push(url);
      return { ok: false, status: 404, text: async () => "" };
    },
  });

  assert.equal(secondResult.ok, true);
  assert.equal(secondResult.resolvedLocale, "en");
  assert.deepEqual(secondResult.changelogs, { en: "## v1.2.0\n- English notes" });
  assert.deepEqual(secondUrls, ["/plugins/api/changelogs/sample/1.2.0/CHANGELOG_ja.md"]);
});

test("loadVersionedChangelog distinguishes clean 404 (notFound) from transient server errors", async () => {
  const missingResult = await loadVersionedChangelog({
    changelogBasePath: "/plugins/api/changelogs/sample",
    version: "0.9.0",
    locale: "zh",
    signal: new AbortController().signal,
    fetchImpl: async () => ({ ok: false, status: 404, text: async () => "" }),
  });
  assert.deepEqual(missingResult, { ok: false, aborted: false, notFound: true });

  const errorResult = await loadVersionedChangelog({
    changelogBasePath: "/plugins/api/changelogs/sample",
    version: "0.9.0",
    locale: "zh",
    signal: new AbortController().signal,
    fetchImpl: async () => ({ ok: false, status: 503, text: async () => "" }),
  });
  assert.deepEqual(errorResult, { ok: false, aborted: false, notFound: false });
});

test("loadVersionedChangelog aborts in-flight requests cleanly", async () => {
  const controller = new AbortController();
  const promise = loadVersionedChangelog({
    changelogBasePath: "/plugins/api/changelogs/sample",
    version: "1.0.0",
    locale: "ko",
    signal: controller.signal,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      }),
  });
  controller.abort();
  const result = await promise;
  assert.deepEqual(result, { ok: false, aborted: true, notFound: false });
});

test("useVersionedChangelog, PluginDetailView, SubmitWizard, and i18n satisfy changelog and releaseUrl contracts", () => {
  const hook = read("components/use-versioned-changelog.ts");
  assert.match(hook, /new AbortController\(\)/);
  assert.match(hook, /requestSeqRef/);
  assert.match(hook, /new Map/);
  assert.match(hook, /retryNonce/);
  assert.match(hook, /export function useVersionedChangelog/);
  assert.match(hook, /export function useReleaseHistoryChangelogs/);

  const detailView = read("components/plugin-detail-view.tsx");
  assert.match(detailView, /useVersionedChangelog\(/);
  assert.match(detailView, /useReleaseHistoryChangelogs\(/);
  assert.match(detailView, /id="plugin-version-changelog"/);
  assert.match(detailView, /resolveSafeReleaseUrl\(/);
  assert.match(detailView, /renderSafeReadmeMarkdown\(/);

  const lang = read("components/language-provider.tsx");
  const requiredDetailKeys = [
    "changelogTitle",
    "changelogLoading",
    "changelogEmpty",
    "changelogUnavailable",
    "changelogColumnLabel",
    "showChangelog",
    "hideChangelog",
    "releaseNotesLink",
    "releaseNotesLinkAriaLabel",
    "releaseDiffChangelogLabel",
  ];
  for (const key of requiredDetailKeys) {
    const matches = lang.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} to appear 5 times in language-provider.tsx (Copy + 4 locales), found ${matches.length}`,
    );
  }

  const wizardI18n = read("lib/i18n/submit-wizard.ts");
  const requiredWizardKeys = [
    "changelogLabel",
    "changelogHint",
    "changelogPlaceholder",
    "changelogPrefilledFromRelease",
    "changelogEditTab",
    "changelogPreviewTab",
    "changelogEmptyPreview",
    "changelogPreviewLabel",
    "noChangelogAvailable",
  ];
  for (const key of requiredWizardKeys) {
    const matches = wizardI18n.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} to appear 5 times in submit-wizard.ts (type + 4 locales), found ${matches.length}`,
    );
  }

  // Verify dev mock release fixture forwards body for GitHub Release Import prefill
  const mockRepos = getDevMockRepositories();
  assert.ok(mockRepos.length > 0);
  const mockReleases = getDevMockReleases(mockRepos[0].fullName);
  assert.ok(
    mockReleases.length > 0 &&
      typeof mockReleases[0].body === "string" &&
      mockReleases[0].body.length > 0,
  );
});

test("runSubmissionPreflight extracts archive changelogs, merges submission overrides, and rejects oversized changelogs", () => {
  const descriptor = {
    format: "turboism.plugin.meta",
    schemaVersion: 5,
    id: "com.example.changelog-demo",
    name: "Changelog Demo",
    version: "1.0.0",
    summary: "A demo plugin testing changelog extraction.",
    authors: [{ name: "Demo Author" }],
    license: "MIT",
    category: "workflow",
    tags: ["demo"],
    turboismApi: "0.60.0",
    requiresCubism: false,
    cubismVersions: [],
    entryPoint: "com.example.ChangelogDemoPlugin",
    permissions: [],
  };
  const jar = buildDeterministicJarBytes([
    { name: "META-INF/turboism/plugin.json", data: Buffer.from(JSON.stringify(descriptor)) },
    {
      name: "META-INF/turboism/changelog/CHANGELOG.md",
      data: Buffer.from("## v1.0.0\n- Archive English note"),
    },
    {
      name: "META-INF/turboism/changelog/CHANGELOG_ko.md",
      data: Buffer.from("## v1.0.0\n- 아카이브 한국어 노트"),
    },
  ]);

  const baseArgs = {
    jarPathOrBytes: jar,
    slug: "changelog-demo",
    assetFileName: "changelog-demo-1.0.0.jar",
    artifactUrl:
      "https://github.com/demo-author/changelog-demo/releases/download/v1.0.0/changelog-demo-1.0.0.jar",
    releaseUrl: "https://github.com/demo-author/changelog-demo/releases/tag/v1.0.0",
    channel: "stable",
    publishedAt: "2026-04-01T00:00:00Z",
    sourceRevision: "a".repeat(40),
    submitter: {
      githubId: 12345,
      login: "demo-author",
      name: "Demo Author",
      verificationReason: "repo_owner",
    },
    repository: {
      id: 99999,
      fullName: "demo-author/changelog-demo",
      url: "https://github.com/demo-author/changelog-demo",
      defaultBranch: "main",
      releaseTag: "v1.0.0",
    },
    catalog: {
      format: "turboism-plugin-catalog",
      schemaVersion: 2,
      catalogVersion: 1,
      publishedAt: "2026-01-01T00:00:00Z",
      plugins: [],
    },
    ownership: {
      format: "turboism.plugin.ownership",
      schemaVersion: 1,
      claims: {},
    },
    submittedAt: "2026-04-01T00:00:00Z",
  };

  const merged = runSubmissionPreflight({
    ...baseArgs,
    changelogs: { en: "## v1.0.0\n- Override English note" },
  });
  assert.equal(
    merged.ok,
    true,
    `Expected preflight success, got: ${JSON.stringify(merged.errors)}`,
  );
  assert.equal(merged.manifest.changelogs?.en, "## v1.0.0\n- Override English note");
  assert.equal(merged.manifest.changelogs?.ko, "## v1.0.0\n- 아카이브 한국어 노트");

  // Oversized changelog (> 64 KiB) must be rejected
  const oversized = runSubmissionPreflight({
    ...baseArgs,
    changelogs: { en: "a".repeat(MAX_CHANGELOG_BYTES + 1) },
  });
  assert.equal(oversized.ok, false);
  assert.ok(oversized.errors.some((e) => e.path === "changelogs.en"));
});
