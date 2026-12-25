import test from "node:test";
import assert from "node:assert/strict";
import {
  OAUTH_FLOW_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  verifyOAuthFlow,
  verifySession,
} from "../../lib/auth/session.mjs";
import {
  handleAuthGoogleCallback,
  handleAuthGoogleLogin,
  handleAuthLogout,
  handleAuthSession,
} from "../../lib/submissions/http.mjs";

const PUBLIC_ORIGIN = "https://turboism.dev";
const TEST_SESSION_SECRET = "unit-test-session-secret-0123456789abcdef";
const GOOGLE_ENV = Object.freeze({
  NODE_ENV: "production",
  PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
  AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
  GOOGLE_CLIENT_ID: "770530628354-test.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "google-client-secret",
});
const GOOGLE_PROFILE = Object.freeze({
  sub: "109876543210987654321",
  name: "Ada Lovelace",
  given_name: "Ada",
  picture: "https://lh3.googleusercontent.com/a/ada=s96-c",
});

function extractCookiePairs(response) {
  const setCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie")].filter(Boolean);
  const map = {};
  for (const headerValue of setCookies) {
    const firstPart = headerValue.split(";")[0];
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx > 0) {
      const name = firstPart.slice(0, eqIdx).trim();
      const value = firstPart.slice(eqIdx + 1).trim();
      if (value.length > 0 || map[name] === undefined) {
        map[name] = value;
      }
    }
  }
  return map;
}

test("Google login redirects to the consent screen with PKCE and fails closed when unconfigured", async () => {
  const unconfigured = await handleAuthGoogleLogin(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/login`),
    {
      env: {
        NODE_ENV: "production",
        PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
        AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
      },
    },
  );
  assert.equal(unconfigured.status, 503);
  assert.equal((await unconfigured.json()).error.code, "google_oauth_not_configured");

  const login = await handleAuthGoogleLogin(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/login?returnTo=/plugins/dashboard`),
    { env: GOOGLE_ENV },
  );
  assert.equal(login.status, 302);
  assert.equal(login.headers.get("cache-control"), "private, no-store");

  const authorize = new URL(login.headers.get("location"));
  assert.equal(authorize.origin, "https://accounts.google.com");
  assert.equal(authorize.pathname, "/o/oauth2/v2/auth");
  assert.equal(authorize.searchParams.get("client_id"), GOOGLE_ENV.GOOGLE_CLIENT_ID);
  assert.equal(
    authorize.searchParams.get("redirect_uri"),
    `${PUBLIC_ORIGIN}/plugins/api/auth/google/callback`,
  );
  assert.equal(authorize.searchParams.get("response_type"), "code");
  assert.equal(authorize.searchParams.get("scope"), "openid profile");
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.ok(authorize.searchParams.get("code_challenge"));
  assert.ok(authorize.searchParams.get("state"));

  const flowCookie = extractCookiePairs(login)[OAUTH_FLOW_COOKIE_NAME];
  assert.ok(flowCookie);
  const rawFlowCookie = login.headers
    .getSetCookie()
    .find((value) => value.startsWith(`${OAUTH_FLOW_COOKIE_NAME}=`));
  assert.ok(rawFlowCookie.includes("Path=/plugins;"));
  assert.ok(rawFlowCookie.includes("Max-Age=600"));
  assert.ok(rawFlowCookie.includes("HttpOnly"));
  assert.ok(rawFlowCookie.includes("Secure"));
});

function assertClearsFlowCookie(response) {
  const rawSetCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie")].filter(Boolean);
  const cleared = rawSetCookies.find((value) => value.startsWith(`${OAUTH_FLOW_COOKIE_NAME}=;`));
  assert.ok(cleared, `Expected Set-Cookie to clear ${OAUTH_FLOW_COOKIE_NAME}`);
  assert.ok(cleared.includes("Max-Age=0"), "Expected cleared flow cookie to set Max-Age=0");
}

function assertNoCookieLeakInErrorBody(body) {
  const serialized = JSON.stringify(body?.error?.details ?? null);
  assert.equal(serialized.includes(OAUTH_FLOW_COOKIE_NAME), false);
  assert.equal(serialized.includes("Max-Age=0"), false);
  assert.equal(serialized.includes("HttpOnly"), false);
}

test("Google callback rejects a mismatched state without contacting Google", async () => {
  const login = await handleAuthGoogleLogin(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/login?returnTo=/plugins/submit`),
    { env: GOOGLE_ENV },
  );
  const flowCookie = extractCookiePairs(login)[OAUTH_FLOW_COOKIE_NAME];

  const mismatch = await handleAuthGoogleCallback(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/callback?code=code_1&state=wrong_state`, {
      headers: { cookie: `${OAUTH_FLOW_COOKIE_NAME}=${flowCookie}` },
    }),
    {
      env: GOOGLE_ENV,
      fetchImpl: async () => assert.fail("Google must not be called when the state does not match"),
    },
  );
  assert.equal(mismatch.status, 401);
  assertClearsFlowCookie(mismatch);
  const mismatchJson = await mismatch.json();
  assert.equal(mismatchJson.error.code, "oauth_state_mismatch");
  assert.equal(mismatchJson.error.details, undefined);
  assertNoCookieLeakInErrorBody(mismatchJson);

  const browserMismatch = await handleAuthGoogleCallback(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/callback?code=code_1&state=wrong_state`, {
      headers: {
        accept: "text/html,application/xhtml+xml",
        cookie: `${OAUTH_FLOW_COOKIE_NAME}=${flowCookie}`,
      },
    }),
    {
      env: GOOGLE_ENV,
      fetchImpl: async () => assert.fail("Google must not be called when the state does not match"),
    },
  );
  assert.equal(browserMismatch.status, 302);
  assert.equal(browserMismatch.headers.get("cache-control"), "private, no-store");
  assert.equal(browserMismatch.headers.get("x-content-type-options"), "nosniff");
  assertClearsFlowCookie(browserMismatch);
  assert.equal(
    browserMismatch.headers.get("location"),
    `${PUBLIC_ORIGIN}/plugins/submit?authError=oauth_state_mismatch&authProvider=google`,
  );
});

test("Google callback handles access_denied, missing flow, unconfigured, and token exchange errors for browser and non-browser callers", async () => {
  const login = await handleAuthGoogleLogin(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/login?returnTo=/plugins/submit`),
    { env: GOOGLE_ENV },
  );
  const authorize = new URL(login.headers.get("location"));
  const state = authorize.searchParams.get("state");
  const flowCookie = extractCookiePairs(login)[OAUTH_FLOW_COOKIE_NAME];

  const deniedJsonRes = await handleAuthGoogleCallback(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/callback?error=access_denied`, {
      headers: { cookie: `${OAUTH_FLOW_COOKIE_NAME}=${flowCookie}` },
    }),
    { env: GOOGLE_ENV },
  );
  assert.equal(deniedJsonRes.status, 400);
  assertClearsFlowCookie(deniedJsonRes);
  const deniedJson = await deniedJsonRes.json();
  assert.equal(deniedJson.error.code, "oauth_access_denied");
  assert.deepEqual(deniedJson.error.details, { reason: "access_denied" });
  assertNoCookieLeakInErrorBody(deniedJson);

  const deniedBrowserRes = await handleAuthGoogleCallback(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/callback?error=access_denied`, {
      headers: {
        "sec-fetch-mode": "navigate",
        cookie: `${OAUTH_FLOW_COOKIE_NAME}=${flowCookie}`,
      },
    }),
    { env: GOOGLE_ENV },
  );
  assert.equal(deniedBrowserRes.status, 302);
  assertClearsFlowCookie(deniedBrowserRes);
  assert.equal(
    deniedBrowserRes.headers.get("location"),
    `${PUBLIC_ORIGIN}/plugins/submit?authError=oauth_access_denied&authProvider=google`,
  );

  const missingFlowBrowser = await handleAuthGoogleCallback(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/callback?code=code_1&state=any`, {
      headers: { accept: "text/html" },
    }),
    { env: GOOGLE_ENV },
  );
  assert.equal(missingFlowBrowser.status, 302);
  assertClearsFlowCookie(missingFlowBrowser);
  assert.equal(
    missingFlowBrowser.headers.get("location"),
    `${PUBLIC_ORIGIN}/plugins?authError=oauth_flow_invalid&authProvider=google`,
  );

  const unconfiguredBrowser = await handleAuthGoogleCallback(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/callback?code=code_1&state=any`, {
      headers: { "sec-fetch-mode": "navigate" },
    }),
    {
      env: {
        NODE_ENV: "production",
        PUBLIC_APP_ORIGIN: PUBLIC_ORIGIN,
        AUTH_SESSION_SECRET: TEST_SESSION_SECRET,
      },
    },
  );
  assert.equal(unconfiguredBrowser.status, 302);
  assertClearsFlowCookie(unconfiguredBrowser);
  assert.equal(
    unconfiguredBrowser.headers.get("location"),
    `${PUBLIC_ORIGIN}/plugins?authError=oauth_not_configured&authProvider=google`,
  );

  const tokenFailApi = await handleAuthGoogleCallback(
    new Request(
      `${PUBLIC_ORIGIN}/plugins/api/auth/google/callback?code=code_fail&state=${encodeURIComponent(state)}`,
      { headers: { cookie: `${OAUTH_FLOW_COOKIE_NAME}=${flowCookie}` } },
    ),
    {
      env: GOOGLE_ENV,
      fetchImpl: async () => new Response("upstream error", { status: 500 }),
    },
  );
  assert.equal(tokenFailApi.status, 502);
  assertClearsFlowCookie(tokenFailApi);
  const tokenFailJson = await tokenFailApi.json();
  assert.equal(tokenFailJson.error.code, "google_token_exchange_failed");
  assert.equal(tokenFailJson.error.details, undefined);
  assertNoCookieLeakInErrorBody(tokenFailJson);

  const tokenFailBrowser = await handleAuthGoogleCallback(
    new Request(
      `${PUBLIC_ORIGIN}/plugins/api/auth/google/callback?code=code_fail&state=${encodeURIComponent(state)}`,
      {
        headers: {
          accept: "text/html",
          cookie: `${OAUTH_FLOW_COOKIE_NAME}=${flowCookie}`,
        },
      },
    ),
    {
      env: GOOGLE_ENV,
      fetchImpl: async () => new Response("upstream error", { status: 500 }),
    },
  );
  assert.equal(tokenFailBrowser.status, 302);
  assertClearsFlowCookie(tokenFailBrowser);
  assert.equal(
    tokenFailBrowser.headers.get("location"),
    `${PUBLIC_ORIGIN}/plugins/submit?authError=oauth_exchange_failed&authProvider=google`,
  );
});

test("Google callback exchanges the code, seals a Google session, and exposes it through the session API", async () => {
  const login = await handleAuthGoogleLogin(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/google/login?returnTo=/plugins/dashboard`),
    { env: GOOGLE_ENV },
  );
  const authorize = new URL(login.headers.get("location"));
  const state = authorize.searchParams.get("state");
  const flowCookie = extractCookiePairs(login)[OAUTH_FLOW_COOKIE_NAME];
  const verifiedFlow = verifyOAuthFlow(flowCookie, TEST_SESSION_SECRET);
  assert.equal(verifiedFlow.ok, true);

  const calls = [];
  const callback = await handleAuthGoogleCallback(
    new Request(
      `${PUBLIC_ORIGIN}/plugins/api/auth/google/callback?code=code_ok&state=${encodeURIComponent(state)}`,
      { headers: { cookie: `${OAUTH_FLOW_COOKIE_NAME}=${flowCookie}` } },
    ),
    {
      env: GOOGLE_ENV,
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        if (url === "https://oauth2.googleapis.com/token") {
          return new Response(
            JSON.stringify({ access_token: "ya29.access", token_type: "Bearer" }),
            {
              status: 200,
            },
          );
        }
        if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
          return new Response(JSON.stringify(GOOGLE_PROFILE), { status: 200 });
        }
        throw new Error(`Unexpected Google OAuth fetch URL: ${url}`);
      },
    },
  );
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get("location"), `${PUBLIC_ORIGIN}/plugins/dashboard`);

  const tokenCall = calls.find((call) => call.url === "https://oauth2.googleapis.com/token");
  assert.ok(tokenCall);
  assert.equal(tokenCall.init.method, "POST");
  const tokenBody = new URLSearchParams(tokenCall.init.body);
  assert.equal(tokenBody.get("grant_type"), "authorization_code");
  assert.equal(tokenBody.get("code"), "code_ok");
  assert.equal(tokenBody.get("client_id"), GOOGLE_ENV.GOOGLE_CLIENT_ID);
  assert.equal(tokenBody.get("client_secret"), GOOGLE_ENV.GOOGLE_CLIENT_SECRET);
  assert.equal(tokenBody.get("redirect_uri"), `${PUBLIC_ORIGIN}/plugins/api/auth/google/callback`);
  assert.equal(tokenBody.get("code_verifier"), verifiedFlow.flow.codeVerifier);

  const userinfoCall = calls.find(
    (call) => call.url === "https://openidconnect.googleapis.com/v1/userinfo",
  );
  assert.ok(userinfoCall);
  assert.equal(userinfoCall.init.headers.Authorization, "Bearer ya29.access");

  const sessionCookie = extractCookiePairs(callback)[SESSION_COOKIE_NAME];
  assert.ok(sessionCookie);
  const verifiedSession = verifySession(sessionCookie, TEST_SESSION_SECRET);
  assert.equal(verifiedSession.ok, true);
  assert.equal(verifiedSession.session.provider, "google");
  assert.equal(verifiedSession.session.googleId, GOOGLE_PROFILE.sub);
  assert.equal(verifiedSession.session.name, GOOGLE_PROFILE.name);
  assert.equal(verifiedSession.session.avatarUrl, GOOGLE_PROFILE.picture);
  assert.equal(verifiedSession.session.login.startsWith("g-ada"), true);
  assert.ok(Number.isSafeInteger(verifiedSession.session.githubId));

  const sessionRes = await handleAuthSession(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/session`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}` },
    }),
    { env: GOOGLE_ENV },
  );
  assert.equal(sessionRes.status, 200);
  const sessionJson = await sessionRes.json();
  assert.equal(sessionJson.authenticated, true);
  assert.equal(sessionJson.user.provider, "google");
  assert.equal(sessionJson.user.name, GOOGLE_PROFILE.name);
  assert.equal(sessionJson.user.login.startsWith("g-ada"), true);
  assert.equal(sessionJson.capabilities.googleOauthConfigured, true);

  const logout = await handleAuthLogout(
    new Request(`${PUBLIC_ORIGIN}/plugins/api/auth/logout`, {
      method: "POST",
      headers: {
        origin: PUBLIC_ORIGIN,
        cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}`,
      },
    }),
    { env: GOOGLE_ENV },
  );
  assert.equal(logout.status, 200);
  assert.equal(extractCookiePairs(logout)[SESSION_COOKIE_NAME], "");
});
