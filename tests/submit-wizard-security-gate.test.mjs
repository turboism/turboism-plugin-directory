import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { resolveLocalizedPlugin } from "../lib/directory-view.mjs";
import { summarizePermissionRisks } from "../lib/permissions/taxonomy.mjs";
import { evaluateAutoMergeEligibility as evaluateClientAutoMergeEligibility } from "../lib/submissions/auto-merge-policy.mjs";
import { evaluateAutoMergeEligibility as evaluateServerAutoMergeEligibility } from "../lib/submissions/github-client.mjs";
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

const i18nModules = {
  submitWizard: loadTsModule("../lib/i18n/submit-wizard.ts"),
  publisherShared: loadTsModule("../lib/i18n/publisher-shared.ts"),
  submissionErrors: loadTsModule("../lib/i18n/submission-errors.ts"),
};
const BASE_COPY = loadLanguageCopy();
const COPY = Object.fromEntries(
  LOCALES.map((locale) => [
    locale,
    {
      ...BASE_COPY[locale],
      submit: i18nModules.submitWizard.getSubmitWizardCopy(locale),
    },
  ]),
);

let activeLocale = "en";

const Step2PreflightAndSubmit = (() => {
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
    if (id === "@/components/plugin-media-manager") return { PluginMediaManager: () => null };
    if (id === "@/lib/media/media-manifest.mjs") {
      return { emptyPluginMediaManifest: () => ({ cover: null, screenshots: [] }) };
    }
    if (id === "@/components/publisher-sign-in-gate") return { PublisherSignInGate: () => null };
    if (id === "@/components/use-publisher-auth-session") {
      return { usePublisherAuthSession: () => ({ session: null, loading: false, error: null }) };
    }
    if (id === "@/components/ui/status-banner") {
      return {
        StatusBanner: ({ children, className }) =>
          React.createElement("div", { className }, children),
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
      return { evaluateAutoMergeEligibility: evaluateClientAutoMergeEligibility };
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
    return require(id);
  }).Step2PreflightAndSubmit;
})();

function makePreflightResult(bytecodeAudit, packageNormalization = undefined) {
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
        tags: ["python"],
      },
      release: {
        version: "1.0.0",
        channel: "stable",
        turboismApi: "[0.70.0,1.0.0)",
        requiresCubism: false,
        cubismVersions: [],
        artifact: {
          fileName: "demo-1.0.0.zip",
          size: 4096,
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
        tags: ["python"],
      },
      localizations: {},
      permissions: [],
      bytecodeAudit,
      readmesHtml: {},
      packageNormalization,
    },
  };
}

function renderStep2(locale, preflightResult, { submittingPr = false } = {}) {
  activeLocale = locale;
  return renderToStaticMarkup(
    React.createElement(Step2PreflightAndSubmit, {
      preflightResult,
      activeReadmeLocale: "en",
      onSelectReadmeLocale: () => {},
      acknowledged: true,
      onToggleAcknowledged: () => {},
      submittingPr,
      submitError: null,
      submitResult: null,
      onBack: () => {},
      onSubmit: () => {},
      onReset: () => {},
      catalogLocale: locale,
    }),
  ).replaceAll("&amp;", "&");
}

test("all four locales define manual-review preflight banner, submit button copy, and missing_security_audit label", () => {
  for (const locale of LOCALES) {
    const submitCopy = COPY[locale].submit;
    for (const key of [
      "submitPrButton",
      "submittingPr",
      "submitManualReviewButton",
      "submittingManualReviewPr",
      "preflightManualReviewBannerTitle",
      "preflightManualReviewBannerBody",
    ]) {
      assert.equal(
        typeof submitCopy[key],
        "string",
        `Expected ${locale}.submit.${key} to be a string`,
      );
      assert.ok(submitCopy[key].trim().length > 0, `Expected ${locale}.submit.${key} non-empty`);
    }

    assert.notEqual(
      submitCopy.submitManualReviewButton,
      submitCopy.submitPrButton,
      `${locale} manual review submit button copy must differ from auto-merge submit button copy`,
    );
    assert.notEqual(
      submitCopy.submittingManualReviewPr,
      submitCopy.submittingPr,
      `${locale} manual review loading copy must differ from auto-merge loading copy`,
    );

    for (const code of [
      "missing_security_audit",
      "high_risk_level",
      "undeclared_capabilities",
      "native_extension_binaries",
      "skipped_python_audit",
    ]) {
      assert.equal(
        typeof submitCopy.manualReviewReasonLabels[code],
        "string",
        `Expected ${locale}.submit.manualReviewReasonLabels.${code} to be a string`,
      );
      assert.ok(
        submitCopy.manualReviewReasonLabels[code].trim().length > 0,
        `Expected ${locale}.submit.manualReviewReasonLabels.${code} to be non-empty`,
      );
    }
  }
});

test("client auto-merge-policy.mjs and server github-client.mjs share identical evaluateAutoMergeEligibility behavior", () => {
  assert.strictEqual(evaluateClientAutoMergeEligibility, evaluateServerAutoMergeEligibility);

  const cases = [
    {},
    { bytecodeAudit: null },
    {
      bytecodeAudit: {
        status: "python-ast",
        scannedClassCount: 2,
        riskLevel: "low",
        undeclaredCapabilities: [],
        nativeExtensionFiles: [],
        findings: [],
      },
    },
    {
      bytecodeAudit: {
        status: "python-ast",
        scannedClassCount: 2,
        riskLevel: "high",
        undeclaredCapabilities: [],
        findings: [],
      },
    },
    {
      bytecodeAudit: {
        status: "python-ast",
        scannedClassCount: 2,
        riskLevel: "medium",
        undeclaredCapabilities: ["network_io"],
        findings: [],
      },
    },
    {
      bytecodeAudit: {
        status: "python-ast",
        scannedClassCount: 2,
        riskLevel: "medium",
        undeclaredCapabilities: [],
        nativeExtensionFiles: ["vendor/native.so"],
        findings: [],
      },
    },
    {
      bytecodeAudit: {
        status: "skipped-python",
        scannedClassCount: 0,
        riskLevel: "none",
        undeclaredCapabilities: [],
        findings: [],
      },
    },
    {
      bytecodeAudit: {
        status: "python-ast",
        scannedClassCount: 4,
        riskLevel: "high",
        undeclaredCapabilities: ["process_execution"],
        nativeExtensionFiles: ["libs/bridge.pyd"],
        findings: [],
      },
    },
  ];

  for (const input of cases) {
    assert.deepEqual(
      evaluateClientAutoMergeEligibility(input),
      evaluateServerAutoMergeEligibility(input),
    );
  }
});

test("Step 2 keeps auto-merge submit copy and omits preflight manual-review banner when eligible", () => {
  const preflight = makePreflightResult({
    status: "python-ast",
    scannedClassCount: 3,
    riskLevel: "low",
    undeclaredCapabilities: [],
    nativeExtensionFiles: [],
    findings: [],
  });

  for (const locale of LOCALES) {
    const submitCopy = COPY[locale].submit;

    const idleHtml = renderStep2(locale, preflight, { submittingPr: false });
    assert.ok(!idleHtml.includes('data-testid="preflight-manual-review-banner"'));
    assert.ok(!idleHtml.includes(submitCopy.preflightManualReviewBannerTitle));
    assert.ok(idleHtml.includes(submitCopy.submitPrButton));
    assert.ok(!idleHtml.includes(submitCopy.submitManualReviewButton));

    const loadingHtml = renderStep2(locale, preflight, { submittingPr: true });
    assert.ok(loadingHtml.includes(submitCopy.submittingPr));
    assert.ok(!loadingHtml.includes(submitCopy.submittingManualReviewPr));
  }
});

test("Step 2 renders preflight manual-review banner and manual-review submit copy for every security gate condition", () => {
  const gateCases = [
    {
      name: "high_risk_level",
      expectedCode: "high_risk_level",
      audit: {
        status: "python-ast",
        scannedClassCount: 3,
        riskLevel: "high",
        undeclaredCapabilities: [],
        findings: [],
      },
    },
    {
      name: "undeclared_capabilities",
      expectedCode: "undeclared_capabilities",
      audit: {
        status: "python-ast",
        scannedClassCount: 3,
        riskLevel: "medium",
        undeclaredCapabilities: ["network_io"],
        findings: [],
      },
    },
    {
      name: "native_extension_binaries",
      expectedCode: "native_extension_binaries",
      audit: {
        status: "python-ast",
        scannedClassCount: 3,
        riskLevel: "low",
        undeclaredCapabilities: [],
        nativeExtensionFiles: ["vendor/accel.so"],
        findings: [],
      },
    },
    {
      name: "skipped_python_audit",
      expectedCode: "skipped_python_audit",
      audit: {
        status: "skipped-python",
        scannedClassCount: 0,
        riskLevel: "none",
        undeclaredCapabilities: [],
        findings: [],
      },
    },
    {
      name: "missing_security_audit",
      expectedCode: "missing_security_audit",
      audit: undefined,
    },
  ];

  for (const { name, expectedCode, audit } of gateCases) {
    const preflight = makePreflightResult(audit);
    for (const locale of LOCALES) {
      const submitCopy = COPY[locale].submit;

      const idleHtml = renderStep2(locale, preflight, { submittingPr: false });
      assert.ok(
        idleHtml.includes('data-testid="preflight-manual-review-banner"'),
        `${locale}/${name}: expected preflight manual review banner`,
      );
      assert.ok(idleHtml.includes(submitCopy.preflightManualReviewBannerTitle));
      assert.ok(idleHtml.includes(submitCopy.preflightManualReviewBannerBody));
      assert.ok(
        idleHtml.includes(submitCopy.manualReviewReasonLabels[expectedCode]),
        `${locale}/${name}: expected reason label for ${expectedCode}`,
      );
      assert.ok(idleHtml.includes(submitCopy.submitManualReviewButton));
      assert.ok(!idleHtml.includes(submitCopy.submitPrButton));

      const loadingHtml = renderStep2(locale, preflight, { submittingPr: true });
      assert.ok(loadingHtml.includes(submitCopy.submittingManualReviewPr));
      assert.ok(!loadingHtml.includes(submitCopy.submittingPr));
    }
  }
});

test("Step 2 lists all triggered reasons when multiple security gates fire simultaneously and preserves remediation cards", () => {
  const preflight = makePreflightResult({
    status: "python-ast",
    scannedClassCount: 4,
    riskLevel: "high",
    undeclaredCapabilities: ["process_execution"],
    nativeExtensionFiles: ["vendor/native.so"],
    findings: [],
  });

  const html = renderStep2("zh", preflight, { submittingPr: false });
  const submitCopy = COPY.zh.submit;
  assert.ok(html.includes('data-testid="preflight-manual-review-banner"'));
  assert.ok(html.includes(submitCopy.manualReviewReasonLabels.high_risk_level));
  assert.ok(html.includes(submitCopy.manualReviewReasonLabels.undeclared_capabilities));
  assert.ok(html.includes(submitCopy.manualReviewReasonLabels.native_extension_binaries));
  // Existing remediation card & native extension card are preserved.
  assert.ok(html.includes('data-testid="undeclared-capabilities-card"'));
  assert.ok(html.includes(submitCopy.nativeExtensionFilesWarningTitle));
  assert.ok(html.includes("vendor/native.so"));
  assert.ok(html.includes(submitCopy.submitManualReviewButton));
});

test("Step 2 localizes sensitive call categories and falls back to raw category for unknown codes", () => {
  const preflight = makePreflightResult({
    status: "python-ast",
    scannedClassCount: 2,
    riskLevel: "medium",
    undeclaredCapabilities: [],
    findings: [
      {
        category: "process_execution",
        className: "main.py",
        symbol: "subprocess.run",
        declaredPermissionMatched: true,
      },
      {
        category: "dynamic_loading_or_reflection",
        className: "loader.py",
        symbol: "importlib.import_module",
        declaredPermissionMatched: true,
      },
      {
        category: "custom_unknown_category",
        className: "ext.py",
        symbol: "custom.hook",
        declaredPermissionMatched: true,
      },
    ],
  });

  for (const locale of LOCALES) {
    const html = renderStep2(locale, preflight);
    const submitCopy = COPY[locale].submit;

    assert.ok(
      html.includes(submitCopy.capabilityCategoryLabels.process_execution),
      `${locale}: expected localized process_execution label`,
    );
    assert.ok(
      html.includes(submitCopy.capabilityCategoryLabels.dynamic_loading_or_reflection),
      `${locale}: expected localized dynamic_loading_or_reflection label`,
    );
    assert.ok(
      !html.includes(">process_execution<"),
      `${locale}: raw process_execution enum should not be rendered as the finding label`,
    );
    assert.ok(
      !html.includes(">dynamic_loading_or_reflection<"),
      `${locale}: raw dynamic_loading_or_reflection enum should not be rendered as the finding label`,
    );
    assert.ok(
      html.includes("custom_unknown_category"),
      `${locale}: unknown category should fall back to raw category string`,
    );
  }
});
