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
    "unrepliedFilterHint",
    "unrepliedFilterActiveLabel",
    "unrepliedFilterClearButton",
    "unrepliedFilterEmptyNotice",
    "summaryHiddenUnrepliedHint",
    "hiddenPluginUnrepliedHint",
    "statsDegradedAllNotice",
    "statsDegradedMetricsNotice",
    "statsDegradedReviewsNotice",
  ]) {
    const matches = dashboardI18n.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in DashboardCopy type plus all 4 locales (ko, en, zh, ja), found ${matches.length}`,
    );
  }
});

test("PublisherDashboard makes unreplied KPI card interactive, links badges with ?unreplied=true, and shows hidden unreplied counts", () => {
  const dashboard = read("components/publisher-dashboard.tsx");

  assert.match(dashboard, /aria-pressed=\{isUnrepliedFilterActive\}/);
  assert.match(
    dashboard,
    /const unrepliedReviewsHref = `\$\{publicHref\}\?unreplied=true#plugin-reviews`;/,
  );
  assert.match(dashboard, /href=\{unrepliedReviewsHref\}/);
  assert.match(dashboard, /dashboardCopy\.unrepliedFilterActiveLabel/);
  assert.match(dashboard, /dashboardCopy\.unrepliedFilterClearButton/);
  assert.match(dashboard, /dashboardCopy\.summaryHiddenUnrepliedHint/);
  assert.match(dashboard, /isHidden && reviewStatsAvailable && pluginUnrepliedCount > 0/);
  assert.match(dashboard, /dashboardCopy\.hiddenPluginUnrepliedHint/);
});

test("PublisherDashboard displays localized degradation banner + metricUnavailablePlaceholder and structured loading skeleton", () => {
  const dashboard = read("components/publisher-dashboard.tsx");

  // Uses metricUnavailablePlaceholder instead of bare em-dash when degraded.
  assert.match(dashboard, /dashboardCopy\.metricUnavailablePlaceholder/);
  assert.match(dashboard, /dashboardCopy\.statsDegradedAllNotice/);
  assert.match(dashboard, /dashboardCopy\.statsDegradedMetricsNotice/);
  assert.match(dashboard, /dashboardCopy\.statsDegradedReviewsNotice/);
  assert.doesNotMatch(dashboard, /metricsAvailable \? formatMetricCount\([^)]+\) : "—"/);
  assert.doesNotMatch(
    dashboard,
    /reviewStatsAvailable\s*\?\s*formatMetricCount\([^)]+\)\s*:\s*"—"/,
  );

  // Structured loading skeleton with role="status", aria-busy, sr-only label, 4 KPI cards, and 2-column grid.
  assert.match(dashboard, /role="status"\s+aria-busy="true"/);
  assert.match(dashboard, /<span className="sr-only">\{dashboardCopy\.loadingDashboard\}<\/span>/);
  assert.match(dashboard, /\[0, 1, 2, 3\]\.map/);
});

test("PublisherDashboard preserves Label in Name on rating and unreplied links and adds sr-only rating label for hidden plugins", () => {
  const dashboard = read("components/publisher-dashboard.tsx");
  const dashboardI18n = read("lib/i18n/publisher-dashboard.ts");

  // Rating and unreplied <Link> elements must not override visible text with aria-label (WCAG 2.2 SC 2.5.3 / F96).
  assert.doesNotMatch(dashboard, /aria-label=\{dashboardCopy\.viewReviewsJumpTitle/);
  assert.doesNotMatch(dashboard, /aria-label=\{dashboardCopy\.unrepliedReviewsJumpTitle/);

  // Instead, both links append sr-only destination context after visible text and use formatMetricCount consistently.
  assert.match(
    dashboard,
    /<span className="sr-only">\s*\{" — "\}\s*\{dashboardCopy\.viewReviewsJumpTitle\.replace\(/,
  );
  assert.match(
    dashboard,
    /<span className="sr-only">\s*\{" — "\}\s*\{dashboardCopy\.unrepliedReviewsJumpTitle\s*\.replace\("\{name\}", plugin\.name\)\s*\.replace\("\{count\}", formatMetricCount\(pluginUnrepliedCount\)\)\}/,
  );
  assert.doesNotMatch(dashboard, /unrepliedReviewsJumpTitle[\s\S]*?String\(pluginUnrepliedCount\)/);

  // Hidden plugin static rating badge provides sr-only rating label matching downloads and likes badges.
  assert.match(dashboard, /<span className="sr-only">\{dashboardCopy\.metricRatingLabel\}<\/span>/);

  // Chinese unreplied jump title uses consistent 待回复 terminology matching unrepliedReviewsBadge.
  assert.match(
    dashboardI18n,
    /unrepliedReviewsJumpTitle:\s*"前往查看并回复 \{name\} 的 \{count\} 条待回复评论"/,
  );
});

test("PublisherDashboard restores keyboard focus via shared restoreFocusAfterDismiss when Undo unmounts", () => {
  const statusBanner = read("components/ui/status-banner.tsx");
  const dashboard = read("components/publisher-dashboard.tsx");

  assert.match(statusBanner, /export function restoreFocusAfterDismiss\(/);
  assert.match(
    dashboard,
    /import \{ StatusBanner, restoreFocusAfterDismiss \} from "@\/components\/ui\/status-banner";/,
  );
  assert.match(
    dashboard,
    /void handleToggleVisibility\(visibilityNotice\.undoPlugin!, false\);[\s\S]*?requestAnimationFrame\(\(\) => \{\s*restoreFocusAfterDismiss\(noticeTriggerRef, pageHeadingRef\);/,
  );
});
