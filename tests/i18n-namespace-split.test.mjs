import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

test("language-provider.tsx excludes publisher-only i18n namespaces and does not statically import lib/i18n", () => {
  const provider = read("components/language-provider.tsx");

  assert.doesNotMatch(provider, /\bSubmitWizardCopy\b/);
  assert.doesNotMatch(provider, /\bDashboardCopy\b/);
  assert.doesNotMatch(provider, /\bsubmissionErrors\b/);
  assert.doesNotMatch(provider, /^\s*submit\s*:/m);
  assert.doesNotMatch(provider, /^\s*dashboard\s*:/m);
  assert.doesNotMatch(provider, /lib\/i18n\//);
  assert.doesNotMatch(provider, /\bmodeDirectUploadTitle\b/);
  assert.doesNotMatch(provider, /\bhideConfirmDescription\b/);
  assert.doesNotMatch(provider, /\bchunk_integrity_failed\b/);

  // Public browsing + permission taxonomy + auth provider file should stay well below the ~134 KiB pre-split size.
  assert.ok(
    Buffer.byteLength(provider, "utf8") < 70_000,
    `Expected components/language-provider.tsx to stay compact (< 70 KiB), got ${Buffer.byteLength(provider, "utf8")} bytes`,
  );
});

test("lib/auth/client.ts resolves submission errors without depending on global Copy", () => {
  const authClient = read("lib/auth/client.ts");

  assert.doesNotMatch(authClient, /from\s+["']@\/components\/language-provider["']/);
  assert.match(
    authClient,
    /export function resolveSubmissionErrorMessage\(\s*submissionErrors:\s*Record<string,\s*string>,/,
  );
});

test("split publisher i18n modules define all four locales and avoid submit/dashboard cross-imports", () => {
  const submitI18n = read("lib/i18n/submit-wizard.ts");
  const dashboardI18n = read("lib/i18n/publisher-dashboard.ts");
  const sharedI18n = read("lib/i18n/publisher-shared.ts");
  const errorsI18n = read("lib/i18n/submission-errors.ts");

  assert.doesNotMatch(submitI18n, /publisher-dashboard/);
  assert.doesNotMatch(dashboardI18n, /submit-wizard/);

  for (const [name, source] of [
    ["lib/i18n/submit-wizard.ts", submitI18n],
    ["lib/i18n/publisher-dashboard.ts", dashboardI18n],
    ["lib/i18n/publisher-shared.ts", sharedI18n],
    ["lib/i18n/submission-errors.ts", errorsI18n],
  ]) {
    for (const locale of ["ko", "en", "zh", "ja"]) {
      assert.match(
        source,
        new RegExp(`^\\s*${locale}:\\s*\\{`, "m"),
        `Expected ${name} to define locale "${locale}"`,
      );
    }
  }
});
