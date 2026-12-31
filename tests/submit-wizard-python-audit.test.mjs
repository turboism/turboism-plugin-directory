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
import { resolvePluginPublicRoutePath } from "../lib/submissions/slug-namespace.mjs";

const require = createRequire(import.meta.url);

function loadTsModule(relativePath) {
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
  new Function("require", "module", "exports", transpiled)(require, moduleObj, moduleObj.exports);
  return moduleObj.exports;
}

function loadLanguageCopy() {
  const source = readFileSync(
    new URL("../components/language-provider.tsx", import.meta.url),
    "utf8",
  );
  // Export the internal copy map for runtime inspection across all 4 locales.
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

function loadStep2PreflightAndSubmit(getActiveCopy, getActiveLocale, i18nModules) {
  const source = readFileSync(new URL("../components/submit-wizard.tsx", import.meta.url), "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const IconStub = () => React.createElement("span", { "data-icon": "true" });
  const lucideProxy = new Proxy(
    {},
    {
      get: () => IconStub,
    },
  );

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
    if (id === "next/navigation") {
      return { useSearchParams: () => new URLSearchParams() };
    }
    if (id === "lucide-react") return lucideProxy;
    if (id === "@/components/plugin-directory-shared") {
      return { trustBadgeClassName: () => "trust-badge" };
    }
    if (id === "@/components/language-provider") {
      return {
        useLanguage: () => ({
          copy: getActiveCopy(),
          language: getActiveLocale(),
          setLanguage: () => {},
        }),
      };
    }
    if (id === "@/lib/i18n/submit-wizard") {
      return i18nModules.submitWizard;
    }
    if (id === "@/lib/i18n/publisher-shared") {
      return i18nModules.publisherShared;
    }
    if (id === "@/lib/i18n/submission-errors") {
      return i18nModules.submissionErrors;
    }
    if (id === "@/components/permission-list") {
      return {
        PermissionRiskSummaryStrip: () => null,
        PermissionTieredList: () => null,
      };
    }
    if (id === "@/components/plugin-media-manager") {
      return { PluginMediaManager: () => null };
    }
    if (id === "@/lib/media/media-manifest.mjs") {
      return { emptyPluginMediaManifest: () => ({ cover: null, screenshots: [] }) };
    }
    if (id === "@/components/publisher-sign-in-gate") {
      return { PublisherSignInGate: () => null };
    }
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
    if (id === "@/lib/base-path.mjs") {
      return { withBasePath: (p) => p };
    }
    if (id === "@/lib/catalog-v2/categories.mjs") {
      return { OFFICIAL_CATEGORIES: ["workflow", "development"] };
    }
    if (id === "@/lib/directory-view.mjs") {
      return { resolveLocalizedPlugin };
    }
    if (id === "@/lib/permissions/taxonomy.mjs") {
      return { summarizePermissionRisks };
    }
    if (id === "@/lib/submissions/auto-merge-policy.mjs") {
      return { evaluateAutoMergeEligibility };
    }
    if (id === "@/lib/submissions/slug-namespace.mjs") {
      return { resolvePluginPublicRoutePath };
    }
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
    if (id === "@/lib/submissions/chunk-constants.mjs") {
      return {
        CHUNK_BYTE_SIZE: 1024,
        CHUNK_UPLOAD_CONCURRENCY: 2,
        CHUNK_UPLOAD_THRESHOLD_BYTES: 1024 * 1024,
        MAX_TOTAL_UPLOAD_BYTES: 128 * 1024 * 1024,
      };
    }
    if (id === "@/lib/zip/client-zip-builder.mjs") {
      return { buildClientZipBytes: () => new Uint8Array() };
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
  };

  new Function("require", "module", "exports", transpiled)(
    customRequire,
    moduleObj,
    moduleObj.exports,
  );
  return moduleObj.exports.Step2PreflightAndSubmit;
}

function makePreflightResult({ bytecodeAudit, packageNormalization, permissions = [] }) {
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
      permissions,
      bytecodeAudit,
      readmesHtml: {},
      packageNormalization,
    },
  };
}

const i18nModules = {
  submitWizard: loadTsModule("../lib/i18n/submit-wizard.ts"),
  publisherShared: loadTsModule("../lib/i18n/publisher-shared.ts"),
  submissionErrors: loadTsModule("../lib/i18n/submission-errors.ts"),
};
const BASE_COPY = loadLanguageCopy();
const COPY = Object.fromEntries(
  ["ko", "en", "zh", "ja"].map((locale) => [
    locale,
    {
      ...BASE_COPY[locale],
      submit: i18nModules.submitWizard.getSubmitWizardCopy(locale),
    },
  ]),
);
let activeLocale = "en";
const Step2PreflightAndSubmit = loadStep2PreflightAndSubmit(
  () => BASE_COPY[activeLocale],
  () => activeLocale,
  i18nModules,
);

function renderStep2(locale, preflightResult, submitResult = null) {
  activeLocale = locale;
  return renderToStaticMarkup(
    React.createElement(Step2PreflightAndSubmit, {
      preflightResult,
      activeReadmeLocale: "en",
      onSelectReadmeLocale: () => {},
      acknowledged: false,
      onToggleAcknowledged: () => {},
      submittingPr: false,
      submitError: null,
      submitResult,
      onBack: () => {},
      onSubmit: () => {},
      onReset: () => {},
      catalogLocale: locale,
    }),
  ).replaceAll("&amp;", "&");
}

test("language-provider defines Python AST audit labels and ZIP normalization labels across all four locales", () => {
  for (const locale of ["ko", "en", "zh", "ja"]) {
    const submitCopy = COPY[locale].submit;
    for (const key of [
      "l2PythonAuditTitle",
      "scannedPythonFilesLabel",
      "vendoredPythonFilesLabel",
      "pythonFindingsTitle",
      "noPythonSensitiveCallsDetected",
      "pythonAuditNotice",
    ]) {
      assert.equal(
        typeof submitCopy[key],
        "string",
        `Expected ${locale}.submit.${key} to be a non-empty string`,
      );
      assert.ok(
        submitCopy[key].trim().length > 0,
        `Expected ${locale}.submit.${key} to be non-empty`,
      );
    }

    assert.ok(submitCopy.normalizationModeLabels["passthrough-zip"]);
    assert.ok(submitCopy.normalizationModeLabels["repacked-zip"]);
    assert.doesNotMatch(
      submitCopy.normalizationModeLabels["passthrough-zip"],
      /\bJAR\b/i,
      `${locale} passthrough-zip label must not mention JAR`,
    );
    assert.doesNotMatch(
      submitCopy.normalizationModeLabels["repacked-zip"],
      /\bJAR\b/i,
      `${locale} repacked-zip label must not mention JAR`,
    );

    // Existing Java JAR normalization labels remain intact.
    assert.ok(submitCopy.normalizationModeLabels["passthrough-jar"]);
    assert.ok(submitCopy.normalizationModeLabels["unwrapped-nested-jar"]);
    assert.ok(submitCopy.normalizationModeLabels["repacked-archive"]);
  }
});

test("SubmitWizard renders python-ast audit with no findings, risk badge, notice, and passthrough-zip label across locales", () => {
  const preflight = makePreflightResult({
    bytecodeAudit: {
      status: "python-ast",
      scannedClassCount: 3,
      riskLevel: "low",
      undeclaredCapabilities: [],
      findings: [],
    },
    packageNormalization: {
      mode: "passthrough-zip",
      assetFileName: "demo-1.0.0.zip",
      size: 4096,
    },
  });

  for (const locale of ["ko", "en", "zh", "ja"]) {
    const html = renderStep2(locale, preflight);
    const submitCopy = COPY[locale].submit;
    assert.ok(html.includes(submitCopy.normalizationModeLabels["passthrough-zip"]));
    assert.ok(html.includes(submitCopy.l2PythonAuditTitle));
    assert.ok(!html.includes(submitCopy.l2AuditTitle));
    assert.ok(html.includes(`${submitCopy.scannedPythonFilesLabel}: 3`));
    assert.ok(!html.includes(submitCopy.vendoredPythonFilesLabel));
    assert.ok(html.includes(`${submitCopy.riskLevelLabel}: ${submitCopy.riskLevelLabels.low}`));
    assert.ok(html.includes(submitCopy.pythonAuditNotice));
    assert.ok(html.includes(submitCopy.pythonFindingsTitle));
    assert.ok(html.includes(submitCopy.noPythonSensitiveCallsDetected));
  }
});

test("SubmitWizard hides vendored file badge when vendoredFileCount is 0 and shows it when > 0 with undeclared findings", () => {
  const zeroVendoredHtml = renderStep2(
    "en",
    makePreflightResult({
      bytecodeAudit: {
        status: "python-ast",
        scannedClassCount: 2,
        vendoredFileCount: 0,
        riskLevel: "low",
        undeclaredCapabilities: [],
        findings: [],
      },
      packageNormalization: {
        mode: "repacked-zip",
        assetFileName: "demo-1.0.0.zip",
        size: 4096,
      },
    }),
  );
  assert.ok(!zeroVendoredHtml.includes(COPY.en.submit.vendoredPythonFilesLabel));
  assert.ok(zeroVendoredHtml.includes(COPY.en.submit.normalizationModeLabels["repacked-zip"]));

  const findingsHtml = renderStep2(
    "zh",
    makePreflightResult({
      bytecodeAudit: {
        status: "python-ast",
        scannedClassCount: 5,
        vendoredFileCount: 12,
        riskLevel: "high",
        undeclaredCapabilities: ["process_execution"],
        findings: [
          {
            category: "process_execution",
            className: "main.py",
            symbol: "subprocess.run",
            declaredPermissionMatched: false,
          },
        ],
      },
      packageNormalization: {
        mode: "repacked-zip",
        assetFileName: "demo-1.0.0.zip",
        size: 4096,
      },
    }),
  );

  assert.ok(findingsHtml.includes(COPY.zh.submit.normalizationModeLabels["repacked-zip"]));
  assert.ok(findingsHtml.includes(COPY.zh.submit.l2PythonAuditTitle));
  assert.ok(findingsHtml.includes(`${COPY.zh.submit.scannedPythonFilesLabel}: 5`));
  assert.ok(findingsHtml.includes(`${COPY.zh.submit.vendoredPythonFilesLabel}: 12`));
  assert.ok(
    findingsHtml.includes(
      `${COPY.zh.submit.riskLevelLabel}: ${COPY.zh.submit.riskLevelLabels.high}`,
    ),
  );
  assert.ok(findingsHtml.includes(COPY.zh.submit.pythonAuditNotice));
  assert.ok(findingsHtml.includes(COPY.zh.submit.undeclaredCapabilitiesWarning));
  assert.ok(findingsHtml.includes("process_execution"));
  assert.ok(findingsHtml.includes("main.py → subprocess.run"));
  assert.ok(findingsHtml.includes(COPY.zh.submit.unmatchedCapabilityLabel));
});

test("SubmitWizard preserves legacy skipped-python hiding behavior, Java bytecode audit rendering, and unknown normalization mode fallback", () => {
  const skippedHtml = renderStep2(
    "en",
    makePreflightResult({
      bytecodeAudit: {
        status: "skipped-python",
        scannedClassCount: 0,
        vendoredFileCount: 5,
        riskLevel: "none",
        undeclaredCapabilities: [],
        findings: [],
      },
      packageNormalization: {
        mode: "custom-unknown-mode",
        assetFileName: "demo-1.0.0.zip",
        size: 4096,
      },
    }),
  );

  assert.ok(skippedHtml.includes("custom-unknown-mode"));
  assert.ok(skippedHtml.includes(COPY.en.submit.pythonAuditNotice));
  assert.ok(!skippedHtml.includes(COPY.en.submit.scannedPythonFilesLabel));
  assert.ok(!skippedHtml.includes(COPY.en.submit.scannedClassesLabel));
  assert.ok(!skippedHtml.includes(COPY.en.submit.vendoredPythonFilesLabel));
  assert.ok(!skippedHtml.includes(COPY.en.submit.riskLevelLabel));
  assert.ok(!skippedHtml.includes(COPY.en.submit.pythonFindingsTitle));
  assert.ok(!skippedHtml.includes(COPY.en.submit.bytecodeFindingsTitle));

  const javaHtml = renderStep2(
    "en",
    makePreflightResult({
      bytecodeAudit: {
        scannedClassCount: 8,
        riskLevel: "medium",
        undeclaredCapabilities: [],
        findings: [
          {
            category: "network_io",
            className: "com/example/Client.class",
            symbol: "java/net/HttpURLConnection",
            declaredPermissionMatched: true,
          },
        ],
      },
      packageNormalization: {
        mode: "passthrough-jar",
        assetFileName: "demo-1.0.0.jar",
        size: 8192,
      },
    }),
  );

  assert.ok(javaHtml.includes(COPY.en.submit.normalizationModeLabels["passthrough-jar"]));
  assert.ok(javaHtml.includes(COPY.en.submit.l2AuditTitle));
  assert.ok(!javaHtml.includes(COPY.en.submit.l2PythonAuditTitle));
  assert.ok(javaHtml.includes(`${COPY.en.submit.scannedClassesLabel}: 8`));
  assert.ok(!javaHtml.includes(COPY.en.submit.pythonAuditNotice));
  assert.ok(!javaHtml.includes(COPY.en.submit.vendoredPythonFilesLabel));
  assert.ok(javaHtml.includes(COPY.en.submit.bytecodeFindingsTitle));
  assert.ok(javaHtml.includes("com/example/Client.class → java/net/HttpURLConnection"));
  assert.ok(javaHtml.includes(COPY.en.submit.matchedPermissionLabel));
});

test("SubmitWizard renders nativeExtensionFiles warning card and manual review hint across all locales", () => {
  const preflightWithNative = makePreflightResult({
    bytecodeAudit: {
      status: "python-ast",
      scannedClassCount: 2,
      nativeExtensionFiles: ["vendor/accel.so", "libs/native_bridge.pyd"],
      riskLevel: "high",
      undeclaredCapabilities: ["native_or_unsafe"],
      findings: [
        {
          category: "native_or_unsafe",
          className: "vendor/accel.so",
          symbol: "native extension (.so)",
          declaredPermissionMatched: false,
        },
      ],
    },
    packageNormalization: {
      mode: "passthrough-zip",
      assetFileName: "demo-1.0.0.zip",
      size: 4096,
    },
  });

  for (const locale of ["ko", "en", "zh", "ja"]) {
    const html = renderStep2(locale, preflightWithNative);
    const submitCopy = COPY[locale].submit;
    assert.ok(html.includes(`${submitCopy.nativeExtensionFilesLabel}: 2`));
    assert.ok(html.includes(submitCopy.nativeExtensionFilesWarningTitle));
    assert.ok(html.includes(submitCopy.nativeExtensionFilesReviewHint));
    assert.ok(html.includes("vendor/accel.so"));
    assert.ok(html.includes("libs/native_bridge.pyd"));
  }
});

test("SubmitWizard distinguishes auto-merged vs manual-security-review-pending submit result banners", () => {
  const preflight = makePreflightResult({
    bytecodeAudit: {
      status: "python-ast",
      scannedClassCount: 1,
      riskLevel: "high",
      undeclaredCapabilities: ["process_execution"],
      findings: [],
    },
  });

  const autoMergedResult = {
    ok: true,
    simulated: false,
    pr: {
      ok: true,
      action: "merged",
      autoMerged: true,
      manualReviewReasons: [],
      prNumber: 101,
      prUrl: "https://github.com/turboism/turboism-plugin-directory/pull/101",
      branchName: "submission/demo-py-v1.0.0",
      filePath: "catalog/v2/submissions/demo-py/1.0.0.json",
      labelsApplied: true,
    },
    manifest: preflight.manifest,
  };

  const manualReviewResult = {
    ok: true,
    simulated: false,
    pr: {
      ok: true,
      action: "created",
      autoMerged: false,
      manualReviewReasons: [
        {
          code: "high_risk_level",
          message: "Static security audit reported high risk level.",
        },
        {
          code: "native_extension_binaries",
          message: "Package contains native extension binaries: vendor/accel.so.",
          details: ["vendor/accel.so"],
        },
      ],
      prNumber: 102,
      prUrl: "https://github.com/turboism/turboism-plugin-directory/pull/102",
      branchName: "submission/demo-py-v1.0.0",
      filePath: "catalog/v2/submissions/demo-py/1.0.0.json",
      labelsApplied: true,
    },
    manifest: preflight.manifest,
  };

  for (const locale of ["ko", "en", "zh", "ja"]) {
    const submitCopy = COPY[locale].submit;

    const mergedHtml = renderStep2(locale, preflight, autoMergedResult);
    assert.ok(mergedHtml.includes(submitCopy.submitSuccessTitle));
    assert.ok(!mergedHtml.includes(submitCopy.submitManualReviewTitle));

    const reviewHtml = renderStep2(locale, preflight, manualReviewResult);
    assert.ok(reviewHtml.includes(submitCopy.submitManualReviewTitle));
    assert.ok(reviewHtml.includes(submitCopy.submitManualReviewBody));
    assert.ok(reviewHtml.includes(submitCopy.manualReviewReasonsTitle));
    assert.ok(reviewHtml.includes(submitCopy.manualReviewReasonLabels.high_risk_level));
    assert.ok(reviewHtml.includes(submitCopy.manualReviewReasonLabels.native_extension_binaries));
    assert.ok(reviewHtml.includes("vendor/accel.so"));
    assert.ok(!reviewHtml.includes(submitCopy.submitSuccessTitle));
  }
});
