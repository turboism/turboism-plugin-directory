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
  assert.match(publisherAuthBar, /finalFocus=\{signInButtonRef\}/);
  assert.match(publisherAuthBar, /<DialogTitle\b/);
  assert.match(publisherAuthBar, /<DialogClose\b/);
  assert.doesNotMatch(publisherAuthBar, /role="dialog"/);
  assert.doesNotMatch(publisherAuthBar, /event\.key === "Escape"/);
});

test("PublisherAuthBar renders disabled buttons for unconfigured Discord and Google OAuth providers", () => {
  assert.doesNotMatch(publisherAuthBar, /pointer-events-none/);
  assert.doesNotMatch(publisherAuthBar, /aria-disabled=/);
  const disabledButtons =
    publisherAuthBar.match(/<button[\s\S]*?type="button"[\s\S]*?disabled[\s\S]*?<\/button>/g) ?? [];
  assert.ok(
    disabledButtons.some((snippet) => snippet.includes("copy.auth.signInWithDiscord")),
    "Unconfigured Discord OAuth must render a disabled button",
  );
  assert.ok(
    disabledButtons.some((snippet) => snippet.includes("copy.auth.signInWithGoogle")),
    "Unconfigured Google OAuth must render a disabled button",
  );
});
