import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function readRepoFile(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath);
  assert.ok(existsSync(fullPath), `Expected ${relPath} to exist`);
  return readFileSync(fullPath, "utf8");
}

function countMatches(source, pattern) {
  return [...source.matchAll(pattern)].length;
}

const REQUIRED_LOCALES = ["ko", "en", "zh", "ja"];
const REQUIRED_COPY_KEYS = [
  "eyebrow",
  "title",
  "description",
  "retryAction",
  "returnToDirectoryAction",
  "digestLabel",
  "loadingDirectoryLabel",
  "loadingSubmitLabel",
  "loadingRouteLabel",
];

test("lib/i18n/error-boundary.ts defines complete four-language copy without coupling to LanguageProvider runtime", () => {
  const source = readRepoFile("lib/i18n/error-boundary.ts");

  assert.match(
    source,
    /import\s+type\s*\{\s*Language\s*\}\s+from\s+["']@\/components\/language-provider["'];/,
  );
  assert.doesNotMatch(source, /import\s*\{[^}]*useLanguage/);
  assert.match(source, /export function resolveErrorBoundaryLanguage\(/);
  assert.match(source, /export function getErrorBoundaryCopy\(/);

  for (const locale of REQUIRED_LOCALES) {
    const localePattern = new RegExp(`^\\s*${locale}:\\s*\\{([\\s\\S]*?)^\\s*\\},`, "m");
    const match = source.match(localePattern);
    assert.ok(match, `Expected lib/i18n/error-boundary.ts to define locale "${locale}"`);
    const localeBlock = match[1];
    for (const key of REQUIRED_COPY_KEYS) {
      const keyMatch = localeBlock.match(new RegExp(`\\b${key}:\\s*\\n?\\s*"([^"]+)"`));
      assert.ok(keyMatch, `Expected locale "${locale}" to define non-empty "${key}"`);
      assert.ok(
        keyMatch[1].trim().length > 0,
        `Expected locale "${locale}" key "${key}" to be non-empty`,
      );
    }
  }
});

test("app/error.tsx is a Violet V4 client error boundary without nested main or stack leak", () => {
  const source = readRepoFile("app/error.tsx");

  assert.match(source, /^"use client";/m, "app/error.tsx must include the 'use client' directive");
  assert.equal(countMatches(source, /<main\b/g), 0, "app/error.tsx must not render nested <main>");
  assert.equal(countMatches(source, /<h1\b/g), 1, "app/error.tsx must render a single <h1>");
  assert.match(source, /useLanguage\(/);
  assert.match(source, /getErrorBoundaryCopy\(/);
  assert.match(source, /useEffect\(/);
  assert.match(source, /error\.digest/);
  assert.match(source, /onClick=\{\(\)\s*=>\s*reset\(\)\}/);
  assert.match(source, /from\s+["']next\/link["']/);
  assert.match(source, /<Link[\s\S]*?href="\/"/);
  assert.doesNotMatch(
    source,
    /error\.stack/,
    "app/error.tsx must not render internal error stacks",
  );
});

test("app/global-error.tsx renders html, body, single main, native BASE_PATH link, and safe language fallback", () => {
  const source = readRepoFile("app/global-error.tsx");

  assert.match(
    source,
    /^"use client";/m,
    "app/global-error.tsx must include the 'use client' directive",
  );
  assert.equal(countMatches(source, /<html\b/g), 1, "app/global-error.tsx must render <html>");
  assert.equal(countMatches(source, /<body\b/g), 1, "app/global-error.tsx must render <body>");
  assert.equal(
    countMatches(source, /<main\b/g),
    1,
    "app/global-error.tsx must render a single <main>",
  );
  assert.equal(countMatches(source, /<\/main>/g), 1);
  assert.equal(countMatches(source, /<h1\b/g), 1);
  assert.match(source, /@\/brand\/brand\.css/);
  assert.match(source, /readLanguagePreference/);
  assert.match(source, /resolveErrorBoundaryLanguage/);
  assert.match(source, /BASE_PATH/);
  assert.match(source, /<a[\s\S]*?href=\{BASE_PATH\}/);
  assert.match(source, /onClick=\{\(\)\s*=>\s*reset\(\)\}/);
  assert.doesNotMatch(
    source,
    /useLanguage|LanguageProvider/,
    "app/global-error.tsx must not depend on LanguageProvider runtime",
  );
  assert.doesNotMatch(
    source,
    /from\s+["']next\/link["']/,
    "app/global-error.tsx must not rely on Next.js Link router",
  );
  assert.doesNotMatch(
    source,
    /error\.stack/,
    "app/global-error.tsx must not render internal error stacks",
  );
});

test("app/loading.tsx and Suspense fallbacks render accessible skeletons instead of blank divs", () => {
  const loadingSource = readRepoFile("app/loading.tsx");
  const skeletonSource = readRepoFile("components/route-loading-skeleton.tsx");
  const homeSource = readRepoFile("app/page.tsx");
  const submitSource = readRepoFile("app/submit/page.tsx");

  assert.equal(countMatches(loadingSource, /<main\b/g), 0);
  assert.match(loadingSource, /RouteLoadingSkeleton/);

  assert.equal(countMatches(skeletonSource, /<main\b/g), 0);
  assert.match(skeletonSource, /role="status"/);
  assert.match(skeletonSource, /aria-busy="true"/);
  assert.match(skeletonSource, /className="sr-only"/);
  assert.match(skeletonSource, /motion-reduce:animate-none/);
  assert.match(skeletonSource, /export function DirectoryLoadingSkeleton\(/);
  assert.match(skeletonSource, /export function SubmitWizardLoadingSkeleton\(/);
  assert.match(skeletonSource, /export function RouteLoadingSkeleton\(/);

  assert.match(homeSource, /<Suspense\s+fallback=\{<DirectoryLoadingSkeleton\s*\/>\}>/);
  assert.doesNotMatch(homeSource, /<Suspense\s+fallback=\{<div\b/);

  assert.match(submitSource, /<Suspense\s+fallback=\{<SubmitWizardLoadingSkeleton\s*\/>\}>/);
  assert.doesNotMatch(submitSource, /<Suspense\s+fallback=\{<div\b/);
});
