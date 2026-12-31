import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { resolveLocalizedPlugin } from "../../lib/directory-view.mjs";
import { buildMediaPublicUrl, createEmptyMediaManifest } from "../../lib/media/media-manifest.mjs";
import { summarizePermissionRisks } from "../../lib/permissions/taxonomy.mjs";
import { evaluateAutoMergeEligibility } from "../../lib/submissions/auto-merge-policy.mjs";
import {
  EMPTY_SUBMIT_OVERRIDES_DRAFT,
  MAX_DRAFT_CHANGELOG_BYTES,
  SUBMIT_OVERRIDES_DRAFT_SCHEMA_VERSION,
  SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY,
  clearSubmitOverridesDraft,
  createEmptySubmitOverridesDraft,
  hasSubmitOverridesDraftContent,
  hydrateDraftMediaManifest,
  loadSubmitOverridesDraft,
  saveSubmitOverridesDraft,
  truncateUtf8ToMaxBytes,
} from "../../lib/submissions/client-chunk-packer.ts";
import { resolvePluginPublicRoutePath } from "../../lib/submissions/slug-namespace.mjs";
import {
  createInitialSubmitWizardState,
  submitWizardReducer,
} from "../../lib/submissions/submit-wizard-state.ts";

const require = createRequire(import.meta.url);

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key) {
      map.delete(key);
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

function makeMediaItem(mediaId, kind, altText = "", sortOrder = 0) {
  return {
    mediaId,
    url: buildMediaPublicUrl(mediaId),
    kind,
    contentType: "image/webp",
    width: 1280,
    height: 720,
    sha256: "a".repeat(64),
    altText,
    sortOrder,
  };
}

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

function loadSubmitWizardComponents(mediaManagerSpy) {
  const IconStub = () => React.createElement("span", { "data-icon": "true" });
  const lucideProxy = new Proxy({}, { get: () => IconStub });
  const submitWizardI18n = loadTsModule("../../lib/i18n/submit-wizard.ts");
  const publisherSharedI18n = loadTsModule("../../lib/i18n/publisher-shared.ts");
  const submissionErrorsI18n = loadTsModule("../../lib/i18n/submission-errors.ts");

  const copyStub = {
    reviewed: "Reviewed",
    authorFilterLabel: "Author",
    categoryNames: { workflow: "Workflow", development: "Development" },
  };

  return {
    submitWizardI18n,
    publisherSharedI18n,
    copyStub,
    ...loadTsModule("../../components/submit-wizard.tsx", (id) => {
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
            copy: copyStub,
            language: "en",
            catalogLocale: "en",
            setLanguage: () => {},
          }),
        };
      }
      if (id === "@/lib/i18n/submit-wizard") return submitWizardI18n;
      if (id === "@/lib/i18n/publisher-shared") return publisherSharedI18n;
      if (id === "@/lib/i18n/submission-errors") return submissionErrorsI18n;
      if (id === "@/components/permission-list") {
        return { PermissionRiskSummaryStrip: () => null, PermissionTieredList: () => null };
      }
      if (id === "@/components/plugin-media-manager") {
        return {
          PluginMediaManager: (props) => {
            if (mediaManagerSpy) mediaManagerSpy(props);
            return React.createElement("div", {
              "data-testid": "mock-media-manager",
              "data-disabled": String(Boolean(props.disabled)),
            });
          },
        };
      }
      if (id === "@/lib/media/media-manifest.mjs") {
        return { createEmptyMediaManifest };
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
        return { createInitialSubmitWizardState, submitWizardReducer };
      }
      return require(id);
    }),
  };
}

test("SubmitOverridesDraft v2: persists lightweight media refs and changelog, rebuilds public URLs, and recognizes media-only / changelog-only drafts", () => {
  const storage = createMemoryStorage();
  const coverId = "med_0123456789abcdef01234567";
  const shot1Id = "med_111111111111111111111111";
  const shot2Id = "med_222222222222222222222222";

  // Media-only draft is recognized and persisted
  const mediaOnlyDraft = {
    ...createEmptySubmitOverridesDraft(),
    mediaManifest: {
      cover: makeMediaItem(coverId, "cover", "  Cover   preview  "),
      screenshots: [
        makeMediaItem(shot1Id, "screenshot", "First shot", 0),
        makeMediaItem(shot2Id, "screenshot", "Second shot", 1),
      ],
    },
  };
  assert.equal(hasSubmitOverridesDraftContent(mediaOnlyDraft), true);
  saveSubmitOverridesDraft(mediaOnlyDraft, { storage });

  const rawSaved = JSON.parse(storage.getItem(SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY));
  assert.equal(rawSaved.schemaVersion, SUBMIT_OVERRIDES_DRAFT_SCHEMA_VERSION);
  // Only lightweight { mediaId, altText } references are stored (no sha256/contentType/binary)
  assert.deepEqual(rawSaved.mediaManifest, {
    cover: { mediaId: coverId, altText: "Cover preview" },
    screenshots: [
      { mediaId: shot1Id, altText: "First shot" },
      { mediaId: shot2Id, altText: "Second shot" },
    ],
  });

  const restoredMedia = loadSubmitOverridesDraft({ storage });
  assert.ok(restoredMedia);
  assert.equal(restoredMedia.mediaManifest.cover?.mediaId, coverId);
  assert.equal(restoredMedia.mediaManifest.cover?.url, buildMediaPublicUrl(coverId));
  assert.equal(restoredMedia.mediaManifest.cover?.altText, "Cover preview");
  assert.equal(restoredMedia.mediaManifest.screenshots.length, 2);
  assert.equal(restoredMedia.mediaManifest.screenshots[0].url, buildMediaPublicUrl(shot1Id));
  assert.equal(restoredMedia.mediaManifest.screenshots[1].sortOrder, 1);

  // Changelog-only draft is recognized and persisted
  const changelogOnlyDraft = {
    ...createEmptySubmitOverridesDraft(),
    changelogInput: "## 1.2.0\n- Added unified draft support",
  };
  assert.equal(hasSubmitOverridesDraftContent(changelogOnlyDraft), true);
  saveSubmitOverridesDraft(changelogOnlyDraft, { storage });
  const restoredChangelog = loadSubmitOverridesDraft({ storage });
  assert.ok(restoredChangelog);
  assert.equal(restoredChangelog.changelogInput, "## 1.2.0\n- Added unified draft support");
  assert.deepEqual(restoredChangelog.mediaManifest, createEmptyMediaManifest());

  // Empty draft clears storage
  assert.equal(hasSubmitOverridesDraftContent(EMPTY_SUBMIT_OVERRIDES_DRAFT), false);
  saveSubmitOverridesDraft(EMPTY_SUBMIT_OVERRIDES_DRAFT, { storage });
  assert.equal(storage.getItem(SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY), null);
});

test("SubmitOverridesDraft backward compatibility: migrates legacy 7-field v1 draft and safely drops corrupt mediaManifest without losing other fields", () => {
  const storage = createMemoryStorage();

  // Legacy v1 draft (no schemaVersion, no mediaManifest, no changelogInput)
  storage.setItem(
    SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY,
    JSON.stringify({
      slugOverride: "legacy-plugin",
      categoryOverride: "workflow",
      tagsInput: "v1, legacy",
      authorOverride: "Legacy Author",
      homepageUrl: "https://legacy.example.com",
      supportUrl: "https://legacy.example.com/support",
      summaryOverrides: { en: "Legacy EN", zh: "旧版简介", ja: "", ko: "" },
    }),
  );

  const migrated = loadSubmitOverridesDraft({ storage });
  assert.ok(migrated);
  assert.equal(migrated.slugOverride, "legacy-plugin");
  assert.equal(migrated.categoryOverride, "workflow");
  assert.equal(migrated.authorOverride, "");
  assert.equal(migrated.summaryOverrides.zh, "旧版简介");
  assert.deepEqual(migrated.mediaManifest, createEmptyMediaManifest());
  assert.equal(migrated.changelogInput, "");

  // Legacy draft containing only authorOverride does not trigger draft restoration
  assert.equal(
    hasSubmitOverridesDraftContent({
      ...createEmptySubmitOverridesDraft(),
      authorOverride: "Legacy Only Author",
    }),
    false,
  );

  // Corrupt mediaManifest (invalid mediaId, duplicate IDs, non-array screenshots) is safely discarded
  const duplicateId = "med_aaaaaaaaaaaaaaaaaaaaaaaa";
  for (const badMedia of [
    "not-an-object",
    { cover: { mediaId: "invalid-id" }, screenshots: [] },
    { cover: { mediaId: duplicateId }, screenshots: [{ mediaId: duplicateId }] },
    { cover: null, screenshots: "not-an-array" },
    { cover: { mediaId: duplicateId, altText: "bad\u0007control" }, screenshots: [] },
  ]) {
    assert.deepEqual(hydrateDraftMediaManifest(badMedia), createEmptyMediaManifest());

    storage.setItem(
      SUBMIT_OVERRIDES_DRAFT_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 2,
        slugOverride: "still-restored",
        changelogInput: "## Notes\n- Still here",
        mediaManifest: badMedia,
      }),
    );
    const restored = loadSubmitOverridesDraft({ storage });
    assert.ok(restored);
    assert.equal(restored.slugOverride, "still-restored");
    assert.equal(restored.changelogInput, "## Notes\n- Still here");
    assert.deepEqual(restored.mediaManifest, createEmptyMediaManifest());
  }

  clearSubmitOverridesDraft({ storage });
  assert.equal(loadSubmitOverridesDraft({ storage }), null);
});

test("SubmitOverridesDraft changelog cap: enforces 64 KiB UTF-8 byte limit without splitting multi-byte characters", () => {
  const storage = createMemoryStorage();
  // Each '中' is 3 UTF-8 bytes; 22000 * 3 = 66000 bytes > 65536 bytes
  const oversizedCjk = "中".repeat(22000);
  const truncated = truncateUtf8ToMaxBytes(oversizedCjk, MAX_DRAFT_CHANGELOG_BYTES);
  const encodedLen = new TextEncoder().encode(truncated).byteLength;
  assert.ok(encodedLen <= MAX_DRAFT_CHANGELOG_BYTES);
  assert.equal(encodedLen, Math.floor(MAX_DRAFT_CHANGELOG_BYTES / 3) * 3);
  assert.ok(!truncated.includes("\uFFFD"), "must not produce replacement character");

  saveSubmitOverridesDraft(
    {
      ...createEmptySubmitOverridesDraft(),
      changelogInput: oversizedCjk,
    },
    { storage },
  );
  const restored = loadSubmitOverridesDraft({ storage });
  assert.ok(restored);
  assert.equal(new TextEncoder().encode(restored.changelogInput).byteLength, encodedLen);
});

test("submitWizardReducer: handles HYDRATE_DRAFT, CLEAR_DRAFT, RESET_FOR_ANOTHER, SET_UPLOAD_TARGET, PREFLIGHT_START/FINISH, and Release prefill priority", () => {
  const coverId = "med_abcdef0123456789abcdef01";
  const initial = createInitialSubmitWizardState({
    initialMode: "upload",
    initialRepoInput: "",
    initialSlugOverride: "url-slug",
  });

  // 1. HYDRATE_DRAFT preserves URL slug when preserveSlugOverride=true and restores media + changelog
  const hydrated = submitWizardReducer(initial, {
    type: "HYDRATE_DRAFT",
    preserveSlugOverride: true,
    draft: {
      slugOverride: "draft-slug",
      categoryOverride: "workflow",
      tagsInput: "tag1, tag2",
      authorOverride: "Studio A",
      homepageUrl: "https://a.example.com",
      supportUrl: "https://a.example.com/help",
      summaryOverrides: { en: "EN", zh: "ZH", ja: "JA", ko: "KO" },
      mediaManifest: {
        cover: makeMediaItem(coverId, "cover", "Cover alt"),
        screenshots: [],
      },
      changelogInput: "## 1.0.0\n- User written changelog",
    },
  });
  assert.equal(hydrated.draft.slugOverride, "url-slug");
  assert.equal(hydrated.draft.mediaManifest.cover?.mediaId, coverId);
  assert.equal(hydrated.draft.changelogInput, "## 1.0.0\n- User written changelog");
  assert.equal(hydrated.draftRestored, true);
  assert.equal(hydrated.changelogPrefilledFromRelease, false);

  // 2. GitHub Release load does NOT silently overwrite user's manual/draft changelog
  const afterReleases = submitWizardReducer(hydrated, {
    type: "LOAD_RELEASES_SUCCESS",
    data: {
      repository: {
        id: 1,
        fullName: "org/repo",
        url: "https://github.com/org/repo",
        defaultBranch: "main",
      },
      verificationReason: "repo_owner",
      catalogedPlugin: null,
      releases: [
        {
          id: 10,
          tagName: "v1.0.0",
          name: "v1.0.0",
          body: "Release notes from GitHub",
          channel: "stable",
          publishedAt: "2026-01-01T00:00:00Z",
          assets: [{ id: 1, name: "plugin.jar", size: 1024 }],
        },
      ],
    },
  });
  assert.equal(afterReleases.draft.changelogInput, "## 1.0.0\n- User written changelog");
  assert.equal(afterReleases.changelogPrefilledFromRelease, false);

  // 3. CLEAR_DRAFT clears all 7 text fields, mediaManifest, changelogInput, and prefill flag
  const cleared = submitWizardReducer(afterReleases, {
    type: "CLEAR_DRAFT",
    announcement: "Draft cleared",
  });
  assert.equal(hasSubmitOverridesDraftContent(cleared.draft), false);
  assert.deepEqual(cleared.draft.mediaManifest, createEmptyMediaManifest());
  assert.equal(cleared.draft.changelogInput, "");
  assert.equal(cleared.draftRestored, false);
  assert.equal(cleared.draftClearedNotice, true);
  assert.equal(cleared.changelogPrefilledFromRelease, false);
  assert.equal(cleared.uploadStatusAnnouncement, "Draft cleared");

  // 4. After clearing, GitHub Release load DOES prefill changelog and sets changelogPrefilledFromRelease=true
  const prefilled = submitWizardReducer(cleared, {
    type: "LOAD_RELEASES_SUCCESS",
    data: {
      repository: {
        id: 1,
        fullName: "org/repo",
        url: "https://github.com/org/repo",
        defaultBranch: "main",
      },
      verificationReason: "repo_owner",
      catalogedPlugin: null,
      releases: [
        {
          id: 10,
          tagName: "v1.0.0",
          name: "v1.0.0",
          body: "Release notes v1.0.0",
          channel: "stable",
          publishedAt: "2026-01-01T00:00:00Z",
          assets: [{ id: 1, name: "plugin.jar", size: 1024 }],
        },
        {
          id: 11,
          tagName: "v1.1.0",
          name: "v1.1.0",
          body: "Release notes v1.1.0",
          channel: "stable",
          publishedAt: "2026-02-01T00:00:00Z",
          assets: [{ id: 2, name: "plugin-1.1.jar", size: 2048 }],
        },
      ],
    },
  });
  assert.equal(prefilled.draft.changelogInput, "Release notes v1.0.0");
  assert.equal(prefilled.changelogPrefilledFromRelease, true);

  // Switching release while still auto-prefilled updates changelog to the new release body
  const switchedRelease = submitWizardReducer(prefilled, {
    type: "SELECT_RELEASE",
    tagName: "v1.1.0",
  });
  assert.equal(switchedRelease.draft.changelogInput, "Release notes v1.1.0");
  assert.equal(switchedRelease.changelogPrefilledFromRelease, true);

  // 5. SET_UPLOAD_TARGET + PREFLIGHT_START + PREFLIGHT_FINISH -> Step 2 -> RESET_FOR_ANOTHER
  const mockFile = new File(["jar-bytes"], "plugin-a.jar");
  const withTarget = submitWizardReducer(switchedRelease, {
    type: "SET_UPLOAD_TARGET",
    target: {
      kind: "archive",
      file: mockFile,
      displayName: "plugin-a.jar",
      totalBytes: mockFile.size,
    },
  });
  assert.equal(withTarget.uploadTarget?.displayName, "plugin-a.jar");

  const withMediaAndText = submitWizardReducer(withTarget, {
    type: "SET_MEDIA_MANIFEST",
    mediaManifest: { cover: makeMediaItem(coverId, "cover", "Cover"), screenshots: [] },
  });

  const preflightRunning = submitWizardReducer(withMediaAndText, { type: "PREFLIGHT_START" });
  assert.equal(preflightRunning.preflightLoading, true);
  assert.equal(preflightRunning.acknowledged, false);

  const preflightDone = submitWizardReducer(preflightRunning, {
    type: "PREFLIGHT_FINISH",
    result: { ok: true, isFirstClaim: true, manifest: {}, preview: {} },
    activeReadmeLocale: "zh",
  });
  assert.equal(preflightDone.preflightLoading, false);
  assert.equal(preflightDone.step, 2);
  assert.equal(preflightDone.activeReadmeLocale, "zh");
  assert.ok(preflightDone.preflightResult);

  // RESET_FOR_ANOTHER zeroes out EVERYTHING including uploadTarget, mediaManifest, changelogInput, and prefill flag
  const afterReset = submitWizardReducer(preflightDone, { type: "RESET_FOR_ANOTHER" });
  assert.equal(afterReset.step, 1);
  assert.equal(afterReset.uploadTarget, null);
  assert.equal(afterReset.stagedChunkedUpload, null);
  assert.equal(afterReset.preflightResult, null);
  assert.equal(afterReset.preflightError, null);
  assert.equal(afterReset.submitResult, null);
  assert.equal(afterReset.submitError, null);
  assert.equal(afterReset.acknowledged, false);
  assert.equal(hasSubmitOverridesDraftContent(afterReset.draft), false);
  assert.deepEqual(afterReset.draft.mediaManifest, createEmptyMediaManifest());
  assert.equal(afterReset.draft.changelogInput, "");
  assert.equal(afterReset.changelogPrefilledFromRelease, false);
  assert.equal(afterReset.draftRestored, false);
  assert.equal(afterReset.draftClearedNotice, false);
});

test("OptionalOverridesPanel: locks all inputs, select, textarea, clear-draft button, and PluginMediaManager when disabled=true while keeping changelog preview tab usable", () => {
  let receivedMediaManagerProps = null;
  const { OptionalOverridesPanel, submitWizardI18n, publisherSharedI18n, copyStub } =
    loadSubmitWizardComponents((props) => {
      receivedMediaManagerProps = props;
    });

  const html = renderToStaticMarkup(
    React.createElement(OptionalOverridesPanel, {
      categoryNames: copyStub.categoryNames,
      submitCopy: submitWizardI18n.getSubmitWizardCopy("en"),
      sharedCopy: publisherSharedI18n.getPublisherSharedCopy("en"),
      showClassificationFields: true,
      slugOverride: "my-plugin",
      onSlugChange: () => {},
      categoryOverride: "workflow",
      onCategoryChange: () => {},
      tagsInput: "live2d",
      onTagsInputChange: () => {},
      homepageUrl: "https://example.com",
      onHomepageUrlChange: () => {},
      supportUrl: "https://example.com/issues",
      onSupportUrlChange: () => {},
      summaryOverrides: { en: "EN", zh: "ZH", ja: "JA", ko: "KO" },
      onSummaryOverridesChange: () => {},
      mediaManifest: createEmptyMediaManifest(),
      onMediaManifestChange: () => {},
      hasDraftContent: true,
      onClearDraft: () => {},
      disabled: true,
      changelogInput: "## 1.0.0\n- Initial",
      onChangelogChange: () => {},
      changelogPrefilledFromRelease: false,
    }),
  );

  // Every <input>, <select>, and <textarea> inside OptionalOverridesPanel must be disabled,
  // and the removed #submit-author-override input must not be rendered.
  assert.ok(!html.includes('id="submit-author-override"'));
  assert.ok(html.includes('data-testid="submit-public-author-card"'));
  const inputTags = html.match(/<input\b[^>]*>/g) ?? [];
  assert.ok(inputTags.length >= 8, `Expected >= 8 inputs, got ${inputTags.length}`);
  for (const tag of inputTags) {
    assert.match(tag, /\bdisabled=""/, `Expected input to be disabled: ${tag}`);
  }

  const selectTags = html.match(/<select\b[^>]*>/g) ?? [];
  assert.equal(selectTags.length, 1);
  assert.match(selectTags[0], /\bdisabled=""/);

  const textareaTags = html.match(/<textarea\b[^>]*>/g) ?? [];
  assert.equal(textareaTags.length, 1);
  assert.match(textareaTags[0], /\bdisabled=""/);

  // Summary fieldset is disabled
  assert.match(html, /<fieldset\b[^>]*\bdisabled=""/);

  // PluginMediaManager receives disabled=true
  assert.equal(receivedMediaManagerProps?.disabled, true);
  assert.match(html, /data-testid="mock-media-manager"[^>]*data-disabled="true"/);

  // Changelog Edit/Preview tab buttons remain enabled for read-only inspection
  assert.match(html, /<button[^>]*aria-pressed="false"[^>]*>Preview<\/button>/);
  assert.doesNotMatch(
    html,
    /<button[^>]*disabled=""[^>]*aria-pressed="false"[^>]*>Preview<\/button>/,
  );
});

test("Step2PreflightAndSubmit: renders aspect-video cover thumbnail in card preview with altText fallback, and omits container when no cover", () => {
  const { Step2PreflightAndSubmit } = loadSubmitWizardComponents();
  const basePreflightResult = {
    ok: true,
    isFirstClaim: true,
    manifest: {
      format: "turboism.plugin.submission",
      schemaVersion: 1,
      submitter: { githubId: 1, login: "alice", verificationReason: "direct_package_upload" },
      release: {
        version: "1.0.0",
        channel: "stable",
        turboismApi: "[0.70.0,)",
        requiresCubism: false,
        cubismVersions: [],
        artifact: {
          fileName: "demo.jar",
          sha256: "a".repeat(64),
          size: 1024,
          url: "https://example.com/demo.jar",
        },
      },
    },
    preview: {
      card: {
        id: "com.example.demo",
        slug: "demo-plugin",
        name: "Demo Plugin",
        author: "Alice",
        category: "workflow",
        summary: "Demo summary",
        tags: ["demo"],
        latestVersion: "1.0.0",
        license: "MIT",
      },
      localizations: {},
      permissions: [],
      readmesHtml: { en: "<p>Hello</p>" },
      changelogsHtml: {},
      bytecodeAudit: {
        status: "ok",
        scannedClassCount: 1,
        riskLevel: "none",
        undeclaredCapabilities: [],
        findings: [],
      },
    },
  };

  // Without coverMedia: compact card layout with no <img>
  const htmlNoCover = renderToStaticMarkup(
    React.createElement(Step2PreflightAndSubmit, {
      preflightResult: basePreflightResult,
      coverMedia: null,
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
      catalogLocale: "en",
    }),
  );
  assert.doesNotMatch(htmlNoCover, /<img\b/);

  // With coverMedia and explicit altText
  const coverId = "med_0123456789abcdef01234567";
  const htmlWithCover = renderToStaticMarkup(
    React.createElement(Step2PreflightAndSubmit, {
      preflightResult: basePreflightResult,
      coverMedia: makeMediaItem(coverId, "cover", "Custom cover alt"),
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
      catalogLocale: "en",
    }),
  );
  assert.match(htmlWithCover, /aspect-video/);
  assert.match(htmlWithCover, /object-cover/);
  assert.match(htmlWithCover, new RegExp(`src="${buildMediaPublicUrl(coverId)}"`));
  assert.match(htmlWithCover, /alt="Custom cover alt"/);

  // With coverMedia and empty altText -> falls back to localized plugin name
  const htmlFallbackAlt = renderToStaticMarkup(
    React.createElement(Step2PreflightAndSubmit, {
      preflightResult: basePreflightResult,
      coverMedia: makeMediaItem(coverId, "cover", ""),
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
      catalogLocale: "en",
    }),
  );
  assert.match(htmlFallbackAlt, /alt="Demo Plugin"/);
});
