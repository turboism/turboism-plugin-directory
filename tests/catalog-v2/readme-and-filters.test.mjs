import fs, { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_README_CACHE_ENTRIES,
  extractJarReadmes,
  loadPluginReadmes,
  resetPluginReadmeCacheForTest,
} from "../../lib/catalog-v2/readme.mjs";
import {
  createSafeMarkedParser,
  deriveGitRefFromReleaseUrl,
  renderSafeReadmeMarkdown,
  resolveImageSrc,
  sanitizeMarkdownSource,
  resolveLinkHref,
  selectLocalizedReadme,
} from "../../lib/readme-renderer.ts";
import {
  DIRECTORY_PAGE_SIZE,
  buildDirectoryReturnHref,
  buildPaginationItems,
  buildPluginDetailHref,
  collectAvailableCubismVersions,
  collectCategoryCounts,
  collectCubismMinorCounts,
  collectFacetTagCounts,
  filterPlugins,
  normalizeDirectoryPage,
  normalizeDirectorySort,
  paginateDirectoryItems,
  parseDirectoryReturnContext,
  projectCatalogToDirectory,
  resolveLocalizedPlugin,
  sortPlugins,
} from "../../lib/directory-view.mjs";
import { validateCatalogBytes } from "../../lib/catalog-v2/catalog.mjs";

const LIVE_README_JAR = "/tmp/vr/history-panel-0.67.0.jar";

// Uses a locally downloaded official jar when present; CI has no such fixture.
test(
  "extractJarReadmes extracts en, ja, and zh READMEs with SHA-256 from live jar",
  { skip: !existsSync(LIVE_README_JAR) },
  () => {
    const result = extractJarReadmes(LIVE_README_JAR);
    assert.ok(result.en, "en README must exist");
    assert.ok(result.ja, "ja README must exist");
    assert.ok(result.zh, "zh README must exist");

    assert.equal(result.en.fileName, "README.md");
    assert.equal(result.zh.fileName, "README_zh.md");
    assert.equal(result.ja.fileName, "README_ja.md");

    assert.equal(
      result.en.sha256,
      "c1ac9a85edc2a461eb438860e0162239c2f7671fa61290e52ed5867703ce9f5e",
    );
    assert.equal(
      result.zh.sha256,
      "c7c3f7255addc9b256486f910bb8a0f3b89f55225ca130ab62af7711beb5450c",
    );
    assert.equal(
      result.ja.sha256,
      "f31e78adc3c8d39cb9e00c21ac933a3871a3bf399ae888c8b928df1c5368d282",
    );
  },
);

test("sanitizeMarkdownSource strips YAML frontmatter and compatibility comment markers", () => {
  const input = `---
turboismReadmeSchema: 1
pluginId: dev.turboism.plugin.test
status: preview
delivery: store-candidate
---

# Title

<!-- compatibility:begin -->
**Editor support:** 5.0+
<!-- compatibility:end -->

Content here.`;

  const cleaned = sanitizeMarkdownSource(input);
  assert.equal(cleaned.includes("turboismReadmeSchema"), false, "frontmatter must be stripped");
  assert.equal(
    cleaned.includes("delivery: store-candidate"),
    false,
    "frontmatter fields must be stripped",
  );
  assert.equal(
    cleaned.includes("<!-- compatibility:begin -->"),
    false,
    "comment markers must be stripped",
  );
  assert.equal(
    cleaned.includes("<!-- compatibility:end -->"),
    false,
    "comment markers must be stripped",
  );
  assert.equal(cleaned.includes("**Editor support:** 5.0+"), true, "inner text must be preserved");
  assert.equal(cleaned.includes("Content here."), true);
});

test("renderSafeReadmeMarkdown prevents XSS and strips raw HTML", () => {
  const dirty = `
# Dangerous

<script>alert('xss')</script>
<iframe src="https://evil.com"></iframe>
<img src="https://evil.com/img.png" onerror="alert(1)" />
<a href="javascript:alert(1)">Click me</a>
[Bad link](javascript:void(0))
[Good link](https://turboism.dev/docs)
`;

  const rendered = renderSafeReadmeMarkdown(dirty, "https://github.com/turboism/Turboism");
  assert.equal(rendered.includes("<script>"), false, "script tags must not be rendered");
  assert.equal(rendered.includes("<iframe>"), false, "iframe tags must not be rendered");
  assert.equal(rendered.includes("onerror"), false, "onerror must not be rendered");
  assert.equal(rendered.includes("javascript:"), false, "javascript URLs must not be rendered");
  assert.match(rendered, /href="https:\/\/turboism\.dev\/docs"/);
  assert.match(rendered, /rel="noreferrer noopener"/);
});

test("renderSafeReadmeMarkdown neutralizes nested-tag link bypasses and preserves inline link formatting", () => {
  const inertMarkdown =
    '# Demo Plugin\n\n[<<a >span data-xss-marker="injected">click](https://example.com)\n';
  const html = renderSafeReadmeMarkdown(inertMarkdown, "https://github.com/example/demo");
  assert.equal(html.includes('<span data-xss-marker="injected">'), false);
  assert.match(html, /<h2 id="readme-demo-plugin">Demo Plugin<\/h2>/);
  assert.match(html, /<a href="https:\/\/example\.com"/);

  const nestedPayloads = [
    "[<<script>alert(1)</script>](https://example.com)",
    "[<img src=x onerror=alert(1)>click](https://example.com)",
    "[<svg onload=alert(1)>click](https://example.com)",
    '<<a >img src="https://raw.githubusercontent.com/example/demo/main/x.png" onerror="alert(1)">',
  ];
  for (const payload of nestedPayloads) {
    const out = renderSafeReadmeMarkdown(payload, "https://github.com/example/demo");
    assert.equal(out.includes("<script"), false, `raw script tag leaked for: ${payload}`);
    assert.equal(out.includes("<img"), false, `raw img tag leaked for: ${payload}`);
    assert.equal(out.includes("<svg"), false, `raw svg tag leaked for: ${payload}`);
  }

  const formattedLink = renderSafeReadmeMarkdown(
    "[**Bold** and `inline` and *em*](https://turboism.dev/docs)",
    "https://github.com/example/demo",
  );
  assert.match(
    formattedLink,
    /<a href="https:\/\/turboism\.dev\/docs"[^>]*><strong>Bold<\/strong> and <code>inline<\/code> and <em>em<\/em><\/a>/,
  );
});

test("resolveLinkHref resolves relative links against GitHub repo and neutralizes unknown", () => {
  const repo = "https://github.com/turboism/Turboism";
  assert.equal(
    resolveLinkHref("../../compatibility/cubism/plugins.md", repo),
    "https://github.com/turboism/Turboism/blob/main/compatibility/cubism/plugins.md",
  );
  assert.equal(
    resolveLinkHref("./docs/setup.md", repo),
    "https://github.com/turboism/Turboism/blob/main/docs/setup.md",
  );
  assert.equal(resolveLinkHref("javascript:evil()", repo), "#");
  assert.equal(resolveLinkHref("data:text/html,<script>evil()</script>", repo), "#");
  assert.equal(
    resolveLinkHref("https://github.com/turboism/Turboism", repo),
    "https://github.com/turboism/Turboism",
  );
  assert.equal(resolveLinkHref("#anchor-tag", repo), "#anchor-tag");
});

test("renderSafeReadmeMarkdown allows images only from approved hosts", () => {
  const input = `
![Approved Raw](https://raw.githubusercontent.com/turboism/Turboism/main/logo.png)
![Approved Turboism](https://turboism.dev/logo.png)
![Disallowed Host](https://attacker.example.com/tracking.png)
![Http Image](http://raw.githubusercontent.com/logo.png)
`;

  const rendered = renderSafeReadmeMarkdown(input);
  assert.match(
    rendered,
    /<img src="https:\/\/raw\.githubusercontent\.com\/turboism\/Turboism\/main\/logo\.png"/,
  );
  assert.match(rendered, /<img src="https:\/\/turboism\.dev\/logo\.png"/);
  assert.equal(
    rendered.includes("attacker.example.com"),
    false,
    "unapproved image host must be dropped",
  );
  assert.equal(
    rendered.includes("http://raw.githubusercontent.com"),
    false,
    "insecure http image must be dropped",
  );
});

test("renderSafeReadmeMarkdown wraps tables in focusable scroll regions with captions and scope=col", () => {
  const input = `
### Tools

| Tool | Purpose | |
| --- | --- | --- |
| \`turboism.mcp.apply\` | Applies operations | ok |
`;
  const rendered = renderSafeReadmeMarkdown(input);
  assert.match(
    rendered,
    /<div class="[^"]*overflow-x-auto[^"]*focus-visible:ring-2[^"]*" tabindex="0" role="region" aria-label="Tools table">/,
  );
  assert.match(rendered, /<caption class="sr-only">Tools table<\/caption>/);
  assert.match(rendered, /<th scope="col">Tool<\/th>/);
  assert.match(rendered, /<th scope="col">Purpose<\/th>/);
  assert.match(rendered, /<th scope="col"><span class="sr-only">Column<\/span><\/th>/);

  // Table with no preceding heading uses fallback caption/label
  const headless = renderSafeReadmeMarkdown("| A | B |\n|---|---|\n| 1 | 2 |");
  assert.match(headless, /aria-label="Data table"/);
  assert.match(headless, /<caption class="sr-only">Data table<\/caption>/);
});

test("renderSafeReadmeMarkdown adds keyboard focus and region labels to code blocks", () => {
  const input = `
\`\`\`json
{"hello": "world"}
\`\`\`

\`\`\`
plain code
\`\`\`
`;
  const rendered = renderSafeReadmeMarkdown(input);
  assert.match(
    rendered,
    /<pre tabindex="0" role="region" aria-label="json code block"><code class="language-json">/,
  );
  assert.match(
    rendered,
    /<pre tabindex="0" role="region" aria-label="Code block"><code>plain code\n<\/code><\/pre>/,
  );
});

test("renderSafeReadmeMarkdown demotes headings from h1 to h2, caps at h6, and normalizes skipped levels", () => {
  const input = `
# Plugin Title

## Section A

#### Skipped to H4

##### Deeper H5

###### Deepest H6

####### Still H6 text

### Back to H3

## Section B
`;
  const rendered = renderSafeReadmeMarkdown(input);
  assert.equal(rendered.includes("<h1"), false, "README must never emit <h1>");
  const levels = [...rendered.matchAll(/<h([1-6])\b[^>]*>/g)].map((match) => Number(match[1]));
  assert.deepEqual(levels, [2, 3, 4, 5, 6, 4, 3]);

  // Verify no skipped heading levels (each step increases by at most 1 from previous)
  let prev = 1; // page <h1>
  for (const level of levels) {
    assert.ok(level >= 2 && level <= 6, `heading level ${level} must be in 2..6`);
    assert.ok(level <= prev + 1, `heading level ${level} skipped from ${prev}`);
    prev = level;
  }

  // Verify README starting at ## still starts at h2 and preserves sibling levels
  const noH1 = renderSafeReadmeMarkdown("## First\n\n### Child\n\n## Second");
  const noH1Levels = [...noH1.matchAll(/<h([1-6])\b[^>]*>/g)].map((match) => Number(match[1]));
  assert.deepEqual(noH1Levels, [2, 3, 2]);
});

test("renderSafeReadmeMarkdown generates deterministic deduplicated heading IDs and resets state per parse", () => {
  const input = `
# Overview

## Setup

### Setup

## Setup

## Configuration & Usage
`;
  const rendered = renderSafeReadmeMarkdown(input);
  assert.match(rendered, /<h2 id="readme-overview">Overview<\/h2>/);
  assert.match(rendered, /<h3 id="readme-setup">Setup<\/h3>/);
  assert.match(rendered, /<h4 id="readme-setup-1">Setup<\/h4>/);
  assert.match(rendered, /<h3 id="readme-setup-2">Setup<\/h3>/);
  assert.match(rendered, /<h3 id="readme-configuration-usage">Configuration &amp; Usage<\/h3>/);

  // Custom idPrefix is honored
  const customPrefixed = renderSafeReadmeMarkdown("## Setup", undefined, { idPrefix: "preview-" });
  assert.match(customPrefixed, /<h2 id="preview-setup">Setup<\/h2>/);

  // Reusing parser resets slug deduplication in hooks.preprocess
  const parser = createSafeMarkedParser();
  const firstRun = parser.parse("## Setup");
  const secondRun = parser.parse("## Setup");
  assert.equal(typeof firstRun, "string");
  assert.equal(typeof secondRun, "string");
  assert.match(firstRun, /<h2 id="readme-setup">Setup<\/h2>/);
  assert.match(secondRun, /<h2 id="readme-setup">Setup<\/h2>/);
});

test("renderSafeReadmeMarkdown rewrites #anchor links for same-tab navigation with Violet V4 styling", () => {
  const input = `
- [Jump to Configuration](#configuration)
- [Jump to Second Setup](#setup-1)
- [Back to Top](#)
- [External Docs](https://turboism.dev/docs)

## Configuration

## Setup

## Setup
`;
  const rendered = renderSafeReadmeMarkdown(input, "https://github.com/turboism/Turboism");

  // In-page anchor links rewrite to #readme-<slug> and stay in the same tab (no target or rel)
  const configLinkMatch = rendered.match(
    /<a[^>]*href="#readme-configuration"[^>]*>Jump to Configuration<\/a>/,
  );
  assert.ok(configLinkMatch, "anchor link must be rewritten to #readme-configuration");
  assert.equal(
    configLinkMatch[0].includes('target="_blank"'),
    false,
    "anchor link must not open in a new tab",
  );
  assert.equal(
    configLinkMatch[0].includes("rel="),
    false,
    "anchor link must not include rel attribute",
  );

  const dupLinkMatch = rendered.match(
    /<a[^>]*href="#readme-setup-1"[^>]*>Jump to Second Setup<\/a>/,
  );
  assert.ok(dupLinkMatch, "duplicate heading anchor link must match #readme-setup-1");
  assert.equal(dupLinkMatch[0].includes('target="_blank"'), false);

  const topLinkMatch = rendered.match(/<a[^>]*href="#"[^>]*>Back to Top<\/a>/);
  assert.ok(topLinkMatch, "bare # link must stay #");
  assert.equal(topLinkMatch[0].includes('target="_blank"'), false);

  // External link still opens in a new tab with rel="noreferrer noopener"
  const externalLinkMatch = rendered.match(
    /<a[^>]*href="https:\/\/turboism\.dev\/docs"[^>]*>External Docs<\/a>/,
  );
  assert.ok(externalLinkMatch, "external link must render");
  assert.match(externalLinkMatch[0], /target="_blank"/);
  assert.match(externalLinkMatch[0], /rel="noreferrer noopener"/);

  // All links use Violet V4 tokens and never legacy text-blue-600
  assert.equal(rendered.includes("text-blue-600"), false, "legacy text-blue-600 must not appear");
  assert.match(configLinkMatch[0], /text-\[var\(--tb-violet\)\]/);
  assert.match(configLinkMatch[0], /hover:text-\[var\(--tb-deep\)\]/);
  assert.match(configLinkMatch[0], /hover:underline/);
  assert.match(configLinkMatch[0], /transition-colors/);
  assert.match(externalLinkMatch[0], /text-\[var\(--tb-violet\)\]/);
  assert.match(externalLinkMatch[0], /hover:text-\[var\(--tb-deep\)\]/);
});

test("renderSafeReadmeMarkdown and resolveImageSrc resolve relative GitHub images with default and custom gitRef", () => {
  const repo = "https://github.com/alice/my-plugin";
  const input = `
![Demo](./docs/demo.png)
![Shot](assets/shot.png)
![Banner](../img/banner.png)
![Protocol Relative](//raw.githubusercontent.com/alice/my-plugin/main/evil.png)
![Data URI](data:image/png;base64,iVBORw0KGgo=)
![File URI](file:///etc/passwd)
![JS URI](javascript:alert(1))
`;

  // Default gitRef falls back to main
  const defaultRendered = renderSafeReadmeMarkdown(input, repo);
  assert.match(
    defaultRendered,
    /<img src="https:\/\/raw\.githubusercontent\.com\/alice\/my-plugin\/main\/docs\/demo\.png" alt="Demo"/,
  );
  assert.match(
    defaultRendered,
    /<img src="https:\/\/raw\.githubusercontent\.com\/alice\/my-plugin\/main\/assets\/shot\.png" alt="Shot"/,
  );
  assert.match(
    defaultRendered,
    /<img src="https:\/\/raw\.githubusercontent\.com\/alice\/my-plugin\/main\/img\/banner\.png" alt="Banner"/,
  );
  assert.equal(
    defaultRendered.includes("evil.png"),
    false,
    "protocol-relative image must be blocked",
  );
  assert.equal(defaultRendered.includes("data:image/png"), false, "data URI image must be blocked");
  assert.equal(defaultRendered.includes("file://"), false, "file URI image must be blocked");
  assert.equal(
    defaultRendered.includes("javascript:"),
    false,
    "javascript URI image must be blocked",
  );

  // Custom gitRef (e.g. release tag) is used for raw.githubusercontent.com URLs
  const taggedRendered = renderSafeReadmeMarkdown("![Demo](./docs/demo.png)", repo, {
    gitRef: "v1.2.3",
  });
  assert.match(
    taggedRendered,
    /<img src="https:\/\/raw\.githubusercontent\.com\/alice\/my-plugin\/v1\.2\.3\/docs\/demo\.png" alt="Demo"/,
  );

  // Without a valid GitHub repository URL, relative images fall back safely to [Image: alt]
  const noRepoRendered = renderSafeReadmeMarkdown("![Demo](./docs/demo.png)");
  assert.equal(noRepoRendered.includes("<img"), false);
  assert.match(noRepoRendered, /\[Image: Demo\]/);

  const nonGitHubRendered = renderSafeReadmeMarkdown(
    "![Demo](./docs/demo.png)",
    "https://example.com/alice/my-plugin",
  );
  assert.equal(nonGitHubRendered.includes("<img"), false);
  assert.match(nonGitHubRendered, /\[Image: Demo\]/);

  // Direct resolveImageSrc checks
  assert.equal(
    resolveImageSrc("./docs/demo.png", repo, "v2.0.0"),
    "https://raw.githubusercontent.com/alice/my-plugin/v2.0.0/docs/demo.png",
  );
  assert.equal(
    resolveImageSrc("//raw.githubusercontent.com/alice/my-plugin/main/a.png", repo),
    null,
  );
  assert.equal(
    resolveImageSrc("http://raw.githubusercontent.com/alice/my-plugin/main/a.png", repo),
    null,
  );
  assert.equal(resolveImageSrc("https://evil.example.com/a.png", repo), null);
});

test("deriveGitRefFromReleaseUrl extracts tag only when releaseUrl matches plugin repository", () => {
  assert.equal(
    deriveGitRefFromReleaseUrl(
      "https://github.com/alice/my-plugin",
      "https://github.com/alice/my-plugin/releases/tag/v1.4.0",
    ),
    "v1.4.0",
  );
  assert.equal(
    deriveGitRefFromReleaseUrl(
      "https://github.com/turboism/Turboism",
      "https://github.com/turboism/turboism-plugin-directory/releases/tag/plugins-0.67.0",
    ),
    "main",
  );
  assert.equal(
    deriveGitRefFromReleaseUrl(
      "https://github.com/turboism/Turboism",
      "https://github.com/turboism/turboism-plugin-directory/releases/tag/plugins-0.67.0",
      "d02abb3d96c3070da2da2013b3605a0a375c8950",
    ),
    "d02abb3d96c3070da2da2013b3605a0a375c8950",
  );
  assert.equal(
    deriveGitRefFromReleaseUrl("https://github.com/alice/my-plugin", undefined, "not-a-sha"),
    "main",
  );
  assert.equal(deriveGitRefFromReleaseUrl("https://github.com/alice/my-plugin", undefined), "main");
  assert.equal(
    deriveGitRefFromReleaseUrl(
      "https://github.com/alice/my-plugin",
      "https://github.com/alice/my-plugin/releases/latest",
    ),
    "main",
  );
});

test("selectLocalizedReadme selects active locale and falls back to English", () => {
  const readmes = {
    en: "# English Documentation",
    zh: "# 中文文档",
    ja: "# 日本語ドキュメント",
  };

  assert.equal(selectLocalizedReadme(readmes, "zh-Hans").content, "# 中文文档");
  assert.equal(selectLocalizedReadme(readmes, "zh-Hant").content, "# 中文文档");
  assert.equal(selectLocalizedReadme(readmes, "zh").content, "# 中文文档");
  assert.equal(selectLocalizedReadme(readmes, "ja").content, "# 日本語ドキュメント");
  assert.equal(
    selectLocalizedReadme(readmes, "ko").content,
    "# English Documentation",
    "ko falls back to en",
  );
  assert.equal(selectLocalizedReadme(readmes, "en").content, "# English Documentation");
  assert.equal(selectLocalizedReadme(readmes, "fr").content, "# English Documentation");
});

test("filterPlugins filters by author, license, category, tag, and search query", () => {
  const samplePlugins = [
    {
      id: "plugin.history",
      slug: "history-panel",
      name: "History Panel",
      summary: "History panel summary",
      trust: "official",
      author: "Turboism Contributors",
      license: "Project License",
      category: "workflow",
      tags: ["history", "navigation"],
      latestVersion: "0.67.0",
      cubismVersions: [],
      localizations: {},
    },
    {
      id: "plugin.mcp",
      slug: "mcp",
      name: "Turboism MCP Server",
      summary: "MCP loopback server",
      trust: "official",
      author: "Turboism Contributors",
      license: "Apache-2.0",
      category: "integration",
      tags: ["mcp", "automation"],
      latestVersion: "0.67.0",
      cubismVersions: ["5.0.00"],
      localizations: {},
    },
    {
      id: "plugin.community",
      slug: "community-tool",
      name: "Community Tool",
      summary: "Third party tool",
      trust: "reviewed-third-party",
      author: "Alice Developer",
      license: "MIT",
      category: "modeling",
      tags: ["mesh", "brush"],
      latestVersion: "1.0.0",
      cubismVersions: [],
      localizations: {},
    },
  ];

  // Filter by author
  const byAuthor = filterPlugins(samplePlugins, "", null, null, "en", "Alice Developer");
  assert.equal(byAuthor.length, 1);
  assert.equal(byAuthor[0].id, "plugin.community");

  // Filter by license
  const byLicense = filterPlugins(samplePlugins, "", null, null, "en", null, "Apache-2.0");
  assert.equal(byLicense.length, 1);
  assert.equal(byLicense[0].id, "plugin.mcp");

  // Filter by category + tag
  const byCatTag = filterPlugins(samplePlugins, "", "navigation", "workflow", "en");
  assert.equal(byCatTag.length, 1);
  assert.equal(byCatTag[0].id, "plugin.history");

  // Filter by query + author
  const byQueryAuthor = filterPlugins(
    samplePlugins,
    "server",
    null,
    null,
    "en",
    "Turboism Contributors",
  );
  assert.equal(byQueryAuthor.length, 1);
  assert.equal(byQueryAuthor[0].id, "plugin.mcp");

  // Disjoint filters return empty
  const noMatch = filterPlugins(samplePlugins, "", null, "workflow", "en", "Alice Developer");
  assert.equal(noMatch.length, 0);
});

test("filterPlugins supports multi-tag intersection, normalization, and single-tag backward compatibility", () => {
  const samplePlugins = [
    {
      id: "plugin.history",
      slug: "history-panel",
      name: "History Panel",
      summary: "History panel summary",
      trust: "official",
      author: "Turboism Contributors",
      license: "Project License",
      category: "workflow",
      tags: ["history", "navigation", "panel"],
      latestVersion: "0.67.0",
      cubismVersions: [],
      localizations: {},
    },
    {
      id: "plugin.navigator",
      slug: "scene-navigator",
      name: "Scene Navigator",
      summary: "Quick scene navigation",
      trust: "official",
      author: "Turboism Contributors",
      license: "Apache-2.0",
      category: "workflow",
      tags: ["navigation", "scene"],
      latestVersion: "0.67.0",
      cubismVersions: [],
      localizations: {},
    },
    {
      id: "plugin.mesh-history",
      slug: "mesh-history",
      name: "Mesh History",
      summary: "Modeling history helper",
      trust: "reviewed-third-party",
      author: "Alice Developer",
      license: "MIT",
      category: "modeling",
      tags: ["history", "navigation", "mesh"],
      latestVersion: "1.0.0",
      cubismVersions: [],
      localizations: {},
    },
  ];

  // Single-tag string remains backward compatible
  assert.deepEqual(
    filterPlugins(samplePlugins, "", "history", null, "en").map((p) => p.id),
    ["plugin.history", "plugin.mesh-history"],
  );

  // Multi-tag intersection hit
  assert.deepEqual(
    filterPlugins(samplePlugins, "", ["history", "navigation"], null, "en").map((p) => p.id),
    ["plugin.history", "plugin.mesh-history"],
  );
  assert.deepEqual(
    filterPlugins(samplePlugins, "", ["history", "navigation", "panel"], null, "en").map(
      (p) => p.id,
    ),
    ["plugin.history"],
  );

  // Multi-tag intersection miss
  assert.deepEqual(
    filterPlugins(samplePlugins, "", ["history", "scene"], null, "en").map((p) => p.id),
    [],
  );

  // Duplicate and blank tags are deduplicated and ignored
  assert.deepEqual(
    filterPlugins(samplePlugins, "", [" history ", "history", "", "   ", "panel"], null, "en").map(
      (p) => p.id,
    ),
    ["plugin.history"],
  );

  // Empty or whitespace-only tag inputs apply no tag filter
  assert.equal(filterPlugins(samplePlugins, "", [], null, "en").length, 3);
  assert.equal(filterPlugins(samplePlugins, "", ["", "   "], null, "en").length, 3);
  assert.equal(filterPlugins(samplePlugins, "", "   ", null, "en").length, 3);

  // Multi-tag combined with selectedCategory and search query
  assert.deepEqual(
    filterPlugins(samplePlugins, "", ["history", "navigation"], "modeling", "en").map((p) => p.id),
    ["plugin.mesh-history"],
  );
  assert.deepEqual(
    filterPlugins(samplePlugins, "panel", ["history", "navigation"], "workflow", "en").map(
      (p) => p.id,
    ),
    ["plugin.history"],
  );
});

test("collectFacetTagCounts computes exact cross-facet intersection counts and orders selected, positive, and zero-count tags", () => {
  const samplePlugins = [
    {
      id: "plugin.history",
      slug: "history-panel",
      name: "History Panel",
      summary: "History panel summary",
      trust: "official",
      runtime: "java",
      author: "Turboism Contributors",
      license: "Project License",
      category: "workflow",
      tags: ["history", "navigation", "panel"],
      latestVersion: "0.67.0",
      cubismVersions: ["5.0.00"],
      localizations: {},
    },
    {
      id: "plugin.navigator",
      slug: "scene-navigator",
      name: "Scene Navigator",
      summary: "Quick scene navigation",
      trust: "official",
      runtime: "java",
      author: "Turboism Contributors",
      license: "Apache-2.0",
      category: "workflow",
      tags: ["navigation", "scene"],
      latestVersion: "0.67.0",
      cubismVersions: ["5.0.00"],
      localizations: {},
    },
    {
      id: "plugin.mesh-history",
      slug: "mesh-history",
      name: "Mesh History",
      summary: "Modeling history helper",
      trust: "reviewed-third-party",
      runtime: "python",
      author: "Alice Developer",
      license: "MIT",
      category: "modeling",
      tags: ["history", "navigation", "mesh"],
      latestVersion: "1.0.0",
      cubismVersions: ["5.1.00"],
      localizations: {},
    },
  ];

  // 1. Category-filtered facet tag counts match clicking any unselected tag exactly.
  const workflowPlugins = filterPlugins(samplePlugins, "", [], "workflow", "en");
  const workflowTagCounts = collectFacetTagCounts(samplePlugins, workflowPlugins, []);
  assert.deepEqual(workflowTagCounts, [
    { tag: "navigation", count: 2 },
    { tag: "history", count: 1 },
    { tag: "panel", count: 1 },
    { tag: "scene", count: 1 },
    { tag: "mesh", count: 0 },
  ]);
  for (const { tag, count } of workflowTagCounts) {
    assert.equal(
      filterPlugins(samplePlugins, "", [tag], "workflow", "en").length,
      count,
      `Displayed count for tag "${tag}" under workflow category must match filteredPlugins.length`,
    );
  }

  // 2. Category + selected tag + search query combination: selected tag is first,
  //    positive-count unselected tags follow, and 0-count tags are sorted at the end.
  const selectedTags = ["history"];
  const filteredWithTag = filterPlugins(samplePlugins, "", selectedTags, "workflow", "en");
  const facetCountsWithTag = collectFacetTagCounts(samplePlugins, filteredWithTag, selectedTags);
  assert.deepEqual(facetCountsWithTag, [
    { tag: "history", count: 1 },
    { tag: "navigation", count: 1 },
    { tag: "panel", count: 1 },
    { tag: "mesh", count: 0 },
    { tag: "scene", count: 0 },
  ]);
  for (const { tag, count } of facetCountsWithTag) {
    if (selectedTags.includes(tag)) continue;
    assert.equal(
      filterPlugins(samplePlugins, "", [...selectedTags, tag], "workflow", "en").length,
      count,
      `Displayed count for unselected tag "${tag}" must match intersection length`,
    );
  }

  // 3. Search query + runtime narrows facet tag counts accurately.
  const pythonQueryPlugins = filterPlugins(
    samplePlugins,
    "modeling",
    [],
    null,
    "en",
    null,
    null,
    null,
    "python",
  );
  const pythonFacetCounts = collectFacetTagCounts(samplePlugins, pythonQueryPlugins, []);
  for (const { tag, count } of pythonFacetCounts) {
    assert.equal(
      filterPlugins(samplePlugins, "modeling", [tag], null, "en", null, null, null, "python")
        .length,
      count,
    );
  }

  // 4. Deep-linked disjoint or unknown selected tags remain preserved at the front with count 0.
  const emptyFiltered = filterPlugins(samplePlugins, "", ["history", "scene"], null, "en");
  assert.equal(emptyFiltered.length, 0);
  const disjointCounts = collectFacetTagCounts(samplePlugins, emptyFiltered, [
    "scene",
    "history",
    "unknown-tag",
  ]);
  assert.deepEqual(
    disjointCounts.slice(0, 3),
    [
      { tag: "history", count: 0 },
      { tag: "scene", count: 0 },
      { tag: "unknown-tag", count: 0 },
    ],
    "Selected tags must stay at the front even when intersection count is 0",
  );
  assert.equal(
    disjointCounts.slice(3).every((item) => item.count === 0),
    true,
  );
});

test("categoryBasePlugins (selectedCategory = null) produces accurate cross-facet category counts and totals", () => {
  const samplePlugins = [
    {
      id: "plugin.history",
      slug: "history-panel",
      name: "History Panel",
      summary: "History panel summary",
      trust: "official",
      runtime: "java",
      author: "Turboism Contributors",
      license: "Project License",
      category: "workflow",
      tags: ["history", "navigation"],
      latestVersion: "0.67.0",
      cubismVersions: [],
      localizations: {},
    },
    {
      id: "plugin.navigator",
      slug: "scene-navigator",
      name: "Scene Navigator",
      summary: "Quick scene navigation",
      trust: "official",
      runtime: "java",
      author: "Turboism Contributors",
      license: "Apache-2.0",
      category: "workflow",
      tags: ["navigation", "scene"],
      latestVersion: "0.67.0",
      cubismVersions: [],
      localizations: {},
    },
    {
      id: "plugin.mesh-history",
      slug: "mesh-history",
      name: "Mesh History",
      summary: "Modeling history helper",
      trust: "reviewed-third-party",
      runtime: "python",
      author: "Alice Developer",
      license: "MIT",
      category: "modeling",
      tags: ["history", "navigation", "mesh"],
      latestVersion: "1.0.0",
      cubismVersions: [],
      localizations: {},
    },
  ];

  // With tag "history" active, categoryBasePlugins ignores selectedCategory so both workflow and modeling counts stay visible.
  const categoryBase = filterPlugins(samplePlugins, "", ["history"], null, "en");
  assert.equal(categoryBase.length, 2);
  assert.deepEqual(collectCategoryCounts(categoryBase), [
    { category: "modeling", count: 1 },
    { category: "workflow", count: 1 },
  ]);

  // Adding runtime "python" narrows categoryBasePlugins to modeling only.
  const pythonCategoryBase = filterPlugins(
    samplePlugins,
    "",
    ["history"],
    null,
    "en",
    null,
    null,
    null,
    "python",
  );
  assert.equal(pythonCategoryBase.length, 1);
  assert.deepEqual(collectCategoryCounts(pythonCategoryBase), [{ category: "modeling", count: 1 }]);
});

test("DirectoryBrowser enforces single category entry, popover-only badge count, dynamic facet counts, and 4-locale tagsMatchAllHint", () => {
  const browserSource = fs.readFileSync(
    path.join(process.cwd(), "components", "directory-browser.tsx"),
    "utf8",
  );
  const langSource = fs.readFileSync(
    path.join(process.cwd(), "components", "language-provider.tsx"),
    "utf8",
  );

  // tagsMatchAllHint is declared in Copy and populated in ko, en, zh, ja
  const hintMatches = langSource.match(/\btagsMatchAllHint:/g) ?? [];
  assert.equal(hintMatches.length, 5, "Expected tagsMatchAllHint in Copy plus all 4 locales");

  // DirectoryBrowser uses collectFacetTagCounts and renders tagsMatchAllHint
  assert.match(
    browserSource,
    /collectFacetTagCounts\(plugins,\s*filteredPlugins,\s*selectedTags\)/,
  );
  assert.match(browserSource, /copy\.tagsMatchAllHint/);

  // activeFacetCount excludes selectedCategory while hasActiveFilters keeps it
  const activeFacetMatch = browserSource.match(/const activeFacetCount =([\s\S]*?);/);
  assert.ok(activeFacetMatch, "Expected activeFacetCount definition");
  assert.equal(
    activeFacetMatch[1].includes("selectedCategory"),
    false,
    "activeFacetCount must exclude selectedCategory",
  );
  const hasActiveMatch = browserSource.match(/const hasActiveFilters =([\s\S]*?);/);
  assert.ok(hasActiveMatch, "Expected hasActiveFilters definition");
  assert.equal(
    hasActiveMatch[1].includes("selectedCategory"),
    true,
    "hasActiveFilters must still include selectedCategory",
  );

  // Filter popover no longer contains duplicate category grid
  const popoverMatch = browserSource.match(
    /id="directory-filter-popover"[\s\S]*?<\/Popover\.Popup>/,
  );
  assert.ok(popoverMatch, "Expected #directory-filter-popover markup");
  assert.equal(
    popoverMatch[0].includes("copy.categoriesLabel"),
    false,
    "Filter popover must not render duplicate category group",
  );

  // Zero-count unselected categories and tags are disabled, while active items remain enabled
  assert.match(browserSource, /const disabled = count === 0 && !active;/);
  assert.match(browserSource, /disabled=\{disabled\}/);
  assert.match(
    browserSource,
    /const allCategoriesCount = activeServerPage\s*\?\s*activeServerPage\.facets\.allCategoriesCount\s*:\s*categoryBasePlugins\.length;/,
  );
  assert.match(browserSource, /\{allCategoriesCount\}/);
});

test("loadPluginReadmes loads extracted generation 2 readmes from disk", () => {
  const readmes = loadPluginReadmes("dev.turboism.plugin.historypanel", "0.67.0");
  assert.ok(readmes.en, "en README must be present on disk");
  assert.ok(readmes.zh, "zh README must be present on disk");
  assert.ok(readmes.ja, "ja README must be present on disk");
  assert.match(readmes.en, /History Panel Plugin/);
  assert.match(readmes.zh, /历史记录面板插件/);
});

test("catalog validation accepts optional release.hotReload boolean", () => {
  const catalog = {
    format: "turboism.plugin.catalog",
    schemaVersion: 2,
    catalogVersion: 1,
    publishedAt: "2026-08-16T08:48:40Z",
    plugins: [
      {
        id: "dev.turboism.plugin.hotreload",
        slug: "hot-reload",
        name: "Hot Reload Plugin",
        summary: "Supports hot reload.",
        trust: "official",
        author: "Turboism Contributors",
        license: "Project License",
        repository: "https://github.com/turboism/Turboism",
        support: "https://github.com/turboism/Turboism/issues",
        localizations: {},
        releases: [
          {
            version: "0.1.0",
            channel: "preview",
            status: "active",
            publishedAt: "2026-08-16T08:48:40Z",
            category: "workflow",
            tags: ["hot-reload"],
            turboismApi: "[0.1.0,0.2.0)",
            requiresCubism: false,
            cubismVersions: [],
            platforms: ["windows-x64"],
            dependencies: [],
            permissions: [],
            hotReload: true,
            releaseUrl:
              "https://github.com/turboism/turboism-plugin-directory/releases/tag/plugins-0.1.0",
            artifact: {
              mediaType: "application/java-archive",
              fileName: "hot-reload-0.1.0.jar",
              url: "https://github.com/turboism/turboism-plugin-directory/releases/download/plugins-0.1.0/hot-reload-0.1.0.jar",
              sha256: "0".repeat(64),
              descriptorSha256: "1".repeat(64),
              size: 1024,
            },
          },
        ],
      },
    ],
  };

  const validated = validateCatalogBytes(Buffer.from(JSON.stringify(catalog), "utf8"));
  assert.ok(validated.ok, JSON.stringify(validated.errors));
  assert.equal(validated.catalog.plugins[0].releases[0].hotReload, true);

  // Non-boolean hotReload is rejected
  catalog.plugins[0].releases[0].hotReload = "yes";
  const bad = validateCatalogBytes(Buffer.from(JSON.stringify(catalog), "utf8"));
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0].message, /boolean/);
});

test("filterPlugins filters by selectedRuntime and defaults omitted runtime to java", () => {
  const samplePlugins = [
    {
      id: "plugin.java.implicit",
      slug: "java-implicit",
      name: "Java Implicit",
      summary: "Implicit java plugin",
      author: "Alice",
      license: "MIT",
      category: "workflow",
      tags: ["java"],
      trust: "official",
    },
    {
      id: "plugin.python.one",
      slug: "python-one",
      name: "Python One",
      summary: "Python plugin",
      author: "Bob",
      license: "MIT",
      category: "workflow",
      tags: ["python"],
      trust: "reviewed-third-party",
      runtime: "python",
    },
  ];

  const onlyPython = filterPlugins(samplePlugins, "", null, null, "en", null, null, null, "python");
  assert.deepEqual(
    onlyPython.map((p) => p.id),
    ["plugin.python.one"],
  );

  const onlyJava = filterPlugins(samplePlugins, "", null, null, "en", null, null, null, "java");
  assert.deepEqual(
    onlyJava.map((p) => p.id),
    ["plugin.java.implicit"],
  );

  const allRuntimes = filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null);
  assert.equal(allRuntimes.length, 2);
});

test("language-provider.tsx defines Python .zip install instructions and runtime labels across en, ko, zh, and ja", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const langSource = fs.readFileSync(
    path.join(process.cwd(), "components", "language-provider.tsx"),
    "utf8",
  );
  const browserSource = fs.readFileSync(
    path.join(process.cwd(), "components", "directory-browser.tsx"),
    "utf8",
  );
  const detailSource = fs.readFileSync(
    path.join(process.cwd(), "components", "plugin-detail-view.tsx"),
    "utf8",
  );

  // Ensure all 4 locales have downloadZip, runtimeFilterLabel, runtimePython, and installGuideZipStep*
  for (const key of [
    "downloadZip:",
    "runtimeFilterLabel:",
    "allRuntimes:",
    "runtimeJava:",
    "runtimePython:",
    "installGuideZipStepDownload:",
    "installGuideZipStepPlace:",
    "installGuideZipStepApplyRestart:",
  ]) {
    const matches = langSource.match(new RegExp(key.replace(":", "\\s*:"), "g")) ?? [];
    assert.ok(
      matches.length >= 4,
      `Expected ${key} in all 4 locales (en, ko, zh, ja), found ${matches.length}`,
    );
  }

  // Ensure directory-browser.tsx renders runtime badges and plugin-detail-view.tsx renders Python .zip install guide
  assert.match(browserSource, /runtimeFilterLabel/);
  assert.match(browserSource, /runtimePython/);
  assert.match(browserSource, /downloadZip/);
  assert.match(detailSource, /runtimePython/);
  assert.match(detailSource, /installGuideZipStepDownload/);
  assert.match(detailSource, /downloadZip/);
});

test("filterPlugins filters by cubismVersion and turboismApi across active releases and requiresCubism=false", () => {
  const samplePlugins = [
    {
      id: "plugin.independent",
      slug: "independent",
      name: "Editor Independent",
      summary: "Works without Cubism",
      trust: "official",
      author: "Turboism",
      license: "MIT",
      category: "workflow",
      tags: ["history"],
      latestVersion: "0.2.0",
      turboismApi: "[0.67.0,1.0.0)",
      requiresCubism: false,
      cubismVersions: [],
      localizations: {},
      releases: [
        {
          version: "0.2.0",
          status: "active",
          turboismApi: "[0.67.0,1.0.0)",
          requiresCubism: false,
          cubismVersions: [],
        },
      ],
    },
    {
      id: "plugin.multirelease",
      slug: "multirelease",
      name: "Multi Release",
      summary: "Has historical active release",
      trust: "official",
      author: "Turboism",
      license: "MIT",
      category: "integration",
      tags: ["mcp"],
      latestVersion: "0.3.0",
      turboismApi: "[0.70.0,)",
      requiresCubism: true,
      cubismVersions: ["5.3.04"],
      localizations: {},
      releases: [
        {
          version: "0.3.0",
          status: "active",
          turboismApi: "[0.70.0,)",
          requiresCubism: true,
          cubismVersions: ["5.3.04"],
        },
        {
          version: "0.2.0",
          status: "active",
          turboismApi: "[0.67.0,0.70.0)",
          requiresCubism: true,
          cubismVersions: ["5.0.00", "5.1.00"],
        },
        {
          version: "0.1.0",
          status: "yanked",
          turboismApi: "0.66.0",
          requiresCubism: true,
          cubismVersions: ["4.2.00"],
        },
      ],
    },
    {
      id: "plugin.exact",
      slug: "exact-api",
      name: "Exact API",
      summary: "Targets exact Turboism API",
      trust: "reviewed-third-party",
      author: "Alice",
      license: "MIT",
      category: "modeling",
      tags: ["mesh"],
      latestVersion: "1.0.0",
      turboismApi: "0.68.1",
      requiresCubism: true,
      cubismVersions: ["5.2.00"],
      localizations: {},
    },
  ];

  // requiresCubism=false matches any cubismVersion; historical active release matches 5.0.00
  assert.deepEqual(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      cubismVersion: "5.0.00",
    }).map((p) => p.id),
    ["plugin.independent", "plugin.multirelease"],
  );

  // Yanked release 4.2.00 must NOT match
  assert.deepEqual(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      cubismVersion: "4.2.00",
    }).map((p) => p.id),
    ["plugin.independent"],
  );

  // Half-open turboismApi range [0.67.0, 0.70.0) excludes 0.70.0 while [0.70.0,) includes 0.70.0
  assert.deepEqual(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      turboismApi: "0.70.0",
    }).map((p) => p.id),
    ["plugin.independent", "plugin.multirelease"],
  );

  // Upper bound 1.0.0 is excluded from [0.67.0,1.0.0) but included in unbounded [0.70.0,)
  assert.deepEqual(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      turboismApi: "1.0.0",
    }).map((p) => p.id),
    ["plugin.multirelease"],
  );

  // Exact turboismApi version 0.68.1 matches exact + [0.67.0,1.0.0) + [0.67.0,0.70.0)
  assert.deepEqual(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      turboismApi: "0.68.1",
    }).map((p) => p.id),
    ["plugin.independent", "plugin.multirelease", "plugin.exact"],
  );

  // Combined cubismVersion + turboismApi requires the SAME active release to satisfy both
  assert.deepEqual(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      cubismVersion: "5.0.00",
      turboismApi: "0.70.0",
    }).map((p) => p.id),
    ["plugin.independent"],
  );
  assert.deepEqual(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      cubismVersion: "5.0.00",
      turboismApi: "0.67.4",
    }).map((p) => p.id),
    ["plugin.independent", "plugin.multirelease"],
  );

  // Invalid turboismApi fails closed
  assert.deepEqual(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      turboismApi: "0.01.0",
    }),
    [],
  );
});

test("collectAvailableCubismVersions deduplicates active versions in descending numeric order", () => {
  const entries = [
    {
      releases: [
        { status: "active", cubismVersions: ["5.0.00", "5.3.04"] },
        { status: "yanked", cubismVersions: ["4.2.00"] },
      ],
    },
    {
      compatibility: [{ cubismVersions: ["5.3.10", "5.1.02", "5.3.04"] }],
    },
    {
      cubismVersions: ["5.0.00", "5.2.00", "invalid-version"],
    },
  ];
  assert.deepEqual(collectAvailableCubismVersions(entries), [
    "5.3.10",
    "5.3.04",
    "5.2.00",
    "5.1.02",
    "5.0.00",
  ]);
});

test("sortPlugins supports every sort mode, missing metric fallbacks, localized names, and deterministic tie-breakers", () => {
  const entries = [
    {
      id: "plugin.b",
      name: "Beta Tool",
      summary: "B",
      publishedAt: "2026-08-10T00:00:00Z",
      localizations: { "zh-Hans": { name: "丙工具", summary: "B" } },
    },
    {
      id: "plugin.a",
      name: "Alpha Tool",
      summary: "A",
      publishedAt: "2026-08-10T00:00:00Z",
      localizations: { "zh-Hans": { name: "甲工具", summary: "A" } },
    },
    {
      id: "plugin.c",
      name: "Gamma Tool",
      summary: "C",
      publishedAt: "2026-08-12T00:00:00Z",
      localizations: { "zh-Hans": { name: "乙工具", summary: "C" } },
    },
  ];
  const metricsById = {
    "plugin.a": { downloads: 120, likes: 5 },
    "plugin.b": { downloads: 120, likes: 30 },
    // plugin.c intentionally missing -> falls back to 0
  };

  const snapshotBefore = entries.map((e) => e.id);

  // published-desc (and unknown fallback) sorts by publishedAt desc, then id asc
  assert.deepEqual(
    sortPlugins(entries, "published-desc", { metricsById }).map((e) => e.id),
    ["plugin.c", "plugin.a", "plugin.b"],
  );
  assert.deepEqual(
    sortPlugins(entries, "invalid-sort", { metricsById }).map((e) => e.id),
    ["plugin.c", "plugin.a", "plugin.b"],
  );

  // downloads-desc ties on 120 -> tie-break by publishedAt desc then id asc; missing plugin.c = 0
  assert.deepEqual(
    sortPlugins(entries, "downloads-desc", { metricsById }).map((e) => e.id),
    ["plugin.a", "plugin.b", "plugin.c"],
  );

  // likes-desc: b(30) > a(5) > c(0)
  assert.deepEqual(
    sortPlugins(entries, "likes-desc", { metricsById }).map((e) => e.id),
    ["plugin.b", "plugin.a", "plugin.c"],
  );

  // name-asc and name-desc in English
  assert.deepEqual(
    sortPlugins(entries, "name-asc", { locale: "en" }).map((e) => e.id),
    ["plugin.a", "plugin.b", "plugin.c"],
  );
  assert.deepEqual(
    sortPlugins(entries, "name-desc", { locale: "en" }).map((e) => e.id),
    ["plugin.c", "plugin.b", "plugin.a"],
  );

  // name-asc in zh-Hans uses localized names ("丙" U+4E19 < "乙" U+4E59 < "甲" U+7532)
  assert.deepEqual(
    sortPlugins(entries, "name-asc", { locale: "zh-Hans" }).map((e) => e.id),
    ["plugin.b", "plugin.c", "plugin.a"],
  );

  // The ascending variants mirror the descending ones, keeping the published
  // tie-breaker so equal keys stay ordered.
  assert.deepEqual(
    sortPlugins(entries, "published-asc", { metricsById }).map((e) => e.id),
    ["plugin.a", "plugin.b", "plugin.c"],
  );
  assert.deepEqual(
    sortPlugins(entries, "downloads-asc", { metricsById }).map((e) => e.id),
    ["plugin.c", "plugin.a", "plugin.b"],
  );
  assert.deepEqual(
    sortPlugins(entries, "likes-asc", { metricsById }).map((e) => e.id),
    ["plugin.c", "plugin.a", "plugin.b"],
  );

  // Input array must not be mutated
  assert.deepEqual(
    entries.map((e) => e.id),
    snapshotBefore,
  );
});

test("language-provider.tsx defines sort and host compatibility filter labels across en, ko, zh, and ja", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const langSource = fs.readFileSync(
    path.join(process.cwd(), "components", "language-provider.tsx"),
    "utf8",
  );
  const browserSource = fs.readFileSync(
    path.join(process.cwd(), "components", "directory-browser.tsx"),
    "utf8",
  );

  for (const key of [
    "sortByLabel:",
    "sortDirectionLabel:",
    "sortFieldLabel:",
    "sortAscending:",
    "sortDescending:",
    "sortFieldPublished:",
    "sortFieldDownloads:",
    "sortFieldLikes:",
    "sortFieldName:",
    "cubismVersionFilterLabel:",
    "allCubismVersions:",
    "turboismApiFilterLabel:",
    "turboismApiFilterPlaceholder:",
    "turboismApiUseStableLabel:",
  ]) {
    const matches = langSource.match(new RegExp(key.replace(":", "\\s*:"), "g")) ?? [];
    assert.ok(
      matches.length >= 4,
      `Expected ${key} in all 4 locales (en, ko, zh, ja), found ${matches.length}`,
    );
  }

  assert.match(browserSource, /sortByLabel/);
  assert.match(browserSource, /cubismVersionFilterLabel/);
  assert.match(browserSource, /turboismApiFilterLabel/);
});

test("normalizeDirectorySort and sortPlugins support short sort aliases and safe fallbacks", () => {
  assert.equal(normalizeDirectorySort("newest"), "published-desc");
  assert.equal(normalizeDirectorySort("downloads"), "downloads-desc");
  assert.equal(normalizeDirectorySort("likes"), "likes-desc");
  assert.equal(normalizeDirectorySort("name"), "name-asc");
  assert.equal(normalizeDirectorySort("bogus"), "published-desc");
  assert.equal(normalizeDirectorySort(null), "published-desc");

  const entries = [
    {
      id: "plugin.b",
      name: "Beta Tool",
      summary: "B",
      publishedAt: "2026-08-10T00:00:00Z",
      localizations: {},
    },
    {
      id: "plugin.a",
      name: "Alpha Tool",
      summary: "A",
      publishedAt: "2026-08-10T00:00:00Z",
      localizations: {},
    },
    {
      id: "plugin.c",
      name: "Gamma Tool",
      summary: "C",
      publishedAt: "2026-08-12T00:00:00Z",
      localizations: {},
    },
  ];
  const metricsById = {
    "plugin.a": { downloads: 120, likes: 5 },
    "plugin.b": { downloads: 120, likes: 30 },
  };

  assert.deepEqual(
    sortPlugins(entries, "newest", { metricsById }).map((e) => e.id),
    ["plugin.c", "plugin.a", "plugin.b"],
  );
  assert.deepEqual(
    sortPlugins(entries, "downloads", { metricsById }).map((e) => e.id),
    ["plugin.a", "plugin.b", "plugin.c"],
  );
  assert.deepEqual(
    sortPlugins(entries, "likes", { metricsById }).map((e) => e.id),
    ["plugin.b", "plugin.a", "plugin.c"],
  );
  assert.deepEqual(
    sortPlugins(entries, "name", { locale: "en" }).map((e) => e.id),
    ["plugin.a", "plugin.b", "plugin.c"],
  );
});

test("collectCubismMinorCounts and filterPlugins selectedCubism handle major.minor prefixes, requiresCubism=false, and invalid inputs", () => {
  const samplePlugins = [
    {
      id: "plugin.independent",
      slug: "independent",
      name: "Independent",
      summary: "No Cubism needed",
      author: "Turboism",
      license: "MIT",
      category: "workflow",
      tags: [],
      latestVersion: "1.0.0",
      requiresCubism: false,
      cubismVersions: [],
      localizations: {},
      releases: [
        {
          status: "active",
          turboismApi: "[0.67.0,1.0.0)",
          requiresCubism: false,
          cubismVersions: [],
        },
      ],
    },
    {
      id: "plugin.v52_53",
      slug: "v52-53",
      name: "V52 53",
      summary: "Supports 5.2 and 5.3",
      author: "Alice",
      license: "MIT",
      category: "modeling",
      tags: [],
      latestVersion: "1.0.0",
      requiresCubism: true,
      cubismVersions: ["5.2.00", "5.2.01", "5.3.04"],
      localizations: {},
      releases: [
        {
          status: "active",
          turboismApi: "[0.67.0,1.0.0)",
          requiresCubism: true,
          cubismVersions: ["5.2.00", "5.2.01", "5.3.04"],
        },
        {
          status: "yanked",
          turboismApi: "[0.67.0,1.0.0)",
          requiresCubism: true,
          cubismVersions: ["4.2.00"],
        },
      ],
    },
    {
      id: "plugin.v53_only",
      slug: "v53-only",
      name: "V53 Only",
      summary: "Only 5.3.05",
      author: "Bob",
      license: "MIT",
      category: "modeling",
      tags: [],
      latestVersion: "1.0.0",
      requiresCubism: true,
      cubismVersions: ["5.3.05"],
      localizations: {},
    },
    {
      id: "plugin.v520_boundary",
      slug: "v520-boundary",
      name: "V520 Boundary",
      summary: "Must not match 5.2 prefix",
      author: "Carol",
      license: "MIT",
      category: "modeling",
      tags: [],
      latestVersion: "1.0.0",
      requiresCubism: true,
      cubismVersions: ["5.20.00"],
      localizations: {},
    },
  ];

  // Counts include requiresCubism=false in every discovered minor and ignore yanked 4.2
  assert.deepEqual(collectCubismMinorCounts(samplePlugins), [
    { version: "5.20", count: 2 },
    { version: "5.3", count: 3 },
    { version: "5.2", count: 2 },
  ]);

  // selectedCubism=5.2 matches v52_53 and independent, excludes v53_only and v520_boundary
  assert.deepEqual(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      selectedCubism: "5.2",
    }).map((p) => p.id),
    ["plugin.independent", "plugin.v52_53"],
  );

  // Invalid selectedCubism safely falls back to unfiltered list
  assert.equal(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      selectedCubism: "invalid-minor",
    }).length,
    samplePlugins.length,
  );
  assert.equal(
    filterPlugins(samplePlugins, "", null, null, "en", null, null, null, null, {
      selectedCubism: "5.2.00",
    }).length,
    samplePlugins.length,
  );
});

test("filterPlugins selectedCubism=5.2 on real catalog includes zhidian-automesh and requiresCubism=false plugins while excluding physics-links", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const catalog = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "catalog", "v2", "catalog.json"), "utf8"),
  );
  const snapshot = projectCatalogToDirectory(catalog);
  const minorCounts = collectCubismMinorCounts(snapshot.plugins);
  assert.ok(minorCounts.some((item) => item.version === "5.2"));
  assert.ok(minorCounts.some((item) => item.version === "5.3"));

  const matched52 = filterPlugins(snapshot.plugins, "", null, null, "en", null, null, null, null, {
    selectedCubism: "5.2",
  });
  const ids52 = new Set(matched52.map((p) => p.id));
  assert.equal(ids52.has("local.zhidian-automesh"), true);
  assert.equal(ids52.has("local.physics-links"), false);

  const independentPlugins = snapshot.plugins.filter((p) => p.requiresCubism === false);
  assert.equal(independentPlugins.length, 3);
  for (const independent of independentPlugins) {
    assert.equal(ids52.has(independent.id), true, `Expected ${independent.id} in 5.2 results`);
  }

  const countEntry52 = minorCounts.find((item) => item.version === "5.2");
  assert.equal(countEntry52?.count, matched52.length);
});

test("buildPluginDetailHref and buildDirectoryReturnHref preserve allowed query params and sanitize unsafe values", () => {
  const detailHref = buildPluginDetailHref("/zhidian-automesh", "sort=downloads&cubism=5.2&q=mesh");
  assert.match(detailHref, /^\/zhidian-automesh\?from=/);

  const parsed = new URL(`https://example.com${detailHref}`);
  const returnHref = buildDirectoryReturnHref(parsed.searchParams.get("from"));
  assert.equal(returnHref, "/?sort=downloads&cubism=5.2&q=mesh");

  // Empty query leaves detail link clean and returns "/"
  assert.equal(buildPluginDetailHref("/zhidian-automesh", ""), "/zhidian-automesh");
  assert.equal(buildDirectoryReturnHref(null), "/");
  assert.equal(buildDirectoryReturnHref(""), "/");

  // Unknown params and open-redirect attempts are stripped
  assert.equal(buildDirectoryReturnHref("https://evil.example/?sort=likes&evil=1"), "/");
  assert.equal(
    buildDirectoryReturnHref("?sort=likes&cubism=5.3&unknown=drop"),
    "/?sort=likes&cubism=5.3",
  );

  // Multiple deduplicated tag parameters survive detail-to-directory round-trips
  const multiTagDetailHref = buildPluginDetailHref(
    "/zhidian-automesh",
    "category=modeling&tag=mesh&tag=brush&tag=mesh&tag=",
  );
  const parsedMultiTag = new URL(`https://example.com${multiTagDetailHref}`);
  assert.equal(
    buildDirectoryReturnHref(parsedMultiTag.searchParams.get("from")),
    "/?category=modeling&tag=mesh&tag=brush",
  );

  // Page parameter survives round-trips for page >= 2 while page=1 and invalid values are stripped
  const pagedDetailHref = buildPluginDetailHref("/acp", "category=integration&page=3");
  const parsedPaged = new URL(`https://example.com${pagedDetailHref}`);
  assert.equal(
    buildDirectoryReturnHref(parsedPaged.searchParams.get("from")),
    "/?category=integration&page=3",
  );
  assert.equal(buildDirectoryReturnHref("page=1"), "/");
  assert.equal(buildDirectoryReturnHref("page=0&sort=likes"), "/?sort=likes");
  assert.equal(buildDirectoryReturnHref("page=abc&q=mesh"), "/?q=mesh");
  assert.equal(buildDirectoryReturnHref("page=02&sort=likes"), "/?sort=likes");
});

test("parseDirectoryReturnContext, buildPluginDetailHref, and buildDirectoryReturnHref support allowlisted /publishers/<slug> paths and block path injection", () => {
  // Publisher profile without query parameters
  const publisherDetailNoQuery = buildPluginDetailHref("/mcp", "", "/publishers/turboism");
  assert.equal(publisherDetailNoQuery, "/mcp?from=%2Fpublishers%2Fturboism");
  const parsedNoQuery = new URL(`https://example.com${publisherDetailNoQuery}`);
  const noQueryContext = parseDirectoryReturnContext(parsedNoQuery.searchParams.get("from"));
  assert.deepEqual(noQueryContext, {
    kind: "publisher",
    basePath: "/publishers/turboism",
    publisherSlug: "turboism",
    query: "",
    href: "/publishers/turboism",
    fromParam: "/publishers/turboism",
  });
  assert.equal(
    buildDirectoryReturnHref(parsedNoQuery.searchParams.get("from")),
    "/publishers/turboism",
  );

  // Publisher profile with allowed and disallowed query parameters
  const publisherDetailWithQuery = buildPluginDetailHref(
    "/Murasamesamauwu/auto-rig",
    "category=modeling&tag=mesh&sort=likes&q=rig&page=2&unknown=drop",
    "/publishers/Murasamesamauwu",
  );
  const parsedWithQuery = new URL(`https://example.com${publisherDetailWithQuery}`);
  const encodedFrom = parsedWithQuery.searchParams.get("from");
  assert.equal(
    encodedFrom,
    "/publishers/Murasamesamauwu?category=modeling&tag=mesh&sort=likes&q=rig&page=2",
  );
  const withQueryContext = parseDirectoryReturnContext(encodedFrom);
  assert.equal(withQueryContext.kind, "publisher");
  assert.equal(withQueryContext.publisherSlug, "Murasamesamauwu");
  assert.equal(
    withQueryContext.href,
    "/publishers/Murasamesamauwu?category=modeling&tag=mesh&sort=likes&q=rig&page=2",
  );
  assert.equal(
    buildDirectoryReturnHref(encodedFrom),
    "/publishers/Murasamesamauwu?category=modeling&tag=mesh&sort=likes&q=rig&page=2",
  );

  // Forwarding `from` across related plugin hops preserves /publishers/<slug> and query params
  const secondHopHref = buildPluginDetailHref("/Murasamesamauwu/other-plugin", encodedFrom);
  const parsedSecondHop = new URL(`https://example.com${secondHopHref}`);
  assert.equal(parsedSecondHop.searchParams.get("from"), encodedFrom);
  assert.equal(
    buildDirectoryReturnHref(parsedSecondHop.searchParams.get("from")),
    "/publishers/Murasamesamauwu?category=modeling&tag=mesh&sort=likes&q=rig&page=2",
  );

  // Publisher path with only stripped/invalid query params still returns to /publishers/<slug>
  assert.equal(
    buildDirectoryReturnHref("/publishers/AliceCreator?unknown=1&page=1"),
    "/publishers/AliceCreator",
  );

  // Explicit "/" returnBasePath keeps compact query-only format
  assert.equal(buildPluginDetailHref("/mcp", "sort=likes", "/"), "/mcp?from=sort%3Dlikes");
  assert.equal(buildPluginDetailHref("/mcp", "", "/"), "/mcp");

  // Malicious open-redirect, protocol-relative, traversal, extra-segment, non-allowlisted, and control-char inputs fall back safely to "/"
  const maliciousInputs = [
    "https://evil.example/publishers/foo",
    "http://evil.example/publishers/foo?sort=likes",
    "javascript:alert(1)",
    "//evil.example/publishers/foo",
    "\\\\evil.example\\publishers\\foo",
    "/publishers/foo/../bar",
    "/publishers/..",
    "/publishers/.",
    "/publishers/a/b",
    "/publishers/foo/",
    "/publishers/",
    "/publishers/foo%2fbar",
    "/publishers/foo\r\nSet-Cookie:a=b",
    "/submit?sort=likes",
    "/dashboard?sort=likes",
    "/publishers/foo#evil",
  ];
  for (const malicious of maliciousInputs) {
    const ctx = parseDirectoryReturnContext(malicious);
    assert.equal(
      ctx.kind,
      "directory",
      `Expected directory fallback for ${JSON.stringify(malicious)}`,
    );
    assert.equal(ctx.href, "/", `Expected "/" fallback for ${JSON.stringify(malicious)}`);
    assert.equal(
      buildDirectoryReturnHref(malicious),
      "/",
      `Expected "/" for ${JSON.stringify(malicious)}`,
    );
    assert.equal(
      buildPluginDetailHref("/mcp", malicious),
      "/mcp",
      `Expected clean detail href when forwarding malicious from=${JSON.stringify(malicious)}`,
    );
    assert.equal(
      buildPluginDetailHref("/mcp", "sort=likes", malicious),
      "/mcp",
      `Expected clean detail href when returnBasePath=${JSON.stringify(malicious)}`,
    );
  }
});

test("normalizeDirectoryPage, paginateDirectoryItems, and buildPaginationItems enforce pagination boundaries", () => {
  assert.equal(DIRECTORY_PAGE_SIZE, 12);
  assert.equal(normalizeDirectoryPage(undefined), 1);
  assert.equal(normalizeDirectoryPage(null), 1);
  assert.equal(normalizeDirectoryPage(""), 1);
  assert.equal(normalizeDirectoryPage("0"), 1);
  assert.equal(normalizeDirectoryPage("-2"), 1);
  assert.equal(normalizeDirectoryPage("02"), 1);
  assert.equal(normalizeDirectoryPage("1.5"), 1);
  assert.equal(normalizeDirectoryPage("abc"), 1);
  assert.equal(normalizeDirectoryPage(Number.POSITIVE_INFINITY), 1);
  assert.equal(normalizeDirectoryPage("3"), 3);
  assert.equal(normalizeDirectoryPage(4), 4);

  const items45 = Array.from({ length: 45 }, (_, index) => ({ id: `plugin-${index + 1}` }));
  const page1 = paginateDirectoryItems(items45, 1);
  assert.equal(page1.page, 1);
  assert.equal(page1.totalPages, 4);
  assert.equal(page1.totalItems, 45);
  assert.equal(page1.items.length, 12);
  assert.equal(page1.startItem, 1);
  assert.equal(page1.endItem, 12);
  assert.equal(page1.hasPrevious, false);
  assert.equal(page1.hasNext, true);

  const clampedLast = paginateDirectoryItems(items45, "99");
  assert.equal(clampedLast.page, 4);
  assert.equal(clampedLast.items.length, 9);
  assert.equal(clampedLast.startItem, 37);
  assert.equal(clampedLast.endItem, 45);
  assert.equal(clampedLast.hasPrevious, true);
  assert.equal(clampedLast.hasNext, false);

  const empty = paginateDirectoryItems([], 3);
  assert.equal(empty.page, 1);
  assert.equal(empty.totalPages, 1);
  assert.equal(empty.items.length, 0);
  assert.equal(empty.startItem, 0);
  assert.equal(empty.endItem, 0);
  assert.equal(empty.hasPrevious, false);
  assert.equal(empty.hasNext, false);

  assert.deepEqual(buildPaginationItems(1, 4), [1, 2, 3, 4]);
  assert.deepEqual(buildPaginationItems(4, 7), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(buildPaginationItems(1, 10), [1, 2, 3, 4, 5, "ellipsis", 10]);
  assert.deepEqual(buildPaginationItems(5, 10), [1, "ellipsis", 4, 5, 6, "ellipsis", 10]);
  assert.deepEqual(buildPaginationItems(8, 10), [1, "ellipsis", 6, 7, 8, 9, 10]);
});

test("loadPluginReadmes skips catalog.json, falls back from missing Neon generationId, caches hits with zero readFileSync, and returns shallow copies", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "catalog-v2-readme-cache-"));
  resetPluginReadmeCacheForTest();
  try {
    const gen1ReadmeDir = path.join(
      dir,
      "generations",
      "00000001",
      "readmes",
      "dev.turboism.plugin.demo",
      "1.0.0",
    );
    mkdirSync(gen1ReadmeDir, { recursive: true });
    writeFileSync(path.join(gen1ReadmeDir, "README.md"), "# Demo EN Gen 1\n", "utf8");
    writeFileSync(path.join(gen1ReadmeDir, "README_zh.md"), "# Demo ZH Gen 1\n", "utf8");
    writeFileSync(path.join(dir, "current"), "00000001", "utf8");
    // Deliberately omit catalog.json and catalog.json.sig to prove they are never read.

    // 1. Direct generationId reads READMEs without requiring catalog.json.
    const spy = t.mock.method(fs, "readFileSync");
    const first = loadPluginReadmes("dev.turboism.plugin.demo", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.deepEqual(first, {
      en: "# Demo EN Gen 1\n",
      zh: "# Demo ZH Gen 1\n",
    });
    assert.equal(spy.mock.callCount(), 4, "cold miss reads the 4 locale paths");

    // 2. Mutating the returned object must not pollute the cache.
    first.en = "MUTATED";
    first.ko = "INJECTED";

    // 3. Hot cache hit for the same generationId performs zero readFileSync calls.
    spy.mock.resetCalls();
    const second = loadPluginReadmes("dev.turboism.plugin.demo", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.equal(spy.mock.callCount(), 0, "hot cache hit must not call readFileSync");
    assert.deepEqual(second, {
      en: "# Demo EN Gen 1\n",
      zh: "# Demo ZH Gen 1\n",
    });

    // 4. Missing Neon generationId (00000099 not on local disk) falls back to local current (00000001)
    //    and reuses the cached READMEs without re-reading the 4 locale files.
    spy.mock.resetCalls();
    const neonFallback = loadPluginReadmes("dev.turboism.plugin.demo", "1.0.0", {
      dir,
      generationId: "00000099",
    });
    assert.deepEqual(neonFallback, {
      en: "# Demo EN Gen 1\n",
      zh: "# Demo ZH Gen 1\n",
    });
    assert.equal(spy.mock.callCount(), 0, "fallback hit in cache must not re-read README files");

    // 5. Switching current pointer to generation 00000002 is isolated by generationId cache key.
    const gen2ReadmeDir = path.join(
      dir,
      "generations",
      "00000002",
      "readmes",
      "dev.turboism.plugin.demo",
      "1.0.0",
    );
    mkdirSync(gen2ReadmeDir, { recursive: true });
    writeFileSync(path.join(gen2ReadmeDir, "README.md"), "# Demo EN Gen 2\n", "utf8");
    writeFileSync(path.join(dir, "current"), "00000002", "utf8");

    const fromGen2 = loadPluginReadmes("dev.turboism.plugin.demo", "1.0.0", { dir });
    assert.deepEqual(fromGen2, { en: "# Demo EN Gen 2\n" });

    // 6. resetPluginReadmeCacheForTest invalidates cached content for rewritten files in same gen.
    writeFileSync(path.join(gen2ReadmeDir, "README.md"), "# Demo EN Gen 2 Updated\n", "utf8");
    resetPluginReadmeCacheForTest();
    const afterReset = loadPluginReadmes("dev.turboism.plugin.demo", "1.0.0", {
      dir,
      generationId: "00000002",
    });
    assert.deepEqual(afterReset, { en: "# Demo EN Gen 2 Updated\n" });
  } finally {
    resetPluginReadmeCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadPluginReadmes evicts least-recently-used entries when exceeding MAX_README_CACHE_ENTRIES", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "catalog-v2-readme-lru-"));
  resetPluginReadmeCacheForTest();
  try {
    const genDir = path.join(dir, "generations", "00000001", "readmes");
    mkdirSync(genDir, { recursive: true });
    writeFileSync(path.join(dir, "current"), "00000001", "utf8");

    // Populate MAX_README_CACHE_ENTRIES + 1 distinct plugin versions.
    for (let i = 0; i <= MAX_README_CACHE_ENTRIES; i += 1) {
      loadPluginReadmes(`dev.turboism.plugin.p${i}`, "1.0.0", {
        dir,
        generationId: "00000001",
      });
    }

    const spy = t.mock.method(fs, "readFileSync");
    // Entry p0 was evicted (oldest), so re-reading it hits disk.
    loadPluginReadmes("dev.turboism.plugin.p0", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.equal(spy.mock.callCount(), 4, "evicted oldest entry must re-read from disk");

    // Entry p2 (still in cache) must hit memory with zero readFileSync calls.
    spy.mock.resetCalls();
    loadPluginReadmes("dev.turboism.plugin.p2", "1.0.0", {
      dir,
      generationId: "00000001",
    });
    assert.equal(spy.mock.callCount(), 0, "recent entry must remain cached");
  } finally {
    resetPluginReadmeCacheForTest();
    rmSync(dir, { recursive: true, force: true });
  }
});

function uncachedFilterByQuery(entries, query, locale = "en") {
  const normalized = query.normalize("NFKC").trim().toLowerCase();
  if (!normalized) return entries;
  return entries.filter((plugin) => {
    const localized = resolveLocalizedPlugin(plugin, locale);
    const localizedTexts = Object.values(plugin.localizations ?? {}).flatMap((item) =>
      item ? [item.name, item.summary] : [],
    );
    const candidates = [
      plugin.id,
      plugin.slug,
      plugin.name,
      plugin.summary,
      localized.name,
      localized.summary,
      ...localizedTexts,
      plugin.author,
      plugin.category,
      plugin.latestVersion,
      ...(Array.isArray(plugin.tags) ? plugin.tags : []),
      ...(Array.isArray(plugin.cubismVersions) ? plugin.cubismVersions : []),
    ];
    return candidates.some(
      (text) =>
        typeof text === "string" && text.normalize("NFKC").toLowerCase().includes(normalized),
    );
  });
}

test("filterPlugins search term cache matches uncached NFKC semantics across locales, full-width queries, and sparse plugin objects", (t) => {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "catalog", "v2", "catalog.json"), "utf8"),
  );
  const snapshot = projectCatalogToDirectory(catalog);
  const sparsePlugin = {
    id: "dev.example.sparse",
    slug: "sparse-plugin",
    name: "Sparse Utility",
    summary: null,
    author: "Test Author",
    category: "utility",
    latestVersion: undefined,
    localizations: null,
    tags: undefined,
    cubismVersions: null,
  };
  const syntheticMultilingual = {
    id: "dev.example.multilingual",
    slug: "multilingual-tool",
    name: "Canvas Helper 2.0",
    summary: "Half-width ｶﾀｶﾅ and ASCII helper",
    author: "Studio",
    category: "workflow",
    latestVersion: "2.0.1",
    tags: ["canvas", "helper"],
    cubismVersions: ["5.2.00"],
    localizations: {
      en: { name: "Canvas Helper 2.0", summary: "Half-width ｶﾀｶﾅ and ASCII helper" },
      "zh-Hans": { name: "画布助手", summary: "简体中文测试描述" },
      "zh-Hant": { name: "畫布助手", summary: "繁體中文測試描述" },
      ja: { name: "キャンバスヘルパー", summary: "日本語テスト説明" },
      ko: { name: "캔버스 도우미", summary: "한국어 테스트 설명" },
    },
  };
  const plugins = [...snapshot.plugins, sparsePlugin, syntheticMultilingual];
  const locales = ["en", "ko", "zh-Hant", "zh-Hans", "ja", "zh-TW", "ja-JP"];
  const queries = [
    "",
    "   ",
    "history",
    "ＨＩＳＴＯＲＹ",
    "５．２",
    "mesh",
    "画布",
    "畫布",
    "キャンバス",
    "캔버스",
    "カタカナ",
    "２．０",
    "sparse",
    "definitely-no-plugin-matches-this-query",
  ];

  // Run two full passes over the same plugin references to exercise both cold build and warm cache hits.
  for (let round = 0; round < 2; round += 1) {
    for (const locale of locales) {
      for (const query of queries) {
        const expected = uncachedFilterByQuery(plugins, query, locale).map((item) => item.id);
        const actual = filterPlugins(plugins, query, null, null, locale).map((item) => item.id);
        assert.deepEqual(
          actual,
          expected,
          `Mismatch on round ${round}, locale=${locale}, query=${JSON.stringify(query)}`,
        );
      }
    }
  }

  // On a warm (plugin, locale) cache hit, only the query string itself should call String.prototype.normalize.
  const normalizeSpy = t.mock.method(String.prototype, "normalize");
  const warmResult = filterPlugins(plugins, "ＨＩＳＴＯＲＹ", null, null, "zh-Hans");
  assert.ok(warmResult.length > 0);
  assert.equal(
    normalizeSpy.mock.callCount(),
    1,
    "warm cache hit must normalize only the query string, not plugin candidate fields",
  );
});

test("filterPlugins warmed search cache is significantly faster than uncached NFKC baseline on 2,000 plugins", () => {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "catalog", "v2", "catalog.json"), "utf8"),
  );
  const templatePlugins = projectCatalogToDirectory(catalog).plugins;
  assert.ok(templatePlugins.length > 0, "real catalog must contain template plugins");

  const targetCount = 2000;
  const expandedPlugins = Array.from({ length: targetCount }, (_, index) => {
    const base = templatePlugins[index % templatePlugins.length];
    return {
      ...base,
      id: `${base.id}.bench.${index}`,
      slug: `${base.slug}-bench-${index}`,
    };
  });

  // Warm the WeakMap cache once for all 2,000 plugin objects in the target locale.
  filterPlugins(expandedPlugins, "warmup-no-match-query", null, null, "zh-Hans");

  const benchmarkQueries = ["zzzz-nonexistent-query", "ＨＩＳＴＯＲＹ", "网格", "5.2", "turboism"];

  const cachedStart = performance.now();
  const cachedCounts = benchmarkQueries.map(
    (q) => filterPlugins(expandedPlugins, q, null, null, "zh-Hans").length,
  );
  const cachedMs = performance.now() - cachedStart;

  const uncachedStart = performance.now();
  const uncachedCounts = benchmarkQueries.map(
    (q) => uncachedFilterByQuery(expandedPlugins, q, "zh-Hans").length,
  );
  const uncachedMs = performance.now() - uncachedStart;

  assert.deepEqual(cachedCounts, uncachedCounts);
  assert.ok(
    cachedMs * 3 < uncachedMs,
    `Expected warmed filterPlugins (${cachedMs.toFixed(2)} ms) to be at least 3x faster than uncached baseline (${uncachedMs.toFixed(2)} ms)`,
  );
});
