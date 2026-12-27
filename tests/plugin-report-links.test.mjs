import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DIRECTORY_REPORT_URL,
  SECURITY_ADVISORY_URL,
  buildPluginReportUrl,
} from "../lib/directory-view.mjs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("shared report and security advisory URL constants match repository issue template config", () => {
  assert.equal(
    DIRECTORY_REPORT_URL,
    "https://github.com/turboism/turboism-plugin-directory/issues/new?template=directory-report.md",
  );
  assert.equal(
    SECURITY_ADVISORY_URL,
    "https://github.com/turboism/turboism-plugin-directory/security/advisories/new",
  );

  const issueConfig = read(".github/ISSUE_TEMPLATE/config.yml");
  assert.ok(issueConfig.includes(SECURITY_ADVISORY_URL));
});

test("buildPluginReportUrl prefills canonical URL, plugin ID, selected version, SHA-256, and security guidance", () => {
  const urlString = buildPluginReportUrl({
    pluginId: "dev.turboism.sample",
    pluginSlug: "sample-plugin",
    pluginName: "Sample Plugin",
    pluginUrl: "https://turboism.dev/plugins/sample-plugin",
    version: "1.2.3",
    sha256: "a".repeat(64),
  });

  const parsed = new URL(urlString);
  assert.equal(parsed.origin, "https://github.com");
  assert.equal(parsed.pathname, "/turboism/turboism-plugin-directory/issues/new");
  assert.equal(parsed.searchParams.get("template"), "directory-report.md");
  assert.equal(parsed.searchParams.get("title"), "Directory report: Sample Plugin (1.2.3)");

  const body = parsed.searchParams.get("body") ?? "";
  assert.match(body, /## Listing/);
  assert.match(body, /- Plugin URL or slug: https:\/\/turboism\.dev\/plugins\/sample-plugin/);
  assert.match(body, /- Plugin ID: dev\.turboism\.sample/);
  assert.match(body, /- Selected version: 1\.2\.3/);
  assert.match(body, new RegExp(`- SHA-256: ${"a".repeat(64)}`));
  assert.match(body, /## Problem/);
  assert.ok(body.includes(SECURITY_ADVISORY_URL));
});

test("buildPluginReportUrl safely encodes special characters and newlines in plugin metadata", () => {
  const urlString = buildPluginReportUrl({
    pluginId: "io.acme.tool&v2",
    pluginSlug: "acme/tool",
    pluginName: 'Acme & Co: Live2D #1? "Pro"\nPlugin',
    pluginUrl: "https://turboism.dev/plugins/acme/tool",
    version: "2.0.0-beta.1",
    sha256: "0123456789abcdef",
  });

  const parsed = new URL(urlString);
  assert.equal(parsed.searchParams.get("template"), "directory-report.md");
  const title = parsed.searchParams.get("title") ?? "";
  assert.ok(title.includes('Acme & Co: Live2D #1? "Pro" Plugin'));
  assert.ok(!title.includes("\n"));

  const body = parsed.searchParams.get("body") ?? "";
  assert.ok(body.includes("- Plugin URL or slug: https://turboism.dev/plugins/acme/tool"));
  assert.ok(body.includes("- Plugin ID: io.acme.tool&v2"));
  assert.ok(body.includes("- Selected version: 2.0.0-beta.1"));
});

test("buildPluginReportUrl reflects selected version and SHA-256 changes", () => {
  const latestUrl = new URL(
    buildPluginReportUrl({
      pluginId: "dev.turboism.history",
      pluginSlug: "history-plugin",
      pluginName: "History Plugin",
      pluginUrl: "https://turboism.dev/plugins/history-plugin",
      version: "2.0.0",
      sha256: "b".repeat(64),
    }),
  );
  const olderUrl = new URL(
    buildPluginReportUrl({
      pluginId: "dev.turboism.history",
      pluginSlug: "history-plugin",
      pluginName: "History Plugin",
      pluginUrl: "https://turboism.dev/plugins/history-plugin",
      version: "1.0.0",
      sha256: "c".repeat(64),
    }),
  );

  assert.equal(latestUrl.searchParams.get("title"), "Directory report: History Plugin (2.0.0)");
  assert.equal(olderUrl.searchParams.get("title"), "Directory report: History Plugin (1.0.0)");
  assert.ok((latestUrl.searchParams.get("body") ?? "").includes(`- SHA-256: ${"b".repeat(64)}`));
  assert.ok((olderUrl.searchParams.get("body") ?? "").includes(`- SHA-256: ${"c".repeat(64)}`));
});

test("buildPluginReportUrl omits missing optional fields and never emits undefined or null", () => {
  const urlWithoutVersionOrSha = new URL(
    buildPluginReportUrl({
      pluginId: "dev.turboism.minimal",
      pluginSlug: "minimal-plugin",
      pluginName: "Minimal Plugin",
      pluginUrl: undefined,
      version: null,
      sha256: "   ",
    }),
  );

  assert.equal(
    urlWithoutVersionOrSha.searchParams.get("title"),
    "Directory report: Minimal Plugin",
  );
  const body = urlWithoutVersionOrSha.searchParams.get("body") ?? "";
  assert.ok(body.includes("- Plugin URL or slug: minimal-plugin"));
  assert.ok(body.includes("- Plugin ID: dev.turboism.minimal"));
  assert.ok(!body.includes("Selected version:"));
  assert.ok(!body.includes("SHA-256:"));
  assert.ok(!body.includes("undefined"));
  assert.ok(!body.includes("null"));

  const emptyUrl = new URL(buildPluginReportUrl());
  assert.equal(emptyUrl.searchParams.get("template"), "directory-report.md");
  assert.equal(emptyUrl.searchParams.get("title"), "Directory report:");
  const emptyBody = emptyUrl.searchParams.get("body") ?? "";
  assert.ok(!emptyBody.includes("undefined"));
  assert.ok(!emptyBody.includes("null"));
});

test("buildPluginReportUrl truncates overly long fields and keeps total URL within safe bounds", () => {
  const longAscii = buildPluginReportUrl({
    pluginId: "id-" + "x".repeat(400),
    pluginSlug: "slug-" + "y".repeat(400),
    pluginName: "Name " + "z".repeat(400),
    pluginUrl: "https://turboism.dev/plugins/" + "p".repeat(600),
    version: "1.0.0-" + "v".repeat(200),
    sha256: "f".repeat(300),
  });

  assert.ok(
    longAscii.length <= 2000,
    `Expected ASCII report URL length <= 2000, got ${longAscii.length}`,
  );
  const parsedAscii = new URL(longAscii);
  assert.equal(parsedAscii.searchParams.get("template"), "directory-report.md");
  assert.ok((parsedAscii.searchParams.get("title") ?? "").endsWith("…"));

  const longCjk = buildPluginReportUrl({
    pluginId: "插件标识-" + "测".repeat(200),
    pluginSlug: "插件-" + "试".repeat(200),
    pluginName: "超长中文插件名称-" + "文".repeat(200),
    pluginUrl: "https://turboism.dev/plugins/" + "径".repeat(200),
    version: "1.0.0",
    sha256: "a".repeat(64),
  });

  assert.ok(
    longCjk.length <= 2000,
    `Expected CJK report URL length <= 2000, got ${longCjk.length}`,
  );
});

test("plugin detail view, page route, and directory browser wire shared report and security links", () => {
  const detailView = read("components/plugin-detail-view.tsx");
  const detailPage = read("app/[...slug]/page.tsx");
  const directoryBrowser = read("components/directory-browser.tsx");

  assert.match(detailView, /\bbuildPluginReportUrl\b/);
  assert.match(detailView, /\bSECURITY_ADVISORY_URL\b/);
  assert.match(detailView, /\bcanonicalPath\b/);
  assert.match(detailView, /href=\{pluginReportUrl\}/);
  assert.match(detailView, /href=\{SECURITY_ADVISORY_URL\}/);

  assert.match(detailPage, /canonicalPath=\{canonicalPath\}/);

  assert.match(directoryBrowser, /\bDIRECTORY_REPORT_URL\b/);
  assert.doesNotMatch(directoryBrowser, /\bconst REPORT_URL\b/);
});
