import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function readRepoFile(relPath) {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function countMatches(source, pattern) {
  return [...source.matchAll(pattern)].length;
}

test("RootLayout owns the single main landmark and defines templated metadata title", () => {
  const layout = readRepoFile("app/layout.tsx");
  const seo = readRepoFile("lib/seo.ts");
  assert.equal(countMatches(layout, /<main\b/g), 1);
  assert.equal(countMatches(layout, /<\/main>/g), 1);
  assert.match(layout, /title:\s*\{\s*default:\s*SITE_NAME,\s*template:\s*TITLE_TEMPLATE\s*\}/);
  assert.match(seo, /export const SITE_NAME = ["']Turboism Plugin Directory["'];/);
  assert.match(seo, /export const SHORT_SITE_NAME = ["']Turboism Plugins["'];/);
  assert.match(seo, /export const TITLE_TEMPLATE = `%s · \$\{SHORT_SITE_NAME\}`;/);
});

test("DirectoryBrowser renders a visible localized h1 before h2 cards/empty states and PluginDetailView has no nested main", () => {
  const browser = readRepoFile("components/directory-browser.tsx");
  const detailView = readRepoFile("components/plugin-detail-view.tsx");
  assert.equal(
    countMatches(browser, /<main\b/g),
    0,
    "DirectoryBrowser must not render nested <main>",
  );
  assert.equal(
    countMatches(detailView, /<main\b/g),
    0,
    "PluginDetailView must not render nested <main>",
  );
  assert.match(
    browser,
    /<h1[^>]*id="directory-heading"[^>]*>[\s\S]*\{copy\.directoryLabel\}[\s\S]*<\/h1>/,
  );

  const indexH1Pos = browser.indexOf('id="directory-heading"');
  const emptyH2Pos = browser.indexOf("{hasFilter ? copy.noMatchTitle : copy.emptyTitle}");
  const cardH2Pos = browser.indexOf("{localized.name}");
  assert.ok(indexH1Pos !== -1, "DirectoryBrowser must render primary <h1>");
  assert.ok(indexH1Pos < emptyH2Pos, "DirectoryBrowser <h1> must appear before empty state <h2>");
  assert.ok(indexH1Pos < cardH2Pos, "DirectoryBrowser <h1> must appear before plugin card <h2>");
});

test("NotFound does not nest a second main landmark and renders a localized Violet V4 h1", () => {
  const notFound = readRepoFile("app/not-found.tsx");
  assert.equal(countMatches(notFound, /<main\b/g), 0);
  assert.equal(countMatches(notFound, /<h1\b/g), 1);
  assert.match(notFound, /useLanguage/);
  assert.doesNotMatch(notFound, /className="(?:not-found|eyebrow)"/);
});

test("SiteFooter passes active locale from useLanguage to BrandFooter", () => {
  const shell = readRepoFile("components/site-shell.tsx");
  assert.match(shell, /export function SiteFooter\(\)/);
  assert.match(shell, /<BrandFooter\s+locale=\{language\}\s*\/>/);
});

test("LanguageProvider defines localized directoryLabel strings for all supported locales", () => {
  const provider = readRepoFile("components/language-provider.tsx");
  const matches = [...provider.matchAll(/directoryLabel:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(matches.length, 4, "Expected directoryLabel for ko, en, zh, and ja");
  assert.ok(matches.every((label) => label.trim().length > 0));
});
