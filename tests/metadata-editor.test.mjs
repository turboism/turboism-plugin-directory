import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeMetadataEditInput } from "../lib/submissions/metadata-edit.mjs";
import {
  METADATA_SUMMARY_LOCALES,
  buildInitialMetadataFormValues,
  isMetadataFormDirty,
  validateMetadataEditorForm,
} from "../lib/submissions/metadata-form.mjs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("normalizeMetadataEditInput attaches structured code and params while preserving path and message", () => {
  const invalid = normalizeMetadataEditInput({
    pluginId: "   ",
    author: "Turboism Official",
    homepageUrl: "http://localhost:3000/test",
    supportUrl: "   ",
    category: "nonexistent",
    tags: ["BAD_TAG!"],
    summaryOverrides: {
      en: "   ",
      fr: "Bonjour",
      ja: "あ".repeat(501),
    },
    extraUnknown: true,
  });

  assert.equal(invalid.ok, false);
  const byPath = new Map(invalid.errors.map((issue) => [issue.path, issue]));

  assert.equal(byPath.get("extraUnknown")?.code, "unknown_field");
  assert.deepEqual(byPath.get("extraUnknown")?.params, { field: "extraUnknown" });
  assert.ok(byPath.get("extraUnknown")?.message);

  assert.equal(byPath.get("pluginId")?.code, "plugin_id_required");
  assert.equal(byPath.get("author")?.code, "author_reserved_brand");
  assert.equal(byPath.get("homepageUrl")?.code, "invalid_https_url");
  assert.equal(byPath.get("supportUrl")?.code, "url_required");
  assert.equal(byPath.get("category")?.code, "invalid_category");

  assert.equal(byPath.get("tags[0]")?.code, "invalid_tag_format");
  assert.deepEqual(byPath.get("tags[0]")?.params, { tag: "BAD_TAG!", min: 2, max: 32 });

  assert.equal(byPath.get("summaryOverrides.en")?.code, "summary_en_required");
  assert.equal(byPath.get("summaryOverrides.fr")?.code, "unsupported_summary_locale");
  assert.deepEqual(byPath.get("summaryOverrides.fr")?.params, { locale: "fr" });

  assert.equal(byPath.get("summaryOverrides.ja")?.code, "summary_too_long");
  assert.deepEqual(byPath.get("summaryOverrides.ja")?.params, { locale: "ja", max: 500 });

  const tooManyTags = normalizeMetadataEditInput({
    pluginId: "com.acme.plugin",
    tags: Array.from({ length: 13 }, (_, idx) => `tag-${idx}`),
  });
  assert.equal(tooManyTags.ok, false);
  assert.equal(tooManyTags.errors[0].path, "tags");
  assert.equal(tooManyTags.errors[0].code, "tags_too_many");
  assert.deepEqual(tooManyTags.errors[0].params, { max: 12 });

  const blankAuthor = normalizeMetadataEditInput({
    pluginId: "com.acme.plugin",
    author: "   ",
  });
  assert.equal(blankAuthor.ok, false);
  assert.equal(blankAuthor.errors[0].code, "author_required");

  const longAuthor = normalizeMetadataEditInput({
    pluginId: "com.acme.plugin",
    author: "A".repeat(121),
  });
  assert.equal(longAuthor.ok, false);
  assert.equal(longAuthor.errors[0].code, "author_too_long");
  assert.deepEqual(longAuthor.errors[0].params, { max: 120 });

  const emptyBody = normalizeMetadataEditInput({ pluginId: "com.acme.plugin" });
  assert.equal(emptyBody.ok, false);
  assert.equal(emptyBody.errors[0].code, "no_editable_fields");
});

test("isMetadataFormDirty compares normalized snapshots matching metadata-edit.mjs rules", () => {
  const initial = buildInitialMetadataFormValues({
    author: "Studio Aria",
    category: "workflow",
    tags: ["rigging", "symmetry"],
    repository: "https://example.com/mesh",
    support: "https://example.com/mesh/issues",
    summary: "Helps rig meshes faster.",
    localizations: {
      "zh-Hans": { name: "Mesh Helper", summary: "帮助更快绑定网格。" },
      ja: { name: "Mesh Helper", summary: "メッシュのリギングを高速化します。" },
    },
  });

  // Identical form is clean.
  assert.equal(
    isMetadataFormDirty(initial, { ...initial, summaries: { ...initial.summaries } }),
    false,
  );

  // Equivalent values after trimming, whitespace collapse, tag case/deduping, and URL normalization are clean.
  assert.equal(
    isMetadataFormDirty(initial, {
      ...initial,
      tagsInput: "Rigging,   symmetry, rigging, ",
      homepageUrl: "  https://example.com/mesh  ",
      summaries: {
        ...initial.summaries,
        en: "  Helps   rig meshes faster. ",
      },
    }),
    false,
  );

  // Actual semantic edits mark form dirty.
  assert.equal(
    isMetadataFormDirty(initial, {
      ...initial,
      category: "animation",
    }),
    true,
  );
  assert.equal(
    isMetadataFormDirty(initial, {
      ...initial,
      tagsInput: "rigging, symmetry, helper",
    }),
    true,
  );
  assert.equal(
    isMetadataFormDirty(initial, {
      ...initial,
      summaries: { ...initial.summaries, ko: "메시 리깅을 돕습니다." },
    }),
    true,
  );
});

test("validateMetadataEditorForm catches whitespace-only required fields, invalid URLs, and invalid tags without requiring per-plugin author", () => {
  const issues = validateMetadataEditorForm({
    category: "unknown",
    tagsInput: "valid-tag, BAD_TAG!, x",
    homepageUrl: "http://example.com/insecure",
    supportUrl: "https://localhost:8080/support",
    summaries: {
      en: "   ",
      zh: "有效中文简介",
      ja: "",
      ko: "",
    },
  });

  const byPath = new Map(issues.map((issue) => [issue.path, issue]));
  assert.equal(byPath.has("author"), false);
  assert.equal(byPath.get("category")?.code, "invalid_category");
  assert.equal(byPath.get("tags[1]")?.code, "invalid_tag_format");
  assert.equal(byPath.get("tags[2]")?.code, "invalid_tag_format");
  assert.equal(byPath.get("homepageUrl")?.code, "invalid_https_url");
  assert.equal(byPath.get("supportUrl")?.code, "invalid_https_url");
  assert.equal(byPath.get("summaryOverrides.en")?.code, "summary_en_required");

  const validIssues = validateMetadataEditorForm({
    category: "workflow",
    tagsInput: "rigging, symmetry-helper",
    homepageUrl: "https://example.com/mesh",
    supportUrl: "https://example.com/mesh/issues",
    summaries: {
      en: "Helps rig meshes faster.",
      zh: "",
      ja: "",
      ko: "",
    },
  });
  assert.deepEqual(validIssues, []);
});

test("PluginMetadataEditorModal extracts metadata editing with en-first summaries, dirty guard, and localized errors", () => {
  assert.deepEqual([...METADATA_SUMMARY_LOCALES], ["en", "zh", "ja", "ko"]);

  const dashboard = read("components/publisher-dashboard.tsx");
  const modal = read("components/plugin-metadata-editor-modal.tsx");
  const dashboardCopy = read("lib/i18n/publisher-dashboard.ts");
  const submissionErrorsCopy = read("lib/i18n/submission-errors.ts");

  // Dashboard delegates to PluginMetadataEditorModal and no longer references copy.submit for metadata editing.
  assert.match(dashboard, /<PluginMetadataEditorModal\b/);
  assert.doesNotMatch(dashboard, /copy\.submit\.authorOverrideLabel/);
  assert.doesNotMatch(dashboard, /copy\.submit\.summaryOverridesLabel/);

  // Modal uses Base UI Dialog, disables Save only when clean (keeps focusable with aria-disabled/aria-busy while saving),
  // intercepts close with inline discard confirm, renders localized category names only (no raw slug),
  // and never renders raw font-mono issue paths.
  assert.match(modal, /disabled=\{!isDirty && !saving\}/);
  assert.match(modal, /aria-disabled=\{saving \|\| undefined\}/);
  assert.match(modal, /aria-busy=\{saving \|\| undefined\}/);
  assert.match(modal, /showDiscardConfirm/);
  assert.match(modal, /editorCopy\.discardConfirmPrompt/);
  assert.match(modal, /editorCopy\.discardConfirmKeepEditingButton/);
  assert.match(modal, /editorCopy\.discardConfirmDiscardButton/);
  assert.doesNotMatch(modal, /\{copy\.categoryNames\[cat\] \?\? cat\} \(\{cat\}\)/);
  assert.doesNotMatch(modal, /issue\.path.*issue\.message/);
  assert.doesNotMatch(modal, /font-mono text-rose/);

  // Localized summaries use semantic <fieldset> + <legend> grouping (WCAG 2.2 SC 1.3.1).
  assert.match(
    modal,
    /<fieldset className="border-0 p-0 m-0">\s*<legend className="block text-xs font-medium text-\[var\(--tb-ink\)\] mb-2\.5">\s*\{editorCopy\.summariesLabel\}\s*<\/legend>/,
  );

  // Focus management for validation/server errors, error banner, and discard confirmation (WCAG 2.2 SC 2.4.3).
  const statusBanner = read("components/ui/status-banner.tsx");
  assert.match(statusBanner, /ref\?: Ref<HTMLDivElement>/);
  assert.match(statusBanner, /<div ref=\{ref\} role=\{role\}/);
  assert.match(modal, /ref=\{errorBannerRef\}/);
  assert.match(modal, /tabIndex=\{-1\}/);
  assert.match(modal, /fieldRefs\.current\.category\s*=/);
  assert.match(modal, /fieldRefs\.current\[summaryErrorKey\]\s*=/);
  assert.match(modal, /data-testid="metadata-editor-public-author"/);
  assert.match(modal, /editorCopy\.editAuthorProfileButton/);
  assert.match(modal, /openAuthorProfile\(editAuthorButtonRef\.current/);
  assert.doesNotMatch(modal, /requestBody\.author\s*=/);
  assert.match(modal, /ref=\{keepEditingButtonRef\}/);
  assert.match(modal, /ref=\{cancelButtonRef\}/);
  assert.match(modal, /keepEditingButtonRef\.current\?\.focus\(\)/);
  assert.match(modal, /cancelButtonRef\.current\?\.focus\(\)/);

  // Only one <Dialog> inside the modal (no nested discard confirmation modal).
  const dialogMatches = modal.match(/<Dialog\b/g) ?? [];
  assert.equal(dialogMatches.length, 1);

  // All 4 locales define dashboard.metadataEditor and generalized not_plugin_owner copy.
  const metadataEditorBlocks = dashboardCopy.match(/\bmetadataEditor:\s*\{/g) ?? [];
  assert.equal(metadataEditorBlocks.length, 4);

  assert.doesNotMatch(submissionErrorsCopy, /not_plugin_owner:\s*"[^"]*visibility[^"]*"/i);
  assert.doesNotMatch(submissionErrorsCopy, /not_plugin_owner:\s*"[^"]*공개 상태[^"]*"/);
  assert.doesNotMatch(submissionErrorsCopy, /not_plugin_owner:\s*"[^"]*可见性[^"]*"/);
  assert.doesNotMatch(submissionErrorsCopy, /not_plugin_owner:\s*"[^"]*公開設定[^"]*"/);
});

test("Account-level author profile copy and shared provider are unified across submit wizard, dashboard, and auth bar", () => {
  const submitI18n = read("lib/i18n/submit-wizard.ts");
  const sharedI18n = read("lib/i18n/publisher-shared.ts");
  const dashboardI18n = read("lib/i18n/publisher-dashboard.ts");
  const layout = read("app/layout.tsx");
  const authBar = read("components/publisher-auth-bar.tsx");
  const dashboard = read("components/publisher-dashboard.tsx");
  const submitWizard = read("components/submit-wizard.tsx");

  // Conflicting per-plugin card display promises are removed across all 4 locales.
  assert.doesNotMatch(submitI18n, /Shown publicly on directory cards while keeping ownership/i);
  assert.doesNotMatch(submitI18n, /在插件市场与桌面端公开展示的创作者昵称/);
  assert.doesNotMatch(sharedI18n, /authorOverrideLabel/);
  assert.doesNotMatch(dashboardI18n, /authorLabel:/);
  assert.doesNotMatch(submitWizard, /id="submit-author-override"/);

  // Shared AuthorProfileProvider connects layout, auth bar, dashboard, and submit wizard.
  assert.match(layout, /<AuthorProfileProvider>/);
  assert.match(authBar, /useAuthorProfile\(\)/);
  assert.match(dashboard, /useAuthorProfile\(\)/);
  assert.match(submitWizard, /useAuthorProfile\(\)/);
});
