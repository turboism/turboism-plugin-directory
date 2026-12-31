import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { resolveLocalizedPlugin } from "../lib/directory-view.mjs";
import { summarizePermissionRisks } from "../lib/permissions/taxonomy.mjs";
import { evaluateAutoMergeEligibility } from "../lib/submissions/auto-merge-policy.mjs";
import { CAPABILITY_CATEGORIES } from "../lib/submissions/capability-scoring.mjs";
import { resolvePluginPublicRoutePath } from "../lib/submissions/slug-namespace.mjs";

const require = createRequire(import.meta.url);
const LOCALES = ["ko", "en", "zh", "ja"];

function loadTsModule(relativePath, customRequireImpl) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const moduleObj = { exports: {} };
  const req = customRequireImpl ?? require;
  new Function("require", "module", "exports", transpiled)(req, moduleObj, moduleObj.exports);
  return moduleObj.exports;
}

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
        isSupportedLanguage: (v) => LOCALES.includes(v),
        resolvePreferredLanguage: () => "ko",
        writePreferredLanguage: () => {},
      };
    }
    if (id === "@/lib/directory-view.mjs") return { resolveLocalizedPlugin };
    return require(id);
  };

  new Function("require", "module", "exports", transpiled)(
    customRequire,
    moduleObj,
    moduleObj.exports,
  );
  return moduleObj.exports.__TEST_COPY__;
}

const BASE_COPY = loadLanguageCopy();
const i18nModules = {
  submitWizard: loadTsModule("../lib/i18n/submit-wizard.ts"),
  publisherShared: loadTsModule("../lib/i18n/publisher-shared.ts"),
  submissionErrors: loadTsModule("../lib/i18n/submission-errors.ts"),
};

let activeLocale = "en";

function loadSubmitWizardExports() {
  const IconStub = () => React.createElement("span", { "data-icon": "true" });
  const lucideProxy = new Proxy({}, { get: () => IconStub });

  return loadTsModule("../components/submit-wizard.tsx", (id) => {
    if (id === "react") return React;
    if (id === "react/jsx-runtime") return require("react/jsx-runtime");
    if (id === "next/link") {
      return {
        __esModule: true,
        default: ({ href, children, ...props }) =>
          React.createElement("a", { href, ...props }, children),
      };
    }
    if (id === "next/navigation") return { useSearchParams: () => new URLSearchParams() };
    if (id === "lucide-react") return lucideProxy;
    if (id === "@/components/author-profile-provider") {
      return {
        useAuthorProfile: () => ({
          authorProfile: null,
          userLogin: "alice",
          publicAuthorDisplay: "@alice",
          publicAuthorCardName: "",
          isProfileModalOpen: false,
          setAuthorProfile: () => {},
          openAuthorProfileModal: () => {},
        }),
      };
    }
    if (id === "@/components/plugin-directory-shared") {
      return { trustBadgeClassName: () => "trust-badge" };
    }
    if (id === "@/components/language-provider") {
      return {
        useLanguage: () => ({
          copy: BASE_COPY[activeLocale],
          language: activeLocale,
          setLanguage: () => {},
        }),
      };
    }
    if (id === "@/lib/i18n/submit-wizard") return i18nModules.submitWizard;
    if (id === "@/lib/i18n/publisher-shared") return i18nModules.publisherShared;
    if (id === "@/lib/i18n/submission-errors") return i18nModules.submissionErrors;
    if (id === "@/components/permission-list") {
      return { PermissionRiskSummaryStrip: () => null, PermissionTieredList: () => null };
    }
    if (id === "@/components/plugin-media-manager") {
      return { PluginMediaManager: () => null };
    }
    if (id === "@/lib/media/media-manifest.mjs") {
      return { createEmptyMediaManifest: () => ({ cover: null, screenshots: [] }) };
    }
    if (id === "@/components/publisher-sign-in-gate") return { PublisherSignInGate: () => null };
    if (id === "@/components/use-publisher-auth-session") {
      return { usePublisherAuthSession: () => ({ session: null, loading: false, error: null }) };
    }
    if (id === "@/components/ui/status-banner") {
      return {
        StatusBanner: ({ children, className, id: bannerId, tone }) =>
          React.createElement("div", { id: bannerId, "data-tone": tone, className }, children),
      };
    }
    if (id === "@/lib/auth/client") {
      return {
        PUBLISHER_SUMMARY_LOCALES: ["zh", "en", "ja", "ko"],
        formatByteSize: (n) => `${n} B`,
        resolveSubmissionErrorMessage: (m) => m,
      };
    }
    if (id === "@/lib/base-path.mjs") return { withBasePath: (p) => p };
    if (id === "@/lib/catalog-v2/categories.mjs") {
      return { OFFICIAL_CATEGORIES: ["workflow", "development"] };
    }
    if (id === "@/lib/directory-view.mjs") return { resolveLocalizedPlugin };
    if (id === "@/lib/permissions/taxonomy.mjs") return { summarizePermissionRisks };
    if (id === "@/lib/submissions/auto-merge-policy.mjs") {
      return { evaluateAutoMergeEligibility };
    }
    if (id === "@/lib/submissions/slug-namespace.mjs") return { resolvePluginPublicRoutePath };
    if (id === "@/lib/submissions/client-chunk-packer") {
      return {
        CHUNK_BYTE_SIZE: 1024,
        CHUNK_UPLOAD_CONCURRENCY: 2,
        CHUNK_UPLOAD_THRESHOLD_BYTES: 1024 * 1024,
        MAX_TOTAL_UPLOAD_BYTES: 128 * 1024 * 1024,
      };
    }
    if (id === "@/lib/submissions/submit-wizard-state") {
      return {
        createInitialSubmitWizardState: () => ({}),
        submitWizardReducer: (s) => s,
      };
    }
    return require(id);
  });
}

const {
  OptionalOverridesPanel,
  PreflightErrorAlert,
  Step2PreflightAndSubmit,
  countConfiguredOptionalOverrides,
  hasOverridePreflightIssue,
  collectInvalidOverrideFieldIds,
  classifyPreflightError,
  buildManifestRemediationSnippet,
  buildUndeclaredCapabilitiesRemediation,
} = loadSubmitWizardExports();

function makeBaseOverridesProps(overrides = {}) {
  const submitCopy = i18nModules.submitWizard.getSubmitWizardCopy(activeLocale);
  const sharedCopy = i18nModules.publisherShared.getPublisherSharedCopy(activeLocale);
  return {
    categoryNames: BASE_COPY[activeLocale].categoryNames,
    submitCopy,
    sharedCopy,
    showClassificationFields: true,
    slugOverride: "",
    onSlugChange: () => {},
    categoryOverride: "",
    onCategoryChange: () => {},
    tagsInput: "",
    onTagsInputChange: () => {},
    homepageUrl: "",
    onHomepageUrlChange: () => {},
    supportUrl: "",
    onSupportUrlChange: () => {},
    summaryOverrides: { en: "", zh: "", ja: "", ko: "" },
    onSummaryOverridesChange: () => {},
    mediaManifest: { cover: null, screenshots: [] },
    onMediaManifestChange: () => {},
    changelogInput: "",
    onChangelogChange: () => {},
    ...overrides,
  };
}

function makeStep2PreflightResult({
  bytecodeAudit,
  packageNormalization = {
    mode: "passthrough-jar",
    assetFileName: "demo-1.0.0.jar",
    size: 4096,
  },
}) {
  return {
    ok: true,
    isFirstClaim: true,
    manifest: {
      format: "turboism.plugin.submission",
      schemaVersion: 1,
      submitter: {
        githubId: 42,
        login: "alice",
        verificationReason: "direct_package_upload",
      },
      repository: {
        id: 1,
        url: "https://github.com/turboism/turboism-plugin-directory",
        releaseTag: "third-party-demo-v1.0.0",
      },
      plugin: {
        id: "com.example.demo",
        slug: "demo",
        name: "Demo Plugin",
        summary: "Demo summary",
        author: "Alice",
        license: "MIT",
        repository: "https://example.com/demo",
        support: "https://example.com/demo/issues",
        category: "workflow",
        tags: ["demo"],
      },
      release: {
        version: "1.0.0",
        channel: "stable",
        turboismApi: "[0.70.0,1.0.0)",
        requiresCubism: false,
        cubismVersions: [],
        artifact: {
          fileName: packageNormalization.assetFileName,
          size: packageNormalization.size,
          sha256: "a".repeat(64),
        },
      },
    },
    preview: {
      card: {
        id: "com.example.demo",
        slug: "demo",
        name: "Demo Plugin",
        summary: "Demo summary",
        trust: "third-party",
        author: "Alice",
        license: "MIT",
        repository: "https://example.com/demo",
        support: "https://example.com/demo/issues",
        latestVersion: "1.0.0",
        channel: "stable",
        category: "workflow",
        tags: ["demo"],
      },
      localizations: {},
      permissions: [],
      bytecodeAudit,
      readmesHtml: {},
      packageNormalization,
    },
  };
}

test("countConfiguredOptionalOverrides accurately counts text fields, 4-locale summaries, media items, and changelog", () => {
  assert.equal(countConfiguredOptionalOverrides({}), 0);
  assert.equal(
    countConfiguredOptionalOverrides({
      slugOverride: "  ",
      authorOverride: "",
      summaryOverrides: { en: " ", zh: "", ja: "", ko: "" },
      mediaManifest: { cover: null, screenshots: [] },
      changelogInput: "   ",
    }),
    0,
  );

  assert.equal(
    countConfiguredOptionalOverrides({
      slugOverride: "my-plugin",
      authorOverride: "Alice",
      categoryOverride: "workflow",
      tagsInput: "live2d, rig",
      homepageUrl: "https://example.com",
      supportUrl: "https://example.com/issues",
      summaryOverrides: { en: "EN", zh: "ZH", ja: "", ko: "KO" },
      mediaManifest: {
        cover: { url: "https://example.com/cover.png" },
        screenshots: [{ url: "https://example.com/1.png" }, { url: "https://example.com/2.png" }],
      },
      changelogInput: "## 1.0.0\n- Initial release",
    }),
    12,
  );
});

test("OptionalOverridesPanel defaults to collapsed with aria-expanded, aria-controls, configured badge, and clear-draft button", () => {
  activeLocale = "en";
  const submitCopy = i18nModules.submitWizard.getSubmitWizardCopy("en");
  const collapsedHtml = renderToStaticMarkup(
    React.createElement(
      OptionalOverridesPanel,
      makeBaseOverridesProps({
        hasDraftContent: true,
        onClearDraft: () => {},
        slugOverride: "my-plugin",
        homepageUrl: "https://example.com",
      }),
    ),
  );

  assert.ok(collapsedHtml.includes('aria-expanded="false"'));
  assert.ok(collapsedHtml.includes('aria-controls="submit-optional-overrides-content"'));
  assert.ok(collapsedHtml.includes('id="submit-optional-overrides-content" hidden=""'));
  assert.ok(
    collapsedHtml.includes(submitCopy.optionalFieldsConfiguredBadge.replace("{count}", "2")),
  );
  assert.ok(collapsedHtml.includes(submitCopy.expandOptionalFieldsButton));
  assert.ok(collapsedHtml.includes(submitCopy.clearDraftButton));
});

test("OptionalOverridesPanel auto-expands for draftRestored, changelogPrefilledFromRelease, slugError, and invalidFieldIds", () => {
  activeLocale = "zh";
  const submitCopy = i18nModules.submitWizard.getSubmitWizardCopy("zh");

  for (const triggerProps of [
    { draftRestored: true },
    { changelogPrefilledFromRelease: true, changelogInput: "## v1.0.0" },
    { slugError: true },
    { invalidFieldIds: new Set(["submit-homepage-url"]) },
  ]) {
    const html = renderToStaticMarkup(
      React.createElement(OptionalOverridesPanel, makeBaseOverridesProps(triggerProps)),
    );
    assert.ok(html.includes('aria-expanded="true"'));
    assert.ok(html.includes(submitCopy.collapseOptionalFieldsButton));
    assert.ok(!html.includes('id="submit-optional-overrides-content" hidden=""'));
  }

  const homepageInvalidHtml = renderToStaticMarkup(
    React.createElement(
      OptionalOverridesPanel,
      makeBaseOverridesProps({
        invalidFieldIds: new Set(["submit-homepage-url"]),
      }),
    ),
  );
  assert.match(
    homepageInvalidHtml,
    /<input[^>]*id="submit-homepage-url"[^>]*aria-invalid="true"[^>]*border-rose-400/,
  );
});

test("PreflightErrorAlert categorizes overrides, descriptor, and packaging errors with locate buttons and canonical v3-v5 JSON snippets", () => {
  activeLocale = "en";
  const submitCopy = i18nModules.submitWizard.getSubmitWizardCopy("en");

  // 1. Overrides + slug_collision
  assert.equal(
    hasOverridePreflightIssue({
      code: "invalid_preview_overrides",
      issues: [{ path: "overrides.homepageUrl", message: "must use HTTPS" }],
    }),
    true,
  );
  assert.deepEqual(
    [
      ...collectInvalidOverrideFieldIds({
        code: "slug_collision",
        issues: [{ path: "overrides.homepageUrl", message: "must use HTTPS" }],
      }),
    ].sort(),
    ["submit-homepage-url", "submit-slug-override"],
  );

  const overridesHtml = renderToStaticMarkup(
    React.createElement(PreflightErrorAlert, {
      id: "submit-preflight-error",
      submitCopy,
      preflightError: {
        code: "invalid_preview_overrides",
        message: "Check override inputs",
        issues: [{ path: "overrides.homepageUrl", message: "must use HTTPS" }],
      },
      onLocateField: () => {},
    }),
  );
  assert.ok(overridesHtml.includes(submitCopy.preflightCategoryLabels.overrides));
  assert.ok(overridesHtml.includes(submitCopy.preflightLocateFieldButton));
  assert.ok(overridesHtml.includes("overrides.homepageUrl"));

  // 2. Descriptor / missing_plugin_descriptor with canonical v3-v5 object format (no v2 string shorthands)
  const descriptorHtml = renderToStaticMarkup(
    React.createElement(PreflightErrorAlert, {
      id: "submit-preflight-error",
      submitCopy,
      detectedRuntime: "python",
      preflightError: {
        code: "missing_plugin_descriptor",
        message: "Missing plugin.json",
        issues: [{ path: "descriptor.permissions[0].reason", message: "reason is required" }],
      },
    }),
  );
  assert.ok(descriptorHtml.includes(submitCopy.preflightCategoryLabels.descriptor));
  assert.ok(descriptorHtml.includes("plugin.json"));
  assert.ok(descriptorHtml.includes(submitCopy.copySnippetButton));

  const javaSnippet = JSON.parse(buildManifestRemediationSnippet("java").json);
  const pythonSnippet = JSON.parse(buildManifestRemediationSnippet("python").json);
  for (const manifest of [javaSnippet, pythonSnippet]) {
    assert.ok(manifest.schemaVersion >= 3 && manifest.schemaVersion <= 5);
    assert.ok(Array.isArray(manifest.authors) && typeof manifest.authors[0] === "object");
    assert.ok(
      Array.isArray(manifest.permissions) &&
        typeof manifest.permissions[0] === "object" &&
        typeof manifest.permissions[0].id === "string" &&
        typeof manifest.permissions[0].reason === "string" &&
        manifest.permissions[0].reason.trim().length > 0,
    );
  }

  // 3. Packaging errors
  const packagingClassified = classifyPreflightError({
    code: "uncompiled_java_source",
    message: "Uncompiled .java source",
    issues: [{ path: "jar.entry.Main.java", message: "uncompiled source" }],
  });
  assert.deepEqual(packagingClassified.categories, ["packaging"]);
  assert.equal(packagingClassified.showPackagingHint, true);
  assert.equal(packagingClassified.showManifestExample, false);
});

test("Step2PreflightAndSubmit maps all 5 CAPABILITY_CATEGORIES to canonical permissions with manual-review hint across all 4 locales", () => {
  const allCategories = Object.values(CAPABILITY_CATEGORIES);
  assert.equal(allCategories.length, 5);

  const expectedMappings = {
    process_execution: ["turboism.process.run"],
    network_io: ["turboism.network.fetch"],
    filesystem_io: ["turboism.file.read", "turboism.file.write"],
    native_or_unsafe: ["turboism.host.unsafe"],
    dynamic_loading_or_reflection: ["turboism.host.unsafe"],
  };

  for (const locale of LOCALES) {
    activeLocale = locale;
    const submitCopy = i18nModules.submitWizard.getSubmitWizardCopy(locale);

    for (const [category, expectedPermIds] of Object.entries(expectedMappings)) {
      const remediation = buildUndeclaredCapabilitiesRemediation([category], false, submitCopy);
      assert.equal(remediation.manifestFilePath, "META-INF/turboism/plugin.json");
      assert.deepEqual(remediation.requiredPermissionIds, expectedPermIds);
      const parsed = JSON.parse(remediation.snippetJson);
      assert.equal(parsed.permissions.length, expectedPermIds.length);
      for (const perm of parsed.permissions) {
        assert.equal(typeof perm.id, "string");
        assert.equal(typeof perm.reason, "string");
        assert.ok(perm.reason.trim().length > 0);
      }
    }

    const pythonHtml = renderToStaticMarkup(
      React.createElement(Step2PreflightAndSubmit, {
        preflightResult: makeStep2PreflightResult({
          bytecodeAudit: {
            status: "python-ast",
            scannedClassCount: 3,
            riskLevel: "high",
            undeclaredCapabilities: allCategories,
            findings: [],
          },
          packageNormalization: {
            mode: "passthrough-zip",
            assetFileName: "demo-1.0.0.zip",
            size: 4096,
          },
        }),
        activeReadmeLocale: "en",
        onSelectReadmeLocale: () => {},
        acknowledged: false,
        onToggleAcknowledged: () => {},
        submittingPr: false,
        submitError: null,
        submitResult: null,
        onBack: () => {},
        onSubmit: () => {},
        onReset: () => {},
        catalogLocale: locale,
      }),
    ).replaceAll("&amp;", "&");

    assert.ok(pythonHtml.includes('data-testid="undeclared-capabilities-card"'));
    assert.ok(pythonHtml.includes(submitCopy.undeclaredCapabilitiesWarning));
    assert.ok(pythonHtml.includes(submitCopy.undeclaredCapabilitiesReviewHint));
    assert.ok(pythonHtml.includes(submitCopy.copySnippetButton));
    assert.ok(pythonHtml.includes("plugin.json"));
    assert.ok(pythonHtml.includes("turboism.process.run"));
    assert.ok(pythonHtml.includes("turboism.network.fetch"));
    assert.ok(pythonHtml.includes("turboism.file.read"));
    assert.ok(pythonHtml.includes("turboism.file.write"));
    assert.ok(pythonHtml.includes("turboism.host.unsafe"));
  }
});

test("Step2PreflightAndSubmit omits internal submitResult.pr.filePath on non-simulated banners while keeping simulated Dev Mock filePath", () => {
  const preflight = makeStep2PreflightResult({
    bytecodeAudit: {
      status: "java-bytecode",
      scannedClassCount: 4,
      riskLevel: "low",
      undeclaredCapabilities: [],
      findings: [],
    },
  });

  const internalPath = "catalog/v2/submissions/demo/1.0.0.json";

  for (const locale of LOCALES) {
    activeLocale = locale;
    const submitCopy = i18nModules.submitWizard.getSubmitWizardCopy(locale);

    const autoMergedHtml = renderToStaticMarkup(
      React.createElement(Step2PreflightAndSubmit, {
        preflightResult: preflight,
        activeReadmeLocale: "en",
        onSelectReadmeLocale: () => {},
        acknowledged: true,
        onToggleAcknowledged: () => {},
        submittingPr: false,
        submitError: null,
        submitResult: {
          ok: true,
          simulated: false,
          pr: {
            ok: true,
            action: "merged",
            autoMerged: true,
            manualReviewReasons: [],
            prNumber: 204,
            prUrl: "https://github.com/turboism/turboism-plugin-directory/pull/204",
            branchName: "submission/demo-v1.0.0",
            filePath: internalPath,
            labelsApplied: true,
          },
          manifest: preflight.manifest,
        },
        onBack: () => {},
        onSubmit: () => {},
        onReset: () => {},
        catalogLocale: locale,
      }),
    );

    assert.ok(autoMergedHtml.includes("#204"));
    assert.ok(autoMergedHtml.includes(submitCopy.submitActionLabels.merged));
    assert.ok(
      !autoMergedHtml.includes(internalPath),
      `Non-simulated auto-merged banner in ${locale} must not expose internal filePath`,
    );

    const manualReviewHtml = renderToStaticMarkup(
      React.createElement(Step2PreflightAndSubmit, {
        preflightResult: preflight,
        activeReadmeLocale: "en",
        onSelectReadmeLocale: () => {},
        acknowledged: true,
        onToggleAcknowledged: () => {},
        submittingPr: false,
        submitError: null,
        submitResult: {
          ok: true,
          simulated: false,
          pr: {
            ok: true,
            action: "created",
            autoMerged: false,
            manualReviewReasons: [
              {
                code: "undeclared_capabilities",
                message: "Undeclared capabilities detected",
                details: ["network_io"],
              },
            ],
            prNumber: 205,
            prUrl: "https://github.com/turboism/turboism-plugin-directory/pull/205",
            branchName: "submission/demo-v1.0.0",
            filePath: internalPath,
            labelsApplied: true,
          },
          manifest: preflight.manifest,
        },
        onBack: () => {},
        onSubmit: () => {},
        onReset: () => {},
        catalogLocale: locale,
      }),
    );

    assert.ok(manualReviewHtml.includes("#205"));
    assert.ok(manualReviewHtml.includes(submitCopy.submitActionLabels.created));
    assert.ok(manualReviewHtml.includes(submitCopy.submitManualReviewNextStepsHint));
    assert.ok(
      !manualReviewHtml.includes(internalPath),
      `Non-simulated manual-review banner in ${locale} must not expose internal filePath`,
    );

    const simulatedHtml = renderToStaticMarkup(
      React.createElement(Step2PreflightAndSubmit, {
        preflightResult: preflight,
        activeReadmeLocale: "en",
        onSelectReadmeLocale: () => {},
        acknowledged: true,
        onToggleAcknowledged: () => {},
        submittingPr: false,
        submitError: null,
        submitResult: {
          ok: true,
          simulated: true,
          mockSimulatedPr: {
            title: "feat(submission): demo v1.0.0",
            branchName: "submission/demo-v1.0.0",
            filePath: internalPath,
            body: "Simulated PR body",
          },
          manifest: preflight.manifest,
        },
        onBack: () => {},
        onSubmit: () => {},
        onReset: () => {},
        catalogLocale: locale,
      }),
    );

    assert.ok(simulatedHtml.includes(submitCopy.prFileLabel));
    assert.ok(simulatedHtml.includes(internalPath));
  }
});
