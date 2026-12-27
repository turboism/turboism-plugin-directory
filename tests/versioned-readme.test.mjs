import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildReadmeCacheKey,
  loadVersionedReadme,
  readmeLocaleOf,
} from "../lib/versioned-readme-loader.mjs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("readmeLocaleOf maps catalog locales and region tags to documentation locales", () => {
  assert.equal(readmeLocaleOf("ko"), "ko");
  assert.equal(readmeLocaleOf("ko-KR"), "ko");
  assert.equal(readmeLocaleOf("zh"), "zh");
  assert.equal(readmeLocaleOf("zh-Hans"), "zh");
  assert.equal(readmeLocaleOf("ja"), "ja");
  assert.equal(readmeLocaleOf("ja-JP"), "ja");
  assert.equal(readmeLocaleOf("en"), "en");
  assert.equal(readmeLocaleOf("en-US"), "en");
  assert.equal(readmeLocaleOf("fr-FR"), "en");
});

test("buildReadmeCacheKey scopes entries by plugin base path, version, and locale", () => {
  assert.notEqual(
    buildReadmeCacheKey("/plugins/a", "1.0.0", "ko"),
    buildReadmeCacheKey("/plugins/a", "1.0.0", "en"),
  );
  assert.notEqual(
    buildReadmeCacheKey("/plugins/a", "1.0.0", "ko"),
    buildReadmeCacheKey("/plugins/a", "2.0.0", "ko"),
  );
  assert.notEqual(
    buildReadmeCacheKey("/plugins/a", "1.0.0", "ko"),
    buildReadmeCacheKey("/plugins/b", "1.0.0", "ko"),
  );
});

test("loadVersionedReadme fetches requested locale first and skips English when found", async () => {
  const requestedUrls = [];
  const fetchImpl = async (url, init) => {
    requestedUrls.push({ url, hasSignal: Boolean(init?.signal) });
    return {
      ok: true,
      text: async () => "# 한국어 문서",
    };
  };

  const result = await loadVersionedReadme({
    readmeBasePath: "/plugins/api/readmes/sample",
    version: "1.0.0",
    locale: "ko",
    signal: new AbortController().signal,
    fetchImpl,
  });

  assert.equal(result.ok, true);
  assert.equal(result.resolvedLocale, "ko");
  assert.deepEqual(result.readmes, { ko: "# 한국어 문서" });
  assert.equal(result.englishContent, null);
  assert.deepEqual(requestedUrls, [
    { url: "/plugins/api/readmes/sample/1.0.0/README_ko.md", hasSignal: true },
  ]);
});

test("loadVersionedReadme falls back to English and reuses cached English on subsequent locale switches", async () => {
  const firstUrls = [];
  const firstResult = await loadVersionedReadme({
    readmeBasePath: "/plugins/api/readmes/sample",
    version: "1.0.0",
    locale: "ko",
    signal: new AbortController().signal,
    fetchImpl: async (url) => {
      firstUrls.push(url);
      if (url.endsWith("README_ko.md")) {
        return { ok: false, text: async () => "" };
      }
      return { ok: true, text: async () => "# English README" };
    },
  });

  assert.equal(firstResult.ok, true);
  assert.equal(firstResult.resolvedLocale, "en");
  assert.equal(firstResult.englishContent, "# English README");
  assert.deepEqual(firstUrls, [
    "/plugins/api/readmes/sample/1.0.0/README_ko.md",
    "/plugins/api/readmes/sample/1.0.0/README.md",
  ]);

  const secondUrls = [];
  const secondResult = await loadVersionedReadme({
    readmeBasePath: "/plugins/api/readmes/sample",
    version: "1.0.0",
    locale: "ja",
    cachedEnglish: firstResult.englishContent,
    signal: new AbortController().signal,
    fetchImpl: async (url) => {
      secondUrls.push(url);
      return { ok: false, text: async () => "" };
    },
  });

  assert.equal(secondResult.ok, true);
  assert.equal(secondResult.resolvedLocale, "en");
  assert.deepEqual(secondResult.readmes, { en: "# English README" });
  assert.deepEqual(secondUrls, ["/plugins/api/readmes/sample/1.0.0/README_ja.md"]);
});

test("loadVersionedReadme aborts in-flight requests cleanly without returning a non-aborted error", async () => {
  const controller = new AbortController();
  const fetchImpl = (_url, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      });
    });

  const promise = loadVersionedReadme({
    readmeBasePath: "/plugins/api/readmes/sample",
    version: "1.0.0",
    locale: "ko",
    signal: controller.signal,
    fetchImpl,
  });

  controller.abort();
  const result = await promise;
  assert.deepEqual(result, { ok: false, aborted: true });
});

test("loadVersionedReadme returns non-aborted failure when all candidate locales fail", async () => {
  const result = await loadVersionedReadme({
    readmeBasePath: "/plugins/api/readmes/sample",
    version: "1.0.0",
    locale: "zh",
    signal: new AbortController().signal,
    fetchImpl: async () => ({ ok: false, text: async () => "" }),
  });

  assert.deepEqual(result, { ok: false, aborted: false });
});

test("useVersionedReadme hook, PluginDetailView, and LanguageProvider satisfy UI and i18n contracts", () => {
  const hook = read("components/use-versioned-readme.ts");
  assert.match(hook, /useVersionedDoc\(/);
  assert.match(hook, /"idle" \| "loading" \| "ready" \| "error"/);
  const sharedHook = read("components/use-versioned-doc.ts");
  assert.match(sharedHook, /new AbortController\(\)/);
  assert.match(sharedHook, /requestSeqRef/);
  assert.match(sharedHook, /new Map/);
  assert.match(sharedHook, /retryNonce/);

  const detailView = read("components/plugin-detail-view.tsx");
  const shared = read("components/plugin-directory-shared.tsx");
  assert.match(detailView, /useVersionedReadme\(/);
  assert.match(detailView, /buildTurboismDocsUrl\(language\)/);
  assert.match(shared, /https:\/\/turboism\.dev\/docs/);
  assert.match(detailView, /<LiveRegion message=\{copyAnnouncement\} debounceMs=\{0\} \/>/);
  assert.match(detailView, /readmeStatus === "loading"/);
  assert.match(detailView, /readmeStatus === "error"/);

  const lang = read("components/language-provider.tsx");
  const requiredKeys = [
    "readmeLoading",
    "copySha256",
    "sha256Copied",
    "sha256CopiedAnnouncement",
    "sha256CopyFailed",
    "installGuideTitle",
    "installGuideStepDownload",
    "installGuideStepPlace",
    "installGuideStepApplyHotReload",
    "installGuideStepApplyRestart",
    "installGuideDocsLink",
  ];
  for (const key of requiredKeys) {
    const matches = lang.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} to appear once in Copy type and once in each of ko/en/zh/ja (5 total), found ${matches.length}`,
    );
  }
});
