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
  publisherDashboard: loadTsModule("../lib/i18n/publisher-dashboard.ts"),
  publisherShared: loadTsModule("../lib/i18n/publisher-shared.ts"),
  submissionErrors: loadTsModule("../lib/i18n/submission-errors.ts"),
};

function makeSubmitWizardExports(getActiveLocale) {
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
          copy: BASE_COPY[getActiveLocale()],
          language: getActiveLocale(),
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
      return { emptyPluginMediaManifest: () => ({ cover: null, screenshots: [] }) };
    }
    if (id === "@/components/publisher-sign-in-gate") return { PublisherSignInGate: () => null };
    if (id === "@/components/author-profile-provider") {
      return {
        useAuthorProfile: () => ({
          authorProfile: null,
          userLogin: "alice",
          isProfileModalOpen: false,
          setAuthorProfile: () => {},
          openAuthorProfileModal: () => {},
        }),
      };
    }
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

function loadPublisherSignInGate(getActiveLocale) {
  const IconStub = () => React.createElement("span", { "data-icon": "true" });
  const lucideProxy = new Proxy({}, { get: () => IconStub });

  return loadTsModule("../components/publisher-sign-in-gate.tsx", (id) => {
    if (id === "react") return React;
    if (id === "react/jsx-runtime") return require("react/jsx-runtime");
    if (id === "lucide-react") return lucideProxy;
    if (id === "@/components/auth-provider-icons") {
      return {
        GitHubIcon: () => React.createElement("span", { "data-provider-icon": "github" }),
        DiscordIcon: () => React.createElement("span", { "data-provider-icon": "discord" }),
        GoogleIcon: () => React.createElement("span", { "data-provider-icon": "google" }),
      };
    }
    if (id === "@/components/language-provider") {
      return {
        useLanguage: () => ({
          copy: BASE_COPY[getActiveLocale()],
          language: getActiveLocale(),
          setLanguage: () => {},
        }),
      };
    }
    if (id === "@/components/ui/status-banner") {
      return {
        StatusBanner: ({ children, tone }) =>
          React.createElement("div", { "data-banner-tone": tone }, children),
      };
    }
    if (id === "@/lib/auth/client") {
      return {
        buildGitHubLoginHref: (p, opts) =>
          opts?.mock
            ? `/api/auth/github/login?mock=1&returnTo=${p}`
            : `/api/auth/github/login?returnTo=${p}`,
        buildDiscordLoginHref: (p) => `/api/auth/discord/login?returnTo=${p}`,
        buildGoogleLoginHref: (p) => `/api/auth/google/login?returnTo=${p}`,
      };
    }
    return require(id);
  }).PublisherSignInGate;
}

function makePreflightResult() {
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
      bytecodeAudit: {
        status: "python-ast",
        scannedClassCount: 4,
        riskLevel: "low",
        undeclaredCapabilities: [],
        findings: [],
      },
      readmesHtml: {},
      packageNormalization: {
        mode: "passthrough-zip",
        assetFileName: "demo-1.0.0.zip",
        size: 4096,
      },
    },
  };
}

let activeLocale = "en";
const { OptionalOverridesPanel, Step2PreflightAndSubmit } = makeSubmitWizardExports(
  () => activeLocale,
);
const PublisherSignInGate = loadPublisherSignInGate(() => activeLocale);

test("all four locales remove L1/L2 jargon, Schema version numbers, and contradictory review PR copy", () => {
  const bannedPatterns = [
    /\bL1\s/,
    /\bL2\s/,
    /Schema v[2345]/i,
    /review pull request/i,
    /审核\s*PR/i,
    /審査(?:用)?\s*PR/i,
    /심사\s*PR/i,
  ];

  for (const locale of LOCALES) {
    const submitCopy = i18nModules.submitWizard.getSubmitWizardCopy(locale);
    const dashboardCopy = i18nModules.publisherDashboard.getDashboardCopy(locale);
    const errorCopy = i18nModules.submissionErrors.getSubmissionErrors(locale);
    const authCopy = BASE_COPY[locale].auth;

    const inspectedStrings = [
      submitCopy.pageSubtitle,
      submitCopy.loginRequiredIntro,
      submitCopy.minimalPermissionsBody,
      submitCopy.l1ContractTitle,
      submitCopy.l2AuditTitle,
      submitCopy.l2PythonAuditTitle,
      submitCopy.pythonAuditNotice,
      submitCopy.submitSuccessTitle,
      ...submitCopy.eligibilityItems,
      dashboardCopy.pageSubtitle,
      dashboardCopy.loginRequiredBody,
      authCopy.loadingSession,
    ];

    for (const text of inspectedStrings) {
      for (const pattern of bannedPatterns) {
        assert.doesNotMatch(
          text,
          pattern,
          `Locale "${locale}" still contains banned pattern ${pattern} in: ${text}`,
        );
      }
    }

    assert.match(submitCopy.directDropzoneHint, /Python \.zip/i);
    assert.match(submitCopy.directDropzoneHint, /32 MiB/i);
    assert.match(submitCopy.eligibilityItems.join(" "), /Python \.zip.*32 MiB/i);
    assert.match(errorCopy.package_too_large, /Python \.zip.*32 MiB/i);

    // slugOverrideLabel must be optional, not required.
    assert.doesNotMatch(submitCopy.slugOverrideLabel, /required|必填|必須|필수/i);
    assert.ok(authCopy.otherProvidersUnavailable.trim().length > 0);
  }
});

test("OptionalOverridesPanel renders slugOverride input and highlights slug_collision errors", () => {
  activeLocale = "en";
  const submitCopy = i18nModules.submitWizard.getSubmitWizardCopy("en");
  const sharedCopy = i18nModules.publisherShared.getPublisherSharedCopy("en");

  const normalHtml = renderToStaticMarkup(
    React.createElement(OptionalOverridesPanel, {
      categoryNames: BASE_COPY.en.categoryNames,
      submitCopy,
      sharedCopy,
      showClassificationFields: true,
      slugOverride: "my-plugin",
      onSlugChange: () => {},
      slugError: false,
      categoryOverride: "",
      onCategoryChange: () => {},
      tagsInput: "",
      onTagsInputChange: () => {},
      userLogin: "alice",
      onOpenAuthorProfile: () => {},
      homepageUrl: "",
      onHomepageUrlChange: () => {},
      supportUrl: "",
      onSupportUrlChange: () => {},
      summaryOverrides: { en: "", zh: "", ja: "", ko: "" },
      onSummaryOverridesChange: () => {},
    }),
  );

  assert.ok(normalHtml.includes('id="submit-slug-override"'));
  assert.ok(!normalHtml.includes('id="submit-author-override"'));
  assert.ok(normalHtml.includes('data-testid="submit-public-author-preview"'));
  assert.ok(normalHtml.includes("@alice"));
  assert.ok(normalHtml.includes(sharedCopy.editAuthorProfileButton));
  assert.ok(normalHtml.includes('value="my-plugin"'));
  assert.ok(normalHtml.includes(submitCopy.slugOverrideLabel));
  assert.ok(normalHtml.includes(submitCopy.slugOverrideHint));
  assert.ok(normalHtml.includes('aria-invalid="false"'));

  const errorHtml = renderToStaticMarkup(
    React.createElement(OptionalOverridesPanel, {
      categoryNames: BASE_COPY.en.categoryNames,
      submitCopy,
      sharedCopy,
      showClassificationFields: false,
      slugOverride: "taken-slug",
      onSlugChange: () => {},
      slugError: true,
      existingCatalogSlug: "catalog-slug",
      categoryOverride: "",
      onCategoryChange: () => {},
      tagsInput: "",
      onTagsInputChange: () => {},
      userLogin: "alice",
      onOpenAuthorProfile: () => {},
      homepageUrl: "",
      onHomepageUrlChange: () => {},
      supportUrl: "",
      onSupportUrlChange: () => {},
      summaryOverrides: { en: "", zh: "", ja: "", ko: "" },
      onSummaryOverridesChange: () => {},
    }),
  );

  assert.ok(errorHtml.includes('aria-invalid="true"'));
  assert.ok(errorHtml.includes("tb-form-control-error"));
  assert.ok(errorHtml.includes("catalog-slug"));
});

test("Step2PreflightAndSubmit renders inline slug_collision recovery controls only for slug_collision", () => {
  activeLocale = "zh";
  const submitCopy = i18nModules.submitWizard.getSubmitWizardCopy("zh");
  const preflightResult = makePreflightResult();

  const collisionHtml = renderToStaticMarkup(
    React.createElement(Step2PreflightAndSubmit, {
      preflightResult,
      activeReadmeLocale: "en",
      onSelectReadmeLocale: () => {},
      acknowledged: true,
      onToggleAcknowledged: () => {},
      submittingPr: false,
      submitError: {
        code: "slug_collision",
        message: "该目录路由 Slug 已被其他作者占用，请更换一个不冲突的 Slug。",
      },
      submitResult: null,
      slugOverride: "demo-alt",
      onSlugChange: () => {},
      onRetryAfterSlugCollision: () => {},
      onBack: () => {},
      onSubmit: () => {},
      onReset: () => {},
      catalogLocale: "zh",
    }),
  );

  assert.ok(collisionHtml.includes('id="step2-slug-recovery-input"'));
  assert.ok(collisionHtml.includes('value="demo-alt"'));
  assert.ok(collisionHtml.includes(submitCopy.slugCollisionRecoveryTitle));
  assert.ok(collisionHtml.includes(submitCopy.slugCollisionRetryButton));

  const otherErrorHtml = renderToStaticMarkup(
    React.createElement(Step2PreflightAndSubmit, {
      preflightResult,
      activeReadmeLocale: "en",
      onSelectReadmeLocale: () => {},
      acknowledged: true,
      onToggleAcknowledged: () => {},
      submittingPr: false,
      submitError: {
        code: "github_api_error",
        message: "GitHub API 调用失败，请稍后重试。",
      },
      submitResult: null,
      slugOverride: "demo-alt",
      onSlugChange: () => {},
      onRetryAfterSlugCollision: () => {},
      onBack: () => {},
      onSubmit: () => {},
      onReset: () => {},
      catalogLocale: "zh",
    }),
  );

  assert.ok(!otherErrorHtml.includes('id="step2-slug-recovery-input"'));
  assert.ok(!otherErrorHtml.includes(submitCopy.slugCollisionRetryButton));
});

test("PublisherSignInGate and PublisherAuthBar omit unconfigured disabled OAuth buttons", () => {
  const authBarSource = readFileSync(
    new URL("../components/publisher-auth-bar.tsx", import.meta.url),
    "utf8",
  );
  const gateSource = readFileSync(
    new URL("../components/publisher-sign-in-gate.tsx", import.meta.url),
    "utf8",
  );

  assert.doesNotMatch(authBarSource, /cursor-not-allowed/);
  assert.doesNotMatch(authBarSource, /opacity-50/);
  assert.doesNotMatch(gateSource, /cursor-not-allowed/);
  assert.doesNotMatch(gateSource, /opacity-50/);
  assert.match(authBarSource, /copy\.auth\.oauthUnavailable/);
  assert.match(authBarSource, /copy\.auth\.otherProvidersUnavailable/);
  assert.match(gateSource, /copy\.auth\.otherProvidersUnavailable/);

  activeLocale = "en";

  // Partial configuration: only GitHub enabled
  const partialHtml = renderToStaticMarkup(
    React.createElement(PublisherSignInGate, {
      loading: false,
      session: {
        authenticated: false,
        user: null,
        capabilities: {
          oauthConfigured: true,
          discordOauthConfigured: false,
          googleOauthConfigured: false,
          devMockEnabled: false,
          githubAppConfigured: true,
        },
      },
      returnPath: "/submit",
      title: "Sign in",
      body: "Sign in to continue",
    }),
  );

  assert.ok(partialHtml.includes(BASE_COPY.en.auth.signInWithGitHub));
  assert.ok(!partialHtml.includes(BASE_COPY.en.auth.signInWithDiscord));
  assert.ok(!partialHtml.includes(BASE_COPY.en.auth.signInWithGoogle));
  assert.ok(!partialHtml.includes("disabled"));
  assert.ok(partialHtml.includes(BASE_COPY.en.auth.otherProvidersUnavailable));

  // No providers configured: warning banner shown
  const noneHtml = renderToStaticMarkup(
    React.createElement(PublisherSignInGate, {
      loading: false,
      session: {
        authenticated: false,
        user: null,
        capabilities: {
          oauthConfigured: false,
          discordOauthConfigured: false,
          googleOauthConfigured: false,
          devMockEnabled: false,
          githubAppConfigured: false,
        },
      },
      returnPath: "/submit",
      title: "Sign in",
      body: "Sign in to continue",
    }),
  );

  assert.ok(noneHtml.includes('data-banner-tone="warning"'));
  assert.ok(noneHtml.includes(BASE_COPY.en.auth.oauthUnavailable));
  assert.ok(!noneHtml.includes(BASE_COPY.en.auth.signInWithGitHub));

  // All providers configured: all three shown, no unavailable helper note
  const allHtml = renderToStaticMarkup(
    React.createElement(PublisherSignInGate, {
      loading: false,
      session: {
        authenticated: false,
        user: null,
        capabilities: {
          oauthConfigured: true,
          discordOauthConfigured: true,
          googleOauthConfigured: true,
          devMockEnabled: false,
          githubAppConfigured: true,
        },
      },
      returnPath: "/submit",
      title: "Sign in",
      body: "Sign in to continue",
    }),
  );

  assert.ok(allHtml.includes(BASE_COPY.en.auth.signInWithGitHub));
  assert.ok(allHtml.includes(BASE_COPY.en.auth.signInWithDiscord));
  assert.ok(allHtml.includes(BASE_COPY.en.auth.signInWithGoogle));
  assert.ok(!allHtml.includes(BASE_COPY.en.auth.otherProvidersUnavailable));
});
