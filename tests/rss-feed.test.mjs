import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  getLiveDirectoryListingPlugins,
  resetLiveOwnershipStateForTest,
} from "../lib/directory.ts";
import {
  BASE_URL,
  DIRECTORY_RSS_ALTERNATES,
  DIRECTORY_RSS_PATH,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_ORIGIN,
  buildPublisherRssAlternates,
} from "../lib/seo.ts";
import { deployPair, makeCatalog, makePlugin } from "./catalog-v2/fixtures.mjs";
import {
  DEFAULT_RSS_MAX_ITEMS,
  MAX_RSS_SNAPSHOT_CACHE_ENTRIES,
  RSS_CACHE_CONTROL,
  RSS_CONTENT_TYPE,
  buildDirectoryRssXml,
  createDirectoryRssResponse,
  createDirectoryRssUnavailableResponse,
  escapeXml,
  formatRssDate,
  getDirectoryRssPayload,
  matchesIfNoneMatch,
  resetDirectoryRssCacheForTest,
} from "../lib/rss.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function makeListingPlugin(overrides = {}) {
  return {
    id: "dev.turboism.plugin.sample",
    slug: "sample",
    routePath: "/sample",
    publisherSlug: "turboism",
    name: "Sample Plugin",
    summary: "A sample plugin summary.",
    localizations: {
      en: { name: "Sample Plugin", summary: "A sample plugin summary." },
      "zh-Hans": { name: "示例插件", summary: "示例插件简介。" },
      ja: { name: "サンプルプラグイン", summary: "サンプルの概要。" },
    },
    trust: "official",
    author: "Turboism",
    license: "MIT",
    category: "utility",
    tags: ["utility"],
    latestVersion: "1.0.0",
    channel: "stable",
    publishedAt: "2026-10-15T10:30:00Z",
    downloadUrl: "https://example.com/sample.jar",
    turboismApi: "[1.0.0,)",
    requiresCubism: false,
    cubismVersions: [],
    recommendedVersion: "1.0.0",
    recommendedChannel: "stable",
    recommendedDownloadUrl: "https://example.com/sample.jar",
    frameworkFloor: "1.0.0",
    runtime: "java",
    ...overrides,
  };
}

function buildFixturePlugins() {
  return [
    makeListingPlugin({
      id: "com.alice.rig-helper",
      slug: "alice-rig-helper",
      routePath: "/alice/rig-helper",
      publisherSlug: "alice",
      verifiedOwnerLogin: "alice",
      name: "Rig & Pose <Helper>",
      summary: "Helps with \u0000control\u0007 chars & <unsafe> 'quotes' \"double\"",
      localizations: {
        en: {
          name: "Rig & Pose <Helper>",
          summary: "Helps with \u0000control\u0007 chars & <unsafe> 'quotes' \"double\"",
        },
        "zh-Hans": {
          name: "绑定助手",
          summary: "帮助处理绑定与姿态 <参数> & 曲线。",
        },
      },
      trust: "reviewed-third-party",
      author: "Alice Studio",
      category: "rigging",
      latestVersion: "2.1.0-beta.1",
      channel: "preview",
      publishedAt: "2026-10-20T08:00:00Z",
    }),
    makeListingPlugin({
      id: "dev.turboism.plugin.mcp",
      slug: "mcp",
      routePath: "/mcp",
      publisherSlug: "turboism",
      name: "MCP Bridge",
      summary: "Model Context Protocol bridge for Live2D Cubism.",
      localizations: {
        en: { name: "MCP Bridge", summary: "Model Context Protocol bridge for Live2D Cubism." },
        "zh-Hans": { name: "MCP 桥接", summary: "用于 Live2D Cubism 的 MCP 桥接插件。" },
      },
      trust: "official",
      author: "Turboism",
      category: "automation",
      latestVersion: "1.4.0",
      channel: "stable",
      publishedAt: "2026-10-18T12:00:00Z",
    }),
    makeListingPlugin({
      id: "com.bob.quick-export",
      slug: "bob-quick-export",
      routePath: "/bob/quick-export",
      publisherSlug: "bob",
      verifiedOwnerLogin: "bob",
      name: "Quick Export",
      summary: "Fast batch exporter.",
      localizations: {
        en: { name: "Quick Export", summary: "Fast batch exporter." },
      },
      trust: "reviewed-third-party",
      author: "Bob",
      category: "workflow",
      latestVersion: "0.9.0",
      channel: "stable",
      publishedAt: "2026-10-19T12:00:00Z",
    }),
  ];
}

test("escapeXml strips XML 1.0 illegal control characters and escapes entities in a single pass", () => {
  const input = "\u0000\u0008\t\n\u000B\u000C\r\u000E\u001F\u007F\uFFFE\uFFFF&<>\"'&amp;日本語🚀";
  assert.equal(escapeXml(input), "\t\n\r&amp;&lt;&gt;&quot;&apos;&amp;amp;日本語🚀");
});

test("buildDirectoryRssXml sorts descending by publishedAt, escapes XML, and emits canonical URLs", () => {
  resetDirectoryRssCacheForTest();
  const plugins = buildFixturePlugins();
  const xml = buildDirectoryRssXml(plugins);

  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n/);
  assert.match(xml, /<rss version="2\.0" xmlns:atom="http:\/\/www\.w3\.org\/2005\/Atom">/);
  assert.match(xml, /<title>Turboism Plugin Directory<\/title>/);
  assert.match(xml, /<link>https:\/\/turboism\.dev\/plugins<\/link>/);
  assert.match(xml, /<language>en<\/language>/);
  assert.match(
    xml,
    /<atom:link href="https:\/\/turboism\.dev\/plugins\/rss\.xml" rel="self" type="application\/rss\+xml" \/>/,
  );
  assert.match(xml, /<lastBuildDate>Tue, 20 Oct 2026 08:00:00 GMT<\/lastBuildDate>/);

  // Verify descending publishedAt order: alice (Oct 20) -> bob (Oct 19) -> mcp (Oct 18)
  const guids = [...xml.matchAll(/<guid isPermaLink="false">([^<]+)<\/guid>/g)].map((m) => m[1]);
  assert.deepEqual(guids, [
    "turboism-plugin:com.alice.rig-helper@2.1.0-beta.1",
    "turboism-plugin:com.bob.quick-export@0.9.0",
    "turboism-plugin:dev.turboism.plugin.mcp@1.4.0",
  ]);

  // Verify canonical links for both third-party and official plugins
  assert.match(xml, /<link>https:\/\/turboism\.dev\/plugins\/alice\/rig-helper<\/link>/);
  assert.match(xml, /<link>https:\/\/turboism\.dev\/plugins\/bob\/quick-export<\/link>/);
  assert.match(xml, /<link>https:\/\/turboism\.dev\/plugins\/mcp<\/link>/);

  // Verify XML escaping and illegal control char stripping in title & description
  assert.match(xml, /<title>Rig &amp; Pose &lt;Helper&gt; v2\.1\.0-beta\.1<\/title>/);
  assert.equal(xml.includes("\u0000"), false);
  assert.equal(xml.includes("\u0007"), false);
  assert.match(
    xml,
    /Helps with control chars &amp; &lt;unsafe&gt; &apos;quotes&apos; &quot;double&quot;/,
  );
});

test("buildDirectoryRssXml handles missing or invalid publishedAt gracefully with safe fallback", () => {
  resetDirectoryRssCacheForTest();
  const fallback = "2026-11-01T00:00:00Z";
  const plugins = [
    makeListingPlugin({
      id: "com.example.invalid-date",
      slug: "invalid-date",
      routePath: "/invalid-date",
      publishedAt: "not-a-valid-date",
    }),
    makeListingPlugin({
      id: "com.example.empty-date",
      slug: "empty-date",
      routePath: "/empty-date",
      publishedAt: "",
    }),
  ];

  const xml = buildDirectoryRssXml(plugins, { fallbackLastBuildDate: fallback });
  assert.match(xml, /<lastBuildDate>Sun, 01 Nov 2026 00:00:00 GMT<\/lastBuildDate>/);
  assert.equal(formatRssDate("invalid", fallback), "Sun, 01 Nov 2026 00:00:00 GMT");
  const guids = [...xml.matchAll(/<guid isPermaLink="false">([^<]+)<\/guid>/g)].map((m) => m[1]);
  // Deterministic tie-break by id when timestamps are equal (0)
  assert.deepEqual(guids, [
    "turboism-plugin:com.example.empty-date@1.0.0",
    "turboism-plugin:com.example.invalid-date@1.0.0",
  ]);
});

test("buildDirectoryRssXml supports lang, channel, category, trust, publisher filters and safe unknown fallbacks", () => {
  resetDirectoryRssCacheForTest();
  const plugins = buildFixturePlugins();

  // Locale + trust filter
  const zhOfficial = buildDirectoryRssXml(plugins, { lang: "zh-Hans", trust: "official" });
  assert.match(zhOfficial, /<language>zh-CN<\/language>/);
  assert.match(zhOfficial, /<title>MCP 桥接 v1\.4\.0<\/title>/);
  assert.match(
    zhOfficial,
    /<atom:link href="https:\/\/turboism\.dev\/plugins\/rss\.xml\?lang=zh-Hans&amp;trust=official" rel="self" type="application\/rss\+xml" \/>/,
  );
  assert.equal((zhOfficial.match(/<item>/g) ?? []).length, 1);

  // Channel filter
  const previewOnly = buildDirectoryRssXml(plugins, { channel: "preview" });
  assert.equal((previewOnly.match(/<item>/g) ?? []).length, 1);
  assert.match(previewOnly, /turboism-plugin:com\.alice\.rig-helper@2\.1\.0-beta\.1/);

  // Category filter (case-insensitive)
  const workflowOnly = buildDirectoryRssXml(plugins, { category: "WORKFLOW" });
  assert.equal((workflowOnly.match(/<item>/g) ?? []).length, 1);
  assert.match(workflowOnly, /turboism-plugin:com\.bob\.quick-export@0\.9\.0/);
  assert.match(
    workflowOnly,
    /<atom:link href="https:\/\/turboism\.dev\/plugins\/rss\.xml\?category=workflow" rel="self" type="application\/rss\+xml" \/>/,
  );

  // Publisher filter (case-insensitive) and publisher HTML link
  const aliceOnly = buildDirectoryRssXml(plugins, { publisher: "ALICE" });
  assert.equal((aliceOnly.match(/<item>/g) ?? []).length, 1);
  assert.match(aliceOnly, /<link>https:\/\/turboism\.dev\/plugins\/publishers\/ALICE<\/link>/);

  // Unknown lang / channel / trust fall back to safe defaults (en, all, all)
  const unknownDefaults = buildDirectoryRssXml(plugins, {
    lang: "xx-UNKNOWN",
    channel: "nightly-bogus",
    trust: "untrusted-bogus",
  });
  assert.match(unknownDefaults, /<language>en<\/language>/);
  assert.equal((unknownDefaults.match(/<item>/g) ?? []).length, 3);
  assert.match(
    unknownDefaults,
    /<atom:link href="https:\/\/turboism\.dev\/plugins\/rss\.xml" rel="self" type="application\/rss\+xml" \/>/,
  );

  // Unknown category / publisher return empty channel with properly encoded self URL
  const emptyUnknown = buildDirectoryRssXml(plugins, {
    category: "unknown & <cat>",
    publisher: "nobody here",
  });
  assert.equal((emptyUnknown.match(/<item>/g) ?? []).length, 0);
  assert.match(
    emptyUnknown,
    /<atom:link href="https:\/\/turboism\.dev\/plugins\/rss\.xml\?category=unknown\+%26\+%3Ccat%3E&amp;publisher=nobody\+here" rel="self" type="application\/rss\+xml" \/>/,
  );
  // Empty filtered feed omits lastBuildDate instead of inheriting unrelated catalog timestamps
  assert.doesNotMatch(emptyUnknown, /<lastBuildDate>/);

  // Publishing a newer unrelated plugin must not change lastBuildDate or ETag on filtered feeds
  const emptyBefore = getDirectoryRssPayload(plugins, {
    category: "unknown & <cat>",
    publisher: "nobody here",
  });
  const bobBefore = getDirectoryRssPayload(plugins, { publisher: "bob" });
  assert.match(bobBefore.xml, /<lastBuildDate>Mon, 19 Oct 2026 12:00:00 GMT<\/lastBuildDate>/);

  const withUnrelatedNewerRelease = [
    ...plugins,
    makeListingPlugin({
      id: "com.charlie.brand-new",
      slug: "charlie-brand-new",
      routePath: "/charlie/brand-new",
      publisherSlug: "charlie",
      verifiedOwnerLogin: "charlie",
      category: "animation",
      publishedAt: "2026-12-31T23:59:59Z",
    }),
  ];

  const emptyAfter = getDirectoryRssPayload(withUnrelatedNewerRelease, {
    category: "unknown & <cat>",
    publisher: "nobody here",
  });
  assert.equal(emptyAfter.etag, emptyBefore.etag);
  assert.equal(emptyAfter.xml, emptyBefore.xml);

  const bobAfter = getDirectoryRssPayload(withUnrelatedNewerRelease, { publisher: "bob" });
  assert.equal(bobAfter.etag, bobBefore.etag);
  assert.equal(bobAfter.xml, bobBefore.xml);
});

test("buildDirectoryRssXml caps default output to DEFAULT_RSS_MAX_ITEMS and respects custom limits", () => {
  resetDirectoryRssCacheForTest();
  assert.equal(DEFAULT_RSS_MAX_ITEMS, 30);
  const bulk = Array.from({ length: 45 }, (_, index) =>
    makeListingPlugin({
      id: `com.example.plugin-${String(index).padStart(2, "0")}`,
      slug: `plugin-${index}`,
      routePath: `/plugin-${index}`,
      latestVersion: `1.${index}.0`,
      publishedAt: new Date(Date.UTC(2026, 9, 1, 0, 0, 0) + index * 3600_000).toISOString(),
    }),
  );

  const defaultXml = buildDirectoryRssXml(bulk);
  assert.equal((defaultXml.match(/<item>/g) ?? []).length, DEFAULT_RSS_MAX_ITEMS);
  assert.match(defaultXml, /turboism-plugin:com\.example\.plugin-44@1\.44\.0/);
  assert.doesNotMatch(defaultXml, /turboism-plugin:com\.example\.plugin-14@1\.14\.0/);

  assert.equal((buildDirectoryRssXml(bulk, { limit: 5 }).match(/<item>/g) ?? []).length, 5);
  assert.equal((buildDirectoryRssXml(bulk, { limit: 0 }).match(/<item>/g) ?? []).length, 1);
  assert.equal(
    (buildDirectoryRssXml(bulk, { limit: Number.NaN }).match(/<item>/g) ?? []).length,
    DEFAULT_RSS_MAX_ITEMS,
  );
});

test("getDirectoryRssPayload computes deterministic ETag, caches with bounded LRU, and invalidates on updates", () => {
  resetDirectoryRssCacheForTest();
  const plugins = buildFixturePlugins();

  const first = getDirectoryRssPayload(plugins);
  assert.match(first.etag, /^"[0-9a-f]+-[0-9a-f]+"$/);

  const second = getDirectoryRssPayload(plugins, { lang: "bogus", channel: "bogus" });
  assert.equal(second.xml, first.xml);
  assert.equal(second.etag, first.etag);

  const updated = plugins.map((plugin, idx) =>
    idx === 0 ? { ...plugin, latestVersion: "2.2.0" } : plugin,
  );
  const third = getDirectoryRssPayload(updated);
  assert.notEqual(third.etag, first.etag);

  // Exercise bounded LRU eviction beyond MAX_RSS_SNAPSHOT_CACHE_ENTRIES
  for (let i = 0; i < MAX_RSS_SNAPSHOT_CACHE_ENTRIES + 5; i += 1) {
    const payload = getDirectoryRssPayload(plugins, { publisher: `pub-${i}` });
    assert.match(payload.etag, /^"[0-9a-f]+-[0-9a-f]+"$/);
  }
});

test("matchesIfNoneMatch and createDirectoryRssResponse handle GET, HEAD, 304, canonical host, and 503", async () => {
  resetDirectoryRssCacheForTest();
  const etag = '"deadbeef01234567-100"';
  assert.equal(matchesIfNoneMatch(null, etag), false);
  assert.equal(matchesIfNoneMatch("", etag), false);
  assert.equal(matchesIfNoneMatch("   ", etag), false);
  assert.equal(matchesIfNoneMatch('"other"', etag), false);
  assert.equal(matchesIfNoneMatch(etag, etag), true);
  assert.equal(matchesIfNoneMatch(`W/${etag}`, etag), true);
  assert.equal(matchesIfNoneMatch(`"other", W/${etag}, "third"`, etag), true);
  assert.equal(matchesIfNoneMatch("*", etag), true);

  const plugins = buildFixturePlugins();

  // Request coming via legacy host still emits canonical turboism.dev URLs
  const getRes = createDirectoryRssResponse(
    new Request("https://plugin.turboism.dev/plugins/rss.xml?lang=zh-Hans&trust=official"),
    plugins,
  );
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get("content-type"), RSS_CONTENT_TYPE);
  assert.equal(getRes.headers.get("cache-control"), RSS_CACHE_CONTROL);
  const responseEtag = getRes.headers.get("etag");
  assert.ok(responseEtag, "200 response must include ETag");
  const body = await getRes.text();
  assert.match(
    body,
    /<atom:link href="https:\/\/turboism\.dev\/plugins\/rss\.xml\?lang=zh-Hans&amp;trust=official"/,
  );
  assert.doesNotMatch(body, /plugin\.turboism\.dev/);

  // HEAD returns 200 with empty body and matching headers
  const headRes = createDirectoryRssResponse(
    new Request("https://turboism.dev/plugins/rss.xml?lang=zh-Hans&trust=official", {
      method: "HEAD",
    }),
    plugins,
    { headOnly: true },
  );
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("content-type"), RSS_CONTENT_TYPE);
  assert.equal(headRes.headers.get("cache-control"), RSS_CACHE_CONTROL);
  assert.equal(headRes.headers.get("etag"), responseEtag);
  assert.equal(await headRes.text(), "");

  // Matching If-None-Match (exact and weak) returns 304 Not Modified with empty body
  for (const headerValue of [responseEtag, `W/${responseEtag}`, "*"]) {
    const notModifiedRes = createDirectoryRssResponse(
      new Request("https://turboism.dev/plugins/rss.xml?lang=zh-Hans&trust=official", {
        headers: { "if-none-match": headerValue },
      }),
      plugins,
    );
    assert.equal(notModifiedRes.status, 304);
    assert.equal(notModifiedRes.headers.get("etag"), responseEtag);
    assert.equal(notModifiedRes.headers.get("cache-control"), RSS_CACHE_CONTROL);
    assert.equal(await notModifiedRes.text(), "");
  }

  // Mismatched If-None-Match returns 200 with full XML
  const mismatchedRes = createDirectoryRssResponse(
    new Request("https://turboism.dev/plugins/rss.xml?lang=zh-Hans&trust=official", {
      headers: { "if-none-match": '"stale-etag"' },
    }),
    plugins,
  );
  assert.equal(mismatchedRes.status, 200);
  assert.equal(await mismatchedRes.text(), body);

  // 503 unavailable degradation for GET and HEAD
  const unavailableGet = createDirectoryRssUnavailableResponse(false);
  assert.equal(unavailableGet.status, 503);
  assert.equal(unavailableGet.headers.get("cache-control"), "no-store");
  assert.equal(unavailableGet.headers.get("etag"), null);
  assert.match(await unavailableGet.text(), /temporarily unavailable/i);

  const unavailableHead = createDirectoryRssUnavailableResponse(true);
  assert.equal(unavailableHead.status, 503);
  assert.equal(unavailableHead.headers.get("cache-control"), "no-store");
  assert.equal(await unavailableHead.text(), "");
});

test("live directory RSS feed excludes hidden plugins via getLiveDirectoryListingPlugins", async () => {
  resetLiveOwnershipStateForTest();
  resetDirectoryRssCacheForTest();
  const tempRoot = mkdtempSync(path.join(tmpdir(), "rss-hidden-test-"));
  try {
    const visiblePlugin = makePlugin({
      id: "com.alice.visible-tool",
      slug: "alice-visible-tool",
      trust: "reviewed-third-party",
      name: "Visible Tool",
      summary: "Publicly visible tool.",
    });
    const hiddenPlugin = makePlugin({
      id: "com.alice.hidden-tool",
      slug: "alice-hidden-tool",
      trust: "reviewed-third-party",
      name: "Hidden Tool",
      summary: "Temporarily unlisted tool.",
    });
    const catalog = makeCatalog({ plugins: [visiblePlugin, hiddenPlugin], catalogVersion: 1 });
    deployPair(tempRoot, {
      catalog,
      keyId: "turboism-official-v1",
      purpose: "production",
      generationId: "00000001",
    });
    const ownershipFile = path.join(tempRoot, "ownership.json");
    writeFileSync(
      ownershipFile,
      JSON.stringify({
        format: "turboism.plugin.ownership",
        schemaVersion: 1,
        claims: {
          "com.alice.visible-tool": {
            slug: "alice-visible-tool",
            ownerGithubId: 1001,
            ownerLogin: "alice",
            repoId: 2001,
            repository: "https://github.com/alice/visible-tool",
            claimedAt: "2026-09-01T12:00:00Z",
          },
          "com.alice.hidden-tool": {
            slug: "alice-hidden-tool",
            ownerGithubId: 1001,
            ownerLogin: "alice",
            repoId: 2002,
            repository: "https://github.com/alice/hidden-tool",
            claimedAt: "2026-09-01T12:00:00Z",
            hidden: true,
          },
        },
      }),
      "utf8",
    );

    const visiblePlugins = await getLiveDirectoryListingPlugins({
      dir: tempRoot,
      trustedKeysFile: path.join(tempRoot, "trusted-keys.json"),
      ownershipFile,
      env: {},
    });
    assert.deepEqual(
      visiblePlugins.map((plugin) => plugin.id),
      ["com.alice.visible-tool"],
    );
    const xml = buildDirectoryRssXml(visiblePlugins);
    assert.match(xml, /turboism-plugin:com\.alice\.visible-tool@/);
    assert.doesNotMatch(xml, /turboism-plugin:com\.alice\.hidden-tool@/);
    assert.match(xml, /<link>https:\/\/turboism\.dev\/plugins\/alice\/visible-tool<\/link>/);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
    resetLiveOwnershipStateForTest();
    resetDirectoryRssCacheForTest();
  }
});

test("app/rss.xml/route.ts exports force-dynamic, GET, HEAD, and 503 degradation", () => {
  const routeSource = readFileSync(path.join(REPO_ROOT, "app/rss.xml/route.ts"), "utf8");
  assert.match(routeSource, /export const dynamic = "force-dynamic";/);
  assert.match(routeSource, /export function GET\(/);
  assert.match(routeSource, /export function HEAD\(/);
  assert.match(routeSource, /getLiveDirectoryListingPlugins/);
  assert.match(routeSource, /createDirectoryRssUnavailableResponse/);
});

test("anti-drift: RSS feed atom:link self and site metadata share lib/seo.ts single source of truth with HTML autodiscovery", () => {
  resetDirectoryRssCacheForTest();
  const rssSource = readFileSync(path.join(REPO_ROOT, "lib/rss.ts"), "utf8");

  // lib/rss.ts must import shared site/feed constants from lib/seo.ts and never redefine them locally
  assert.match(
    rssSource,
    /import\s*\{[^}]*\bBASE_URL\b[^}]*\bDIRECTORY_RSS_PATH\b[^}]*\bSITE_DESCRIPTION\b[^}]*\bSITE_NAME\b[^}]*\bSITE_ORIGIN\b[^}]*\}\s*from\s*"\.\/seo\.ts";/,
  );
  assert.doesNotMatch(
    rssSource,
    /\b(?:export\s+)?const\s+(?:SITE_ORIGIN|BASE_PATH|BASE_URL|SITE_NAME|SITE_DESCRIPTION|DIRECTORY_RSS_PATH)\b/,
  );

  const plugins = buildFixturePlugins();

  // Directory-wide feed atom:link self must match HTML autodiscovery URL resolved against SITE_ORIGIN
  const directoryAutodiscovery = DIRECTORY_RSS_ALTERNATES["application/rss+xml"];
  assert.ok(Array.isArray(directoryAutodiscovery) && directoryAutodiscovery.length > 0);
  const directoryFeedPath = directoryAutodiscovery[0].url;
  assert.equal(directoryFeedPath, DIRECTORY_RSS_PATH);

  const defaultXml = buildDirectoryRssXml(plugins);
  const expectedDirectorySelfUrl = new URL(directoryFeedPath, SITE_ORIGIN).toString();
  assert.ok(
    defaultXml.includes(
      `<atom:link href="${escapeXml(expectedDirectorySelfUrl)}" rel="self" type="application/rss+xml" />`,
    ),
  );
  assert.ok(defaultXml.includes(`<title>${escapeXml(SITE_NAME)}</title>`));
  assert.ok(defaultXml.includes(`<link>${escapeXml(BASE_URL)}</link>`));
  assert.ok(defaultXml.includes(`<description>${escapeXml(SITE_DESCRIPTION)}</description>`));

  // Publisher-scoped feed atom:link self must match publisher page HTML autodiscovery URL
  const publisherAutodiscovery = buildPublisherRssAlternates("alice", "Alice Studio")[
    "application/rss+xml"
  ];
  assert.ok(Array.isArray(publisherAutodiscovery) && publisherAutodiscovery.length > 0);
  const publisherFeedPath = publisherAutodiscovery[0].url;
  const expectedPublisherSelfUrl = new URL(publisherFeedPath, SITE_ORIGIN).toString();

  const publisherXml = buildDirectoryRssXml(plugins, { publisher: "alice" });
  assert.ok(
    publisherXml.includes(
      `<atom:link href="${escapeXml(expectedPublisherSelfUrl)}" rel="self" type="application/rss+xml" />`,
    ),
  );
});
