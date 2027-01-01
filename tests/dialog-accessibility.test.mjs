import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dialogWrapper = readFileSync(new URL("../components/ui/dialog.tsx", import.meta.url), "utf8");
const publisherAuthBar = readFileSync(
  new URL("../components/publisher-auth-bar.tsx", import.meta.url),
  "utf8",
);
const authorProfileModal = readFileSync(
  new URL("../components/author-profile-modal.tsx", import.meta.url),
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

test("AuthorProfileModal declares input autoComplete, nickname hint aria-describedby, and decorative close icon semantics", () => {
  assert.match(
    authorProfileModal,
    /id="author-profile-nickname"[\s\S]*?autoComplete="nickname"/,
    'Nickname input must declare autoComplete="nickname" (WCAG 2.2 SC 1.3.5)',
  );
  assert.match(
    authorProfileModal,
    /id="author-profile-website"[\s\S]*?autoComplete="url"/,
    'Website input must declare autoComplete="url" (WCAG 2.2 SC 1.3.5)',
  );
  assert.match(
    authorProfileModal,
    /id="author-profile-email"[\s\S]*?autoComplete="email"/,
    'Email input must declare autoComplete="email" (WCAG 2.2 SC 1.3.5)',
  );
  assert.match(
    authorProfileModal,
    /NICKNAME_HINT_ID = "author-profile-nickname-hint"/,
    "Nickname hint must define the author-profile-nickname-hint ID",
  );
  assert.match(
    authorProfileModal,
    /<p id=\{NICKNAME_HINT_ID\}[\s\S]*?\{profileCopy\.nicknameHint\}/,
    "Nickname hint paragraph must carry id={NICKNAME_HINT_ID} (WCAG 2.2 SC 1.3.1)",
  );
  assert.match(
    authorProfileModal,
    /id="author-profile-nickname"[\s\S]*?aria-describedby=\{nicknameDescribedBy\}/,
    "Nickname input must reference nickname hint via aria-describedby",
  );
  assert.match(
    authorProfileModal,
    /<DialogClose[\s\S]*?<X size=\{16\} aria-hidden="true" \/>[\s\S]*?<\/DialogClose>/,
    'Decorative X icon inside DialogClose must set aria-hidden="true"',
  );
});

test("AuthorProfileModal maps field-level validation errors to aria-invalid, aria-describedby, and focus management", () => {
  assert.match(
    authorProfileModal,
    /FORM_ERROR_ID = "author-profile-form-error"/,
    "Form error banner must define the author-profile-form-error ID",
  );
  assert.match(
    authorProfileModal,
    /function resolveProfileErrorField[\s\S]*?"invalid_nickname"[\s\S]*?"invalid_website"[\s\S]*?"invalid_email"/,
    "AuthorProfileModal must map invalid_nickname, invalid_website, and invalid_email to field keys",
  );
  assert.match(
    authorProfileModal,
    /<StatusBanner id=\{FORM_ERROR_ID\} tone="error" density="compact">/,
    "Error StatusBanner must expose id={FORM_ERROR_ID} for aria-describedby binding",
  );
  assert.match(
    authorProfileModal,
    /errorField === "nickname" \? `\$\{NICKNAME_HINT_ID\} \$\{FORM_ERROR_ID\}` : NICKNAME_HINT_ID/,
    "Nickname aria-describedby must preserve hint ID and append form error ID when invalid",
  );
  assert.match(
    authorProfileModal,
    /id="author-profile-nickname"[\s\S]*?aria-invalid=\{errorField === "nickname" \? "true" : undefined\}/,
    'Nickname input must set aria-invalid="true" when nickname validation fails',
  );
  assert.match(
    authorProfileModal,
    /id="author-profile-website"[\s\S]*?aria-invalid=\{errorField === "website" \? "true" : undefined\}[\s\S]*?aria-describedby=\{websiteDescribedBy\}/,
    "Website input must bind aria-invalid and aria-describedby when website validation fails",
  );
  assert.match(
    authorProfileModal,
    /id="author-profile-email"[\s\S]*?aria-invalid=\{errorField === "email" \? "true" : undefined\}[\s\S]*?aria-describedby=\{emailDescribedBy\}/,
    "Email input must bind aria-invalid and aria-describedby when email validation fails",
  );
  assert.match(
    authorProfileModal,
    /if \(errorField === "nickname"\) setErrorField\(null\)/,
    "Editing nickname must clear its errorField state",
  );
  assert.match(
    authorProfileModal,
    /if \(errorField === "website"\) setErrorField\(null\)/,
    "Editing website must clear its errorField state",
  );
  assert.match(
    authorProfileModal,
    /if \(errorField === "email"\) setErrorField\(null\)/,
    "Editing email must clear its errorField state",
  );
  assert.match(
    authorProfileModal,
    /if \(!open \|\| loading \|\| saving \|\| !errorField\) return;[\s\S]*?targetInput\?\.focus\(\);/,
    "Field-level errors must focus the invalid input once loading and saving finish",
  );
});

test("AuthorProfileModal resets transient feedback state synchronously on open transition before paint", () => {
  assert.match(
    authorProfileModal,
    /const \[prevOpen, setPrevOpen\] = useState\(open\);/,
    "AuthorProfileModal must track prevOpen to detect controlled open transitions during render",
  );
  assert.match(
    authorProfileModal,
    /if \(open !== prevOpen\) \{\s*setPrevOpen\(open\);\s*if \(open\) \{\s*setError\(null\);\s*setErrorField\(null\);\s*setSaved\(false\);\s*setLoading\(true\);/,
    "Opening AuthorProfileModal must clear error, errorField, and saved during render before paint",
  );
  assert.match(
    authorProfileModal,
    /<Dialog open=\{open\} onOpenChange=\{onOpenChange\}>/,
    "Dialog must delegate directly to onOpenChange without relying on an onOpenChange(true) reset branch",
  );
  assert.doesNotMatch(
    authorProfileModal,
    /handleDialogOpenChange/,
    "Bypassed handleDialogOpenChange reset wrapper should be removed",
  );
});
