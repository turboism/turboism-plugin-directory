import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDiscordLoginHref,
  buildGitHubLoginHref,
  buildGoogleLoginHref,
} from "../../lib/auth/client.ts";
import { sanitizeReturnTo } from "../../lib/auth/session.mjs";

const TEST_ORIGIN = "https://turboism.dev";

function withNextBasePath(basePath, fn) {
  const previous = process.env.__NEXT_ROUTER_BASEPATH;
  if (basePath === undefined) {
    delete process.env.__NEXT_ROUTER_BASEPATH;
  } else {
    process.env.__NEXT_ROUTER_BASEPATH = basePath;
  }
  try {
    return fn();
  } finally {
    if (previous === undefined) {
      delete process.env.__NEXT_ROUTER_BASEPATH;
    } else {
      process.env.__NEXT_ROUTER_BASEPATH = previous;
    }
  }
}

test("buildDiscordLoginHref and buildGoogleLoginHref prefix returnTo with /plugins when basePath is /plugins", () => {
  withNextBasePath("/plugins", () => {
    const discordDashboard = buildDiscordLoginHref("/dashboard");
    const discordUrl = new URL(discordDashboard, TEST_ORIGIN);
    assert.equal(discordUrl.pathname, "/plugins/api/auth/discord/login");
    assert.equal(discordUrl.searchParams.get("returnTo"), "/plugins/dashboard");
    assert.equal(sanitizeReturnTo(discordUrl.searchParams.get("returnTo")), "/plugins/dashboard");

    const googleSubmit = buildGoogleLoginHref("/submit");
    const googleUrl = new URL(googleSubmit, TEST_ORIGIN);
    assert.equal(googleUrl.pathname, "/plugins/api/auth/google/login");
    assert.equal(googleUrl.searchParams.get("returnTo"), "/plugins/submit");
    assert.equal(sanitizeReturnTo(googleUrl.searchParams.get("returnTo")), "/plugins/submit");

    const discordPlugin = buildDiscordLoginHref("/p/sample-plugin");
    const discordPluginUrl = new URL(discordPlugin, TEST_ORIGIN);
    assert.equal(discordPluginUrl.searchParams.get("returnTo"), "/plugins/p/sample-plugin");
    assert.equal(
      sanitizeReturnTo(discordPluginUrl.searchParams.get("returnTo")),
      "/plugins/p/sample-plugin",
    );

    const googlePlugin = buildGoogleLoginHref("/p/sample-plugin");
    const googlePluginUrl = new URL(googlePlugin, TEST_ORIGIN);
    assert.equal(googlePluginUrl.searchParams.get("returnTo"), "/plugins/p/sample-plugin");
    assert.equal(
      sanitizeReturnTo(googlePluginUrl.searchParams.get("returnTo")),
      "/plugins/p/sample-plugin",
    );
  });
});

test("OAuth login href builders match GitHub behavior for root and already-prefixed paths without double-prefixing", () => {
  withNextBasePath("/plugins", () => {
    for (const [label, builder, expectedPath] of [
      ["github", buildGitHubLoginHref, "/plugins/api/auth/github/login"],
      ["discord", buildDiscordLoginHref, "/plugins/api/auth/discord/login"],
      ["google", buildGoogleLoginHref, "/plugins/api/auth/google/login"],
    ]) {
      const rootUrl = new URL(builder("/"), TEST_ORIGIN);
      assert.equal(rootUrl.pathname, expectedPath, `${label} root pathname`);
      assert.equal(rootUrl.searchParams.get("returnTo"), "/plugins", `${label} root returnTo`);
      assert.equal(sanitizeReturnTo(rootUrl.searchParams.get("returnTo")), "/plugins");

      const prefixedUrl = new URL(builder("/plugins/dashboard"), TEST_ORIGIN);
      assert.equal(prefixedUrl.pathname, expectedPath, `${label} prefixed pathname`);
      assert.equal(
        prefixedUrl.searchParams.get("returnTo"),
        "/plugins/dashboard",
        `${label} no double prefix`,
      );
      assert.equal(
        sanitizeReturnTo(prefixedUrl.searchParams.get("returnTo")),
        "/plugins/dashboard",
      );
    }

    const defaultDiscord = new URL(buildDiscordLoginHref(), TEST_ORIGIN);
    assert.equal(defaultDiscord.searchParams.get("returnTo"), "/plugins");
    const defaultGoogle = new URL(buildGoogleLoginHref(), TEST_ORIGIN);
    assert.equal(defaultGoogle.searchParams.get("returnTo"), "/plugins");
  });
});
