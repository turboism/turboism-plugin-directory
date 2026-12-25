import test from "node:test";
import assert from "node:assert/strict";
import {
  OAUTH_CALLBACK_ERROR_CODES,
  OAUTH_PROVIDERS,
  normalizeOAuthErrorCode,
  normalizeOAuthProvider,
  parseOAuthCallbackErrorParam,
} from "../../lib/auth/oauth-errors.mjs";

test("OAuth error whitelist accepts known codes and rejects untrusted values", () => {
  for (const code of OAUTH_CALLBACK_ERROR_CODES) {
    assert.equal(parseOAuthCallbackErrorParam(code), code);
    assert.equal(parseOAuthCallbackErrorParam(` ${code.toUpperCase()} `), code);
    assert.equal(normalizeOAuthErrorCode(code), code);
  }

  for (const untrusted of [
    "",
    null,
    undefined,
    "<script>alert(1)</script>",
    "upstream_raw_error_with_token",
    "__proto__",
  ]) {
    assert.equal(parseOAuthCallbackErrorParam(untrusted), null);
    assert.equal(normalizeOAuthErrorCode(untrusted), "oauth_exchange_failed");
  }
});

test("OAuth provider whitelist accepts only github, discord, and google", () => {
  for (const provider of OAUTH_PROVIDERS) {
    assert.equal(normalizeOAuthProvider(provider), provider);
    assert.equal(normalizeOAuthProvider(` ${provider.toUpperCase()} `), provider);
  }

  for (const untrusted of ["", null, undefined, "apple", "github;evil=1"]) {
    assert.equal(normalizeOAuthProvider(untrusted), null);
  }
});
