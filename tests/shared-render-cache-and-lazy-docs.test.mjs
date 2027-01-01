import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";
import { defaultProductionDir } from "../lib/catalog-v2/catalog.mjs";
import {
  loadPluginChangelogs,
  resetPluginChangelogCacheForTest,
} from "../lib/catalog-v2/changelog.mjs";
import { loadPluginReadmes, resetPluginReadmeCacheForTest } from "../lib/catalog-v2/readme.mjs";
import {
  deriveGitRefFromReleaseUrl,
  renderLocalizedMarkdownMap,
  renderSafeReadmeMarkdown,
} from "../lib/readme-renderer.ts";
import {
  MAX_RENDERED_HTML_CACHE_ENTRIES,
  buildRenderedDocCacheKey,
  getRenderedDocCacheSizeForTest,
  renderCachedPluginDoc,
  renderDefaultLocalizedDocCached,
  resetRenderedDocCacheForTest,
  selectDefaultLocalizedDocEntry,
} from "../lib/rendered-doc-cache.mjs";
import {
  buildHistoryChangelogIdPrefix,
  serveRenderedVersionedDoc,
} from "../lib/versioned-doc-http.mjs";
import * as versionedDocLoader from "../lib/versioned-doc-loader.mjs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");
const requireFromTest = createRequire(import.meta.url);

function makeMultiLocaleFixture() {
  const workDir = mkdtempSync(path.join(tmpdir(), "tb-shared-render-cache-"));
  const generationId = "00000001";
  const genDir = path.join(workDir, "generations", generationId);
  const pluginId = "dev.turboism.plugin.multilocale";
  const version = "2.0.0";

  mkdirSync(path.join(genDir, "readmes", pluginId, version), { recursive: true });
  mkdirSync(path.join(genDir, "changelogs", pluginId, version), { recursive: true });
  writeFileSync(path.join(workDir, "current"), `${generationId}\n`, "utf8");

  writeFileSync(
    path.join(genDir, "readmes", pluginId, version, "README.md"),
    "# Multi Locale Plugin\n\nEnglish overview.\n",
    "utf8",
  );
  writeFileSync(
    path.join(genDir, "readmes", pluginId, version, "README_zh.md"),
    "# 多语言插件\n\n中文简介。\n",
    "utf8",
  );
  writeFileSync(
    path.join(genDir, "readmes", pluginId, version, "README_ja.md"),
    "# マルチロケール\n\n日本語の概要。\n",
    "utf8",
  );
  writeFileSync(
    path.join(genDir, "readmes", pluginId, version, "README_ko.md"),
    "# 다국어 플러그인\n\n한국어 개요.\n",
    "utf8",
  );

  writeFileSync(
    path.join(genDir, "changelogs", pluginId, version, "CHANGELOG.md"),
    "## 2.0.0\n\n- English changelog.\n",
    "utf8",
  );
  writeFileSync(
    path.join(genDir, "changelogs", pluginId, version, "CHANGELOG_zh.md"),
    "## 2.0.0\n\n- 中文更新日志。\n",
    "utf8",
  );
  writeFileSync(
    path.join(genDir, "changelogs", pluginId, version, "CHANGELOG_ja.md"),
    "## 2.0.0\n\n- 日本語チェンジログ。\n",
    "utf8",
  );
  writeFileSync(
    path.join(genDir, "changelogs", pluginId, version, "CHANGELOG_ko.md"),
    "## 2.0.0\n\n- 한국어 변경 내역.\n",
    "utf8",
  );

  const plugin = {
    id: pluginId,
    slug: "multilocale",
    name: "Multi Locale Plugin",
    repository: "https://github.com/turboism/multilocale-plugin",
    recommendedVersion: version,
    releases: [
      {
        version,
        releaseUrl: "https://github.com/turboism/multilocale-plugin/releases/tag/v2.0.0",
        sourceRevision: "c".repeat(40),
      },
    ],
  };

  const resolveRelease = async (reqPluginId, reqVersion) => {
    if (reqPluginId !== plugin.id) return null;
    const release = plugin.releases.find((r) => r.version === reqVersion);
    if (!release) return null;
    return { plugin, release, generationId };
  };

  return { workDir, generationId, pluginId, version, plugin, resolveRelease };
}

test("selectDefaultLocalizedDocEntry prefers en, falls back to first non-empty locale, and returns null when empty", () => {
  assert.deepEqual(selectDefaultLocalizedDocEntry({ zh: "# 中文", en: "# English" }), {
    locale: "en",
    markdown: "# English",
  });
  assert.deepEqual(selectDefaultLocalizedDocEntry({ en: "   ", zh: "# 中文", ja: "# 日本語" }), {
    locale: "zh",
    markdown: "# 中文",
  });
  assert.equal(selectDefaultLocalizedDocEntry({ en: "  ", zh: "" }), null);
  assert.equal(selectDefaultLocalizedDocEntry({}), null);
  assert.equal(selectDefaultLocalizedDocEntry(null), null);
});

test("SSR renderDefaultLocalizedDocCached and /api/rendered-doc share the same LRU cache and render only 1 README + 1 Changelog on SSR", async () => {
  resetPluginReadmeCacheForTest();
  resetPluginChangelogCacheForTest();
  resetRenderedDocCacheForTest();

  const { workDir, generationId, pluginId, version, plugin, resolveRelease } =
    makeMultiLocaleFixture();
  try {
    const readmes = loadPluginReadmes(pluginId, version, { dir: workDir, generationId });
    const changelogs = loadPluginChangelogs(pluginId, version, { dir: workDir, generationId });
    assert.deepEqual(Object.keys(readmes).sort(), ["en", "ja", "ko", "zh"]);
    assert.deepEqual(Object.keys(changelogs).sort(), ["en", "ja", "ko", "zh"]);

    const gitRef = deriveGitRefFromReleaseUrl(
      plugin.repository,
      plugin.releases[0].releaseUrl,
      plugin.releases[0].sourceRevision,
    );

    let renderCalls = 0;
    const countingRenderer = (markdown, repositoryUrl, options) => {
      renderCalls += 1;
      return renderSafeReadmeMarkdown(markdown, repositoryUrl, options);
    };

    // 1. First SSR render: only 1 README (en) + 1 Changelog (en) rendered.
    const firstReadmesHtml = renderDefaultLocalizedDocCached({
      docs: readmes,
      dir: workDir,
      generationId,
      kind: "readme",
      pluginId,
      version,
      idPrefix: "readme-",
      repository: plugin.repository,
      gitRef,
      renderMarkdown: countingRenderer,
    });
    const firstChangelogsHtml = renderDefaultLocalizedDocCached({
      docs: changelogs,
      dir: workDir,
      generationId,
      kind: "changelog",
      pluginId,
      version,
      idPrefix: "changelog-",
      repository: plugin.repository,
      gitRef,
      renderMarkdown: countingRenderer,
    });

    assert.equal(renderCalls, 2, "Cold SSR render must parse only 1 README and 1 Changelog");
    assert.deepEqual(Object.keys(firstReadmesHtml), ["en"]);
    assert.deepEqual(Object.keys(firstChangelogsHtml), ["en"]);
    assert.match(firstReadmesHtml.en, /id="readme-multi-locale-plugin"/);
    assert.match(firstChangelogsHtml.en, /id="changelog-200"/);

    // 2. Second SSR render for the same generationId: 100% shared cache hit (0 renders).
    renderCalls = 0;
    const secondReadmesHtml = renderDefaultLocalizedDocCached({
      docs: readmes,
      dir: workDir,
      generationId,
      kind: "readme",
      pluginId,
      version,
      idPrefix: "readme-",
      repository: plugin.repository,
      gitRef,
      renderMarkdown: countingRenderer,
    });
    const secondChangelogsHtml = renderDefaultLocalizedDocCached({
      docs: changelogs,
      dir: workDir,
      generationId,
      kind: "changelog",
      pluginId,
      version,
      idPrefix: "changelog-",
      repository: plugin.repository,
      gitRef,
      renderMarkdown: countingRenderer,
    });
    assert.equal(renderCalls, 0, "Repeated SSR render for same generationId must hit shared cache");
    assert.deepEqual(secondReadmesHtml, firstReadmesHtml);
    assert.deepEqual(secondChangelogsHtml, firstChangelogsHtml);

    // 3. /api/rendered-doc for the same EN README hits the exact same shared cache (0 renders).
    renderCalls = 0;
    const enUrl = versionedDocLoader.buildRenderedDocUrl({
      endpoint: "https://turboism.dev/plugins/api/rendered-doc",
      kind: "readme",
      generationId,
      pluginId,
      version,
      locale: "en",
      idPrefix: "readme-",
    });
    const enRes = await serveRenderedVersionedDoc(
      new Request(enUrl),
      { dir: workDir, resolveRelease, renderMarkdown: countingRenderer },
      false,
    );
    assert.equal(enRes.status, 200);
    assert.equal(renderCalls, 0, "/api/rendered-doc must reuse HTML cached by SSR");
    assert.equal((await enRes.json()).html, firstReadmesHtml.en);

    // 4. /api/rendered-doc for ZH README renders once on miss, then hits cache on repeat.
    renderCalls = 0;
    const zhUrl = versionedDocLoader.buildRenderedDocUrl({
      endpoint: "https://turboism.dev/plugins/api/rendered-doc",
      kind: "readme",
      generationId,
      pluginId,
      version,
      locale: "zh",
      idPrefix: "readme-",
    });
    const zhRes1 = await serveRenderedVersionedDoc(
      new Request(zhUrl),
      { dir: workDir, resolveRelease, renderMarkdown: countingRenderer },
      false,
    );
    assert.equal(zhRes1.status, 200);
    assert.equal(renderCalls, 1);
    assert.match((await zhRes1.json()).html, /多语言插件/);

    const zhRes2 = await serveRenderedVersionedDoc(
      new Request(zhUrl),
      { dir: workDir, resolveRelease, renderMarkdown: countingRenderer },
      false,
    );
    assert.equal(zhRes2.status, 200);
    assert.equal(renderCalls, 1, "Second /api/rendered-doc request for ZH must hit shared cache");

    // 5. Collapsible changelog prefixes (changelog-recommended- & history-changelog-<version>-)
    //    are cached independently with distinct heading IDs.
    const recommendedPrefix = "changelog-recommended-";
    const historyPrefix = buildHistoryChangelogIdPrefix(version);
    const recRes = await serveRenderedVersionedDoc(
      new Request(
        versionedDocLoader.buildRenderedDocUrl({
          endpoint: "https://turboism.dev/plugins/api/rendered-doc",
          kind: "changelog",
          generationId,
          pluginId,
          version,
          locale: "en",
          idPrefix: recommendedPrefix,
        }),
      ),
      { dir: workDir, resolveRelease, renderMarkdown: countingRenderer },
      false,
    );
    assert.equal(recRes.status, 200);
    assert.match((await recRes.json()).html, /id="changelog-recommended-200"/);

    const histRes = await serveRenderedVersionedDoc(
      new Request(
        versionedDocLoader.buildRenderedDocUrl({
          endpoint: "https://turboism.dev/plugins/api/rendered-doc",
          kind: "changelog",
          generationId,
          pluginId,
          version,
          locale: "en",
          idPrefix: historyPrefix,
        }),
      ),
      { dir: workDir, resolveRelease, renderMarkdown: countingRenderer },
      false,
    );
    assert.equal(histRes.status, 200);
    assert.match((await histRes.json()).html, new RegExp(`id="${historyPrefix}200"`));
  } finally {
    resetRenderedDocCacheForTest();
    resetPluginReadmeCacheForTest();
    resetPluginChangelogCacheForTest();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("shared rendered-doc LRU cache enforces MAX_RENDERED_HTML_CACHE_ENTRIES (256) and evicts least-recently-used entry", () => {
  resetRenderedDocCacheForTest();
  assert.equal(MAX_RENDERED_HTML_CACHE_ENTRIES, 256);

  let renderCalls = 0;
  const fakeRenderer = (md) => {
    renderCalls += 1;
    return `<p>${md}</p>`;
  };

  for (let i = 0; i < MAX_RENDERED_HTML_CACHE_ENTRIES; i += 1) {
    renderCachedPluginDoc({
      markdown: `doc-${i}`,
      dir: "/tmp/nonexistent-catalog",
      generationId: "00000001",
      kind: "readme",
      pluginId: `dev.turboism.plugin.p${i}`,
      version: "1.0.0",
      locale: "en",
      idPrefix: "readme-",
      repository: "https://github.com/turboism/demo",
      gitRef: "v1.0.0",
      renderMarkdown: fakeRenderer,
    });
  }
  assert.equal(getRenderedDocCacheSizeForTest(), 256);
  assert.equal(renderCalls, 256);

  // Touch p0 so p0 becomes MRU and p1 becomes LRU.
  renderCalls = 0;
  renderCachedPluginDoc({
    markdown: "doc-0",
    dir: "/tmp/nonexistent-catalog",
    generationId: "00000001",
    kind: "readme",
    pluginId: "dev.turboism.plugin.p0",
    version: "1.0.0",
    locale: "en",
    idPrefix: "readme-",
    repository: "https://github.com/turboism/demo",
    gitRef: "v1.0.0",
    renderMarkdown: fakeRenderer,
  });
  assert.equal(renderCalls, 0, "p0 should be cached");

  // Insert entry 256 -> evicts p1 while retaining p0.
  renderCachedPluginDoc({
    markdown: "doc-256",
    dir: "/tmp/nonexistent-catalog",
    generationId: "00000001",
    kind: "readme",
    pluginId: "dev.turboism.plugin.p256",
    version: "1.0.0",
    locale: "en",
    idPrefix: "readme-",
    repository: "https://github.com/turboism/demo",
    gitRef: "v1.0.0",
    renderMarkdown: fakeRenderer,
  });
  assert.equal(getRenderedDocCacheSizeForTest(), 256);

  // p0 still cached (0 renders)
  renderCalls = 0;
  renderCachedPluginDoc({
    markdown: "doc-0",
    dir: "/tmp/nonexistent-catalog",
    generationId: "00000001",
    kind: "readme",
    pluginId: "dev.turboism.plugin.p0",
    version: "1.0.0",
    locale: "en",
    idPrefix: "readme-",
    repository: "https://github.com/turboism/demo",
    gitRef: "v1.0.0",
    renderMarkdown: fakeRenderer,
  });
  assert.equal(renderCalls, 0, "MRU entry p0 must remain in cache after eviction");

  // p1 was evicted (1 render)
  renderCalls = 0;
  renderCachedPluginDoc({
    markdown: "doc-1",
    dir: "/tmp/nonexistent-catalog",
    generationId: "00000001",
    kind: "readme",
    pluginId: "dev.turboism.plugin.p1",
    version: "1.0.0",
    locale: "en",
    idPrefix: "readme-",
    repository: "https://github.com/turboism/demo",
    gitRef: "v1.0.0",
    renderMarkdown: fakeRenderer,
  });
  assert.equal(renderCalls, 1, "LRU entry p1 must be evicted when capacity is exceeded");

  // Cache keys isolate generationId, idPrefix, locale, and gitRef
  const keyA = buildRenderedDocCacheKey({
    dir: "/tmp/nonexistent-catalog",
    generationId: "00000001",
    kind: "readme",
    pluginId: "dev.turboism.plugin.demo",
    version: "1.0.0",
    locale: "en",
    idPrefix: "readme-",
    repository: "https://github.com/turboism/demo",
    gitRef: "v1.0.0",
  });
  const keyB = buildRenderedDocCacheKey({
    dir: "/tmp/nonexistent-catalog",
    generationId: "00000002",
    kind: "readme",
    pluginId: "dev.turboism.plugin.demo",
    version: "1.0.0",
    locale: "en",
    idPrefix: "readme-",
    repository: "https://github.com/turboism/demo",
    gitRef: "v1.0.0",
  });
  assert.notEqual(keyA, keyB);
  resetRenderedDocCacheForTest();
});

test("bundled production snapshot (dev.turboism.plugin.mcp) reduces SSR document HTML payload by >65%", () => {
  resetPluginReadmeCacheForTest();
  resetPluginChangelogCacheForTest();
  resetRenderedDocCacheForTest();

  const dir = defaultProductionDir();
  const generationId = readFileSync(path.join(dir, "current"), "utf8").trim();
  const catalog = JSON.parse(
    readFileSync(path.join(dir, "generations", generationId, "catalog.json"), "utf8"),
  );
  const mcpPlugin = catalog.plugins.find((p) => p.id === "dev.turboism.plugin.mcp");
  assert.ok(mcpPlugin, "expected dev.turboism.plugin.mcp in bundled production catalog");

  const version = mcpPlugin.releases[0].version;
  const readmes = loadPluginReadmes(mcpPlugin.id, version, { dir, generationId });
  const changelogs = loadPluginChangelogs(mcpPlugin.id, version, { dir, generationId });
  const gitRef = deriveGitRefFromReleaseUrl(
    mcpPlugin.repository,
    mcpPlugin.releases[0].releaseUrl,
    mcpPlugin.releases[0].sourceRevision,
  );

  // Baseline (before optimization): all locales for README + Changelog + recommendedChangelogsHtml
  const baselinePayload = JSON.stringify({
    readmesHtml: renderLocalizedMarkdownMap(readmes, mcpPlugin.repository, { gitRef }),
    changelogsHtml: renderLocalizedMarkdownMap(changelogs, mcpPlugin.repository, {
      gitRef,
      idPrefix: "changelog-",
    }),
    recommendedChangelogsHtml: renderLocalizedMarkdownMap(changelogs, mcpPlugin.repository, {
      gitRef,
      idPrefix: "changelog-recommended-",
    }),
  });

  // Optimized (after): single default locale for README + Changelog, no recommendedChangelogsHtml
  const optimizedReadmesHtml = renderDefaultLocalizedDocCached({
    docs: readmes,
    dir,
    generationId,
    kind: "readme",
    pluginId: mcpPlugin.id,
    version,
    idPrefix: "readme-",
    repository: mcpPlugin.repository,
    gitRef,
  });
  const optimizedChangelogsHtml = renderDefaultLocalizedDocCached({
    docs: changelogs,
    dir,
    generationId,
    kind: "changelog",
    pluginId: mcpPlugin.id,
    version,
    idPrefix: "changelog-",
    repository: mcpPlugin.repository,
    gitRef,
  });
  const optimizedPayload = JSON.stringify({
    readmesHtml: optimizedReadmesHtml,
    changelogsHtml: optimizedChangelogsHtml,
  });

  assert.equal(Object.keys(optimizedReadmesHtml).length, 1);
  assert.ok(Object.keys(optimizedChangelogsHtml).length <= 1);

  const baselineBytes = Buffer.byteLength(baselinePayload, "utf8");
  const optimizedBytes = Buffer.byteLength(optimizedPayload, "utf8");
  const reductionRatio = (baselineBytes - optimizedBytes) / baselineBytes;

  assert.ok(
    reductionRatio >= 0.65,
    `Expected >= 65% SSR doc payload reduction for ${mcpPlugin.id}@${version}, got ${(reductionRatio * 100).toFixed(1)}% (${baselineBytes} -> ${optimizedBytes} bytes)`,
  );

  resetRenderedDocCacheForTest();
});

test("app/[...slug]/page.tsx preserves ISR revalidate=60, generateStaticParams, and avoids dynamic headers/cookies", () => {
  const detailPage = read("app/[...slug]/page.tsx");
  assert.match(detailPage, /export const revalidate = 60;/);
  assert.match(detailPage, /export function generateStaticParams\(/);
  assert.doesNotMatch(detailPage, /\bcookies\s*\(/);
  assert.doesNotMatch(detailPage, /\bheaders\s*\(/);
  assert.match(detailPage, /renderDefaultLocalizedDocCached\(/);
  assert.doesNotMatch(detailPage, /renderLocalizedMarkdownMap/);
  assert.doesNotMatch(detailPage, /recommendedChangelogsHtml/);
});

/**
 * Minimal synchronous React hook harness for testing useVersionedDoc /
 * useVersionedReadme / useVersionedChangelog state transitions, AbortController
 * cancellation, in-memory Map caching, and English fallback reuse in Node.
 */
function createHookHarness(fetchImpl) {
  const states = [];
  const refs = [];
  const effects = [];
  let cursor = 0;

  const reactMock = {
    useState(initial) {
      const idx = cursor++;
      if (!(idx in states)) {
        states[idx] = typeof initial === "function" ? initial() : initial;
      }
      const setState = (updater) => {
        states[idx] = typeof updater === "function" ? updater(states[idx]) : updater;
      };
      return [states[idx], setState];
    },
    useRef(initial) {
      const idx = cursor++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useCallback(fn) {
      return fn;
    },
    useEffect(effectFn, deps) {
      const idx = cursor++;
      const prev = effects[idx];
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps[i]));
      if (changed) {
        effects[idx] = { deps, pending: effectFn, cleanup: prev?.cleanup };
      }
    },
  };

  const transpile = (relPath, customRequire) => {
    const source = read(relPath);
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
    }).outputText;
    const moduleObj = { exports: {} };
    new Function("require", "module", "exports", "fetch", transpiled)(
      customRequire,
      moduleObj,
      moduleObj.exports,
      fetchImpl,
    );
    return moduleObj.exports;
  };

  const patchedLoader = {
    ...versionedDocLoader,
    loadVersionedDoc: (opts) => versionedDocLoader.loadVersionedDoc({ ...opts, fetchImpl }),
  };

  const useVersionedDocMod = transpile("components/use-versioned-doc.ts", (id) => {
    if (id === "react") return reactMock;
    if (id === "@/lib/versioned-doc-loader.mjs") return patchedLoader;
    return requireFromTest(id);
  });

  const useVersionedReadmeMod = transpile("components/use-versioned-readme.ts", (id) => {
    if (id === "@/components/use-versioned-doc") return useVersionedDocMod;
    return requireFromTest(id);
  });

  const useVersionedChangelogMod = transpile("components/use-versioned-changelog.ts", (id) => {
    if (id === "@/components/use-versioned-doc") return useVersionedDocMod;
    return requireFromTest(id);
  });

  function render(hookFn) {
    cursor = 0;
    const result = hookFn();
    for (const entry of effects) {
      if (entry && entry.pending) {
        if (typeof entry.cleanup === "function") {
          entry.cleanup();
        }
        const run = entry.pending;
        entry.pending = null;
        entry.cleanup = run();
      }
    }
    return result;
  }

  return {
    render,
    useVersionedReadme: useVersionedReadmeMod.useVersionedReadme,
    useVersionedChangelog: useVersionedChangelogMod.useVersionedChangelog,
  };
}

test("useVersionedReadme serves SSR en with 0 fetches, retains placeholder while loading zh, caches zh, and reuses SSR en on 404 without re-fetching en", async () => {
  const requests = [];
  let resolveZh = null;

  const fetchImpl = (url, init) => {
    requests.push({ url, signal: init?.signal });
    if (url.includes("locale=zh")) {
      return new Promise((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
        resolveZh = () =>
          resolve({
            ok: true,
            status: 200,
            json: async () => ({ html: '<h2 id="readme-zh">中文文档</h2>', locale: "zh" }),
          });
      });
    }
    if (url.includes("locale=ko")) {
      return Promise.resolve({
        ok: false,
        status: 404,
        json: async () => ({ error: { code: "not_found" } }),
      });
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ html: '<h2 id="readme-en">English</h2>', locale: "en" }),
    });
  };

  const harness = createHookHarness(fetchImpl);
  const initialReadmesHtml = { en: '<h2 id="readme-en">English SSR</h2>' };
  const baseOpts = {
    selectedVersion: "2.0.0",
    recommendedVersion: "2.0.0",
    renderedDocEndpoint: "/plugins/api/rendered-doc",
    generationId: "00000071",
    pluginId: "dev.turboism.plugin.mcp",
    initialReadmesHtml,
  };

  // 1. Initial EN render: hits SSR initialReadmesHtml with 0 network requests.
  const enResult = harness.render(() =>
    harness.useVersionedReadme({ ...baseOpts, catalogLocale: "en" }),
  );
  assert.equal(enResult.status, "idle");
  assert.deepEqual(enResult.readmesHtml, initialReadmesHtml);
  assert.equal(requests.length, 0);

  // 2. Switch to ZH: triggers 1 fetch for zh AND retains SSR English placeholder while loading.
  const zhLoading = harness.render(() =>
    harness.useVersionedReadme({ ...baseOpts, catalogLocale: "zh-CN" }),
  );
  assert.equal(zhLoading.status, "loading");
  assert.deepEqual(
    zhLoading.readmesHtml,
    initialReadmesHtml,
    "Recommended README must retain SSR default-locale HTML while fetching non-default locale",
  );
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /kind=readme/);
  assert.match(requests[0].url, /locale=zh/);

  // 3. Resolve ZH fetch -> ready with Chinese HTML.
  resolveZh();
  await new Promise((r) => setTimeout(r, 10));
  const zhReady = harness.render(() =>
    harness.useVersionedReadme({ ...baseOpts, catalogLocale: "zh-CN" }),
  );
  assert.equal(zhReady.status, "ready");
  assert.deepEqual(zhReady.readmesHtml, { zh: '<h2 id="readme-zh">中文文档</h2>' });

  // 4. Switch back to EN -> 0 requests; switch back to ZH -> hits in-memory cache with 0 requests.
  const backToEn = harness.render(() =>
    harness.useVersionedReadme({ ...baseOpts, catalogLocale: "en" }),
  );
  assert.equal(backToEn.status, "idle");
  assert.deepEqual(backToEn.readmesHtml, initialReadmesHtml);

  const backToZh = harness.render(() =>
    harness.useVersionedReadme({ ...baseOpts, catalogLocale: "zh-CN" }),
  );
  assert.equal(backToZh.status, "ready");
  assert.deepEqual(backToZh.readmesHtml, { zh: '<h2 id="readme-zh">中文文档</h2>' });
  assert.equal(requests.length, 1, "Cached ZH must not trigger a second fetch");

  // 5. Switch to KO (404 on server) -> falls back to SSR English without fetching locale=en.
  harness.render(() => harness.useVersionedReadme({ ...baseOpts, catalogLocale: "ko" }));
  await new Promise((r) => setTimeout(r, 10));
  const koFallback = harness.render(() =>
    harness.useVersionedReadme({ ...baseOpts, catalogLocale: "ko" }),
  );
  assert.equal(koFallback.status, "ready");
  assert.deepEqual(koFallback.readmesHtml, { en: '<h2 id="readme-en">English SSR</h2>' });
  assert.equal(requests.length, 2, "404 on ko must reuse SSR English and never request locale=en");
  assert.match(requests[1].url, /locale=ko/);
});

test("useVersionedChangelog lazy-loads compare panel (changelog-recommended-) and history row (history-changelog-<version>-) only when enabled", async () => {
  const requests = [];
  const fetchImpl = async (url) => {
    requests.push(url);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        html: url.includes("changelog-recommended-")
          ? '<h2 id="changelog-recommended-v2">Rec v2</h2>'
          : '<h2 id="history-changelog-2-0-0-v2">Hist v2</h2>',
        locale: "en",
      }),
    };
  };

  // Compare panel hook: enabled=false -> 0 requests; enabled=true -> fetches changelog-recommended-
  const compareHarness = createHookHarness(fetchImpl);
  const compareOpts = {
    selectedVersion: "2.0.0",
    recommendedVersion: "2.0.0",
    catalogLocale: "en",
    renderedDocEndpoint: "/plugins/api/rendered-doc",
    generationId: "00000071",
    pluginId: "dev.turboism.plugin.mcp",
    idPrefix: "changelog-recommended-",
  };

  const closed = compareHarness.render(() =>
    compareHarness.useVersionedChangelog({ ...compareOpts, enabled: false }),
  );
  assert.equal(closed.status, "idle");
  assert.deepEqual(closed.changelogsHtml, {});
  assert.equal(requests.length, 0, "Closed compare panel must not fetch recommended changelog");

  compareHarness.render(() =>
    compareHarness.useVersionedChangelog({ ...compareOpts, enabled: true }),
  );
  await new Promise((r) => setTimeout(r, 10));
  const opened = compareHarness.render(() =>
    compareHarness.useVersionedChangelog({ ...compareOpts, enabled: true }),
  );
  assert.equal(opened.status, "ready");
  assert.match(opened.changelogsHtml.en, /id="changelog-recommended-v2"/);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /idPrefix=changelog-recommended-/);

  // VersionHistoryChangelogRow for recommended version: fetches history-changelog-2-0-0-
  const historyHarness = createHookHarness(fetchImpl);
  const historyPrefix = buildHistoryChangelogIdPrefix("2.0.0");
  historyHarness.render(() =>
    historyHarness.useVersionedChangelog({
      selectedVersion: "2.0.0",
      recommendedVersion: "2.0.0",
      catalogLocale: "en",
      renderedDocEndpoint: "/plugins/api/rendered-doc",
      generationId: "00000071",
      pluginId: "dev.turboism.plugin.mcp",
      idPrefix: historyPrefix,
      enabled: true,
    }),
  );
  await new Promise((r) => setTimeout(r, 10));
  const histLoaded = historyHarness.render(() =>
    historyHarness.useVersionedChangelog({
      selectedVersion: "2.0.0",
      recommendedVersion: "2.0.0",
      catalogLocale: "en",
      renderedDocEndpoint: "/plugins/api/rendered-doc",
      generationId: "00000071",
      pluginId: "dev.turboism.plugin.mcp",
      idPrefix: historyPrefix,
      enabled: true,
    }),
  );
  assert.equal(histLoaded.status, "ready");
  assert.match(histLoaded.changelogsHtml.en, /id="history-changelog-2-0-0-v2"/);
  assert.equal(requests.length, 2);
  assert.match(requests[1], new RegExp(`idPrefix=${historyPrefix}`));
});

test("useVersionedReadme aborts in-flight locale fetch on rapid switch and skips fetch when SSR initialReadmesHtml is empty", async () => {
  const abortedUrls = [];
  let resolveJa = null;
  const fetchImpl = (url, init) => {
    if (url.includes("locale=zh")) {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          abortedUrls.push(url);
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    }
    return new Promise((resolve) => {
      resolveJa = () =>
        resolve({
          ok: true,
          status: 200,
          json: async () => ({ html: '<h2 id="readme-ja">日本語</h2>', locale: "ja" }),
        });
    });
  };

  // Empty initialReadmesHtml on recommended version -> 0 fetches
  const emptyHarness = createHookHarness(fetchImpl);
  const emptyRes = emptyHarness.render(() =>
    emptyHarness.useVersionedReadme({
      selectedVersion: "2.0.0",
      recommendedVersion: "2.0.0",
      catalogLocale: "zh",
      renderedDocEndpoint: "/plugins/api/rendered-doc",
      generationId: "00000071",
      pluginId: "dev.turboism.plugin.empty",
      initialReadmesHtml: {},
    }),
  );
  assert.equal(emptyRes.status, "idle");
  assert.equal(abortedUrls.length, 0);

  // Rapid switch zh -> ja aborts zh and resolves ja cleanly
  const raceHarness = createHookHarness(fetchImpl);
  const raceOpts = {
    selectedVersion: "2.0.0",
    recommendedVersion: "2.0.0",
    renderedDocEndpoint: "/plugins/api/rendered-doc",
    generationId: "00000071",
    pluginId: "dev.turboism.plugin.mcp",
    initialReadmesHtml: { en: '<h2 id="readme-en">EN</h2>' },
  };
  raceHarness.render(() => raceHarness.useVersionedReadme({ ...raceOpts, catalogLocale: "zh" }));
  raceHarness.render(() => raceHarness.useVersionedReadme({ ...raceOpts, catalogLocale: "ja" }));
  assert.equal(abortedUrls.length, 1);
  assert.match(abortedUrls[0], /locale=zh/);

  resolveJa();
  await new Promise((r) => setTimeout(r, 10));
  const jaRes = raceHarness.render(() =>
    raceHarness.useVersionedReadme({ ...raceOpts, catalogLocale: "ja" }),
  );
  assert.equal(jaRes.status, "ready");
  assert.deepEqual(jaRes.readmesHtml, { ja: '<h2 id="readme-ja">日本語</h2>' });
});
