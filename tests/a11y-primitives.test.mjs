import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("shared two-color focus utility is defined in app/globals.css without editing brand.css", () => {
  const globalsCss = read("app/globals.css");
  assert.match(globalsCss, /\.tb-focus-ring:focus-visible\s*\{/);
  assert.match(globalsCss, /outline:\s*2px solid var\(--tb-violet\)/);
  assert.match(globalsCss, /box-shadow:\s*0 0 0 2px var\(--tb-paper\)/);
  assert.doesNotMatch(globalsCss, /outline-transparent/);
});

test("StatusBanner, LiveRegion, and IconButton primitives satisfy WCAG 2.2 ARIA and target size contracts", () => {
  const statusBanner = read("components/ui/status-banner.tsx");
  assert.match(statusBanner, /tone === "error" \? "alert" : "status"/);
  assert.match(statusBanner, /role=\{role\}/);
  assert.match(statusBanner, /<IconButton/);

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

test("directory-browser.tsx adopts LiveRegion, StatusBanner, IconButton, and tb-focus-ring", () => {
  const browser = read("components/directory-browser.tsx");
  assert.match(browser, /from "@\/components\/ui\/icon-button"/);
  assert.match(browser, /from "@\/components\/ui\/live-region"/);
  assert.match(browser, /from "@\/components\/ui\/status-banner"/);
  assert.match(browser, /<LiveRegion message=\{liveStatusMessage\} \/>/);

  const iconButtonMatches = browser.match(/<IconButton\b/g) ?? [];
  assert.equal(
    iconButtonMatches.length,
    8,
    "Expected 7 filter chip IconButtons plus 1 tag-search clear IconButton",
  );

  assert.doesNotMatch(browser, /focus-visible:outline-none focus-visible:underline/);
  const focusRingMatches = browser.match(/tb-focus-ring/g) ?? [];
  assert.ok(
    focusRingMatches.length >= 2,
    `Expected card title link and version button to use tb-focus-ring, found ${focusRingMatches.length}`,
  );
});

test("publisher-dashboard.tsx adopts StatusBanner with onDismiss and leaves announcement-banner.tsx intact", () => {
  const dashboard = read("components/publisher-dashboard.tsx");
  assert.match(dashboard, /from "@\/components\/ui\/status-banner"/);
  assert.match(dashboard, /<StatusBanner tone="error">/);
  assert.match(dashboard, /onDismiss=\{\(\) => setVisibilityNotice\(null\)\}/);
  assert.match(dashboard, /dismissLabel=\{copy\.auth\.closeModal\}/);

  const announcement = read("components/announcement-banner.tsx");
  assert.match(announcement, /role="status"/);
});

test("publisher-sign-in-gate.tsx adopts StatusBanner for loading and OAuth warning states", () => {
  const gate = read("components/publisher-sign-in-gate.tsx");
  assert.match(gate, /from "@\/components\/ui\/status-banner"/);
  assert.match(gate, /<StatusBanner[\s\S]*?tone="loading"/);
  assert.match(gate, /<StatusBanner tone="warning">/);
});

test("directory-browser.tsx avoids prohibited aria-label on spans/divs, enforces like button target size and Label in Name, and localizes labels", () => {
  const browser = read("components/directory-browser.tsx");

  // Active filters container uses role="group" with aria-labelledby instead of aria-label on a roleless div
  assert.doesNotMatch(browser, /aria-label=\{copy\.activeFiltersLabel\}/);
  assert.match(browser, /role="group"\s+aria-labelledby="active-filters-label"/);
  assert.match(browser, /id="active-filters-label"/);

  // All 7 filter chip remove buttons use localized copy.removeFilterLabel instead of hardcoded English
  assert.doesNotMatch(browser, /aria-label=\{`Remove /);
  assert.doesNotMatch(browser, /aria-label="Remove (category|tag) filter"/);
  const removeFilterMatches =
    browser.match(/copy\.removeFilterLabel\.replace\("\{filter\}"/g) ?? [];
  assert.equal(removeFilterMatches.length, 7, "Expected 7 localized filter chip remove labels");

  // Download counters omit aria-label on generic spans and use sr-only localized copy
  assert.doesNotMatch(browser, /aria-label=\{`Downloads:/);
  const downloadsLabelMatches =
    browser.match(/copy\.downloadsCountLabel\.replace\("\{count\}", formattedDownloads\)/g) ?? [];
  assert.equal(
    downloadsLabelMatches.length,
    2,
    "Expected localized sr-only download labels in card and detail views",
  );

  // Like buttons share PluginLikeButton, enforce >= 24x24px target size on cards, tb-focus-ring, decorative Heart aria-hidden, and Label in Name via sr-only action text + visible formattedLikes
  assert.doesNotMatch(browser, /aria-label=\{`Likes:/);
  assert.doesNotMatch(browser, /aria-label=\{copy\.likePluginLabel/);
  assert.match(browser, /function PluginLikeButton\(/);
  assert.match(browser, /min-h-6 min-w-6 items-center justify-center[\s\S]*?tb-focus-ring/);
  assert.match(
    browser,
    /<span className="sr-only">\{actionLabel\} <\/span>\s*<span>\{formattedLikes\}<\/span>/,
  );
  const pluginLikeButtonUsages = browser.match(/<PluginLikeButton\b/g) ?? [];
  assert.equal(
    pluginLikeButtonUsages.length,
    2,
    "Expected shared PluginLikeButton in card and detail views",
  );
  const likeLabelMatches =
    browser.match(
      /actionLabel=\{copy\.likePluginLabel\.replace\("\{name\}", localized\.name\)\}/g,
    ) ?? [];
  assert.equal(
    likeLabelMatches.length,
    2,
    "Expected localized likePluginLabel action text in card and detail views",
  );

  const formattedLikesMatches =
    browser.match(/const formattedLikes = formatMetricCount\(metric\.likes\);/g) ?? [];
  assert.equal(
    formattedLikesMatches.length,
    2,
    "Expected formatMetricCount(metric.likes) computed once in card and detail views",
  );

  const hiddenArrowMatches = browser.match(/<ArrowDown\b[^>]*aria-hidden="true"/g) ?? [];
  assert.equal(
    hiddenArrowMatches.length,
    2,
    'Expected decorative ArrowDown icons to have aria-hidden="true"',
  );
  const hiddenHeartMatches = browser.match(/<Heart\b[\s\S]*?aria-hidden="true"/g) ?? [];
  assert.ok(
    hiddenHeartMatches.length >= 1,
    'Expected decorative Heart icon in PluginLikeButton to have aria-hidden="true"',
  );

  // README section uses localized label
  assert.doesNotMatch(browser, /aria-label="Plugin documentation"/);
  assert.match(browser, /aria-label=\{copy\.pluginDocumentationLabel\}/);
});

test("directory-browser.tsx adopts Base UI Popover, 24px filter targets, diff focus/table semantics, and --tb-muted-on-soft contrast", () => {
  const browser = read("components/directory-browser.tsx");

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
  assert.doesNotMatch(browser, /aria-controls="plugin-release-diff"/);
  assert.match(browser, /aria-controls=\{compareOpen \? "plugin-release-diff" : undefined\}/);
  assert.match(browser, /ref=\{compareButtonRef\}/);
  assert.match(browser, /compareButtonRef\.current\?\.focus\(\)/);

  // Release diff table includes sr-only caption, 3 scope="col" headers, and 5 scope="row" headers
  const diffSectionMatch = browser.match(/id="plugin-release-diff"[\s\S]*?<\/table>/);
  assert.ok(diffSectionMatch, "Expected #plugin-release-diff table markup");
  const diffSection = diffSectionMatch[0];
  assert.match(diffSection, /<caption className="sr-only">\{copy\.releaseDiffTitle\}<\/caption>/);
  const colHeaders = diffSection.match(/<th\s+scope="col"/g) ?? [];
  assert.equal(colHeaders.length, 3, "Expected 3 column headers with scope='col' in release diff");
  const rowHeaders = diffSection.match(/<th[\s\S]*?scope="row"/g) ?? [];
  assert.equal(rowHeaders.length, 5, "Expected 5 row headers with scope='row' in release diff");

  // Soft-surface contrast token on diff header version range and README blockquotes
  assert.match(diffSection, /text-\[var\(--tb-muted-on-soft\)\][\s\S]*?activeRelease\.version/);
  assert.match(browser, /\[&>blockquote\]:text-\[var\(--tb-muted-on-soft\)\]/);
});

test("language-provider.tsx defines localized accessibility copy keys across all four locales", () => {
  const provider = read("components/language-provider.tsx");
  for (const key of [
    "removeFilterLabel",
    "downloadsCountLabel",
    "likePluginLabel",
    "pluginDocumentationLabel",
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
