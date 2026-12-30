import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { selectLocalizedReadme } from "../lib/localized-doc.mjs";
import { resetPluginChangelogCacheForTest } from "../lib/catalog-v2/changelog.mjs";
import { resetPluginReadmeCacheForTest } from "../lib/catalog-v2/readme.mjs";
import {
  IMMUTABLE_RENDERED_DOC_CACHE_CONTROL,
  buildHistoryChangelogIdPrefix,
  resetRenderedDocCacheForTest,
  serveRenderedVersionedDoc,
} from "../lib/versioned-doc-http.mjs";
import { buildRenderedDocUrl, loadVersionedDoc } from "../lib/versioned-doc-loader.mjs";

function makeFixtureGeneration() {
  const workDir = mkdtempSync(path.join(tmpdir(), "tb-rendered-doc-"));
  const generationId = "00000001";
  const genDir = path.join(workDir, "generations", generationId);
  const pluginId = "dev.turboism.plugin.sample";
  const version = "1.2.3";

  mkdirSync(path.join(genDir, "readmes", pluginId, version), { recursive: true });
  mkdirSync(path.join(genDir, "changelogs", pluginId, version), { recursive: true });
  writeFileSync(path.join(workDir, "current"), `${generationId}\n`, "utf8");

  writeFileSync(
    path.join(genDir, "readmes", pluginId, version, "README.md"),
    "# Sample Plugin\n\nSee [Guide](./docs/guide.md) and ![Demo](./docs/demo.png).\n\n<script>alert(1)</script>\n",
    "utf8",
  );
  writeFileSync(
    path.join(genDir, "readmes", pluginId, version, "README_zh.md"),
    "# 示例插件\n\n中文说明。\n",
    "utf8",
  );
  writeFileSync(
    path.join(genDir, "changelogs", pluginId, version, "CHANGELOG.md"),
    "## Added\n\n- Server-side sanitized changelog\n<img src=x onerror=alert(1)>\n",
    "utf8",
  );

  const plugin = {
    id: pluginId,
    slug: "sample",
    name: "Sample Plugin",
    repository: "https://github.com/turboism/sample-plugin",
    recommendedVersion: "2.0.0",
    releases: [
      {
        version,
        releaseUrl: "https://github.com/turboism/sample-plugin/releases/tag/v1.2.3",
        sourceRevision: "a".repeat(40),
      },
      {
        version: "2.0.0",
        releaseUrl: "https://github.com/turboism/sample-plugin/releases/tag/v2.0.0",
        sourceRevision: "b".repeat(40),
      },
    ],
  };

  const resolveRelease = async (reqPluginId, reqVersion) => {
    if (reqPluginId !== plugin.id) return null;
    const release = plugin.releases.find((r) => r.version === reqVersion);
    if (!release) return null;
    return { plugin, release, generationId };
  };

  return { workDir, generationId, pluginId, version, resolveRelease };
}

test("serveRenderedVersionedDoc renders sanitized README and CHANGELOG HTML with verified gitRef, idPrefix, and immutable cache headers", async () => {
  resetPluginReadmeCacheForTest();
  resetPluginChangelogCacheForTest();
  resetRenderedDocCacheForTest();

  const { workDir, generationId, pluginId, version, resolveRelease } = makeFixtureGeneration();
  try {
    const readmeUrl = buildRenderedDocUrl({
      endpoint: "https://turboism.dev/plugins/api/rendered-doc",
      kind: "readme",
      generationId,
      pluginId,
      version,
      locale: "en",
      idPrefix: "readme-",
    });

    const readmeRes = await serveRenderedVersionedDoc(
      new Request(readmeUrl),
      { dir: workDir, resolveRelease },
      false,
    );
    assert.equal(readmeRes.status, 200);
    assert.equal(readmeRes.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(readmeRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(readmeRes.headers.get("cache-control"), IMMUTABLE_RENDERED_DOC_CACHE_CONTROL);

    const readmeJson = await readmeRes.json();
    assert.equal(readmeJson.locale, "en");
    assert.match(readmeJson.html, /<h2 id="readme-sample-plugin">Sample Plugin<\/h2>/);
    assert.match(
      readmeJson.html,
      /https:\/\/github\.com\/turboism\/sample-plugin\/blob\/v1\.2\.3\/docs\/guide\.md/,
    );
    assert.match(
      readmeJson.html,
      /https:\/\/raw\.githubusercontent\.com\/turboism\/sample-plugin\/v1\.2\.3\/docs\/demo\.png/,
    );
    assert.doesNotMatch(readmeJson.html, /<script/i);

    const zhUrl = buildRenderedDocUrl({
      endpoint: "https://turboism.dev/plugins/api/rendered-doc",
      kind: "readme",
      generationId,
      pluginId,
      version,
      locale: "zh",
      idPrefix: "readme-",
    });
    const zhRes = await serveRenderedVersionedDoc(
      new Request(zhUrl),
      { dir: workDir, resolveRelease },
      false,
    );
    assert.equal(zhRes.status, 200);
    const zhJson = await zhRes.json();
    assert.equal(zhJson.locale, "zh");
    assert.match(zhJson.html, /示例插件/);

    const historyPrefix = buildHistoryChangelogIdPrefix(version);
    const changelogUrl = buildRenderedDocUrl({
      endpoint: "https://turboism.dev/plugins/api/rendered-doc",
      kind: "changelog",
      generationId,
      pluginId,
      version,
      locale: "en",
      idPrefix: historyPrefix,
    });
    const changelogRes = await serveRenderedVersionedDoc(
      new Request(changelogUrl),
      { dir: workDir, resolveRelease },
      false,
    );
    assert.equal(changelogRes.status, 200);
    const changelogJson = await changelogRes.json();
    assert.match(changelogJson.html, new RegExp(`id="${historyPrefix}added"`));
    assert.doesNotMatch(changelogJson.html, /onerror/i);

    // HEAD returns headers with empty body
    const headRes = await serveRenderedVersionedDoc(
      new Request(readmeUrl),
      { dir: workDir, resolveRelease },
      true,
    );
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), "");
    assert.equal(headRes.headers.get("cache-control"), IMMUTABLE_RENDERED_DOC_CACHE_CONTROL);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("serveRenderedVersionedDoc strictly rejects invalid parameters, path traversal, disallowed idPrefix, and missing docs", async () => {
  resetPluginReadmeCacheForTest();
  resetPluginChangelogCacheForTest();
  resetRenderedDocCacheForTest();

  const { workDir, generationId, pluginId, version, resolveRelease } = makeFixtureGeneration();
  try {
    const base = "https://turboism.dev/plugins/api/rendered-doc";
    const badQueries = [
      `kind=other&generationId=${generationId}&pluginId=${pluginId}&version=${version}&locale=en`,
      `kind=readme&generationId=../00000001&pluginId=${pluginId}&version=${version}&locale=en`,
      `kind=readme&generationId=0&pluginId=${pluginId}&version=${version}&locale=en`,
      `kind=readme&generationId=${generationId}&pluginId=../evil&version=${version}&locale=en`,
      `kind=readme&generationId=${generationId}&pluginId=${pluginId}&version=../1.0.0&locale=en`,
      `kind=readme&generationId=${generationId}&pluginId=${pluginId}&version=${version}&locale=fr`,
      `kind=readme&generationId=${generationId}&pluginId=${pluginId}&version=${version}&locale=en&idPrefix=changelog-`,
      `kind=changelog&generationId=${generationId}&pluginId=${pluginId}&version=${version}&locale=en&idPrefix=arbitrary-`,
      `kind=changelog&generationId=${generationId}&pluginId=${pluginId}&version=${version}&locale=en&idPrefix=history-changelog-9-9-9-`,
    ];

    for (const qs of badQueries) {
      const res = await serveRenderedVersionedDoc(
        new Request(`${base}?${qs}`),
        { dir: workDir, resolveRelease },
        false,
      );
      assert.equal(res.status, 400, `Expected 400 for query: ${qs}`);
      assert.equal(res.headers.get("cache-control"), "no-store");
    }

    // Missing locale returns 404
    const missingLocale = await serveRenderedVersionedDoc(
      new Request(
        `${base}?kind=readme&generationId=${generationId}&pluginId=${pluginId}&version=${version}&locale=ko`,
      ),
      { dir: workDir, resolveRelease },
      false,
    );
    assert.equal(missingLocale.status, 404);

    // Unknown release version returns 404
    const missingRelease = await serveRenderedVersionedDoc(
      new Request(
        `${base}?kind=readme&generationId=${generationId}&pluginId=${pluginId}&version=9.9.9&locale=en`,
      ),
      { dir: workDir, resolveRelease },
      false,
    );
    assert.equal(missingRelease.status, 404);

    // Hidden / absent plugin returns 404
    const hiddenPlugin = await serveRenderedVersionedDoc(
      new Request(
        `${base}?kind=readme&generationId=${generationId}&pluginId=dev.turboism.hidden&version=${version}&locale=en`,
      ),
      { dir: workDir, resolveRelease: async () => null },
      false,
    );
    assert.equal(hiddenPlugin.status, 404);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("loadVersionedDoc in rendered-json mode fetches sanitized HTML, falls back to English, and caches English", async () => {
  const requested = [];
  const res = await loadVersionedDoc({
    version: "1.2.3",
    locale: "ko",
    buildUrl: (loc) =>
      buildRenderedDocUrl({
        endpoint: "/plugins/api/rendered-doc",
        kind: "changelog",
        generationId: "00000001",
        pluginId: "dev.turboism.plugin.sample",
        version: "1.2.3",
        locale: loc,
        idPrefix: "changelog-",
      }),
    responseFormat: "rendered-json",
    signal: new AbortController().signal,
    fetchImpl: async (url) => {
      requested.push(url);
      if (url.includes("locale=ko")) {
        return { ok: false, status: 404, json: async () => ({ error: { code: "not_found" } }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ html: '<h2 id="changelog-added">Added</h2>', locale: "en" }),
      };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.resolvedLocale, "en");
  assert.deepEqual(res.docs, { en: '<h2 id="changelog-added">Added</h2>' });
  assert.equal(res.englishContent, '<h2 id="changelog-added">Added</h2>');
  assert.equal(requested.length, 2);
  assert.match(requested[0], /locale=ko/);
  assert.match(requested[1], /locale=en/);

  const selected = selectLocalizedReadme(res.docs, "ko");
  assert.equal(selected.content, '<h2 id="changelog-added">Added</h2>');
  assert.equal(selected.locale, "en");
});
