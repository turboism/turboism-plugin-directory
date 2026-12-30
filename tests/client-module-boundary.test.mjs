import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

const LOCAL_EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".mjs",
  ".js",
  ".jsx",
  "/index.ts",
  "/index.tsx",
  "/index.mjs",
  "/index.js",
];

function extractModuleSpecifiers(source) {
  const specifiers = new Set();
  const staticImportRe =
    /(?:^|[\n;])\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  for (const match of source.matchAll(staticImportRe)) {
    specifiers.add(match[1]);
  }
  const dynamicImportRe = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of source.matchAll(dynamicImportRe)) {
    specifiers.add(match[1]);
  }
  return [...specifiers];
}

function resolveLocalModule(fromRelPath, specifier) {
  let basePath = null;
  if (specifier.startsWith("@/")) {
    basePath = path.join(REPO_ROOT, specifier.slice(2));
  } else if (specifier.startsWith("./") || specifier.startsWith("../")) {
    basePath = path.resolve(REPO_ROOT, path.dirname(fromRelPath), specifier);
  } else {
    return null;
  }

  for (const ext of LOCAL_EXTENSIONS) {
    const candidate = `${basePath}${ext}`;
    if (existsSync(candidate)) {
      return path.relative(REPO_ROOT, candidate).replaceAll("\\", "/");
    }
  }
  return null;
}

function collectDependencyClosure(entryRelPath) {
  const visitedFiles = new Set();
  const externalPackages = new Set();
  const queue = [entryRelPath];

  while (queue.length > 0) {
    const current = queue.shift();
    if (visitedFiles.has(current)) continue;
    visitedFiles.add(current);

    const source = readFileSync(path.join(REPO_ROOT, current), "utf8");
    for (const specifier of extractModuleSpecifiers(source)) {
      const resolved = resolveLocalModule(current, specifier);
      if (resolved) {
        if (!visitedFiles.has(resolved)) {
          queue.push(resolved);
        }
      } else {
        externalPackages.add(specifier);
      }
    }
  }

  return { visitedFiles, externalPackages };
}

const NON_DETAIL_ENTRIES = [
  "components/directory-browser.tsx",
  "components/plugin-directory-shared.tsx",
  "components/submit-wizard.tsx",
  "components/publisher-dashboard.tsx",
];

const FORBIDDEN_LOCAL_FILES = [
  "components/plugin-detail-view.tsx",
  "lib/readme-renderer.ts",
  "components/use-versioned-readme.ts",
  "components/scroll-region.tsx",
];

const FORBIDDEN_PACKAGES = ["marked", "sanitize-html"];

const ALL_CLIENT_ENTRIES = [...NON_DETAIL_ENTRIES, "components/plugin-detail-view.tsx"];

test("non-detail client entries exclude PluginDetailView, README renderer, and sanitizer dependencies", () => {
  for (const entry of NON_DETAIL_ENTRIES) {
    const { visitedFiles, externalPackages } = collectDependencyClosure(entry);
    for (const forbiddenFile of FORBIDDEN_LOCAL_FILES) {
      assert.ok(
        !visitedFiles.has(forbiddenFile),
        `${entry} must not transitively depend on ${forbiddenFile}`,
      );
    }
    for (const forbiddenPkg of FORBIDDEN_PACKAGES) {
      assert.ok(
        !externalPackages.has(forbiddenPkg),
        `${entry} must not transitively depend on package "${forbiddenPkg}"`,
      );
    }
  }
});

test("all client entries including PluginDetailView exclude lib/readme-renderer.ts, marked, and sanitize-html", () => {
  for (const entry of ALL_CLIENT_ENTRIES) {
    const { visitedFiles, externalPackages } = collectDependencyClosure(entry);
    assert.ok(
      !visitedFiles.has("lib/readme-renderer.ts"),
      `${entry} must not transitively depend on server-only lib/readme-renderer.ts`,
    );
    for (const forbiddenPkg of FORBIDDEN_PACKAGES) {
      assert.ok(
        !externalPackages.has(forbiddenPkg),
        `${entry} must not transitively depend on package "${forbiddenPkg}"`,
      );
    }
  }

  const rendererSource = readFileSync(path.join(REPO_ROOT, "lib/readme-renderer.ts"), "utf8");
  assert.match(
    rendererSource,
    /typeof window !== "undefined"/,
    "lib/readme-renderer.ts must enforce a server-only runtime boundary guard",
  );
});

test("directory-browser.tsx does not barrel re-export PluginDetailView and detail route imports PluginDetailView directly", () => {
  const browserSource = readFileSync(
    path.join(REPO_ROOT, "components/directory-browser.tsx"),
    "utf8",
  );
  assert.doesNotMatch(
    browserSource,
    /\bPluginDetailView\b/,
    "components/directory-browser.tsx must not define or re-export PluginDetailView",
  );

  const detailPageSource = readFileSync(path.join(REPO_ROOT, "app/[...slug]/page.tsx"), "utf8");
  assert.match(
    detailPageSource,
    /import\s+\{\s*PluginDetailView\s*\}\s+from\s+"@\/components\/plugin-detail-view"/,
    "app/[...slug]/page.tsx must import PluginDetailView from @/components/plugin-detail-view",
  );
});
