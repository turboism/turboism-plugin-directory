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
  assert.equal(iconButtonMatches.length, 6, "Expected 6 filter chip IconButtons");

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
