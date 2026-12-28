import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("PublisherDashboard gates Hide behind an accessible Base UI Dialog with focus restoration and keeps Show single-click", () => {
  const dashboard = read("components/publisher-dashboard.tsx");

  // Trigger captures button ref and opens confirmation dialog for visible plugins,
  // while hidden plugins call handleToggleVisibility(plugin, false) directly.
  assert.match(dashboard, /if \(isHidden\) \{\s*void handleToggleVisibility\(plugin, false\);/);
  assert.match(dashboard, /hideTriggerRef\.current = event\.currentTarget;/);
  assert.match(dashboard, /setConfirmHidePlugin\(plugin\);/);

  // Dialog uses shared Base UI primitives with finalFocus restoration, title, description,
  // plugin name + pluginId display, Cancel, and Confirm buttons.
  assert.match(dashboard, /finalFocus=\{hideTriggerRef\}/);
  assert.match(dashboard, /dashboardCopy\.hideConfirmTitle/);
  assert.match(dashboard, /dashboardCopy\.hideConfirmDescription/);
  assert.match(dashboard, /confirmHidePlugin\.name/);
  assert.match(dashboard, /confirmHidePlugin\.pluginId/);
  assert.match(dashboard, /dashboardCopy\.hideConfirmCancelButton/);
  assert.match(dashboard, /dashboardCopy\.hideConfirmConfirmButton/);
  assert.match(dashboard, /void handleToggleVisibility\(confirmHidePlugin, true\)/);
});

test("PublisherDashboard provides an inline Undo button after hiding and clears stale undo state", () => {
  const dashboard = read("components/publisher-dashboard.tsx");

  assert.match(
    dashboard,
    /undoPlugin:\s*payload\.hidden \? \{ \.\.\.plugin, hidden: true \} : undefined/,
  );
  assert.match(dashboard, /visibilityNotice\.undoPlugin/);
  assert.match(dashboard, /void handleToggleVisibility\(visibilityNotice\.undoPlugin!, false\)/);
  assert.match(dashboard, /dashboardCopy\.visibilityUndoButton/);

  // Clears visibilityNotice (including stale undoPlugin) on reload, toggle start, and dismiss.
  const clearMatches = dashboard.match(/setVisibilityNotice\(null\)/g) ?? [];
  assert.ok(
    clearMatches.length >= 4,
    `Expected setVisibilityNotice(null) on loadMine, handleToggleVisibility, handleSaveMetadata, and onDismiss, found ${clearMatches.length}`,
  );
});

test("PublisherDashboard suppresses empty panels on initial load failure and renders an inline Retry button", () => {
  const dashboard = read("components/publisher-dashboard.tsx");

  // Error StatusBanner renders an inline Retry button using copy.retryAction with loading state.
  assert.match(dashboard, /<StatusBanner tone="error">/);
  assert.match(dashboard, /onClick=\{\(\) => void loadMine\(\)\}/);
  assert.match(dashboard, /disabled=\{loadingMine\}/);
  assert.match(dashboard, /copy\.retryAction/);

  // Two-column grid is guarded by activeData so failed initial loads never show 0-count panels.
  assert.match(
    dashboard,
    /\{activeData && \(\s*<div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">/,
  );
});

test("lib/i18n/publisher-dashboard.ts defines all new hide confirmation and undo copy keys across all four locales", () => {
  const dashboardI18n = read("lib/i18n/publisher-dashboard.ts");
  for (const key of [
    "visibilityUndoButton",
    "hideConfirmTitle",
    "hideConfirmDescription",
    "hideConfirmCancelButton",
    "hideConfirmConfirmButton",
  ]) {
    const matches = dashboardI18n.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in DashboardCopy type plus all 4 locales (ko, en, zh, ja), found ${matches.length}`,
    );
  }
});

test("PublisherDashboard renders top metrics summary bar, per-plugin metrics, and #plugin-reviews unreplied badge", () => {
  const dashboard = read("components/publisher-dashboard.tsx");

  assert.match(dashboard, /aria-label=\{dashboardCopy\.metricsSummaryHeading\}/);
  assert.match(dashboard, /dashboardCopy\.summaryTotalDownloadsLabel/);
  assert.match(dashboard, /dashboardCopy\.summaryTotalLikesLabel/);
  assert.match(dashboard, /dashboardCopy\.summaryAverageRatingLabel/);
  assert.match(dashboard, /dashboardCopy\.summaryUnrepliedReviewsLabel/);
  assert.match(dashboard, /dashboardCopy\.metricNoRatingYet/);
  assert.match(dashboard, /const reviewsHref = `\$\{publicHref\}#plugin-reviews`;/);
  assert.match(dashboard, /!isHidden && reviewStatsAvailable && pluginUnrepliedCount > 0/);
  assert.match(dashboard, /dashboardCopy\.unrepliedReviewsBadge/);
});

test("lib/i18n/publisher-dashboard.ts defines all metrics and unreplied review copy keys across all four locales", () => {
  const dashboardI18n = read("lib/i18n/publisher-dashboard.ts");
  for (const key of [
    "metricsSummaryHeading",
    "summaryTotalDownloadsLabel",
    "summaryTotalLikesLabel",
    "summaryAverageRatingLabel",
    "summaryReviewsCountSuffix",
    "summaryUnrepliedReviewsLabel",
    "metricDownloadsLabel",
    "metricLikesLabel",
    "metricRatingLabel",
    "metricNoRatingYet",
    "metricUnavailablePlaceholder",
    "unrepliedReviewsBadge",
    "unrepliedReviewsJumpTitle",
    "viewReviewsJumpTitle",
  ]) {
    const matches = dashboardI18n.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in DashboardCopy type plus all 4 locales (ko, en, zh, ja), found ${matches.length}`,
    );
  }
});
