import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  RSS_CACHE_CONTROL,
  RSS_CONTENT_TYPE,
  buildDirectoryRssXml,
  createDirectoryRssResponse,
  createRssUnavailableResponse,
  escapeXml,
  getDirectoryRssPayload,
  matchesIfNoneMatch,
  resetDirectoryRssCacheForTest,
} from "../lib/rss.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function makePlugin(overrides = {}) {
  return {
    id: "dev.turboism.plugin.mcp",
    slug: "mcp",
    routePath: "/mcp",
    publisherSlug: "turboism",
    name: "MCP Bridge",
    summary: "Model Context Protocol bridge for Live2D Cubism.",
    localizations: {
      en: {
        name: "MCP Bridge",
        summary: "Model Context Protocol bridge for Live2D Cubism.",
      },
      "zh-Hans": {
        name: "MCP 桥接插件",
        summary: "面向 Live2D Cubism 的 MCP 协议桥接工具。",
      },
      ja: {
        name: "MCP ブリッジ",
        summary: "Live2D Cubism 向け MCP ブリッジ。",
      },
    },
    trust: "official",
    author: "Turboism",
    license: "Apache-2.0",
    category: "automation",
    tags: ["mcp", "ai"],
    latestVersion: "1.4.0",
    channel: "stable",
    publishedAt: "2026-09-10T12:00:00Z",
    downloadUrl: "https://github.com/turboism/Turboism/releases/download/v1.4.0/mcp.jar",
    turboismApi: "[1.0.0,2.0.0)",
    requiresCubism: false,
    cubismVersions: [],
    recommendedVersion: "1.4.0",
    recommendedChannel: "stable",
    recommendedDownloadUrl: "https://github.com/turboism/Turboism/releases/download/v1.4.0/mcp.jar",
    frameworkFloor: "1.0.0",
    runtime: "java",
    ...overrides,
  };
}

function makeSamplePlugins() {
  return [
    makePlugin({
      id: "com.alice.rig-helper",
      slug: "alice-rig-helper",
      routePath: "/alice/rig-helper",
      publisherSlug: "alice",
      verifiedOwnerLogin: "alice",
      name: "Rig Helper & <Tools>",
      summary: "Speeds up rigging & \"skinning\" 'workflows'\u0000\u0007\u000B\u001F\uFFFE.",
      localizations: {
        en: {
          name: "Rig Helper & <Tools>",
          summary: "Speeds up rigging & \"skinning\" 'workflows'\u0000\u0007\u000B\u001F\uFFFE.",
        },
        "zh-Hans": {
          name: "绑定助手",
          summary: "加速 Live2D 绑定流程。",
        },
      },
      trust: "reviewed-third-party",
      author: "Alice Studio",
      category: "rigging",
      latestVersion: "0.9.1-beta.1",
      channel: "preview",
      recommendedChannel: "preview",
      publishedAt: "2026-09-12T08:30:00Z",
    }),
    makePlugin({
      id: "dev.turboism.plugin.mcp",
      slug: "mcp",
      routePath: "/mcp",
      publisherSlug: "turboism",
      trust: "official",
      category: "automation",
      latestVersion: "1.4.0",
      channel: "stable",
      publishedAt: "2026-09-10T12:00:00Z",
    }),
    makePlugin({
      id: "com.bob.hidden-plugin",
      slug: "bob-hidden-plugin",
      routePath: "/bob/hidden-plugin",
      publisherSlug: "bob",
      verifiedOwnerLogin: "bob",
      name: "Secret Hidden Plugin",
      summary: "Must never appear in RSS feed.",
      trust: "reviewed-third-party",
      author: "Bob",
      category: "utility",
      latestVersion: "2.0.0",
      channel: "stable",
      publishedAt: "2026-09-20T00:00:00Z",
      hidden: true,
    }),
    makePlugin({
      id: "com.carol.older-tool",
      slug: "carol-older-tool",
      routePath: "/carol/older-tool",
      publisherSlug: "carol",
      verifiedOwnerLogin: "carol",
      name: "Older Tool",
      summary: "Published earlier.",
      localizations: {},
      trust: "reviewed-third-party",
      author: "Carol",
      category: "utility",
      latestVersion: "1.0.0",
      channel: "stable",
      publishedAt: "2026-08-01T00:00:00Z",
    }),
  ];
}

test("escapeXml strips illegal XML 1.0 control characters and escapes reserved entities in one pass", () => {
  const raw =
    "A & B <tag> \"quoted\" 'single' \u0000\u0008\u000B\u000C\u001F\u007F\uFFFE\uFFFF\t\n\r";
  const escaped = escapeXml(raw);

  assert.equal(escaped, "A &amp; B &lt;tag&gt; &quot;quoted&quot; &apos;single&apos; \t\n\r");
  assert.equal(escaped.includes("\u0000"), false);
  assert.equal(escaped.includes("\u001F"), false);
  assert.equal(escaped.includes("\uFFFE"), false);
  assert.equal(escaped.includes("&amp;amp;"), false);
});

test("buildDirectoryRssXml excludes hidden plugins, sorts by publishedAt desc, escapes XML, and uses canonical turboism.dev URLs", () => {
  resetDirectoryRssCacheForTest();
  const xml = buildDirectoryRssXml(makeSamplePlugins());

  assert.equal(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'), true);
  assert.equal(xml.includes('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">'), true);
  assert.equal(
    xml.includes(
      '<atom:link href="https://turboism.dev/plugins/rss.xml" rel="self" type="application/rss+xml" />',
    ),
    true,
  );
  assert.equal(xml.includes("plugin.turboism.dev"), false);

  // Hidden plugin must be excluded.
  assert.equal(xml.includes("Secret Hidden Plugin"), false);
  assert.equal(xml.includes("com.bob.hidden-plugin"), false);

  // XML entities escaped and illegal control characters stripped.
  assert.equal(xml.includes("Rig Helper &amp; &lt;Tools&gt; v0.9.1-beta.1"), true);
  assert.equal(
    xml.includes("Speeds up rigging &amp; &quot;skinning&quot; &apos;workflows&apos;."),
    true,
  );
  assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/.test(xml), false);

  // Items ordered by publishedAt descending: alice (Sep 12) -> mcp (Sep 10) -> carol (Aug 1).
  const aliceIdx = xml.indexOf(
    '<guid isPermaLink="false">turboism-plugin:com.alice.rig-helper@0.9.1-beta.1</guid>',
  );
  const mcpIdx = xml.indexOf(
    '<guid isPermaLink="false">turboism-plugin:dev.turboism.plugin.mcp@1.4.0</guid>',
  );
  const carolIdx = xml.indexOf(
    '<guid isPermaLink="false">turboism-plugin:com.carol.older-tool@1.0.0</guid>',
  );
  assert.ok(aliceIdx > 0 && mcpIdx > aliceIdx && carolIdx > mcpIdx);

  // Canonical item links use https://turboism.dev/plugins/...
  assert.equal(xml.includes("<link>https://turboism.dev/plugins/alice/rig-helper</link>"), true);
  assert.equal(xml.includes("<link>https://turboism.dev/plugins/mcp</link>"), true);
  assert.equal(xml.includes("<lastBuildDate>Sat, 12 Sep 2026 08:30:00 GMT</lastBuildDate>"), true);
});

test("buildDirectoryRssXml supports lang, channel, category, trust, and publisher filters and safely handles unknown values", () => {
  resetDirectoryRssCacheForTest();
  const plugins = makeSamplePlugins();

  const zhOfficialXml = buildDirectoryRssXml(plugins, {
    lang: "zh-CN",
    trust: "official",
    channel: "stable",
    category: "AUTOMATION",
  });
  assert.equal(zhOfficialXml.includes("<language>zh-CN</language>"), true);
  assert.equal(zhOfficialXml.includes("MCP 桥接插件 v1.4.0"), true);
  assert.equal(zhOfficialXml.includes("Rig Helper"), false);
  assert.equal(
    zhOfficialXml.includes(
      'href="https://turboism.dev/plugins/rss.xml?lang=zh-Hans&amp;channel=stable&amp;category=AUTOMATION&amp;trust=official"',
    ),
    true,
  );

  const publisherXml = buildDirectoryRssXml(plugins, { publisher: "ALICE" });
  assert.equal(
    publisherXml.includes("<link>https://turboism.dev/plugins/publishers/ALICE</link>"),
    true,
  );
  assert.equal(publisherXml.includes("com.alice.rig-helper"), true);
  assert.equal(publisherXml.includes("dev.turboism.plugin.mcp"), false);

  // Unknown lang/channel/trust fall back to defaults; unknown publisher/category return an empty channel without throwing.
  const emptyFilteredXml = buildDirectoryRssXml(plugins, {
    lang: "xx-UNKNOWN",
    channel: "invalid-channel",
    trust: "invalid-trust",
    publisher: "no such & publisher",
  });
  assert.equal(emptyFilteredXml.includes("<language>en</language>"), true);
  assert.equal(emptyFilteredXml.includes("<item>"), false);
  assert.equal(
    emptyFilteredXml.includes(
      'href="https://turboism.dev/plugins/rss.xml?publisher=no+such+%26+publisher"',
    ),
    true,
  );
  // Empty filtered channel still has a deterministic lastBuildDate from the snapshot.
  assert.equal(
    emptyFilteredXml.includes("<lastBuildDate>Sat, 12 Sep 2026 08:30:00 GMT</lastBuildDate>"),
    true,
  );
});

test("buildDirectoryRssXml handles missing or malformed publishedAt safely without Invalid Date", () => {
  resetDirectoryRssCacheForTest();
  const fallbackDate = new Date("2026-10-01T00:00:00Z");
  const xml = buildDirectoryRssXml(
    [
      makePlugin({
        id: "com.example.broken-date",
        slug: "broken-date",
        routePath: "/broken-date",
        publishedAt: "not-a-valid-date",
      }),
    ],
    { fallbackDate },
  );

  assert.equal(xml.includes("Invalid Date"), false);
  assert.equal(xml.includes("<lastBuildDate>Thu, 01 Oct 2026 00:00:00 GMT</lastBuildDate>"), true);
  assert.equal(xml.includes("<pubDate>Thu, 01 Oct 2026 00:00:00 GMT</pubDate>"), true);
});

test("createDirectoryRssResponse returns ETag, Cache-Control, 304 on If-None-Match, and empty body on HEAD", async () => {
  resetDirectoryRssCacheForTest();
  const plugins = makeSamplePlugins();
  const requestUrl = "https://turboism.dev/plugins/rss.xml?channel=stable";

  const firstPayload = getDirectoryRssPayload(plugins, { channel: "stable" });
  const secondPayload = getDirectoryRssPayload(plugins, { channel: "stable" });
  assert.equal(firstPayload.etag, secondPayload.etag);
  assert.equal(firstPayload.xml, secondPayload.xml);

  const getRes = createDirectoryRssResponse(new Request(requestUrl), plugins);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get("content-type"), RSS_CONTENT_TYPE);
  assert.equal(getRes.headers.get("cache-control"), RSS_CACHE_CONTROL);
  const etag = getRes.headers.get("etag");
  assert.ok(etag && etag.startsWith('"') && etag.endsWith('"'));
  const getBody = await getRes.text();
  assert.equal(getBody, firstPayload.xml);

  // Weak and exact If-None-Match return 304 Not Modified with empty body.
  assert.equal(matchesIfNoneMatch(etag, etag), true);
  assert.equal(matchesIfNoneMatch(`W/${etag}`, etag), true);
  assert.equal(matchesIfNoneMatch(`"other", ${etag}`, etag), true);
  assert.equal(matchesIfNoneMatch("*", etag), true);
  assert.equal(matchesIfNoneMatch('"mismatch"', etag), false);

  const notModifiedRes = createDirectoryRssResponse(
    new Request(requestUrl, { headers: { "if-none-match": `W/${etag}` } }),
    plugins,
  );
  assert.equal(notModifiedRes.status, 304);
  assert.equal(notModifiedRes.headers.get("etag"), etag);
  assert.equal(notModifiedRes.headers.get("cache-control"), RSS_CACHE_CONTROL);
  assert.equal(await notModifiedRes.text(), "");

  // HEAD returns 200 with identical headers and empty body.
  const headRes = createDirectoryRssResponse(new Request(requestUrl, { method: "HEAD" }), plugins, {
    headOnly: true,
  });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get("content-type"), RSS_CONTENT_TYPE);
  assert.equal(headRes.headers.get("cache-control"), RSS_CACHE_CONTROL);
  assert.equal(headRes.headers.get("etag"), etag);
  assert.equal(await headRes.text(), "");
});

test("createRssUnavailableResponse returns 503 with Cache-Control: no-store and app/rss.xml/route.ts wires dynamic, GET, HEAD, and 503 fallback", async () => {
  const getUnavailable = createRssUnavailableResponse(false);
  assert.equal(getUnavailable.status, 503);
  assert.equal(getUnavailable.headers.get("cache-control"), "no-store");
  assert.equal(getUnavailable.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.ok((await getUnavailable.text()).length > 0);

  const headUnavailable = createRssUnavailableResponse(true);
  assert.equal(headUnavailable.status, 503);
  assert.equal(headUnavailable.headers.get("cache-control"), "no-store");
  assert.equal(await headUnavailable.text(), "");

  const routeSource = readFileSync(path.join(REPO_ROOT, "app/rss.xml/route.ts"), "utf8");
  assert.match(routeSource, /export const dynamic = "force-dynamic"/);
  assert.match(routeSource, /export function GET\(/);
  assert.match(routeSource, /export function HEAD\(/);
  assert.match(routeSource, /getLiveDirectoryListingPlugins\(/);
  assert.match(routeSource, /createRssUnavailableResponse\(/);
});
