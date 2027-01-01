import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PERMISSION_TITLES } from "../lib/permissions/titles.mjs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("shared two-color focus utility is defined in app/globals.css without editing brand.css", () => {
  const globalsCss = read("app/globals.css");
  assert.match(globalsCss, /\.tb-focus-ring:focus-visible\s*\{/);
  assert.match(globalsCss, /outline:\s*2px solid var\(--tb-violet\)/);
  assert.match(globalsCss, /box-shadow:\s*0 0 0 2px var\(--tb-paper\)/);
  assert.doesNotMatch(globalsCss, /outline-transparent/);
});

test("search field defines native two-color and forced-colors focus outline and clear button adopts tb-focus-ring", () => {
  const globalsCss = read("app/globals.css");
  const browser = read("components/directory-browser.tsx");

  assert.doesNotMatch(globalsCss, /\.tb-search-field\s+input:focus\s*\{/);
  assert.match(
    globalsCss,
    /\.tb-search-field:focus-within\s*\{[^}]*outline:\s*2px solid var\(--tb-violet\);[^}]*outline-offset:\s*2px;[^}]*box-shadow:\s*0 0 0 2px var\(--tb-paper\);/s,
  );
  assert.match(
    globalsCss,
    /\.tb-search-field:focus-within\s*>\s*input:focus-visible\s*\{\s*outline:\s*none;\s*\}/,
  );
  assert.match(
    globalsCss,
    /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*?\.tb-search-field:focus-within\s*\{[^}]*outline:\s*2px solid Highlight;[^}]*outline-offset:\s*2px;/,
  );
  assert.doesNotMatch(globalsCss, /outline-transparent/);

  assert.doesNotMatch(browser, /focus-within:ring-\[var\(--tb-violet\)\]\/10/);

  const searchFieldMatch = browser.match(/<label className="tb-search-field[\s\S]*?<\/label>/);
  assert.ok(searchFieldMatch, "Expected .tb-search-field <label> block in directory-browser.tsx");
  const searchField = searchFieldMatch[0];
  assert.doesNotMatch(searchField, /\boutline-none\b/);
  assert.match(
    searchField,
    /onClick=\{clearSearchQuery\}[\s\S]*?className="[^"]*tb-focus-ring[^"]*"/,
  );
  assert.doesNotMatch(searchField, /focus-visible:outline-none/);
});

test("StatusBanner, LiveRegion, and IconButton primitives satisfy WCAG 2.2 ARIA and target size contracts", () => {
  const statusBanner = read("components/ui/status-banner.tsx");
  assert.match(statusBanner, /tone === "error" \? "alert" : "status"/);
  assert.match(statusBanner, /role=\{role\}/);
  assert.match(statusBanner, /<IconButton/);
  assert.match(statusBanner, /returnFocusRef\?: RefObject<HTMLElement \| null>/);
  assert.match(statusBanner, /fallbackFocusRef\?: RefObject<HTMLElement \| null>/);
  assert.match(statusBanner, /density\?: StatusBannerDensity/);
  assert.match(statusBanner, /dismissLabel: string;/);
  assert.doesNotMatch(statusBanner, /dismissLabel = "Dismiss"/);
  assert.match(statusBanner, /<X size=\{density === "compact" \? 14 : 15\} aria-hidden="true" \/>/);

  const liveRegion = read("components/ui/live-region.tsx");
  assert.match(liveRegion, /role="status"/);
  assert.match(liveRegion, /aria-atomic="true"/);
  assert.match(liveRegion, /sr-only/);
  assert.match(liveRegion, /debounceMs = 300/);

  const iconButton = read("components/ui/icon-button.tsx");
  assert.match(iconButton, /min-h-6/);
  assert.match(iconButton, /min-w-6/);
  assert.match(iconButton, /tb-focus-ring/);
  assert.match(iconButton, /"aria-label": string/);
});

test("submit-wizard.tsx removes all focus:outline-none and adopts StatusBanner and tb-focus-ring", () => {
  const submitWizard = read("components/submit-wizard.tsx");
  assert.doesNotMatch(submitWizard, /focus:outline-none/);
  assert.match(submitWizard, /from "@\/components\/ui\/status-banner"/);
  assert.match(submitWizard, /<StatusBanner tone="error"/);
  assert.match(submitWizard, /<StatusBanner tone="loading"/);
  assert.match(submitWizard, /tone="success"/);

  const focusRingMatches = submitWizard.match(/tb-focus-ring/g) ?? [];
  assert.ok(
    focusRingMatches.length >= 10,
    `Expected at least 10 tb-focus-ring form controls in submit-wizard.tsx, found ${focusRingMatches.length}`,
  );
});

test("directory-browser.tsx and plugin-detail-view.tsx adopt LiveRegion, StatusBanner, IconButton, and tb-focus-ring", () => {
  const browser = read("components/directory-browser.tsx");
  const detailView = read("components/plugin-detail-view.tsx");
  assert.match(browser, /from "@\/components\/ui\/icon-button"/);
  assert.match(browser, /from "@\/components\/ui\/live-region"/);
  assert.match(browser, /from "@\/components\/ui\/status-banner"/);
  assert.match(browser, /<LiveRegion message=\{liveStatusMessage\} \/>/);

  assert.match(detailView, /from "@\/components\/ui\/live-region"/);
  assert.match(detailView, /from "@\/components\/ui\/status-banner"/);

  const iconButtonMatches = browser.match(/<IconButton\b/g) ?? [];
  assert.equal(
    iconButtonMatches.length,
    3,
    "Expected 1 shared ActiveFilterChip IconButton, 1 Turboism API clear IconButton, and 1 tag-search clear IconButton",
  );
  const activeFilterChipUsages = browser.match(/<ActiveFilterChip\b/g) ?? [];
  assert.equal(
    activeFilterChipUsages.length,
    2,
    "Expected ActiveFilterChip to be reused in both the active filter bar and EmptyDirectory",
  );

  assert.doesNotMatch(browser, /focus-visible:outline-none focus-visible:underline/);
  assert.doesNotMatch(detailView, /focus-visible:outline-none focus-visible:underline/);
  const browserFocusRingMatches = browser.match(/tb-focus-ring/g) ?? [];
  assert.ok(
    browserFocusRingMatches.length >= 2,
    `Expected card title link and controls in directory-browser.tsx to use tb-focus-ring, found ${browserFocusRingMatches.length}`,
  );
  const detailFocusRingMatches = detailView.match(/tb-focus-ring/g) ?? [];
  assert.ok(
    detailFocusRingMatches.length >= 6,
    `Expected version selector, compare button, collapsible toggles, and other controls in plugin-detail-view.tsx to use tb-focus-ring, found ${detailFocusRingMatches.length}`,
  );
  assert.doesNotMatch(
    detailView,
    /focus-visible:ring-\[var\(--tb-violet\)\]\/(?:40|50)/,
    "Expected plugin-detail-view.tsx to replace translucent /40 and /50 violet focus rings with .tb-focus-ring",
  );
  assert.match(
    detailView,
    /<select[\s\S]*?id="plugin-version-selector"[\s\S]*?className="[^"]*tb-focus-ring[^"]*"/,
    "Expected #plugin-version-selector to use tb-focus-ring",
  );
  assert.match(
    detailView,
    /ref=\{compareButtonRef\}[\s\S]*?className=\{`[^`]*tb-focus-ring[^`]*`\}/,
    "Expected compareButtonRef button to use tb-focus-ring",
  );
  assert.match(
    detailView,
    /aria-controls="plugin-version-history"[\s\S]*?className="[^"]*tb-focus-ring[^"]*"/,
    "Expected version history toggle button to use tb-focus-ring",
  );
  const permissionsSectionMatch = detailView.match(
    /<section[\s\S]*?id="plugin-permissions-section"[\s\S]*?<\/section>/,
  );
  assert.ok(permissionsSectionMatch, "Expected #plugin-permissions-section block in detail view");
  const permissionsSection = permissionsSectionMatch[0];
  assert.match(
    permissionsSection,
    /aria-labelledby="plugin-permissions-heading"/,
    "Expected #plugin-permissions-section to reference #plugin-permissions-heading via aria-labelledby",
  );
  assert.match(
    permissionsSection,
    /<h2\s+id="plugin-permissions-heading"\s+className="m-0">\s*<button[\s\S]*?ref=\{permissionsToggleRef\}[\s\S]*?aria-controls="plugin-declared-permissions"[\s\S]*?className=\{`[^`]*tb-focus-ring[^`]*`\}[\s\S]*?<\/button>\s*<\/h2>/,
    'Expected #plugin-permissions-section to wrap the permissions toggle button in <h2 id="plugin-permissions-heading" className="m-0"> with tb-focus-ring',
  );
});

test("publisher-dashboard.tsx adopts StatusBanner with onDismiss, contextual dismissLabel, and focus restoration while leaving announcement-banner.tsx intact", () => {
  const dashboard = read("components/publisher-dashboard.tsx");
  assert.match(dashboard, /from "@\/components\/ui\/status-banner"/);
  assert.match(dashboard, /<StatusBanner tone="error">/);
  assert.match(dashboard, /onDismiss=\{\(\) => setVisibilityNotice\(null\)\}/);
  assert.match(dashboard, /dismissLabel=\{copy\.dismissVisibilityNotice\}/);
  assert.match(dashboard, /returnFocusRef=\{noticeTriggerRef\}/);
  assert.match(dashboard, /fallbackFocusRef=\{pageHeadingRef\}/);
  assert.match(dashboard, /ref=\{pageHeadingRef\}[\s\S]*?tabIndex=\{-1\}/);

  const authBar = read("components/publisher-auth-bar.tsx");
  assert.match(authBar, /returnFocusRef=\{signInButtonRef\}/);

  const oauthBanner = read("components/oauth-error-banner.tsx");
  assert.match(oauthBanner, /returnFocusRef=\{returnFocusRef\}/);

  const announcement = read("brand/announcement-banner.tsx");
  assert.match(announcement, /role="status"/);
});

test("publisher-sign-in-gate.tsx adopts StatusBanner for loading and OAuth warning states", () => {
  const gate = read("components/publisher-sign-in-gate.tsx");
  assert.match(gate, /from "@\/components\/ui\/status-banner"/);
  assert.match(gate, /<StatusBanner[\s\S]*?tone="loading"/);
  assert.match(gate, /<StatusBanner tone="warning">/);
});

test("directory-browser.tsx, plugin-detail-view.tsx, and plugin-directory-shared.tsx avoid prohibited aria-label on spans/divs, enforce like button target size and Label in Name, and localize labels", () => {
  const browser = read("components/directory-browser.tsx");
  const detailView = read("components/plugin-detail-view.tsx");
  const shared = read("components/plugin-directory-shared.tsx");
  const combinedViews = `${browser}\n${detailView}`;

  // Active filters container uses role="group" with aria-labelledby instead of aria-label on a roleless div
  assert.doesNotMatch(browser, /aria-label=\{copy\.activeFiltersLabel\}/);
  assert.match(browser, /role="group"\s+aria-labelledby="active-filters-label"/);
  assert.match(browser, /id="active-filters-label"/);

  // All 12 filter chip remove buttons use localized copy.removeFilterLabel instead of hardcoded English
  assert.doesNotMatch(browser, /aria-label=\{`Remove /);
  assert.doesNotMatch(browser, /aria-label="Remove (category|tag) filter"/);
  const removeFilterMatches =
    browser.match(/copy\.removeFilterLabel\.replace\(\s*"\{filter\}"/g) ?? [];
  assert.equal(removeFilterMatches.length, 12, "Expected 12 localized filter chip remove labels");

  // Download counters omit aria-label on generic spans and use sr-only localized copy
  assert.doesNotMatch(combinedViews, /aria-label=\{`Downloads:/);
  const downloadsLabelMatches =
    combinedViews.match(/copy\.downloadsCountLabel\.replace\("\{count\}", formattedDownloads\)/g) ??
    [];
  assert.equal(
    downloadsLabelMatches.length,
    2,
    "Expected localized sr-only download labels in card and detail views",
  );

  // Like buttons share PluginLikeButton, enforce >= 24x24px target size on cards, tb-focus-ring, decorative Heart aria-hidden, and Label in Name via sr-only action text + visible formattedLikes
  assert.doesNotMatch(combinedViews, /aria-label=\{`Likes:/);
  assert.doesNotMatch(combinedViews, /aria-label=\{copy\.likePluginLabel/);
  assert.match(shared, /export function PluginLikeButton\(/);
  assert.match(shared, /min-h-6 min-w-6 items-center justify-center[\s\S]*?tb-focus-ring/);
  assert.match(
    shared,
    /isCard[\s\S]*?liked\s*\?\s*"text-rose-700 bg-rose-50 hover:bg-rose-100"\s*:\s*"text-\[var\(--tb-muted\)\] hover:text-rose-700 hover:bg-rose-50\/70"/,
  );
  assert.doesNotMatch(shared, /(?:hover:)?text-rose-600/);
  assert.match(
    shared,
    /<span className="sr-only">\{actionLabel\} <\/span>\s*<span>\{formattedLikes\}<\/span>/,
  );
  const browserLikeButtonUsages = browser.match(/<PluginLikeButton\b/g) ?? [];
  const detailLikeButtonUsages = detailView.match(/<PluginLikeButton\b/g) ?? [];
  assert.equal(browserLikeButtonUsages.length, 1, "Expected shared PluginLikeButton in card view");
  assert.equal(detailLikeButtonUsages.length, 1, "Expected shared PluginLikeButton in detail view");
  const likeLabelMatches =
    combinedViews.match(
      /actionLabel=\{copy\.likePluginLabel\.replace\("\{name\}", localized\.name\)\}/g,
    ) ?? [];
  assert.equal(
    likeLabelMatches.length,
    2,
    "Expected localized likePluginLabel action text in card and detail views",
  );

  const formattedLikesMatches =
    combinedViews.match(/const formattedLikes = formatMetricCount\(metric\.likes\);/g) ?? [];
  assert.equal(
    formattedLikesMatches.length,
    2,
    "Expected formatMetricCount(metric.likes) computed once in card and detail views",
  );

  const hiddenArrowMatches = combinedViews.match(/<ArrowDown\b[^>]*aria-hidden="true"/g) ?? [];
  assert.equal(
    hiddenArrowMatches.length,
    2,
    'Expected decorative ArrowDown icons to have aria-hidden="true"',
  );
  const hiddenHeartMatches = shared.match(/<Heart\b[\s\S]*?aria-hidden="true"/g) ?? [];
  assert.ok(
    hiddenHeartMatches.length >= 1,
    'Expected decorative Heart icon in PluginLikeButton to have aria-hidden="true"',
  );

  // README section uses localized label
  assert.doesNotMatch(detailView, /aria-label="Plugin documentation"/);
  assert.match(detailView, /aria-label=\{copy\.pluginDocumentationLabel\}/);
});

test("directory-browser.tsx and plugin-detail-view.tsx adopt Base UI Popover, 24px filter targets, diff focus/table semantics, and --tb-muted-on-soft contrast", () => {
  const browser = read("components/directory-browser.tsx");
  const detailView = read("components/plugin-detail-view.tsx");

  // Base UI Popover with modal focus trap and Popover.Close
  assert.match(browser, /from "@base-ui\/react\/popover"/);
  assert.match(
    browser,
    /<Popover\.Root\s+open=\{filterOpen\}\s+onOpenChange=\{setFilterOpen\}\s+modal="trap-focus"/,
  );
  assert.match(browser, /<Popover\.Trigger/);
  assert.match(browser, /<Popover\.Portal>/);
  assert.match(browser, /<Popover\.Backdrop/);
  assert.match(browser, /<Popover\.Positioner/);
  assert.match(browser, /<Popover\.Popup[\s\S]*?id="directory-filter-popover"/);
  assert.match(browser, /<Popover\.Close/);
  assert.doesNotMatch(browser, /aria-controls="directory-filter-popover"/);

  // Filter popover Clear all button enforces >= 24px height and focus ring
  assert.match(
    browser,
    /onClick=\{clearAllFilters\}[\s\S]*?className="[^"]*min-h-6[^"]*tb-focus-ring/,
  );

  // Release diff trigger uses conditional aria-controls and restores focus on close
  assert.doesNotMatch(detailView, /aria-controls="plugin-release-diff"/);
  assert.match(detailView, /aria-controls=\{compareOpen \? "plugin-release-diff" : undefined\}/);
  assert.match(detailView, /ref=\{compareButtonRef\}/);
  assert.match(detailView, /compareButtonRef\.current\?\.focus\(\)/);

  // Release diff table includes sr-only caption, 3 scope="col" headers, and 6 scope="row" headers
  const diffSectionMatch = detailView.match(/id="plugin-release-diff"[\s\S]*?<\/table>/);
  assert.ok(diffSectionMatch, "Expected #plugin-release-diff table markup");
  const diffSection = diffSectionMatch[0];
  assert.match(diffSection, /<caption className="sr-only">\{copy\.releaseDiffTitle\}<\/caption>/);
  const colHeaders = diffSection.match(/<th\s+scope="col"/g) ?? [];
  assert.equal(colHeaders.length, 3, "Expected 3 column headers with scope='col' in release diff");
  const rowHeaders = diffSection.match(/<th[\s\S]*?scope="row"/g) ?? [];
  assert.equal(rowHeaders.length, 6, "Expected 6 row headers with scope='row' in release diff");

  // Soft-surface contrast token on diff header version range and README blockquotes
  assert.match(diffSection, /text-\[var\(--tb-muted-on-soft\)\][\s\S]*?activeRelease\.version/);
  assert.match(detailView, /\[&>blockquote\]:text-\[var\(--tb-muted-on-soft\)\]/);
});

test("language-provider.tsx defines localized accessibility copy keys across all four locales", () => {
  const provider = read("components/language-provider.tsx");
  for (const key of [
    "removeFilterLabel",
    "downloadsCountLabel",
    "likePluginLabel",
    "pluginDocumentationLabel",
    "dismissLikeError",
    "dismissVisibilityNotice",
  ]) {
    const matches = provider.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in Copy type plus all 4 locales (ko, en, zh, ja), found ${matches.length}`,
    );
  }

  const likePluginLabelValues = [...provider.matchAll(/likePluginLabel:\s*"([^"]+)"/g)].map(
    (match) => match[1],
  );
  assert.equal(
    likePluginLabelValues.length,
    4,
    "Expected 4 localized likePluginLabel string values (ko, en, zh, ja)",
  );
  for (const value of likePluginLabelValues) {
    assert.match(value, /\{name\}/, `Expected likePluginLabel "${value}" to include {name}`);
    assert.doesNotMatch(
      value,
      /\{count\}|[()（）]/,
      `Expected likePluginLabel "${value}" to omit {count} and parentheses for WCAG 2.5.3 Label in Name`,
    );
  }
});

test("submit-wizard.tsx implements semantic stepper, focus management, tablist keyboard navigation, README aria-pressed, and form ARIA", () => {
  const submitWizard = read("components/submit-wizard.tsx");

  // Semantic stepper landmark, ordered list, aria-current="step", and hidden divider icon
  assert.match(submitWizard, /<nav aria-label=\{submitCopy\.pageTitle\}>/);
  assert.match(submitWizard, /<ol className="flex flex-wrap items-center gap-3">/);
  assert.match(submitWizard, /aria-current=\{step === 1 \? "step" : undefined\}/);
  assert.match(submitWizard, /aria-current=\{step === 2 \? "step" : undefined\}/);
  assert.match(submitWizard, /<ArrowRight\b[^>]*aria-hidden="true"/);

  // Programmatic focus refs with tabIndex={-1} for step and result transitions
  assert.match(submitWizard, /ref=\{step1ContainerRef\}[\s\S]*?tabIndex=\{-1\}/);
  assert.match(submitWizard, /ref=\{step2HeadingRef\}[\s\S]*?tabIndex=\{-1\}/);
  assert.match(submitWizard, /ref=\{submitSuccessHeadingRef\}[\s\S]*?tabIndex=\{-1\}/);
  assert.match(submitWizard, /step1ContainerRef\.current\?\.focus\(\)/);
  assert.match(submitWizard, /step2HeadingRef\.current\?\.focus\(\)/);
  assert.match(submitWizard, /submitSuccessHeadingRef\.current\?\.focus\(\)/);

  // Mode switcher tablist, tabs, roving tabIndex, keyboard navigation, and tabpanels
  assert.match(submitWizard, /id="submit-mode-label"/);
  assert.match(submitWizard, /role="tablist"[\s\S]*?aria-labelledby="submit-mode-label"/);
  assert.match(
    submitWizard,
    /id="submit-tab-upload"[\s\S]*?role="tab"[\s\S]*?aria-controls="submit-panel-upload"[\s\S]*?tabIndex=\{mode === "upload" \? 0 : -1\}/,
  );
  assert.match(
    submitWizard,
    /id="submit-tab-github"[\s\S]*?role="tab"[\s\S]*?aria-controls="submit-panel-github"[\s\S]*?tabIndex=\{mode === "github" && isGitHubAccount \? 0 : -1\}/,
  );
  assert.match(submitWizard, /event\.key === "ArrowRight"/);
  assert.match(submitWizard, /event\.key === "ArrowLeft"/);
  assert.match(submitWizard, /event\.key === "Home"/);
  assert.match(submitWizard, /event\.key === "End"/);
  assert.match(
    submitWizard,
    /id="submit-panel-upload"[\s\S]*?role="tabpanel"[\s\S]*?aria-labelledby="submit-tab-upload"[\s\S]*?tabIndex=\{0\}/,
  );
  assert.match(
    submitWizard,
    /id="submit-panel-github"[\s\S]*?role="tabpanel"[\s\S]*?aria-labelledby="submit-tab-github"[\s\S]*?tabIndex=\{0\}/,
  );

  // README locale buttons expose aria-pressed and labeled group
  assert.match(submitWizard, /id="submit-readme-preview-heading"/);
  assert.match(submitWizard, /role="group"[\s\S]*?aria-labelledby="submit-readme-preview-heading"/);
  assert.match(submitWizard, /aria-pressed=\{activeReadmeLocale === loc\}/);

  // Localized summary overrides grouped in fieldset + legend
  assert.match(
    submitWizard,
    /<fieldset\b[\s\S]*?<legend\b[^>]*>[\s\S]*?sharedCopy\.summaryOverridesLabel[\s\S]*?<\/legend>/,
  );

  // Required selectors and acknowledgement checkbox expose aria-required, aria-invalid, and conditional aria-describedby
  assert.match(submitWizard, /id="submit-repos-error"/);
  assert.match(submitWizard, /id="submit-releases-error"/);
  assert.match(submitWizard, /id="submit-preflight-error"/);
  assert.match(submitWizard, /id="submit-pr-error"/);
  const ariaRequiredMatches = submitWizard.match(/aria-required="true"/g) ?? [];
  assert.equal(
    ariaRequiredMatches.length,
    5,
    "Expected aria-required on repo select, manual repo input, release select, asset select, and acknowledgement checkbox",
  );
  assert.match(submitWizard, /aria-invalid=\{Boolean\(reposError \|\| releasesError\)\}/);
  assert.match(submitWizard, /aria-invalid=\{Boolean\(releasesError\)\}/);
  assert.match(submitWizard, /aria-invalid=\{Boolean\(preflightError\)\}/);
  assert.match(submitWizard, /aria-invalid=\{Boolean\(submitError\)\}/);
});

test("Pagination primitive and DirectoryBrowser pagination wiring satisfy ARIA, focus, and four-locale copy contracts", () => {
  const pagination = read("components/ui/pagination.tsx");
  const browser = read("components/directory-browser.tsx");
  const provider = read("components/language-provider.tsx");
  const reviewsSection = read("components/plugin-reviews-section.tsx");
  const reviewsI18n = read("lib/i18n/plugin-reviews.ts");
  const globalsCss = read("app/globals.css");

  assert.match(pagination, /<nav\s+aria-label=\{labels\.navLabel\}/);
  assert.match(pagination, /aria-current=\{isActive \? "page" : undefined\}/);
  assert.match(pagination, /<ChevronLeft[\s\S]*?aria-hidden="true"/);
  assert.match(pagination, /<ChevronRight[\s\S]*?aria-hidden="true"/);
  assert.match(pagination, /tb-focus-ring/);
  assert.match(pagination, /min-h-9/);
  assert.match(pagination, /min-h-8/);
  assert.match(pagination, /variant\?: PaginationVariant/);

  assert.match(browser, /from "@\/components\/ui\/pagination"/);
  assert.match(
    browser,
    /paginateDirectoryItems\(sortedPlugins, requestedPage, DIRECTORY_PAGE_SIZE\)/,
  );
  const paginationUsages = browser.match(/<Pagination\b/g) ?? [];
  assert.equal(paginationUsages.length, 2, "Expected top compact and bottom full Pagination bars");
  assert.match(browser, /variant="compact"/);
  assert.match(browser, /tb-plugin-card-enter/);
  assert.doesNotMatch(
    browser,
    /\bgridAnimationKey\b/,
    "DirectoryBrowser must not bind gridAnimationKey to remount the plugin grid on filter/sort changes",
  );
  assert.match(
    browser,
    /<div\s+className="tb-plugin-grid-3d\b[^"]*">/,
    "Expected .tb-plugin-grid-3d container without a remounting key prop",
  );
  assert.match(browser, /navLabel:\s*copy\.paginationTopNavLabel/);
  assert.match(browser, /navLabel:\s*copy\.paginationBottomNavLabel/);
  assert.match(browser, /labels=\{topPaginationLabels\}/);
  assert.match(browser, /labels=\{bottomPaginationLabels\}/);

  assert.match(globalsCss, /@keyframes tb-card-fade-up\s*\{/);
  assert.match(globalsCss, /\.tb-plugin-card-enter\s*\{/);
  assert.match(
    globalsCss,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.tb-plugin-card-enter\s*\{\s*animation:\s*none;\s*\}/,
  );

  for (const key of [
    "paginationNavLabel",
    "paginationTopNavLabel",
    "paginationBottomNavLabel",
    "paginationPrevious",
    "paginationNext",
    "paginationPageLabel",
    "paginationPageStatus",
    "paginationRangeSummary",
  ]) {
    const matches = provider.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in Copy type plus all 4 locales (ko, en, zh, ja), found ${matches.length}`,
    );
  }

  assert.match(reviewsSection, /from "@\/components\/ui\/pagination"/);
  assert.match(reviewsSection, /<Pagination\b/);
  assert.doesNotMatch(reviewsSection, /\bChevronLeft\b/);
  assert.doesNotMatch(reviewsSection, /\bChevronRight\b/);
  assert.match(reviewsSection, /ref=\{reviewsListTopRef\}/);
  assert.match(reviewsSection, /tabIndex=\{-1\}/);
  assert.match(reviewsSection, /scrollIntoView\(/);

  for (const key of [
    "paginationNavLabel",
    "paginationPageLabel",
    "paginationRangeSummary",
    "paginationStatus",
    "previousPage",
    "nextPage",
  ]) {
    const matches = reviewsI18n.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in PluginReviewsCopy plus all 4 locales (en, zh, ja, ko), found ${matches.length}`,
    );
  }
});

test("directory-browser.tsx exposes Turboism API inline validation, dynamic sort trigger state, and EmptyDirectory partial filter relaxation", () => {
  const browser = read("components/directory-browser.tsx");
  const provider = read("components/language-provider.tsx");

  // Turboism API input uses shared normalizer, ARIA validation attributes, and status hint
  assert.match(browser, /normalizeTurboismApiParam/);
  assert.doesNotMatch(browser, /\bRE_STRICT_SEMVER\b/);
  assert.match(
    browser,
    /id="directory-turboism-api-input"[\s\S]*?aria-invalid=\{isTurboismApiInvalid \? "true" : undefined\}[\s\S]*?aria-describedby=\{\s*isTurboismApiInvalid \? "directory-turboism-api-hint" : undefined\s*\}/,
  );
  assert.match(browser, /id="directory-turboism-api-hint"\s+role="status"/);

  // Sort trigger renders dynamic sort field, direction indicator, sr-only context (no overriding aria-label), and truncate
  assert.doesNotMatch(browser, /\bsortTriggerAriaLabel\b/);
  assert.match(browser, /<SortDirectionIcon\b[^>]*aria-hidden="true"/);
  assert.match(browser, /className="truncate[^"]*">\s*\{selectedSortFieldLabel\}/);
  assert.match(browser, /\{selectedSortDirectionLabel\}/);

  // EmptyDirectory renders removable active filter chips and conditional query-only relaxation
  assert.match(
    browser,
    /<EmptyDirectory[\s\S]*?activeFilters=\{activeFilterChips\}[\s\S]*?onClearQuery=\{clearSearchQuery\}[\s\S]*?onReset=\{clearAllFilters\}/,
  );
  assert.match(browser, /role="group"\s+aria-labelledby="empty-active-filters-label"/);
  assert.match(
    browser,
    /const canClearQueryOnly = Boolean\(hasQuery && hasOtherFilters && onClearQuery\);/,
  );
  assert.match(
    browser,
    /\{canClearQueryOnly && \([\s\S]*?onClick=\{onClearQuery\}[\s\S]*?copy\.clearSearchOnly/,
  );

  // New four-locale copy keys defined in Copy type and all 4 locales
  for (const key of [
    "turboismApiInvalidHint",
    "turboismApiInvalidKeepingHint",
    "clearSearchOnly",
  ]) {
    const matches = provider.match(new RegExp(`\\b${key}:`, "g")) ?? [];
    assert.equal(
      matches.length,
      5,
      `Expected ${key} in Copy type plus all 4 locales (ko, en, zh, ja), found ${matches.length}`,
    );
  }
});

test("directory-browser.tsx enforces 24px filter/card targets, >=4.5:1 popover count contrast, unified tb-focus-ring, and deterministic focus restoration", () => {
  const browser = read("components/directory-browser.tsx");
  const iconButton = read("components/ui/icon-button.tsx");

  // IconButton forwards ref for deterministic chip focus restoration
  assert.match(iconButton, /ref\?: Ref<HTMLButtonElement>/);
  assert.match(iconButton, /ref=\{ref\}/);

  // Filter popover and toolbar controls use tb-focus-ring instead of custom focus-visible:ring-*
  assert.doesNotMatch(browser, /focus-visible:ring-/);

  // Turboism API input reserves pr-9 space for the 24x24 IconButton clear control and restores input focus
  assert.match(browser, /ref=\{turboismApiInputRef\}[\s\S]*?id="directory-turboism-api-input"/);
  assert.match(browser, /id="directory-turboism-api-input"[\s\S]*?pr-9/);
  assert.match(
    browser,
    /handleTurboismApiInputChange\(""\);[\s\S]*?turboismApiInputRef\.current\?\.focus\(\)/,
  );
  assert.match(browser, /setTagSearch\(""\);[\s\S]*?tagSearchInputRef\.current\?\.focus\(\)/);

  // Both popover footer and active filter bar Clear all buttons enforce min-h-6 and tb-focus-ring
  const clearAllButtonMatches =
    browser.match(
      /onClick=\{clearAllFilters\}\s+className="min-h-6 inline-flex items-center tb-focus-ring rounded-sm/g,
    ) ?? [];
  assert.equal(
    clearAllButtonMatches.length,
    2,
    "Expected both filter popover and active filter bar Clear all buttons to enforce min-h-6 and tb-focus-ring",
  );

  // PluginCard category and tag buttons enforce >= 24px target height with tb-focus-ring
  assert.match(
    browser,
    /onClick=\{\(\) => onSelectCategory\?\.\(plugin\.category\)\}\s+className=\{`tb-focus-ring min-h-6 inline-flex items-center/,
  );
  assert.match(
    browser,
    /onClick=\{\(\) => onToggleTag\?\.\(tag\)\}\s+className=\{`tb-focus-ring min-h-6 inline-flex items-center/,
  );

  // Filter popover Cubism and tag counts use --tb-muted-on-soft on active surfaces and omit opacity-75
  assert.doesNotMatch(browser, /<span className="opacity-75">\{count\}<\/span>/);
  const mutedOnSoftCountMatches =
    browser.match(
      /active\s*\?\s*"text-\[var\(--tb-muted-on-soft\)\]"\s*:\s*"text-\[var\(--tb-muted\)\]"/g,
    ) ?? [];
  assert.ok(
    mutedOnSoftCountMatches.length >= 3,
    `Expected Cubism, category, and tag counts to switch to --tb-muted-on-soft when active, found ${mutedOnSoftCountMatches.length}`,
  );

  // Filter popover Liked only count uses opaque semantic colors instead of opacity-80
  assert.doesNotMatch(browser, /opacity-80[^>]*>\{likedPluginCount\}/);
  assert.match(
    browser,
    /likedOnly\s*\?\s*"text-rose-700"\s*:\s*"text-\[var\(--tb-muted\)\]"[\s\S]*?\{likedPluginCount\}/,
  );

  // Deterministic focus restoration refs for filter trigger, active filter chips, and unlike in likedOnly view
  assert.match(browser, /<Popover\.Trigger[\s\S]*?ref=\{filterTriggerRef\}/);
  assert.match(browser, /activeBarChipRefs/);
  assert.match(browser, /pluginLikeButtonRefs/);
  assert.match(browser, /onLikeButtonRef/);
  assert.match(browser, /pendingFocusTargetRef/);
  assert.match(browser, /kind:\s*"plugin-like"/);
  assert.match(browser, /target\.kind === "plugin-like"/);
  assert.match(browser, /filterTriggerRef\.current\?\.focus\(\)/);
});

test("PluginCard author row keeps outer <p> free of truncate clipping, truncates inner text nodes, and suppresses self-links on current publisher profile", () => {
  const browser = read("components/directory-browser.tsx");

  const authorBlockMatch = browser.match(/const isCurrentPublisherProfile =[\s\S]*?<\/p>/);
  assert.ok(authorBlockMatch, "Expected PluginCard author row block in directory-browser.tsx");
  const authorBlock = authorBlockMatch[0];

  // Self-link suppression compares publisherSlug and currentPublisherSlug case-insensitively
  assert.match(
    authorBlock,
    /publisherSlug!\.toLowerCase\(\)\s*===\s*currentPublisherSlug!\.toLowerCase\(\)/,
  );
  assert.match(
    authorBlock,
    /const publisherHref =\s*publisherSlug && !isCurrentPublisherProfile\s*\?\s*buildPublisherProfilePath\(publisherSlug\)\s*:\s*null;/,
  );

  // Outer <p> must use non-clipping flex layout instead of truncate (overflow: hidden)
  const pTagMatch = authorBlock.match(/<p className="([^"]+)">/);
  assert.ok(pTagMatch, "Expected outer <p> with className in PluginCard author row");
  const pClasses = pTagMatch[1].split(/\s+/);
  assert.ok(
    !pClasses.includes("truncate") && !pClasses.includes("overflow-hidden"),
    `Expected PluginCard author row <p> not to clip focus rings, found: ${pTagMatch[1]}`,
  );
  assert.ok(
    pClasses.includes("flex") &&
      pClasses.includes("items-center") &&
      pClasses.includes("gap-1") &&
      pClasses.includes("min-w-0"),
    `Expected PluginCard author row <p> to use flex items-center gap-1 min-w-0, found: ${pTagMatch[1]}`,
  );

  // Prefix label does not shrink or wrap
  assert.match(authorBlock, /<span className="shrink-0">\{copy\.authorFilterLabel\}:<\/span>/);

  // Publisher <Link> keeps tb-focus-ring with min-w-0 and delegates truncate + underline to inner <span>
  assert.match(
    authorBlock,
    /<Link[\s\S]*?className="[^"]*\btb-focus-ring\b[^"]*\bmin-w-0\b[^"]*"[\s\S]*?>\s*<span className="[^"]*\btruncate\b[^"]*underline[^"]*">\s*\{plugin\.author\}\s*<\/span>\s*<\/Link>/,
  );

  // Non-linked fallback author <span> also truncates long names
  assert.match(
    authorBlock,
    /:\s*\(\s*<span className="[^"]*\btruncate\b[^"]*">\{plugin\.author\}<\/span>\s*\)/,
  );
});

test("PluginReviewsSection and PluginDetailView preserve WCAG 2.2 SC 2.5.3 Label in Name via sr-only context and shared ReleaseNotesLink", () => {
  const reviewsSection = read("components/plugin-reviews-section.tsx");
  const detailView = read("components/plugin-detail-view.tsx");

  // 1. Star histogram filter buttons must not override visible text with aria-label
  assert.doesNotMatch(reviewsSection, /aria-label=\{reviewsCopy\.filterByStarHint/);
  assert.match(
    reviewsSection,
    /aria-pressed=\{isSelected\}[\s\S]*?\{reviewsCopy\.starRowLabel\.replace\("\{star\}", String\(star\)\)\}[\s\S]*?\{count\}[\s\S]*?<span className="sr-only">\s*\{" — "\}\s*\{reviewsCopy\.filterByStarHint\.replace\("\{star\}", String\(star\)\)\}\s*<\/span>/,
  );

  // 2. All 7 Release Notes links in PluginDetailView must reuse ReleaseNotesLink without aria-label
  assert.doesNotMatch(detailView, /aria-label=\{copy\.viewReleaseNotesForVersion/);
  const releaseNotesComponentMatch = detailView.match(/function ReleaseNotesLink\([\s\S]*?\n\}\n/);
  assert.ok(
    releaseNotesComponentMatch,
    "Expected shared ReleaseNotesLink component in components/plugin-detail-view.tsx",
  );
  const releaseNotesComponent = releaseNotesComponentMatch[0];
  assert.doesNotMatch(releaseNotesComponent, /\baria-label=/);
  assert.match(
    releaseNotesComponent,
    /<span>\{copy\.viewReleaseNotes\}<\/span>\s*<ArrowUpRight size=\{iconSize\} aria-hidden="true" \/>\s*<span className="sr-only">\s*\{" — "\}\s*\{copy\.viewReleaseNotesForVersion\.replace\("\{version\}", version\)\}\s*<\/span>/,
  );
  const releaseNotesUsages = detailView.match(/<ReleaseNotesLink\b/g) ?? [];
  assert.equal(
    releaseNotesUsages.length,
    7,
    `Expected all 7 Release Notes links in PluginDetailView to reuse ReleaseNotesLink, found ${releaseNotesUsages.length}`,
  );

  // 3. Header rating jump link must keep visible rating text exposed and append sr-only context
  const ratingJumpMatch = detailView.match(/<a\s+href="#plugin-reviews"[\s\S]*?<\/a>/);
  assert.ok(
    ratingJumpMatch,
    "Expected header rating jump link in components/plugin-detail-view.tsx",
  );
  const ratingJump = ratingJumpMatch[0];
  assert.doesNotMatch(ratingJump, /\baria-label=/);
  assert.doesNotMatch(ratingJump, /<span[^>]*aria-hidden="true"/);
  assert.match(
    ratingJump,
    /<span className="sr-only">\s*\{" — "\}\s*\{copy\.ratingBadgeLabel[\s\S]*?\{" — "\}\s*\{copy\.jumpToReviewsLabel\}\s*<\/span>/,
  );
  assert.match(
    ratingJump,
    /<span className="text-\[var\(--tb-muted\)\]">\{copy\.ratingNoReviews\}<\/span>\s*<span className="sr-only">\s*\{" — "\}\s*\{copy\.jumpToReviewsLabel\}\s*<\/span>/,
  );
});

test("PublisherAuthBar author profile trigger button preserves WCAG 2.2 SC 2.5.3 Label in Name via sr-only context and decorative media", () => {
  const authBar = read("components/publisher-auth-bar.tsx");
  const authorProfileI18n = read("lib/i18n/author-profile.ts");

  const profileButtonMatch = authBar.match(/<button\s+ref=\{profileButtonRef\}[\s\S]*?<\/button>/);
  assert.ok(
    profileButtonMatch,
    "Expected author profile trigger <button ref={profileButtonRef}> in components/publisher-auth-bar.tsx",
  );
  const profileButton = profileButtonMatch[0];

  // Must not override visible nickname/@login with aria-label, while keeping dialog semantics and tooltip
  assert.doesNotMatch(profileButton, /\baria-label=/);
  assert.match(profileButton, /aria-haspopup="dialog"/);
  assert.match(profileButton, /title=\{profileCopy\.editProfileAria\}/);

  // Decorative avatar image and fallback User icon must be excluded from the accessibility tree
  assert.match(profileButton, /<Image[\s\S]*?alt=""[\s\S]*?\/>/);
  assert.doesNotMatch(profileButton, /alt=\{session\.user\.login\}/);
  assert.match(profileButton, /<User\b[^>]*aria-hidden="true"[^>]*\/>/);
  assert.match(profileButton, /<Pencil\b[^>]*aria-hidden="true"[^>]*\/>/);

  // Visible label precedes sr-only edit action description
  assert.match(
    profileButton,
    /\{effectiveAuthorProfile\?\.nickname \|\| `@\$\{session\.user\.login\}`\}[\s\S]*?<Pencil\b[^>]*aria-hidden="true"[^>]*\/>\s*<span className="sr-only">\s*\{" — "\}\s*\{profileCopy\.editProfileAria\}\s*<\/span>/,
  );

  const spanContents = [...profileButton.matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/g)].map((m) =>
    m[1].trim(),
  );
  assert.equal(
    spanContents.length,
    2,
    `Expected visible label and sr-only <span> nodes inside author profile trigger button, found ${spanContents.length}`,
  );
  const computeAccessibleNameFromButtonMarkup = (visibleLabel, editProfileAria) =>
    spanContents
      .map((content) =>
        content
          .replace("{effectiveAuthorProfile?.nickname || `@${session.user.login}`}", visibleLabel)
          .replace(/\{\s*"([^"]*)"\s*\}/g, "$1")
          .replace("{profileCopy.editProfileAria}", editProfileAria),
      )
      .join("")
      .replace(/\s+/g, " ")
      .trim();

  // All 4 locales define non-empty editProfileAria and the button markup composes the expected accessible name
  const localeEntries = [
    ...authorProfileI18n.matchAll(/\b(en|zh|ja|ko):\s*\{[\s\S]*?editProfileAria:\s*"([^"]+)"/g),
  ];
  assert.deepEqual(
    localeEntries.map((match) => match[1]),
    ["en", "zh", "ja", "ko"],
    "Expected en, zh, ja, and ko locales in lib/i18n/author-profile.ts to define editProfileAria",
  );

  for (const [, locale, editProfileAria] of localeEntries) {
    assert.ok(
      editProfileAria.trim().length > 0,
      `Expected non-empty editProfileAria for locale "${locale}"`,
    );
    for (const visibleLabel of ["Ada Lovelace", "@alice"]) {
      const computedAccessibleName = computeAccessibleNameFromButtonMarkup(
        visibleLabel,
        editProfileAria,
      );
      const expectedAccessibleName = `${visibleLabel} — ${editProfileAria}`;
      assert.equal(
        computedAccessibleName,
        expectedAccessibleName,
        `Expected author profile button accessible name for locale "${locale}" to match "${expectedAccessibleName}"`,
      );
    }
  }
});

function extractLanguageProviderLocaleBlocks(source) {
  const locales = ["ko", "en", "zh", "ja"];
  const starts = locales.map((locale) => {
    const match = source.match(new RegExp(`^  ${locale}: \\{`, "m"));
    assert.ok(match && typeof match.index === "number", `Expected locale "${locale}" block`);
    return { locale, index: match.index };
  });
  const blocks = {};
  for (let i = 0; i < starts.length; i += 1) {
    const current = starts[i];
    const nextIndex = i + 1 < starts.length ? starts[i + 1].index : source.length;
    blocks[current.locale] = source.slice(current.index, nextIndex);
  }
  return blocks;
}

function extractLocaleStringValue(localeBlock, key, locale) {
  const match = localeBlock.match(new RegExp(`\\b${key}:\\s*"([^"]+)"`));
  assert.ok(match, `Expected string key "${key}" in locale "${locale}"`);
  return match[1];
}

test("PermissionCardSummaryBadge preserves WCAG 2.2 SC 2.5.3 Label in Name across all 4 locales without overriding aria-label", () => {
  const permissionList = read("components/permission-list.tsx");
  const provider = read("components/language-provider.tsx");

  const badgeFnMatch = permissionList.match(
    /export function PermissionCardSummaryBadge\([\s\S]*?\n\}\n/,
  );
  assert.ok(badgeFnMatch, "Expected PermissionCardSummaryBadge in components/permission-list.tsx");
  const badgeFn = badgeFnMatch[0];

  // Neither branch may override visible text with aria-label on <Link>
  assert.doesNotMatch(badgeFn, /\baria-label=/);

  // Decorative icons remain hidden from the accessibility tree
  assert.match(badgeFn, /<ShieldCheck\b[^>]*aria-hidden="true"[^>]*\/>/);
  assert.match(badgeFn, /<ShieldAlert\b[^>]*aria-hidden="true"[^>]*\/>/);

  // No-system-access branch keeps visible label first and appends sr-only link context
  const noSystemLinkMatch = badgeFn.match(/if \(!summary\.hasSystemAccess\) \{[\s\S]*?<\/Link>/);
  assert.ok(noSystemLinkMatch, "Expected no-system-access <Link> branch");
  assert.match(
    noSystemLinkMatch[0],
    /<span className="truncate">\{copy\.permissionNoSystemAccess\}<\/span>\s*<span className="sr-only">\s*\{" — "\}\s*\{linkActionContext\}\s*<\/span>/,
  );

  // System-access branch inserts explicit whitespace between adjacent spans and appends sr-only overflow + link context
  const systemLinkMatch = badgeFn.match(
    /const overflowTitles =[\s\S]*?return \(\s*<Link[\s\S]*?<\/Link>/,
  );
  assert.ok(systemLinkMatch, "Expected system-access <Link> branch");
  const systemLink = systemLinkMatch[0];
  assert.match(
    systemLink,
    /visibleIds\.map\(\(id\) => \(\s*<Fragment key=\{id\}>\s*\{" "\}\s*<span/,
  );
  assert.match(
    systemLink,
    /\{overflowCount > 0 && \(\s*<>\s*\{" "\}\s*<span[\s\S]*?\+\{overflowCount\}/,
  );
  assert.match(
    systemLink,
    /<span className="sr-only">\s*\{overflowTitles \? ` \(\$\{overflowTitles\}\)` : ""\}\s*\{" — "\}\s*\{linkActionContext\}\s*<\/span>/,
  );

  const localeBlocks = extractLanguageProviderLocaleBlocks(provider);
  const pluginName = "Sample Plugin";

  for (const locale of ["ko", "en", "zh", "ja"]) {
    const block = localeBlocks[locale];
    const noSystemAccess = extractLocaleStringValue(block, "permissionNoSystemAccess", locale);
    const systemSummaryTemplate = extractLocaleStringValue(
      block,
      "permissionSystemAccessSummary",
      locale,
    );
    const cardLinkAriaTemplate = extractLocaleStringValue(block, "permissionCardLinkAria", locale);

    assert.ok(
      cardLinkAriaTemplate.includes("{name}"),
      `Expected permissionCardLinkAria in locale "${locale}" to contain "{name}"`,
    );
    assert.ok(
      !cardLinkAriaTemplate.includes("{summary}"),
      `Expected permissionCardLinkAria in locale "${locale}" not to repeat "{summary}"`,
    );

    const linkActionContext = cardLinkAriaTemplate.replace("{name}", pluginName);

    // 1. No system access branch
    const noSystemAccessibleName = `${noSystemAccess} — ${linkActionContext}`;
    assert.ok(
      noSystemAccessibleName.startsWith(noSystemAccess),
      `Expected no-system accessible name in "${locale}" to start with visible label "${noSystemAccess}"`,
    );
    assert.ok(noSystemAccessibleName.includes(pluginName));

    // 2. Single system permission (no overflow)
    const singleIds = ["turboism.file.read"];
    const singleCountLabel = systemSummaryTemplate.replace("{count}", String(singleIds.length));
    const singleTitle = PERMISSION_TITLES[locale][singleIds[0]];
    const singleVisibleText = `${singleCountLabel} ${singleTitle}`;
    const singleAccessibleName = `${singleVisibleText} — ${linkActionContext}`;
    assert.ok(
      singleAccessibleName.startsWith(singleVisibleText),
      `Expected single-permission accessible name in "${locale}" to start with "${singleVisibleText}"`,
    );
    assert.ok(singleAccessibleName.includes(pluginName));

    // 3. Multiple system permissions with overflow (maxVisiblePills = 2)
    const multiIds = ["turboism.file.read", "turboism.file.write", "turboism.network.fetch"];
    const multiCountLabel = systemSummaryTemplate.replace("{count}", String(multiIds.length));
    const visibleTitles = multiIds.slice(0, 2).map((id) => PERMISSION_TITLES[locale][id]);
    const overflowTitle = PERMISSION_TITLES[locale][multiIds[2]];
    const multiVisibleText = `${multiCountLabel} ${visibleTitles.join(" ")} +1`;
    const multiAccessibleName = `${multiVisibleText} (${overflowTitle}) — ${linkActionContext}`;
    assert.ok(
      multiAccessibleName.startsWith(multiVisibleText),
      `Expected overflow accessible name in "${locale}" to start with "${multiVisibleText}"`,
    );
    assert.ok(
      multiAccessibleName.includes(overflowTitle),
      `Expected overflow accessible name in "${locale}" to include hidden permission title "${overflowTitle}"`,
    );
    assert.ok(multiAccessibleName.includes(pluginName));
  }
});

test("DirectoryBrowser sort Popover.Trigger preserves WCAG 2.2 SC 2.5.3 Label in Name on desktop and mobile across all 4 locales", () => {
  const browser = read("components/directory-browser.tsx");
  const provider = read("components/language-provider.tsx");

  assert.doesNotMatch(browser, /\bsortTriggerAriaLabel\b/);

  const sortTriggerMatch = browser.match(
    /<Popover\.Root open=\{sortOpen\} onOpenChange=\{setSortOpen\}[\s\S]*?<Popover\.Trigger[\s\S]*?<\/Popover\.Trigger>/,
  );
  assert.ok(sortTriggerMatch, "Expected sort Popover.Trigger in components/directory-browser.tsx");
  const sortTrigger = sortTriggerMatch[0];

  // Trigger must not override visible sort field/direction with aria-label
  assert.doesNotMatch(sortTrigger, /\baria-label=/);
  assert.match(sortTrigger, /<SortDirectionIcon\b[^>]*aria-hidden="true"[^>]*\/>/);

  // Explicit whitespace separates field and desktop direction spans; mobile fallback uses sr-only sm:hidden
  assert.match(
    sortTrigger,
    /<span className="truncate[^"]*">\s*\{selectedSortFieldLabel\}\s*<\/span>\{" "\}\s*<span className="hidden sm:inline[^"]*">\s*· \{selectedSortDirectionLabel\}\s*<\/span>\s*<span className="sr-only sm:hidden">\s*\{" · "\}\s*\{selectedSortDirectionLabel\}\s*<\/span>\s*<span className="sr-only">\s*\{" — "\}\s*\{copy\.sortByLabel\}\s*<\/span>/,
  );

  const localeBlocks = extractLanguageProviderLocaleBlocks(provider);

  for (const locale of ["ko", "en", "zh", "ja"]) {
    const block = localeBlocks[locale];
    const sortByLabel = extractLocaleStringValue(block, "sortByLabel", locale);
    const sortFieldPublished = extractLocaleStringValue(block, "sortFieldPublished", locale);
    const sortDescending = extractLocaleStringValue(block, "sortDescending", locale);
    const sortAscending = extractLocaleStringValue(block, "sortAscending", locale);

    for (const directionLabel of [sortDescending, sortAscending]) {
      // Desktop (>= sm): `sm:hidden` span is display:none; visible text includes field + direction
      const desktopVisible = `${sortFieldPublished} · ${directionLabel}`;
      const desktopAccessibleName = `${desktopVisible} — ${sortByLabel}`;
      assert.ok(
        desktopAccessibleName.startsWith(desktopVisible),
        `Expected desktop sort trigger accessible name in "${locale}" to start with "${desktopVisible}"`,
      );
      assert.equal(
        desktopAccessibleName.split(directionLabel).length - 1,
        1,
        `Expected desktop sort trigger in "${locale}" not to duplicate direction "${directionLabel}"`,
      );

      // Mobile (< sm): `hidden sm:inline` span is display:none; `sr-only sm:hidden` preserves direction
      const mobileVisible = sortFieldPublished;
      const mobileAccessibleName = `${sortFieldPublished} · ${directionLabel} — ${sortByLabel}`;
      assert.ok(
        mobileAccessibleName.startsWith(mobileVisible),
        `Expected mobile sort trigger accessible name in "${locale}" to start with "${mobileVisible}"`,
      );
      assert.ok(
        mobileAccessibleName.includes(directionLabel),
        `Expected mobile sort trigger accessible name in "${locale}" to include direction "${directionLabel}"`,
      );
      assert.ok(
        mobileAccessibleName.includes(sortByLabel),
        `Expected mobile sort trigger accessible name in "${locale}" to include sort context "${sortByLabel}"`,
      );
    }
  }
});

function parseHexColor(hex) {
  const normalized = hex.trim().replace(/^#/, "");
  const full =
    normalized.length === 3
      ? normalized
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : normalized;
  assert.match(full, /^[0-9a-fA-F]{6}$/, `Expected valid hex color, received "${hex}"`);
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex) {
  const [r, g, b] = parseHexColor(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractCssVar(cssText, varName) {
  const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = cssText.match(new RegExp(`${escaped}\\s*:\\s*([^;}\\n]+)`));
  assert.ok(match, `Expected CSS custom property ${varName} to be defined`);
  return match[1].trim();
}

function resolveCssHex(value, cssSources) {
  let current = value.trim();
  for (let depth = 0; depth < 5; depth += 1) {
    if (current.startsWith("#")) {
      return current;
    }
    const varMatch = current.match(/^var\((--[a-zA-Z0-9-]+)\)$/);
    assert.ok(varMatch, `Unable to resolve CSS color value "${current}"`);
    current = extractCssVar(cssSources, varMatch[1]);
  }
  assert.fail(`CSS variable resolution exceeded depth limit for "${value}"`);
}

test("form control border tokens and .tb-form-control meet WCAG 2.2 SC 1.4.11 >= 3:1 contrast without editing brand.css", () => {
  const globalsCss = read("app/globals.css");
  const brandCss = read("brand/brand.css");
  const combinedCss = `${brandCss}\n${globalsCss}`;

  // New semantic form border tokens live in app/globals.css, leaving brand/brand.css intact
  assert.doesNotMatch(brandCss, /--tb-input-border/);
  assert.match(brandCss, /--tb-border:\s*#E5E1EE/i);

  const paperHex = resolveCssHex(extractCssVar(brandCss, "--tb-paper"), combinedCss);
  const softHex = resolveCssHex(extractCssVar(brandCss, "--tb-soft"), combinedCss);
  const inputBorderHex = resolveCssHex(extractCssVar(globalsCss, "--tb-input-border"), combinedCss);
  const inputBorderHoverHex = resolveCssHex(
    extractCssVar(globalsCss, "--tb-input-border-hover"),
    combinedCss,
  );
  const inputBorderErrorHex = resolveCssHex(
    extractCssVar(globalsCss, "--tb-input-border-error"),
    combinedCss,
  );

  for (const [surfaceName, surfaceHex] of [
    ["#FFFFFF", "#FFFFFF"],
    ["--tb-paper", paperHex],
    ["--tb-soft", softHex],
  ]) {
    const ratio = contrastRatio(inputBorderHex, surfaceHex);
    assert.ok(
      ratio >= 3.0,
      `Expected --tb-input-border (${inputBorderHex}) vs ${surfaceName} (${surfaceHex}) >= 3.0:1, got ${ratio.toFixed(2)}:1`,
    );
  }

  for (const [surfaceName, surfaceHex] of [
    ["#FFFFFF", "#FFFFFF"],
    ["--tb-paper", paperHex],
  ]) {
    const hoverRatio = contrastRatio(inputBorderHoverHex, surfaceHex);
    assert.ok(
      hoverRatio >= 3.0,
      `Expected --tb-input-border-hover (${inputBorderHoverHex}) vs ${surfaceName} (${surfaceHex}) >= 3.0:1, got ${hoverRatio.toFixed(2)}:1`,
    );
  }

  for (const [surfaceName, surfaceHex] of [
    ["#FFFFFF", "#FFFFFF"],
    ["rose-50 (#FFF1F2)", "#FFF1F2"],
  ]) {
    const errorRatio = contrastRatio(inputBorderErrorHex, surfaceHex);
    assert.ok(
      errorRatio >= 3.0,
      `Expected --tb-input-border-error (${inputBorderErrorHex}) vs ${surfaceName} (${surfaceHex}) >= 3.0:1, got ${errorRatio.toFixed(2)}:1`,
    );
  }

  // Shared .tb-form-control rules cover default, hover, focus, error, and forced-colors states
  assert.match(globalsCss, /\.tb-form-control\s*\{\s*border-color:\s*var\(--tb-input-border\);/);
  assert.match(
    globalsCss,
    /\.tb-form-control:hover:not\(:disabled\)\s*\{\s*border-color:\s*var\(--tb-input-border-hover\);/,
  );
  assert.match(
    globalsCss,
    /\.tb-form-control:focus-visible,\s*\.tb-form-control:focus-within\s*\{\s*border-color:\s*var\(--tb-violet\);/,
  );
  assert.match(
    globalsCss,
    /\.tb-form-control\[aria-invalid="true"\][\s\S]*?border-color:\s*var\(--tb-input-border-error\);/,
  );
  assert.match(
    globalsCss,
    /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*?\.tb-form-control\s*\{[^}]*border-color:\s*CanvasText;[\s\S]*?\.tb-form-control:hover:not\(:disabled\)[\s\S]*?border-color:\s*Highlight;/,
  );
});

test("all 7 interactive components migrate visible form controls off --tb-border and low-contrast rose borders onto .tb-form-control", () => {
  const componentFiles = [
    "components/directory-browser.tsx",
    "components/plugin-detail-view.tsx",
    "components/plugin-reviews-section.tsx",
    "components/submit-wizard.tsx",
    "components/plugin-metadata-editor-modal.tsx",
    "components/plugin-media-manager.tsx",
    "components/author-profile-modal.tsx",
  ];

  for (const relPath of componentFiles) {
    const source = read(relPath);
    assert.match(
      source,
      /\btb-form-control\b/,
      `Expected ${relPath} to adopt the shared .tb-form-control class`,
    );

    // Inspect every <input>, <select>, and <textarea> opening tag in the component
    const controlTags = source.match(/<(?:input|select|textarea)\b[\s\S]*?>/g) ?? [];
    for (const tag of controlTags) {
      if (/\btype="(?:file|checkbox|radio|hidden)"/.test(tag)) {
        continue;
      }
      assert.doesNotMatch(
        tag,
        /border-\[var\(--tb-border\)\]/,
        `Found visible form control still using --tb-border in ${relPath}: ${tag.slice(0, 140)}`,
      );
      assert.doesNotMatch(
        tag,
        /\bborder-rose-(?:300|400)\b/,
        `Found visible form control using low-contrast rose border in ${relPath}: ${tag.slice(0, 140)}`,
      );
      assert.doesNotMatch(
        tag,
        /\bfocus:outline-none\b/,
        `Found visible form control suppressing native focus outline in ${relPath}: ${tag.slice(0, 140)}`,
      );
    }
  }

  // Also verify shared helper constants and composite .tb-search-field container
  const browser = read("components/directory-browser.tsx");
  const searchLabelMatch = browser.match(/<label\s+className="[^"]*tb-search-field[^"]*">/);
  assert.ok(searchLabelMatch, "Expected .tb-search-field <label> in directory-browser.tsx");
  assert.match(searchLabelMatch[0], /\btb-form-control\b/);
  assert.doesNotMatch(searchLabelMatch[0], /border-\[var\(--tb-border\)\]/);

  const submitWizard = read("components/submit-wizard.tsx");
  const inputStateFnMatch = submitWizard.match(/const inputStateClassName =[\s\S]*?;/);
  assert.ok(inputStateFnMatch, "Expected inputStateClassName helper in submit-wizard.tsx");
  assert.match(inputStateFnMatch[0], /\btb-form-control\b/);
  assert.match(inputStateFnMatch[0], /\btb-form-control-error\b/);
  assert.doesNotMatch(inputStateFnMatch[0], /border-\[var\(--tb-border\)\]|border-rose-400/);

  const metadataModal = read("components/plugin-metadata-editor-modal.tsx");
  const modalClassBlockMatch = metadataModal.match(
    /const BASE_INPUT_CLASS =[\s\S]*?const INVALID_INPUT_CLASS =[\s\S]*?;/,
  );
  assert.ok(
    modalClassBlockMatch,
    "Expected input class constants in plugin-metadata-editor-modal.tsx",
  );
  assert.match(modalClassBlockMatch[0], /\btb-form-control\b/);
  assert.match(modalClassBlockMatch[0], /\btb-form-control-error\b/);
  assert.doesNotMatch(modalClassBlockMatch[0], /border-\[var\(--tb-border\)\]|border-rose-400/);
});
