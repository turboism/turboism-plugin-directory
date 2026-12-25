import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dialogWrapper = readFileSync(new URL("../components/ui/dialog.tsx", import.meta.url), "utf8");
const publisherAuthBar = readFileSync(
  new URL("../components/publisher-auth-bar.tsx", import.meta.url),
  "utf8",
);

test("Dialog wrapper uses @base-ui/react/dialog primitives", () => {
  assert.match(dialogWrapper, /from "@base-ui\/react\/dialog"/);
  assert.match(dialogWrapper, /DialogPrimitive\.Root/);
  assert.match(dialogWrapper, /DialogPrimitive\.Backdrop/);
  assert.match(dialogWrapper, /DialogPrimitive\.Viewport/);
  assert.match(dialogWrapper, /DialogPrimitive\.Popup/);
  assert.match(dialogWrapper, /DialogPrimitive\.Title/);
  assert.match(dialogWrapper, /DialogPrimitive\.Close/);
});

test("PublisherAuthBar uses Base UI Dialog and removes manual Escape listener", () => {
  assert.match(publisherAuthBar, /from "@\/components\/ui\/dialog"/);
  assert.match(publisherAuthBar, /<Dialog\b/);
  assert.match(publisherAuthBar, /<DialogContent\b/);
  assert.match(publisherAuthBar, /finalFocus=\{finalFocusRef\}/);
  assert.match(publisherAuthBar, /<DialogTitle\b/);
  assert.match(publisherAuthBar, /<DialogClose\b/);
  assert.doesNotMatch(publisherAuthBar, /role="dialog"/);
  assert.doesNotMatch(publisherAuthBar, /event\.key === "Escape"/);
});

test("PublisherAuthBar filters out unconfigured OAuth providers instead of rendering disabled buttons", () => {
  assert.doesNotMatch(publisherAuthBar, /pointer-events-none/);
  assert.doesNotMatch(publisherAuthBar, /aria-disabled=/);
  assert.match(
    publisherAuthBar,
    /copy\.auth\.signInWithDiscord[\s\S]*?discordOauthConfigured/,
    "Discord OAuth provider must bind copy.auth.signInWithDiscord to discordOauthConfigured",
  );
  assert.match(
    publisherAuthBar,
    /copy\.auth\.signInWithGoogle[\s\S]*?googleOauthConfigured/,
    "Google OAuth provider must bind copy.auth.signInWithGoogle to googleOauthConfigured",
  );
  assert.match(
    publisherAuthBar,
    /oauthProviders\.filter\(\(provider\) => provider\.configured\)/,
    "Unconfigured OAuth providers must be filtered out rather than rendered as dimmed disabled buttons",
  );
  assert.match(
    publisherAuthBar,
    /<StatusBanner tone="warning">\{copy\.auth\.oauthUnavailable\}<\/StatusBanner>/,
    "When no providers are configured, PublisherAuthBar must render the oauthUnavailable warning banner",
  );
});
