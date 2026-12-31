import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  DIRECTORY_RSS_ALTERNATES,
  DIRECTORY_RSS_PATH,
  buildDirectoryJsonLd,
  buildPluginJsonLd,
  buildPublisherRssAlternates,
  serializeJsonLd,
} from "../lib/seo.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function readRepoFile(relPath) {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

test("serializeJsonLd escapes HTML-significant characters and Unicode line separators while preserving JSON semantics", () => {
  const inertMarker = "</script><meta name=inert-jsonld-breakout-marker content=verified>";
  const payload = buildPluginJsonLd({
    name: `Plugin ${inertMarker} </SCRIPT> </ScRiPt>`,
    summary: `Safe C++ < 20 & Rust > 1 <!-- comment --> line\u2028sep\u2029end ${inertMarker}`,
    canonicalPath: "/plugins/inert-jsonld-verify-slug",
    recommendedVersion: "1.0.0",
  });

  const serialized = serializeJsonLd(payload);

  assert.equal(serialized.includes("<"), false, "serialized JSON-LD must not contain raw '<'");
  assert.equal(serialized.includes(">"), false, "serialized JSON-LD must not contain raw '>'");
  assert.equal(serialized.includes("&"), false, "serialized JSON-LD must not contain raw '&'");
  assert.equal(
    serialized.includes("\u2028"),
    false,
    "serialized JSON-LD must not contain raw U+2028",
  );
  assert.equal(
    serialized.includes("\u2029"),
    false,
    "serialized JSON-LD must not contain raw U+2029",
  );
  assert.equal(serialized.includes(inertMarker), false);
  assert.equal(serialized.includes("\\u003c/script\\u003e"), true);
  assert.equal(serialized.includes("\\u003c/SCRIPT\\u003e"), true);
  assert.equal(serialized.includes("\\u003c/ScRiPt\\u003e"), true);
  assert.equal(serialized.includes("\\u003c!--"), true);
  assert.equal(serialized.includes("--\\u003e"), true);
  assert.equal(serialized.includes("\\u0026"), true);
  assert.equal(serialized.includes("\\u2028"), true);
  assert.equal(serialized.includes("\\u2029"), true);
  assert.equal(serialized.includes("&lt;"), false, "must not destructively HTML-entity encode");

  assert.deepEqual(JSON.parse(serialized), payload);
});

test("serializeJsonLd preserves buildDirectoryJsonLd output and handles undefined safely", () => {
  const directoryLd = buildDirectoryJsonLd();
  const serialized = serializeJsonLd(directoryLd);

  assert.equal(serialized.includes("<"), false);
  assert.deepEqual(JSON.parse(serialized), directoryLd);
  assert.equal(serializeJsonLd(undefined), "null");
});

test("JSON-LD script injection sites use serializeJsonLd instead of raw JSON.stringify", () => {
  const layout = readRepoFile("app/layout.tsx");
  const detailPage = readRepoFile("app/[...slug]/page.tsx");

  assert.match(layout, /serializeJsonLd\(\s*buildDirectoryJsonLd\(\)\s*\)/);
  assert.doesNotMatch(layout, /JSON\.stringify\(\s*buildDirectoryJsonLd/);

  assert.match(detailPage, /serializeJsonLd\(\s*buildPluginJsonLd\(/);
  assert.doesNotMatch(detailPage, /JSON\.stringify\(\s*buildPluginJsonLd/);
});

test("RSS autodiscovery metadata constants and page alternates declarations stay wired across layout, plugin detail, and publisher pages", () => {
  assert.equal(DIRECTORY_RSS_PATH, "/plugins/rss.xml");
  assert.deepEqual(DIRECTORY_RSS_ALTERNATES, {
    "application/rss+xml": [
      {
        url: "/plugins/rss.xml",
        title: "Turboism Plugin Directory RSS Feed",
      },
    ],
  });

  const publisherAlternates = buildPublisherRssAlternates("alice", "Alice Studio");
  assert.deepEqual(publisherAlternates, {
    "application/rss+xml": [
      {
        url: "/plugins/rss.xml?publisher=alice",
        title: "Alice Studio · Turboism Plugin Directory RSS Feed",
      },
      {
        url: "/plugins/rss.xml",
        title: "Turboism Plugin Directory RSS Feed",
      },
    ],
  });

  const layout = readRepoFile("app/layout.tsx");
  const detailPage = readRepoFile("app/[...slug]/page.tsx");
  const publisherPage = readRepoFile("app/publishers/[slug]/page.tsx");

  assert.match(
    layout,
    /alternates:\s*\{\s*canonical:\s*BASE_PATH,\s*types:\s*DIRECTORY_RSS_ALTERNATES\s*\}/,
  );
  assert.match(
    detailPage,
    /alternates:\s*\{\s*canonical:\s*canonicalPath,\s*types:\s*DIRECTORY_RSS_ALTERNATES\s*\}/,
  );
  assert.match(
    publisherPage,
    /alternates:\s*\{\s*canonical:\s*canonicalPath,\s*types:\s*buildPublisherRssAlternates\(/,
  );
});
