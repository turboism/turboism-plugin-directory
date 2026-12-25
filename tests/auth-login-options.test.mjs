import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), "utf8");

const publisherAuthBar = read("components/publisher-auth-bar.tsx");
const publisherSignInGate = read("components/publisher-sign-in-gate.tsx");
const submitWizard = read("components/submit-wizard.tsx");
const providerIcons = read("components/auth-provider-icons.tsx");
const submitWizardI18n = read("lib/i18n/submit-wizard.ts");
const publisherSharedI18n = read("lib/i18n/publisher-shared.ts");

test("provider icons module exports GitHub, Discord, and Google marks as decorative SVGs", () => {
  for (const name of ["GitHubIcon", "DiscordIcon", "GoogleIcon"]) {
    assert.match(providerIcons, new RegExp(`export function ${name}\\(`));
  }
  const hiddenMarks = providerIcons.match(/aria-hidden="true"/g) ?? [];
  assert.equal(hiddenMarks.length, 3, "Every provider mark must be aria-hidden");
  assert.match(providerIcons, /focusable="false"/);
});

test("sign-in modal labels each provider with its brand mark instead of the generic arrow", () => {
  assert.doesNotMatch(publisherAuthBar, /<LogIn size=\{15\}/);
  assert.match(publisherAuthBar, /from "@\/components\/auth-provider-icons"/);
  assert.match(publisherAuthBar, /copy\.auth\.signInWithGitHub[\s\S]*?<GitHubIcon size=\{16\} \/>/);
  assert.match(
    publisherAuthBar,
    /copy\.auth\.signInWithDiscord[\s\S]*?<DiscordIcon size=\{16\} \/>/,
  );
  assert.match(publisherAuthBar, /copy\.auth\.signInWithGoogle[\s\S]*?<GoogleIcon size=\{16\} \/>/);
  assert.match(publisherAuthBar, /\{provider\.icon\}\s*\{provider\.label\}/);
});

test("unauthenticated submit entry opens the sign-in modal instead of routing to /submit", () => {
  assert.match(publisherAuthBar, /openSignInModal\(nominateButtonRef\.current, "\/submit"\)/);
  assert.match(publisherAuthBar, /aria-haspopup="dialog"/);
  assert.match(publisherAuthBar, /finalFocus=\{finalFocusRef\}/);
  assert.match(publisherAuthBar, /const modalReturnPath = signInReturnPath \?\? returnPath;/);
  assert.match(publisherAuthBar, /buildGitHubLoginHref\(modalReturnPath\)/);
  assert.match(publisherAuthBar, /buildDiscordLoginHref\(modalReturnPath\)/);
  assert.match(publisherAuthBar, /buildGoogleLoginHref\(modalReturnPath\)/);
});

test("submit page offers every configured sign-in provider", () => {
  assert.match(submitWizard, /<PublisherSignInGate\b/);
  assert.match(publisherSignInGate, /buildGitHubLoginHref\(returnPath\)/);
  assert.match(publisherSignInGate, /buildDiscordLoginHref\(returnPath\)/);
  assert.match(publisherSignInGate, /buildGoogleLoginHref\(returnPath\)/);
  assert.match(publisherSignInGate, /<GitHubIcon size=\{18\} \/>/);
  assert.match(publisherSignInGate, /<DiscordIcon size=\{18\} \/>/);
  assert.match(publisherSignInGate, /<GoogleIcon size=\{18\} \/>/);
  assert.match(publisherSignInGate, /copy\.auth\.signInWithGitHub/);
  assert.match(publisherSignInGate, /copy\.auth\.signInWithDiscord/);
  assert.match(publisherSignInGate, /copy\.auth\.signInWithGoogle/);
  assert.match(publisherSignInGate, /session\?\.capabilities\.oauthConfigured/);
  assert.match(publisherSignInGate, /session\?\.capabilities\.discordOauthConfigured/);
  assert.match(publisherSignInGate, /session\?\.capabilities\.googleOauthConfigured/);
  assert.match(publisherSignInGate, /href=\{provider\.href\}/);
});

test("submit page disables the GitHub release import for non-GitHub sessions", () => {
  assert.match(submitWizard, /\(session\.user\?\.provider \?\? "github"\) === "github"/);
  assert.match(submitWizard, /disabled=\{!isGitHubAccount\}/);
  assert.match(submitWizard, /aria-disabled=\{!isGitHubAccount\}/);
  assert.match(submitWizard, /submitCopy\.modeGitHubRequiresAuth/);
  assert.match(
    submitWizard,
    /next\.authenticated && \(next\.user\?\.provider \?\? "github"\) !== "github"[\s\S]*?setMode\("upload"\);/,
  );

  const guardedEffects = submitWizard.match(/!isGitHubAccount \|\|/g) ?? [];
  assert.equal(
    guardedEffects.length,
    2,
    "Both GitHub repository effects must skip non-GitHub sessions before fetching",
  );
});

test("GitHub import copy is localized and the tags hint accepts Chinese commas", () => {
  const localized = submitWizardI18n.match(/modeGitHubRequiresAuth/g) ?? [];
  assert.equal(localized.length, 5, "Interface plus four locales must define the gated copy");
  assert.match(publisherSharedI18n, /tagsInputLabel: "自定义 Tags（可选，中英文逗号分隔）"/);
});

test("tag overrides split on both ASCII and Chinese commas", () => {
  assert.match(submitWizard, /split\(\/\[,，\\s\]\+\//);
  assert.match(read("lib/submissions/preflight.mjs"), /split\(\/\[,，\\s\]\+\//);
});
