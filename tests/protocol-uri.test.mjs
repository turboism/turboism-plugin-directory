import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
  SECURITY_ADVISORY_URL,
  buildPluginReportUrl,
  comparePluginReleases,
  formatFrameworkRequirement,
  formatPluginVersionLabel,
  frameworkFloorOf,
  resolveExternalPluginLink,
  resolveLocalizedPlugin,
} from "../lib/directory-view.mjs";
import {
  classifyReleaseDiffPermissions,
  summarizePermissionRisks,
} from "../lib/permissions/taxonomy.mjs";
import { buildTurboismPluginUri } from "../lib/protocol-uri.ts";

const require = createRequire(import.meta.url);

function loadLanguageCopy() {
  const source = readFileSync(
    new URL("../components/language-provider.tsx", import.meta.url),
    "utf8",
  );
  const instrumented = `${source}\nexport { copy as __TEST_COPY__ };\n`;
  const transpiled = ts.transpileModule(instrumented, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const moduleObj = { exports: {} };
  const customRequire = (id) => {
    if (id === "react") return React;
    if (id === "react/jsx-runtime") return require("react/jsx-runtime");
    if (id === "@/brand/language-preference.mjs") {
      return {
        DEFAULT_LANGUAGE: "ko",
        LANGUAGE_STORAGE_KEY: "turboism-lang",
        isSupportedLanguage: (v) => ["ko", "en", "zh", "ja"].includes(v),
        resolvePreferredLanguage: () => "ko",
        writePreferredLanguage: () => {},
      };
    }
    if (id === "@/lib/directory-view.mjs") {
      return { resolveLocalizedPlugin };
    }
    return require(id);
  };

  new Function("require", "module", "exports", transpiled)(
    customRequire,
    moduleObj,
    moduleObj.exports,
  );
  return moduleObj.exports.__TEST_COPY__;
}

function loadSharedHelpers() {
  const source = readFileSync(
    new URL("../components/plugin-directory-shared.tsx", import.meta.url),
    "utf8",
  );
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const IconStub = () => React.createElement("span", { "data-icon": "true" });
  const lucideProxy = new Proxy({}, { get: () => IconStub });
  const moduleObj = { exports: {} };
  const customRequire = (id) => {
    if (id === "react") return React;
    if (id === "react/jsx-runtime") return require("react/jsx-runtime");
    if (id === "lucide-react") return lucideProxy;
    return require(id);
  };

  new Function("require", "module", "exports", transpiled)(
    customRequire,
    moduleObj,
    moduleObj.exports,
  );
  return moduleObj.exports;
}

const SHARED = loadSharedHelpers();

function loadPluginDetailView(getActiveCopy, getActiveLang, transformSource = (s) => s) {
  const source = transformSource(
    readFileSync(new URL("../components/plugin-detail-view.tsx", import.meta.url), "utf8"),
  );
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const IconStub = () => React.createElement("span", { "data-icon": "true" });
  const lucideProxy = new Proxy({}, { get: () => IconStub });

  const moduleObj = { exports: {} };
  const customRequire = (id) => {
    if (id === "react") return React;
    if (id === "react/jsx-runtime") return require("react/jsx-runtime");
    if (id === "next/link") {
      return {
        __esModule: true,
        default: ({ href, children, ...props }) =>
          React.createElement("a", { href, ...props }, children),
      };
    }
    if (id === "lucide-react") return lucideProxy;
    if (id === "@/lib/metrics/client") {
      return {
        fetchPluginMetrics: async () => ({ metrics: {}, likedIds: [] }),
        formatMetricCount: (count) => String(count),
        formatRatingAverage: (avg) => (typeof avg === "number" ? avg.toFixed(1) : "0.0"),
        hasClientLikeIdentity: () => false,
        togglePluginLikeRequest: async () => null,
        trackPluginDownload: async () => null,
      };
    }
    if (id === "@/lib/auth/client") {
      return {
        AUTH_SESSION_SYNCED_EVENT: "turboism:auth-session-synced",
        getLastKnownAuthenticated: () => false,
      };
    }
    if (id === "@/lib/directory-view.mjs") {
      return {
        SECURITY_ADVISORY_URL,
        buildPluginReportUrl,
        comparePluginReleases,
        formatFrameworkRequirement,
        formatPluginVersionLabel,
        frameworkFloorOf,
        resolveExternalPluginLink,
        resolveLocalizedPlugin,
      };
    }
    if (id === "@/components/language-provider") {
      return {
        useLanguage: () => ({
          copy: getActiveCopy(),
          language: getActiveLang(),
          setLanguage: () => {},
        }),
      };
    }
    if (id === "@/components/permission-list") {
      return {
        PermissionRiskSummaryStrip: () => null,
        PermissionTieredList: () => null,
        ReleaseDiffPermissionList: () => null,
      };
    }
    if (id === "@/components/plugin-media-gallery") {
      return {
        PluginMediaGallery: () => null,
      };
    }
    if (id === "@/components/plugin-reviews-section") {
      return {
        PluginReviewsSection: () => null,
      };
    }
    if (id === "@/lib/permissions/taxonomy.mjs") {
      return {
        classifyReleaseDiffPermissions,
        summarizePermissionRisks,
      };
    }
    if (id === "@/components/plugin-directory-shared") {
      return {
        PluginLikeButton: () => null,
        buildTurboismDocsUrl: SHARED.buildTurboismDocsUrl,
        buildTurboismHomeUrl: SHARED.buildTurboismHomeUrl,
        formatCubismRange: () => "5.0+",
        isZipPluginArchive: SHARED.isZipPluginArchive,
        runtimeBadgeClassName: () => "runtime-badge",
        trustBadgeClassName: () => "trust-badge",
      };
    }
    if (id === "@/components/scroll-region") {
      return {
        ScrollRegion: ({ children, ...props }) => React.createElement("div", props, children),
      };
    }
    if (id === "@/components/ui/live-region") {
      return { LiveRegion: () => null };
    }
    if (id === "@/components/ui/status-banner") {
      return {
        StatusBanner: ({ children, actions, className }) =>
          React.createElement("div", { className }, children, actions),
      };
    }
    if (id === "@/components/use-versioned-readme") {
      return {
        useVersionedReadme: () => ({
          html: null,
          loading: false,
          error: null,
          fallback: false,
          retry: () => {},
        }),
      };
    }
    if (id === "@/components/use-versioned-changelog") {
      return {
        useVersionedChangelog: () => ({
          changelogs: {},
          status: "idle",
          notFound: false,
          retry: () => {},
        }),
      };
    }
    if (id === "@/lib/readme-renderer") {
      return {
        deriveGitRefFromReleaseUrl: () => null,
        renderSafeReadmeMarkdown: () => "",
        selectLocalizedReadme: () => ({ content: null, locale: null }),
      };
    }
    if (id === "@/lib/protocol-uri") {
      return { buildTurboismPluginUri };
    }
    if (id === "@/lib/seo") {
      return {
        SITE_ORIGIN: "https://turboism.dev",
        BASE_PATH: "/plugins",
      };
    }
    return require(id);
  };

  new Function("require", "module", "exports", transpiled)(
    customRequire,
    moduleObj,
    moduleObj.exports,
  );
  return moduleObj.exports.PluginDetailView;
}

function makePlugin(id) {
  return {
    id,
    slug: "acp",
    routePath: "/plugins/acp",
    name: "ACP Plugin",
    summary: "Agent Client Protocol plugin for Turboism.",
    author: "Turboism",
    license: "AGPL-3.0",
    trust: "official",
    runtime: "java",
    category: "workflow",
    tags: ["automation"],
    repository: "https://github.com/turboism/Turboism",
    support: "https://github.com/turboism/Turboism/issues",
    recommendedVersion: "1.0.0",
    recommendedDownloadUrl: "https://example.com/acp-1.0.0.jar",
    frameworkFloor: "0.70.0",
    cubismVersions: ["5.0"],
    requiresCubism: false,
    permissions: [],
    localizations: {},
    releases: [
      {
        version: "1.0.0",
        channel: "stable",
        downloadUrl: "https://example.com/acp-1.0.0.jar",
        fileName: "acp-1.0.0.jar",
        sha256: "a".repeat(64),
        size: 4096,
        turboismApi: "[0.70.0,1.0.0)",
        cubismVersions: ["5.0"],
        requiresCubism: false,
        permissions: [],
        dependencies: [],
        publishedAt: "2026-12-01T00:00:00Z",
      },
    ],
  };
}

const COPY = loadLanguageCopy();
let activeLang = "en";
const PluginDetailView = loadPluginDetailView(
  () => COPY[activeLang],
  () => activeLang,
);

test("buildTurboismPluginUri rejects invalid, traversal, empty, and overlong IDs and encodes valid IDs", () => {
  // Invalid / traversal / empty / >128 chars
  assert.equal(buildTurboismPluginUri("."), null);
  assert.equal(buildTurboismPluginUri(".."), null);
  assert.equal(buildTurboismPluginUri("a..b"), null);
  assert.equal(buildTurboismPluginUri(""), null);
  assert.equal(buildTurboismPluginUri("   "), null);
  assert.equal(buildTurboismPluginUri("a".repeat(129)), null);
  assert.equal(buildTurboismPluginUri("foo/bar"), null);
  assert.equal(buildTurboismPluginUri("foo?url=https://evil.example/a.jar"), null);
  assert.equal(buildTurboismPluginUri("foo#frag"), null);
  assert.equal(buildTurboismPluginUri("foo;calc.exe"), null);
  assert.equal(buildTurboismPluginUri(/** @type {any} */ (null)), null);
  assert.equal(buildTurboismPluginUri(/** @type {any} */ (undefined)), null);

  // Valid IDs
  assert.equal(buildTurboismPluginUri("acp"), "turboism://plugin/acp");
  assert.equal(
    buildTurboismPluginUri("dev.turboism.plugin.model-import-3d"),
    "turboism://plugin/dev.turboism.plugin.model-import-3d",
  );
  assert.equal(buildTurboismPluginUri("  Plugin_1.2-beta  "), "turboism://plugin/Plugin_1.2-beta");
  const maxLenId = "a".repeat(128);
  assert.equal(buildTurboismPluginUri(maxLenId), `turboism://plugin/${maxLenId}`);
});

test("language-provider defines Open in Turboism and fallback hint copy across all four locales", () => {
  for (const locale of ["ko", "en", "zh", "ja"]) {
    for (const key of [
      "openInTurboism",
      "openInTurboismHint",
      "dismissHint",
      "installTurboismLink",
    ]) {
      assert.equal(typeof COPY[locale][key], "string", `Expected ${locale}.${key} to be a string`);
      assert.ok(COPY[locale][key].trim().length > 0, `Expected ${locale}.${key} to be non-empty`);
    }
  }
});

test("PluginDetailView renders Download as primary CTA and additive Open in Turboism URI link", () => {
  activeLang = "en";
  const html = renderToStaticMarkup(
    React.createElement(PluginDetailView, {
      plugin: makePlugin("dev.turboism.plugin.acp"),
      initialMetric: { downloads: 12, likes: 3 },
      frameworkChannels: {},
      dependencyTargets: {},
    }),
  );

  const downloadHref = 'href="https://example.com/acp-1.0.0.jar"';
  const protocolHref = 'href="turboism://plugin/dev.turboism.plugin.acp"';
  const downloadIdx = html.indexOf(downloadHref);
  const protocolIdx = html.indexOf(protocolHref);

  assert.notEqual(downloadIdx, -1, "Expected Download CTA link to render");
  assert.notEqual(protocolIdx, -1, "Expected additive Open in Turboism CTA link to render");
  assert.ok(
    downloadIdx < protocolIdx,
    "Expected primary Download CTA to appear before additive Open in Turboism CTA",
  );
  assert.ok(html.includes(COPY.en.downloadJar));
  assert.ok(html.includes(COPY.en.openInTurboism));

  // Verify primary (violet) styling is on Download, secondary (white/bordered) on Open in Turboism
  const downloadAnchor = html.slice(downloadIdx, html.indexOf("</a>", downloadIdx));
  const protocolAnchor = html.slice(protocolIdx, html.indexOf("</a>", protocolIdx));
  assert.ok(downloadAnchor.includes("bg-[var(--tb-violet)]"), "Download CTA must be primary");
  assert.ok(
    protocolAnchor.includes("border-[var(--tb-border)]") && protocolAnchor.includes("bg-white"),
    "Open in Turboism CTA must be secondary/additive",
  );

  // Invalid plugin ID omits the turboism:// link while preserving the primary Download CTA
  const invalidHtml = renderToStaticMarkup(
    React.createElement(PluginDetailView, {
      plugin: makePlugin("a..b"),
      initialMetric: { downloads: 0, likes: 0 },
      frameworkChannels: {},
      dependencyTargets: {},
    }),
  );
  assert.ok(invalidHtml.includes(downloadHref));
  assert.ok(!invalidHtml.includes("turboism://plugin/"));
});

test("protocol hint and like error banners use StatusBanner with contextual dismiss labels and focus restoration on cards and detail views", () => {
  const detailSource = readFileSync(
    new URL("../components/plugin-detail-view.tsx", import.meta.url),
    "utf8",
  );
  const cardSource = readFileSync(
    new URL("../components/directory-browser.tsx", import.meta.url),
    "utf8",
  );

  // Protocol hints use StatusBanner (tone="info", density="compact") with contextual dismissProtocolHint and returnFocusRef.
  assert.match(
    detailSource,
    /<StatusBanner[\s\S]*?tone="info"[\s\S]*?density="compact"[\s\S]*?onDismiss=\{\(\) => setProtocolHintVisible\(false\)\}[\s\S]*?dismissLabel=\{copy\.dismissProtocolHint\}[\s\S]*?returnFocusRef=\{protocolLinkRef\}/,
  );
  assert.match(
    cardSource,
    /<StatusBanner[\s\S]*?tone="info"[\s\S]*?density="compact"[\s\S]*?onDismiss=\{\(\) => setProtocolHintVisible\(false\)\}[\s\S]*?dismissLabel=\{copy\.dismissProtocolHint\}[\s\S]*?returnFocusRef=\{protocolLinkRef\}/,
  );
  assert.doesNotMatch(
    detailSource,
    /setProtocolHintVisible\(false\)\s*\n\s*(?:aria-label|dismissLabel)=\{copy\.auth\.closeModal\}/,
  );

  // Cards keep Download as the filled CTA and expose the same fallback hint as the detail view.
  assert.match(cardSource, /copy\.openInTurboismHint/);
  const cardProtocolAnchor = cardSource.slice(cardSource.indexOf("href={protocolUri}"));
  assert.ok(
    cardProtocolAnchor.startsWith(
      'href={protocolUri}\n              onClick={() => setProtocolHintVisible(true)}\n              className="inline-flex items-center gap-1 rounded-full border',
    ),
    "card Open in Turboism link must stay a secondary, border-styled action",
  );

  // Like-error banners use StatusBanner (tone="error", density="compact") with contextual dismissLikeError and returnFocusRef.
  assert.match(
    detailSource,
    /<StatusBanner[\s\S]*?tone="error"[\s\S]*?density="compact"[\s\S]*?onDismiss=\{\(\) => setLikeError\(false\)\}[\s\S]*?dismissLabel=\{copy\.dismissLikeError\}[\s\S]*?returnFocusRef=\{likeButtonRef\}/,
  );
  assert.match(
    cardSource,
    /<StatusBanner[\s\S]*?tone="error"[\s\S]*?density="compact"[\s\S]*?onDismiss=\{\(\) => onDismissLikeError\?\.\(plugin\.id\)\}[\s\S]*?dismissLabel=\{copy\.dismissLikeError\}[\s\S]*?returnFocusRef=\{likeButtonRef\}/,
  );
  assert.doesNotMatch(detailSource, /rounded p-0\.5/);
  assert.doesNotMatch(cardSource, /rounded p-0\.5/);
});

test("isZipPluginArchive detects python runtime, .zip fileName, and .zip downloadUrl pathname", () => {
  assert.equal(SHARED.isZipPluginArchive({ runtime: "python" }), true);
  assert.equal(SHARED.isZipPluginArchive({ runtime: "java", fileName: "demo-1.0.0.ZIP" }), true);
  assert.equal(
    SHARED.isZipPluginArchive({
      runtime: "java",
      fileName: "demo-1.0.0.jar",
      downloadUrl: "https://example.com/releases/demo-1.0.0.zip?download=1",
    }),
    true,
  );
  assert.equal(
    SHARED.isZipPluginArchive({
      runtime: "java",
      fileName: "demo-1.0.0.jar",
      downloadUrl: "https://example.com/releases/demo-1.0.0.jar?format=.zip",
    }),
    false,
  );
  assert.equal(
    SHARED.isZipPluginArchive({
      runtime: "java",
      fileName: "demo-1.0.0.jar",
      downloadUrl: "https://example.com/releases/demo-1.0.0.jar",
    }),
    false,
  );
});

test("buildTurboismDocsUrl and buildTurboismHomeUrl handle all four locales and unknown fallbacks", () => {
  for (const locale of ["en", "zh", "ja", "ko"]) {
    assert.equal(SHARED.buildTurboismDocsUrl(locale), `https://turboism.dev/docs/${locale}`);
    assert.equal(
      SHARED.buildTurboismDocsUrl(locale, "build-a-plugin/overview"),
      `https://turboism.dev/docs/${locale}/build-a-plugin/overview`,
    );
    assert.equal(
      SHARED.buildTurboismDocsUrl(locale, "/build-a-plugin/overview"),
      `https://turboism.dev/docs/${locale}/build-a-plugin/overview`,
    );
    assert.equal(SHARED.buildTurboismHomeUrl(locale), "https://turboism.dev");
  }

  assert.equal(SHARED.buildTurboismDocsUrl(""), "https://turboism.dev/docs/en");
  assert.equal(SHARED.buildTurboismDocsUrl("fr"), "https://turboism.dev/docs/en");
  assert.equal(
    SHARED.buildTurboismDocsUrl(null, "plugins"),
    "https://turboism.dev/docs/en/plugins",
  );
  assert.equal(SHARED.buildTurboismHomeUrl(""), "https://turboism.dev");
  assert.equal(SHARED.buildTurboismHomeUrl("fr"), "https://turboism.dev");
});

test("PluginDetailView renders localized docs link and per-release ZIP/JAR labels in mixed version history", () => {
  const ExpandedPluginDetailView = loadPluginDetailView(
    () => COPY[activeLang],
    () => activeLang,
    (source) =>
      source
        .replace(
          "const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);",
          "const [versionHistoryOpen, setVersionHistoryOpen] = useState(true);",
        )
        .replace(
          "const [protocolHintVisible, setProtocolHintVisible] = useState(false);",
          "const [protocolHintVisible, setProtocolHintVisible] = useState(true);",
        ),
  );

  const mixedPlugin = {
    ...makePlugin("dev.turboism.plugin.mixed"),
    runtime: "python",
    recommendedVersion: "2.0.0",
    recommendedDownloadUrl: "https://example.com/mixed-2.0.0.zip",
    fileName: "mixed-2.0.0.zip",
    releases: [
      {
        version: "2.0.0",
        channel: "stable",
        runtime: "python",
        downloadUrl: "https://example.com/mixed-2.0.0.zip",
        fileName: "mixed-2.0.0.zip",
        sha256: "b".repeat(64),
        size: 8192,
        turboismApi: "[0.70.0,1.0.0)",
        cubismVersions: ["5.0"],
        requiresCubism: false,
        permissions: [],
        dependencies: [],
        publishedAt: "2026-12-10T00:00:00Z",
      },
      {
        version: "1.0.0",
        channel: "stable",
        runtime: "java",
        downloadUrl: "https://example.com/mixed-1.0.0.jar",
        fileName: "mixed-1.0.0.jar",
        sha256: "a".repeat(64),
        size: 4096,
        turboismApi: "[0.70.0,1.0.0)",
        cubismVersions: ["5.0"],
        requiresCubism: false,
        permissions: [],
        dependencies: [],
        publishedAt: "2026-12-01T00:00:00Z",
      },
    ],
  };

  for (const locale of ["en", "zh", "ja", "ko"]) {
    activeLang = locale;
    const html = renderToStaticMarkup(
      React.createElement(ExpandedPluginDetailView, {
        plugin: mixedPlugin,
        initialMetric: { downloads: 5, likes: 1 },
        frameworkChannels: {},
        dependencyTargets: {},
      }),
    );

    assert.ok(
      html.includes(`href="https://turboism.dev/docs/${locale}"`),
      `Expected localized docs link for ${locale}`,
    );
    assert.ok(
      html.includes('href="https://turboism.dev"'),
      `Expected Turboism home fallback link for ${locale}`,
    );

    const historyStart = html.indexOf('id="plugin-version-history"');
    assert.notEqual(historyStart, -1, "Expected expanded version history table");
    const historyHtml = html.slice(historyStart);
    const zipRowIdx = historyHtml.indexOf('href="https://example.com/mixed-2.0.0.zip"');
    const jarRowIdx = historyHtml.indexOf('href="https://example.com/mixed-1.0.0.jar"');
    assert.notEqual(zipRowIdx, -1, "Expected 2.0.0 ZIP release row");
    assert.notEqual(jarRowIdx, -1, "Expected 1.0.0 JAR release row");

    const zipAnchor = historyHtml.slice(zipRowIdx, historyHtml.indexOf("</a>", zipRowIdx));
    const jarAnchor = historyHtml.slice(jarRowIdx, historyHtml.indexOf("</a>", jarRowIdx));
    assert.ok(
      zipAnchor.includes(COPY[locale].downloadZip),
      `Expected 2.0.0 ZIP row to show downloadZip for ${locale}`,
    );
    assert.ok(
      jarAnchor.includes(COPY[locale].downloadJar),
      `Expected 1.0.0 JAR row to show downloadJar for ${locale}`,
    );
  }
});
